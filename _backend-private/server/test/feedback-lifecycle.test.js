import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { bearer, login } from './helpers.js';
import { autoCloseInactiveThreads, cleanupOldFeedback } from '../src/modules/feedback/routes.js';
import { ossObjectKeyRegex } from '../src/lib/oss.js';

const DAY = 24 * 60 * 60 * 1000;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=', 'base64');
const KEY_RX = ossObjectKeyRegex('feedback/');

function makeFakeOss() {
  const objects = new Map();
  const calls = { delete: [], signPut: [] };
  return {
    prefix: 'feedback/', objects, calls,
    buildObjectKey(ext, now = new Date()) {
      const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      return `feedback/${yyyymm}/${randomUUID()}.${ext}`;
    },
    signPut(key, mime, expires = 600) {
      calls.signPut.push({ key, mime, expires });
      return { uploadUrl: `https://example.invalid/${key}`, headers: { 'Content-Type': mime }, expiresAt: new Date(Date.now() + expires * 1000).toISOString() };
    },
    async deleteObject(key) { calls.delete.push(key); this.objects.delete(key); return true; },
    stage(key, buffer) { this.objects.set(key, { size: buffer.length, contentType: 'application/octet-stream', buffer }); },
  };
}

async function createApp(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myvpn-lifecycle-test-'));
  const fakeOss = makeFakeOss();
  const app = await buildApp({
    databasePath: path.join(directory, 'test.sqlite'),
    ossStorage: fakeOss,
    config: {
      logger: false, jwtSecret: 'test-secret-with-at-least-32-characters', adminEmail: 'admin@example.com', adminPassword: 'ChangeMe123!',
      rateLimitMax: 100000, loginRateLimitMax: 10000, patchStorageDir: path.join(directory, 'patches'),
    },
  });
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const admin = await login(app);
  return { app, directory, fakeOss, admin, auth: bearer(admin) };
}

async function categoryId(app) {
  const response = await app.inject({ method: 'GET', url: '/api/feedback/types' });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().items[0].id;
}

async function createThread(app, deviceId, description = '生命周期测试反馈') {
  const response = await app.inject({
    method: 'POST', url: '/api/feedback/threads',
    payload: { deviceId, categoryId: await categoryId(app), description, platform: 'android', appVersion: '1.0.45', deviceModel: 'Pixel Lifecycle' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().thread;
}

function insertRawThread(db, { deviceId, status = 'open', createdAt, updatedAt = createdAt, closedAt = null, closedBy = null, closeReason = null, statusBefore = null, lastError = '', encryptionMode = 'server' }) {
  const result = db.prepare(`INSERT INTO feedback_threads
    (device_id, platform, app_version, device_model, ip, node_name, last_error, category_id, category_name, description, contact,
     file_permission_image, file_permission_file, file_permission_video, file_max_mb, video_max_mb, encryption_mode,
     status, created_at, updated_at, closed_at, closed_by, close_reason, status_before_closed)
    VALUES (?, 'android', '1.0.45', 'Pixel Lifecycle', '', '', ?, 1, '连接失败', '', '', 0, 0, 0, 5, 30, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(deviceId, lastError, encryptionMode, status, createdAt, updatedAt, closedAt, closedBy, closeReason, statusBefore);
  return Number(result.lastInsertRowid);
}

function insertMessage(db, threadId, createdAt, { body = '历史消息', sender = 'user', attachmentPath = '', attachmentName = '', attachmentSize = 0, attachmentType = '', attachmentEncrypted = 0, encryptionMode = 'server' } = {}) {
  return Number(db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, attachment_encrypted, encryption_mode, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(threadId, sender, body, attachmentPath, attachmentName, attachmentSize, attachmentType, attachmentEncrypted, encryptionMode, createdAt).lastInsertRowid);
}

function insertEnvelope(db, threadId, adminKeyId = 1) {
  db.prepare('INSERT INTO feedback_e2ee_envelopes (thread_id, admin_key_id, ephemeral_key, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)')
    .run(threadId, adminKeyId, 'rsa-oaep-256', randomBytes(12).toString('base64'), randomBytes(32).toString('base64'));
}

const closeThread = (app, auth, id) => app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${id}/close`, headers: auth, payload: {} });
const reopenThread = (app, auth, id) => app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${id}/reopen`, headers: auth, payload: {} });

test('人工结束/重新打开：状态与字段、幂等、列表/详情兼容 closed、未读归零并在重开后恢复', async (t) => {
  const { app, admin, auth } = await createApp(t);
  const devA = `device-life-a-${randomBytes(3).toString('hex')}`;
  const devB = `device-life-b-${randomBytes(3).toString('hex')}`;
  const a = await createThread(app, devA, 'A 会话');
  const b = await createThread(app, devB, 'B 会话');
  assert.equal(a.status, 'open');
  assert.equal(a.closedAt, null); assert.equal(a.closedBy, null); assert.equal(a.closeReason, null);

  const reply = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${a.id}/messages`, headers: auth, payload: { body: '管理员回复' } });
  assert.equal(reply.statusCode, 201, reply.body);
  // 关闭前：管理员回复用户未读、用户首条消息管理员未读
  let unread = await app.inject({ method: 'GET', url: `/api/feedback/unread?deviceId=${devA}` });
  assert.equal(unread.statusCode, 200, unread.body);
  assert.equal(unread.json().items.length, 1);
  let adminList = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: auth });
  let rowA = adminList.json().items.find((row) => row.id === a.id);
  assert.equal(rowA.status, 'pending');
  assert.equal(rowA.unreadAdmin, 1); assert.equal(rowA.unreadUser, 1);

  // 人工结束
  let res = await closeThread(app, auth, a.id);
  assert.equal(res.statusCode, 200, res.body);
  let body = res.json();
  assert.equal(body.ok, true); assert.equal(body.changed, true);
  assert.equal(body.thread.status, 'closed');
  assert.equal(body.thread.closeReason, 'manual');
  assert.equal(body.thread.closedBy, Number(admin.user?.id));
  assert.ok(Number.isInteger(body.thread.closedBy) && body.thread.closedBy > 0);
  assert.ok(Number.isFinite(Date.parse(body.thread.closedAt)));
  assert.equal(body.thread.updatedAt, body.thread.closedAt);
  const closedAt = body.thread.closedAt;
  // 幂等：已关闭再次 close 不改变 closedAt、不重复广播（changed:false）
  res = await closeThread(app, auth, a.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().changed, false);
  assert.equal(res.json().thread.status, 'closed'); assert.equal(res.json().thread.closedAt, closedAt);

  // 用户列表/详情仍返回 closed 会话并带字段；closed 期间未读为 0、/unread 排除 closed
  let pubList = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${devA}` });
  assert.equal(pubList.statusCode, 200, pubList.body);
  assert.equal(pubList.json().items.length, 1);
  let pubA = pubList.json().items[0];
  assert.equal(pubA.id, a.id); assert.equal(pubA.status, 'closed'); assert.equal(pubA.closedAt, closedAt); assert.equal(pubA.closedBy, body.thread.closedBy); assert.equal(pubA.closeReason, 'manual');
  assert.equal(pubA.unreadUser, 0); assert.equal(pubA.lastMessage, '管理员回复');
  unread = await app.inject({ method: 'GET', url: `/api/feedback/unread?deviceId=${devA}` });
  assert.equal(unread.statusCode, 200, unread.body);
  assert.deepEqual(unread.json().items, [], 'unread 接口排除 closed 会话');
  adminList = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: auth });
  rowA = adminList.json().items.find((row) => row.id === a.id);
  assert.equal(rowA.status, 'closed'); assert.equal(rowA.closedAt, closedAt); assert.equal(rowA.closeReason, 'manual');
  assert.equal(rowA.unreadAdmin, 0); assert.equal(rowA.unreadUser, 0);

  // 管理员详情仍可读取 closed，并标记用户消息已读
  const adminDetail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${a.id}`, headers: auth });
  assert.equal(adminDetail.statusCode, 200, adminDetail.body);
  assert.equal(adminDetail.json().thread.status, 'closed');
  assert.equal(adminDetail.json().messages.length, 2);

  // 重新打开：恢复关闭前状态 pending，清空结束字段
  res = await reopenThread(app, auth, a.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().changed, true);
  assert.equal(res.json().thread.status, 'pending'); assert.equal(res.json().thread.closedAt, null); assert.equal(res.json().thread.closedBy, null); assert.equal(res.json().thread.closeReason, null);
  res = await reopenThread(app, auth, a.id);
  assert.equal(res.json().changed, false); assert.equal(res.json().thread.status, 'pending');
  // 重开后未读恢复（消息 read 标记未被清除）
  unread = await app.inject({ method: 'GET', url: `/api/feedback/unread?deviceId=${devA}` });
  assert.equal(unread.json().items.length, 1);
  assert.equal(unread.json().items[0].body, '管理员回复');
  adminList = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: auth });
  rowA = adminList.json().items.find((row) => row.id === a.id);
  assert.equal(rowA.status, 'pending'); assert.equal(rowA.unreadUser, 1); assert.equal(rowA.unreadAdmin, 0);
  let pubDetail = await app.inject({ method: 'GET', url: `/api/feedback/threads/${a.id}?deviceId=${devA}` });
  assert.equal(pubDetail.statusCode, 200, pubDetail.body);
  assert.equal(pubDetail.json().thread.status, 'pending');
  assert.equal(pubDetail.json().messages.length, 2, '重开后仍可查看完整历史消息');

  // 关闭前为 open 的会话：重开恢复 open
  res = await closeThread(app, auth, b.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().thread.status, 'closed'); assert.equal(res.json().thread.closeReason, 'manual');
  const closedDetailB = await app.inject({ method: 'GET', url: `/api/feedback/threads/${b.id}?deviceId=${devB}` });
  assert.equal(closedDetailB.statusCode, 200, closedDetailB.body);
  assert.equal(closedDetailB.json().thread.status, 'closed');
  assert.equal(closedDetailB.json().messages.length, 1, '关闭后仍可只读查看历史消息');
  res = await reopenThread(app, auth, b.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().changed, true); assert.equal(res.json().thread.status, 'open');
  assert.equal(res.json().thread.closedAt, null); assert.equal(res.json().thread.closedBy, null); assert.equal(res.json().thread.closeReason, null);
});

test('结束会话后写接口全部拒绝（409 THREAD_CLOSED + 中文文案），读取与新建会话仍可用', async (t) => {
  const { app, auth, directory } = await createApp(t);
  const dev = `device-life-closed-${randomBytes(3).toString('hex')}`;
  const thread = await createThread(app, dev, '关闭后写入拒绝测试');
  const perm = await app.inject({ method: 'PATCH', url: `/api/admin/feedback/threads/${thread.id}/permissions`, headers: auth, payload: { allowImage: true, allowFile: true, allowVideo: true, fileMaxMB: 5, videoMaxMB: 30 } });
  assert.equal(perm.statusCode, 200, perm.body);
  let res = await closeThread(app, auth, thread.id);
  assert.equal(res.statusCode, 200, res.body);
  const before = {
    messages: app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(thread.id).c,
    uploads: app.db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads').get().c,
  };

  // 用户发消息（明文）
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId: dev, body: '关闭后还想发' } });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(res.json(), { error: { code: 'THREAD_CLOSED', message: '该反馈会话已结束，无法发送消息' } });
  // 用户 presign purpose=message
  res = await app.inject({ method: 'POST', url: '/api/feedback/attachments/presign', payload: { deviceId: dev, purpose: 'message', threadId: thread.id, kind: 'image', filename: 'x.png', mime: 'image/png', size: PNG.length } });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(res.json(), { error: { code: 'THREAD_CLOSED', message: '该反馈会话已结束，无法发送附件' } });
  // 用户补齐 E2EE 信封/升级
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/e2ee`, payload: { deviceId: dev, envelopes: [] } });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(res.json(), { error: { code: 'THREAD_CLOSED', message: '该反馈会话已结束，无法继续操作' } });
  // 管理员回复
  res = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/messages`, headers: auth, payload: { body: '管理员还想回复' } });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(res.json(), { error: { code: 'THREAD_CLOSED', message: '该反馈会话已结束，无法回复' } });
  // 管理员修改权限
  res = await app.inject({ method: 'PATCH', url: `/api/admin/feedback/threads/${thread.id}/permissions`, headers: auth, payload: { allowImage: false, allowFile: false, allowVideo: false, fileMaxMB: 50, videoMaxMB: 200 } });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(res.json(), { error: { code: 'THREAD_CLOSED', message: '该反馈会话已结束，无法修改发送权限' } });
  const unchanged = app.db.prepare('SELECT file_permission_image, file_permission_file, file_permission_video, file_max_mb, video_max_mb FROM feedback_threads WHERE id = ?').get(thread.id);
  assert.deepEqual({ ...unchanged }, { file_permission_image: 1, file_permission_file: 1, file_permission_video: 1, file_max_mb: 5, video_max_mb: 30 });

  // 关闭的 E2EE 会话同样拒绝（无需密钥校验即被 closed 守卫拦截）
  const devE = `device-life-closed-e2ee-${randomBytes(3).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const e2eeId = insertRawThread(app.db, { deviceId: devE, status: 'closed', createdAt: nowIso, closedAt: nowIso, closedBy: 1, closeReason: 'manual', statusBefore: 'open', encryptionMode: 'e2ee' });
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${e2eeId}/messages`, payload: { deviceId: devE, ciphertext: 'AAAA', nonce: 'AAAA' } });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'THREAD_CLOSED'); assert.equal(res.json().error.message, '该反馈会话已结束，无法发送消息');
  res = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${e2eeId}/messages`, headers: auth, payload: { ciphertext: 'AAAA', nonce: 'AAAA' } });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, 'THREAD_CLOSED'); assert.equal(res.json().error.message, '该反馈会话已结束，无法回复');

  // 写入均未生效
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(thread.id).c, before.messages);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(e2eeId).c, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads').get().c, before.uploads);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads').get().c, 0, 'closed presign 不产生签发记录');
  assert.equal((await fs.readdir(path.join(directory, 'feedback')).catch(() => [])).length, 0, 'closed 写请求不落本地附件');

  // 读取接口仍允许
  res = await app.inject({ method: 'GET', url: `/api/feedback/threads/${thread.id}?deviceId=${dev}` });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().thread.status, 'closed');
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/read`, payload: { deviceId: dev } });
  assert.equal(res.statusCode, 200, res.body);
  res = await app.inject({ method: 'GET', url: `/api/feedback/threads/${thread.id}/e2ee?deviceId=${dev}` });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().encryptionMode, 'server');
  // 新建会话不受影响
  const fresh = await createThread(app, dev, '关闭后新建反馈仍然可用');
  assert.equal(fresh.status, 'open');
  assert.notEqual(fresh.id, thread.id);
});

test('自动结束边界：最后一条消息严格超过 N 天才关闭；刚好 N 天/N-1 天不关；无消息用 created_at；已关闭不重复处理；0 天禁用；自动关闭后可被保留期清理', async (t) => {
  const { app, directory } = await createApp(t);
  const db = app.db;
  const NOW = Date.parse('2026-12-25T12:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  const cutoff = NOW - 7 * DAY;
  const freshUpdate = iso(NOW);
  const oldCreate = iso(NOW - 100 * DAY);

  const exactLast = insertRawThread(db, { deviceId: 'device-auto-exact-last', createdAt: oldCreate, updatedAt: freshUpdate });
  insertMessage(db, exactLast, iso(cutoff));
  const nMinus1Last = insertRawThread(db, { deviceId: 'device-auto-nminus1-last', createdAt: oldCreate, updatedAt: freshUpdate });
  insertMessage(db, nMinus1Last, iso(cutoff + 1));
  const olderLast = insertRawThread(db, { deviceId: 'device-auto-older-last', status: 'pending', createdAt: oldCreate, updatedAt: freshUpdate });
  insertMessage(db, olderLast, iso(cutoff - 1));
  const noMsgExact = insertRawThread(db, { deviceId: 'device-auto-no-msg-exact', createdAt: iso(cutoff), updatedAt: freshUpdate });
  const noMsgOlder = insertRawThread(db, { deviceId: 'device-auto-no-msg-older', createdAt: iso(cutoff - 1), updatedAt: freshUpdate });
  const recentTouchFlag = insertRawThread(db, { deviceId: 'device-auto-last-error-touched', createdAt: oldCreate, updatedAt: freshUpdate, lastError: '刚刚又报错了一次' });
  insertMessage(db, recentTouchFlag, iso(cutoff - 1));
  const latestRecent = insertRawThread(db, { deviceId: 'device-auto-latest-recent', createdAt: oldCreate, updatedAt: oldCreate });
  insertMessage(db, latestRecent, iso(NOW - 20 * DAY));
  insertMessage(db, latestRecent, iso(NOW - 1 * DAY));
  const alreadyClosedAt = iso(NOW - 2 * DAY);
  const alreadyClosed = insertRawThread(db, { deviceId: 'device-auto-already-closed', status: 'closed', createdAt: oldCreate, updatedAt: freshUpdate, closedAt: alreadyClosedAt, closedBy: 77, closeReason: 'manual', statusBefore: 'open' });
  insertMessage(db, alreadyClosed, iso(NOW - 30 * DAY));

  const events = [];
  const closed = autoCloseInactiveThreads({ db, days: 7, now: NOW, onClosed: (entry) => events.push(entry) });
  const closedIds = closed.map((entry) => entry.id).sort((a, b) => a - b);
  assert.deepEqual(closedIds, [olderLast, noMsgOlder, recentTouchFlag].sort((a, b) => a - b));
  assert.deepEqual(events.map((entry) => entry.id).sort((a, b) => a - b), closedIds);
  // 刚好 N 天 / N-1 天 / 无消息刚好 N 天 / 有更新的最后消息 → 全部保持非 closed
  for (const id of [exactLast, nMinus1Last, noMsgExact, latestRecent]) {
    const row = db.prepare('SELECT status, closed_at, close_reason FROM feedback_threads WHERE id = ?').get(id);
    assert.notEqual(row.status, 'closed');
    assert.equal(row.closed_at, null); assert.equal(row.close_reason, null);
  }
  // 旧最后消息即使 updated_at/lastError 刚更新，也要按最后消息时间关闭
  for (const id of closedIds) {
    const row = db.prepare('SELECT status, closed_at, closed_by, close_reason, status_before_closed, updated_at FROM feedback_threads WHERE id = ?').get(id);
    assert.equal(row.status, 'closed'); assert.equal(row.closed_at, iso(NOW)); assert.equal(row.closed_by, null); assert.equal(row.close_reason, 'auto'); assert.equal(row.updated_at, iso(NOW));
    assert.equal(row.status_before_closed, id === olderLast ? 'pending' : 'open');
  }
  const olderEvent = events.find((entry) => entry.id === olderLast);
  assert.equal(olderEvent.previousStatus, 'pending'); assert.equal(olderEvent.closedAt, iso(NOW)); assert.equal(olderEvent.lastContentAt, iso(cutoff - 1));
  // 已关闭的不重复处理，原 closed_at/closed_by/close_reason 不被覆盖
  const keep = db.prepare('SELECT status, closed_at, closed_by, close_reason FROM feedback_threads WHERE id = ?').get(alreadyClosed);
  assert.equal(keep.status, 'closed'); assert.equal(keep.closed_at, alreadyClosedAt); assert.equal(keep.closed_by, 77); assert.equal(keep.close_reason, 'manual');
  // 幂等：再次运行没有新关闭
  assert.deepEqual(autoCloseInactiveThreads({ db, days: 7, now: NOW }), []);

  // days=0 禁用规则：再老的消息也不自动结束
  const disabledOld = insertRawThread(db, { deviceId: 'device-auto-disabled', createdAt: oldCreate, updatedAt: freshUpdate });
  insertMessage(db, disabledOld, iso(NOW - 100 * DAY));
  assert.deepEqual(autoCloseInactiveThreads({ db, days: 0, now: NOW }), []);
  assert.equal(db.prepare('SELECT status FROM feedback_threads WHERE id = ?').get(disabledOld).status, 'open');

  // 自动关闭后再过保留期（默认 7 天）会被 cleanup 删除：closed_at=NOW < NOW+7d+1ms-7d
  const cleanupSummary = await cleanupOldFeedback({ db, uploadDir: path.join(directory, 'feedback'), oss: null, isOssKey: () => false, days: 30, closedRetentionDays: 7, now: NOW + 7 * DAY + 1 });
  assert.ok(cleanupSummary.closedThreads >= 3);
  for (const id of closedIds) assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(id).c, 0, '自动关闭满 7 天后被删除');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(exactLast).c, 1, '未到关闭条件/未到保留期的会话保留');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(disabledOld).c, 1, '禁用自动结束的会话保留（未到 30 天无活动）');
});

test('cleanupOldFeedback：已结束满保留期的会话删除 OSS/本地附件、E2EE 信封、uploads、消息；未到期 closed 会话不动', async (t) => {
  const { app, directory, fakeOss } = await createApp(t);
  const db = app.db;
  const uploadDir = path.join(directory, 'feedback');
  await fs.mkdir(uploadDir, { recursive: true });
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const oldClosedIso = new Date(now - 8 * DAY).toISOString();
  const recentClosedIso = new Date(now - 6 * DAY).toISOString();
  const inactiveIso = new Date(now - 40 * DAY).toISOString();

  const oldClosed = insertRawThread(db, { deviceId: 'device-clean-old-closed', status: 'closed', createdAt: new Date(now - 20 * DAY).toISOString(), updatedAt: nowIso, closedAt: oldClosedIso, closedBy: 1, closeReason: 'manual', statusBefore: 'pending' });
  const keyOss = `feedback/202612/${randomUUID()}.bin`;
  const ossBytes = Buffer.from('encrypted-attachment-bytes');
  fakeOss.stage(keyOss, ossBytes);
  insertMessage(db, oldClosed, oldClosedIso, { body: '', attachmentPath: keyOss, attachmentType: 'file', attachmentSize: ossBytes.length, attachmentEncrypted: 1 });
  const localName = `${randomUUID()}.png`;
  await fs.writeFile(path.join(uploadDir, localName), PNG);
  insertMessage(db, oldClosed, oldClosedIso, { body: 'local-file', attachmentPath: localName, attachmentName: localName, attachmentType: 'image', attachmentSize: PNG.length });
  insertEnvelope(db, oldClosed, 1); insertEnvelope(db, oldClosed, 2);
  db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(keyOss, 'device-clean-old-closed', 'message', 'file', 'application/octet-stream', ossBytes.length, new Date(now + 600000).toISOString(), oldClosedIso);

  const freshClosed = insertRawThread(db, { deviceId: 'device-clean-fresh-closed', status: 'closed', createdAt: new Date(now - 20 * DAY).toISOString(), updatedAt: nowIso, closedAt: recentClosedIso, closedBy: 1, closeReason: 'manual', statusBefore: 'open' });
  insertMessage(db, freshClosed, recentClosedIso, { body: 'still retained' });
  insertEnvelope(db, freshClosed, 1);

  const inactiveOpen = insertRawThread(db, { deviceId: 'device-clean-inactive-open', status: 'open', createdAt: inactiveIso, updatedAt: inactiveIso });
  insertMessage(db, inactiveOpen, inactiveIso, { body: 'inactive old' });
  insertEnvelope(db, inactiveOpen, 1);

  const summary = await cleanupOldFeedback({ db, uploadDir, oss: fakeOss, isOssKey: (key) => KEY_RX.test(key), days: 30, closedRetentionDays: 7, now });
  assert.equal(summary.threads, 2);
  assert.equal(summary.closedThreads, 1, '仅按 closed_at 到期计 closedThreads');
  assert.equal(summary.inactiveThreads, 1, '原 inactivity 30 天规则仍生效');
  assert.equal(summary.messages, 3, 'oldClosed 2 条 + inactiveOpen 1 条被删；freshClosed 消息保留不计入'); assert.equal(summary.envelopes, 3); assert.equal(summary.uploads, 1);
  assert.equal(summary.ossObjects, 1); assert.equal(summary.localFiles, 1); assert.equal(summary.failedOss, 0); assert.equal(summary.failedLocal, 0);

  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(oldClosed).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(oldClosed).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_e2ee_envelopes WHERE thread_id = ?').get(oldClosed).c, 0, 'E2EE 信封随会话删除');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads WHERE object_key = ?').get(keyOss).c, 0, '已用 uploads 记录随附件删除');
  assert.equal(fakeOss.objects.has(keyOss), false, 'OSS 对象已调用 deleteObject');
  await assert.rejects(fs.access(path.join(uploadDir, localName)), '本地附件文件已删除');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(inactiveOpen).c, 0, '30 天无活动会话仍会删除');

  // 未到 closed 保留期（6 天 < 7 天）不动，其信封/消息保留
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(freshClosed).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(freshClosed).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_e2ee_envelopes WHERE thread_id = ?').get(freshClosed).c, 1);

  // 清理删除会话后，客户端列表 / 未读 / 单会话详情均不再返回该会话（客户端据此立即删除本地缓存）
  for (const [deviceId, deletedId] of [['device-clean-old-closed', oldClosed], ['device-clean-inactive-open', inactiveOpen]]) {
    const list = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${deviceId}` });
    assert.equal(list.statusCode, 200, list.body);
    assert.equal(list.json().items.some((item) => Number(item.id) === Number(deletedId)), false, '清理后 GET /api/feedback/threads 不再含已删除会话');
    const unread = await app.inject({ method: 'GET', url: `/api/feedback/unread?deviceId=${deviceId}` });
    assert.equal(unread.statusCode, 200, unread.body);
    assert.equal(unread.json().items.some((item) => Number(item.threadId) === Number(deletedId)), false, '清理后 GET /api/feedback/unread 不再含已删除会话');
    const detail = await app.inject({ method: 'GET', url: `/api/feedback/threads/${deletedId}?deviceId=${deviceId}` });
    assert.equal(detail.statusCode, 400, detail.body);
    assert.deepEqual(detail.json(), { error: { code: 'VALIDATION_ERROR', message: '反馈会话不存在' } }, '单会话详情返回明确的会话不存在');
  }
});

test('管理端清理接口 + 配置：默认 7/7/30，可修改/禁用自动结束，手动立即清理先自动结束再按 closed 保留期删除', async (t) => {
  const { app, auth, fakeOss } = await createApp(t);
  const db = app.db;
  // 默认配置
  let cfg = await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth });
  assert.equal(cfg.statusCode, 200, cfg.body);
  assert.equal(cfg.json().feedback.retentionDays, 30);
  assert.equal(cfg.json().feedback.closedRetentionDays, 7);
  assert.equal(cfg.json().feedback.autoCloseDays, 7);
  // 修改配置（部分更新）
  let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackClosedRetentionDays: 5, feedbackAutoCloseDays: 0 } });
  assert.equal(put.statusCode, 200, put.body);
  cfg = await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth });
  assert.equal(cfg.json().feedback.retentionDays, 30); assert.equal(cfg.json().feedback.closedRetentionDays, 5); assert.equal(cfg.json().feedback.autoCloseDays, 0);
  let pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.closedRetentionDays, 5); assert.equal(pubCfg.json().feedback.autoCloseDays, 0);
  // 空字符串等价 0（关闭自动结束）
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackAutoCloseDays: '' } });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal(db.prepare("SELECT value FROM client_config WHERE key = 'feedback_auto_close_days'").get().value, '0');
  // 非法值拒绝
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackAutoCloseDays: -1 } });
  assert.equal(put.statusCode, 400); assert.match(put.json().error.message, /自动结束天数/);
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackAutoCloseDays: 3651 } });
  assert.equal(put.statusCode, 400);
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackClosedRetentionDays: 0 } });
  assert.equal(put.statusCode, 400); assert.match(put.json().error.message, /已结束会话保留天数/);

  // 清理状态：启动时已跑过一次，有 lastCleanupAt/nextCleanupAt/intervalHours
  let statusRes = await app.inject({ method: 'GET', url: '/api/admin/feedback/cleanup', headers: auth });
  assert.equal(statusRes.statusCode, 200, statusRes.body);
  let status = statusRes.json();
  assert.equal(status.ok, true); assert.equal(status.intervalHours, 6);
  assert.ok(Number.isFinite(Date.parse(status.lastCleanupAt)));
  assert.ok(Number.isFinite(Date.parse(status.nextCleanupAt)));
  assert.equal(status.lastCleanup.trigger, 'startup');
  assert.equal(status.retentionDays, 30); assert.equal(status.closedRetentionDays, 5); assert.equal(status.autoCloseDays, 0);
  assert.equal(status.running, false);

  // 造一个最后消息 8 天前、但 updated_at 是现在的 pending 会话（带 OSS 附件/信封/uploads）
  const now = Date.now();
  const oldMsgIso = new Date(now - 8 * DAY).toISOString();
  const oldThreadId = insertRawThread(db, { deviceId: 'device-sweep-old', status: 'pending', createdAt: oldMsgIso, updatedAt: new Date(now).toISOString() });
  const oldKey = `feedback/202612/${randomUUID()}.bin`;
  fakeOss.stage(oldKey, Buffer.from('sweep-old-attachment'));
  insertMessage(db, oldThreadId, oldMsgIso, { body: '', attachmentPath: oldKey, attachmentType: 'file', attachmentSize: 19, attachmentEncrypted: 1 });
  insertEnvelope(db, oldThreadId, 1);
  db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(oldKey, 'device-sweep-old', 'message', 'file', 'application/octet-stream', 19, new Date(now + 600000).toISOString(), oldMsgIso);

  // autoCloseDays=0：手动清理不会自动结束
  let run = await app.inject({ method: 'POST', url: '/api/admin/feedback/cleanup/run', headers: auth, payload: {} });
  assert.equal(run.statusCode, 200, run.body);
  let runJson = run.json();
  assert.equal(runJson.lastCleanup.trigger, 'manual'); assert.equal(runJson.autoCloseDays, 0);
  assert.equal(runJson.lastCleanup.autoClosed, 0);
  assert.equal(runJson.lastCleanup.autoClosedThreadIds.length, 0);
  assert.equal(db.prepare('SELECT status FROM feedback_threads WHERE id = ?').get(oldThreadId).status, 'pending');
  const lastAfterFirst = runJson.lastCleanupAt;

  // 打开 autoCloseDays=7 后手动清理：自动结束（状态 closed / closeReason auto / closedBy null），此时不删除
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackAutoCloseDays: 7 } });
  assert.equal(put.statusCode, 200, put.body);
  run = await app.inject({ method: 'POST', url: '/api/admin/feedback/cleanup/run', headers: auth, payload: {} });
  assert.equal(run.statusCode, 200, run.body);
  runJson = run.json();
  assert.equal(runJson.autoCloseDays, 7);
  assert.equal(runJson.lastCleanup.autoClosed, 1);
  assert.deepEqual(runJson.lastCleanup.autoClosedThreadIds, [oldThreadId]);
  assert.equal(runJson.lastCleanup.trigger, 'manual');
  assert.ok(Date.parse(runJson.lastCleanupAt) >= Date.parse(lastAfterFirst));
  assert.ok(Number.isFinite(Date.parse(runJson.nextCleanupAt)));
  let row = db.prepare('SELECT status, closed_at, closed_by, close_reason FROM feedback_threads WHERE id = ?').get(oldThreadId);
  assert.equal(row.status, 'closed'); assert.equal(row.close_reason, 'auto'); assert.equal(row.closed_by, null);
  assert.ok(Number.isFinite(Date.parse(row.closed_at)));
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(oldThreadId).c, 1, '刚自动结束不立即删除');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(oldThreadId).c, 1);

  // 让 closed_at 超过 closedRetentionDays=5 天：再次立即清理 → 删除全部关联数据
  const expiredClosedAt = new Date(Date.now() - 6 * DAY).toISOString();
  db.prepare('UPDATE feedback_threads SET closed_at = ? WHERE id = ?').run(expiredClosedAt, oldThreadId);
  statusRes = await app.inject({ method: 'GET', url: '/api/admin/feedback/cleanup', headers: auth });
  assert.equal(statusRes.json().closedRetentionDays, 5);
  assert.ok(Number.isFinite(Date.parse(statusRes.json().nextCleanupAt)));
  run = await app.inject({ method: 'POST', url: '/api/admin/feedback/cleanup/run', headers: auth, payload: {} });
  assert.equal(run.statusCode, 200, run.body);
  runJson = run.json();
  assert.ok(runJson.lastCleanup.closedThreads >= 1);
  assert.ok(runJson.lastCleanup.ossObjects >= 1);
  assert.ok(runJson.lastCleanup.envelopes >= 1);
  assert.ok(runJson.lastCleanup.uploads >= 1);
  assert.equal(runJson.lastCleanup.autoClosed, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(oldThreadId).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(oldThreadId).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_e2ee_envelopes WHERE thread_id = ?').get(oldThreadId).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads WHERE object_key = ?').get(oldKey).c, 0);
  assert.equal(fakeOss.objects.has(oldKey), false);
});

test('用户端结束会话：归属校验、closeReason=user/closedBy=null、幂等、列表/未读/重开、用户端无 reopen', async (t) => {
  const { app, auth } = await createApp(t);
  const dev = `device-life-userclose-${randomBytes(3).toString('hex')}`;
  const otherDev = `device-life-other-${randomBytes(3).toString('hex')}`;
  const thread = await createThread(app, dev, '用户自行结束测试');
  const reply = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/messages`, headers: auth, payload: { body: '管理员回复' } });
  assert.equal(reply.statusCode, 201, reply.body);
  const closeUrl = `/api/feedback/threads/${thread.id}/close`;

  // deviceId 校验
  let res = await app.inject({ method: 'POST', url: closeUrl, payload: {} });
  assert.equal(res.statusCode, 400, res.body);
  assert.deepEqual(res.json(), { error: { code: 'VALIDATION_ERROR', message: 'deviceId 无效' } });
  res = await app.inject({ method: 'POST', url: closeUrl, payload: { deviceId: 'x' } });
  assert.equal(res.statusCode, 400, res.body);
  assert.deepEqual(res.json(), { error: { code: 'VALIDATION_ERROR', message: 'deviceId 无效' } });
  // 非本设备 / 不存在 → 同一 400 文案（不区分存在性）
  res = await app.inject({ method: 'POST', url: closeUrl, payload: { deviceId: otherDev } });
  assert.equal(res.statusCode, 400, res.body);
  assert.deepEqual(res.json(), { error: { code: 'VALIDATION_ERROR', message: '反馈会话不存在' } });
  res = await app.inject({ method: 'POST', url: '/api/feedback/threads/999999/close', payload: { deviceId: dev } });
  assert.equal(res.statusCode, 400, res.body);
  assert.deepEqual(res.json(), { error: { code: 'VALIDATION_ERROR', message: '反馈会话不存在' } });
  assert.equal(app.db.prepare('SELECT status FROM feedback_threads WHERE id = ?').get(thread.id).status, 'pending');

  // 首次关闭成功
  res = await app.inject({ method: 'POST', url: closeUrl, payload: { deviceId: dev } });
  assert.equal(res.statusCode, 200, res.body);
  let body = res.json();
  assert.equal(body.ok, true); assert.equal(body.changed, true);
  assert.equal(body.thread.id, thread.id); assert.equal(body.thread.status, 'closed');
  assert.equal(body.thread.closeReason, 'user'); assert.equal(body.thread.closedBy, null);
  assert.ok(Number.isFinite(Date.parse(body.thread.closedAt)));
  assert.equal(body.thread.updatedAt, body.thread.closedAt);
  assert.equal(body.thread.ip, undefined, '用户侧响应是 public threadItem，不含管理端 ip 字段');
  const closedAt = body.thread.closedAt;
  // 幂等：已关闭再次调用 → 200 changed:false，closedAt 不变
  res = await app.inject({ method: 'POST', url: closeUrl, payload: { deviceId: dev } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().ok, true); assert.equal(res.json().changed, false);
  assert.equal(res.json().thread.status, 'closed'); assert.equal(res.json().thread.closedAt, closedAt); assert.equal(res.json().thread.closeReason, 'user');

  // 用户列表/详情：仍返回 closed，字段 closeReason=user；未读归零、/unread 排除
  const pubList = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${dev}` });
  assert.equal(pubList.statusCode, 200, pubList.body);
  const pubThread = pubList.json().items.find((row) => row.id === thread.id);
  assert.equal(pubThread.status, 'closed'); assert.equal(pubThread.closeReason, 'user'); assert.equal(pubThread.closedBy, null); assert.equal(pubThread.closedAt, closedAt);
  assert.equal(pubThread.unreadUser, 0); assert.equal(pubThread.unreadAdmin, 0);
  const unread = await app.inject({ method: 'GET', url: `/api/feedback/unread?deviceId=${dev}` });
  assert.equal(unread.statusCode, 200, unread.body);
  assert.deepEqual(unread.json().items, []);
  const pubDetail = await app.inject({ method: 'GET', url: `/api/feedback/threads/${thread.id}?deviceId=${dev}` });
  assert.equal(pubDetail.statusCode, 200, pubDetail.body);
  assert.equal(pubDetail.json().thread.status, 'closed'); assert.equal(pubDetail.json().messages.length, 2);
  // 关闭后用户仍需被 409 THREAD_CLOSED 拒绝写入
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId: dev, body: '关闭后写入' } });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(res.json(), { error: { code: 'THREAD_CLOSED', message: '该反馈会话已结束，无法发送消息' } });
  // 管理员列表可见用户关闭原因；管理员 reopen 恢复关闭前 pending
  const adminList = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: auth });
  const adminRow = adminList.json().items.find((row) => row.id === thread.id);
  assert.equal(adminRow.status, 'closed'); assert.equal(adminRow.closeReason, 'user'); assert.equal(adminRow.closedBy, null);
  res = await reopenThread(app, auth, thread.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().changed, true); assert.equal(res.json().thread.status, 'pending');
  assert.equal(res.json().thread.closedAt, null); assert.equal(res.json().thread.closedBy, null); assert.equal(res.json().thread.closeReason, null);
  // 用户端没有 reopen 接口
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/reopen`, payload: { deviceId: dev } });
  assert.equal(res.statusCode, 404, res.body);
  assert.equal(res.json().error.code, 'NOT_FOUND');
});

test('用户结束开关：feedbackUserCloseEnabled=false → 公开 feedback.userCloseEnabled=false，用户 close 403 USER_CLOSE_DISABLED，管理员仍可人工结束/重开', async (t) => {
  const { app, auth } = await createApp(t);
  const dev = `device-life-toggle-${randomBytes(3).toString('hex')}`;
  const thread = await createThread(app, dev, '用户结束开关测试');
  let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackUserCloseEnabled: false } });
  assert.equal(put.statusCode, 200, put.body);
  let pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.userCloseEnabled, false);
  let res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/close`, payload: { deviceId: dev } });
  assert.equal(res.statusCode, 403, res.body);
  assert.deepEqual(res.json(), { error: { code: 'USER_CLOSE_DISABLED', message: '当前暂不支持用户自行结束反馈会话' } });
  assert.equal(app.db.prepare('SELECT status, closed_at, close_reason FROM feedback_threads WHERE id = ?').get(thread.id).status, 'open');
  // 开关关闭时管理员人工结束仍可用
  res = await closeThread(app, auth, thread.id);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().thread.status, 'closed'); assert.equal(res.json().thread.closeReason, 'manual');
  // 重新开启后用户可关闭（管理员先重开恢复 open）
  res = await reopenThread(app, auth, thread.id);
  assert.equal(res.statusCode, 200, res.body);
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackUserCloseEnabled: true } });
  assert.equal(put.statusCode, 200, put.body);
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.userCloseEnabled, true);
  res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/close`, payload: { deviceId: dev } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().changed, true); assert.equal(res.json().thread.closeReason, 'user');
});

test('task-19 配置：feedbackClientCacheDays 默认7/0=永久、userCloseEnabled、cleanupIntervalHours 可配，公开 /api/client-config 与 /api/announcements/active 同步暴露', async (t) => {
  const { app, auth } = await createApp(t);
  let cfg = await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth });
  assert.equal(cfg.statusCode, 200, cfg.body);
  let fb = cfg.json().feedback;
  assert.equal(fb.retentionDays, 30); assert.equal(fb.closedRetentionDays, 7); assert.equal(fb.autoCloseDays, 7);
  assert.equal(fb.clientCacheDays, 7); assert.equal(fb.feedbackClientCacheDays, 7);
  assert.equal(fb.userCloseEnabled, true); assert.equal(fb.cleanupIntervalHours, 6);
  let pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.feedbackClientCacheDays, 7);
  assert.equal(pubCfg.json().feedback.clientCacheDays, 7);
  assert.equal(pubCfg.json().feedback.userCloseEnabled, true);
  assert.equal(pubCfg.json().feedback.cleanupIntervalHours, 6);
  const active = await app.inject({ method: 'GET', url: '/api/announcements/active?deviceId=device-life-cfg-0001' });
  assert.equal(active.statusCode, 200, active.body);
  assert.equal(active.json().feedback.feedbackClientCacheDays, 7, '/api/announcements/active 根对象同样带 feedback 配置');
  assert.equal(active.json().feedback.userCloseEnabled, true);

  // 修改缓存天数、清理间隔
  let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackClientCacheDays: 30, feedbackCleanupIntervalHours: 12 } });
  assert.equal(put.statusCode, 200, put.body);
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.feedbackClientCacheDays, 30);
  assert.equal(pubCfg.json().feedback.clientCacheDays, 30);
  assert.equal(pubCfg.json().feedback.cleanupIntervalHours, 12);
  let cleanupStatus = await app.inject({ method: 'GET', url: '/api/admin/feedback/cleanup', headers: auth });
  assert.equal(cleanupStatus.json().intervalHours, 12); assert.equal(cleanupStatus.json().clientCacheDays, 30); assert.equal(cleanupStatus.json().userCloseEnabled, true);

  // 0 / 空 / 别名都等价于永久保留（0）
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackClientCacheDays: 0 } });
  assert.equal(put.statusCode, 200, put.body);
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.feedbackClientCacheDays, 0); assert.equal(pubCfg.json().feedback.clientCacheDays, 0);
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackClientCacheDays: '' } });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal(app.db.prepare("SELECT value FROM client_config WHERE key = 'feedback_client_cache_days'").get().value, '0');
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { clientCacheDays: 5 } });
  assert.equal(put.statusCode, 200, put.body);
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.feedbackClientCacheDays, 5);
  // 非法边界
  for (const [payload, pattern] of [
    [{ feedbackClientCacheDays: -1 }, /客户端反馈本地缓存保留天数/], [{ feedbackClientCacheDays: 3651 }, /客户端反馈本地缓存保留天数/],
    [{ feedbackCleanupIntervalHours: 0 }, /自动清理执行间隔/], [{ feedbackCleanupIntervalHours: 169 }, /自动清理执行间隔/],
  ]) {
    put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload });
    assert.equal(put.statusCode, 400, put.body);
    assert.match(put.json().error.message, pattern);
  }
  // 用户结束开关
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackUserCloseEnabled: false } });
  assert.equal(put.statusCode, 200, put.body);
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.userCloseEnabled, false);
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackUserCloseEnabled: true } });
  assert.equal(put.statusCode, 200, put.body);
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.userCloseEnabled, true);
});

test('客户端阈值配置：E2EE 临时文件查看/后台 TTL 与附件/位图内存缓存 MB 默认值=现值，可后台配置并同步公开 client-config/announcements active', async (t) => {
  const { app, auth } = await createApp(t);
  const keys = ['e2eeTempViewTtlSeconds', 'e2eeTempBackgroundTtlSeconds', 'attachmentMemCacheMB', 'imageMemCacheMB'];
  const defaults = { e2eeTempViewTtlSeconds: 120, e2eeTempBackgroundTtlSeconds: 180, attachmentMemCacheMB: 24, imageMemCacheMB: 12 };
  let cfg = await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth });
  assert.equal(cfg.statusCode, 200, cfg.body);
  for (const key of keys) assert.equal(cfg.json().feedback[key], defaults[key], `admin 默认 ${key}`);
  let pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.statusCode, 200, pubCfg.body);
  for (const key of keys) assert.equal(pubCfg.json().feedback[key], defaults[key], `公开默认 ${key}`);
  let active = await app.inject({ method: 'GET', url: '/api/announcements/active?deviceId=device-thresholds-0001' });
  assert.equal(active.statusCode, 200, active.body);
  for (const key of keys) assert.equal(active.json().feedback[key], defaults[key], `announcements active 默认 ${key}`);

  // 修改全部四项：公开 client-config 与 announcements active 同步生效（Android 读 feedback.e2eeTempViewTtlSeconds 等）
  let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackE2eeTempViewTtlSeconds: 60, feedbackE2eeTempBackgroundTtlSeconds: 300, feedbackAttachmentMemCacheMB: 48, feedbackImageMemCacheMB: 8 } });
  assert.equal(put.statusCode, 200, put.body);
  const changed = { e2eeTempViewTtlSeconds: 60, e2eeTempBackgroundTtlSeconds: 300, attachmentMemCacheMB: 48, imageMemCacheMB: 8 };
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  for (const key of keys) assert.equal(pubCfg.json().feedback[key], changed[key], `公开修改后 ${key}`);
  active = await app.inject({ method: 'GET', url: '/api/announcements/active?deviceId=device-thresholds-0001' });
  for (const key of keys) assert.equal(active.json().feedback[key], changed[key], `announcements active 修改后 ${key}`);
  cfg = await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth });
  for (const key of keys) assert.equal(cfg.json().feedback[key], changed[key], `admin 修改后 ${key}`);

  // 边界值可保存：view 30-900、background 30-1800、attachment/image 1-512
  for (const payload of [
    { feedbackE2eeTempViewTtlSeconds: 30, feedbackE2eeTempBackgroundTtlSeconds: 30, feedbackAttachmentMemCacheMB: 1, feedbackImageMemCacheMB: 1 },
    { feedbackE2eeTempViewTtlSeconds: 900, feedbackE2eeTempBackgroundTtlSeconds: 1800, feedbackAttachmentMemCacheMB: 512, feedbackImageMemCacheMB: 512 },
  ]) {
    put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload });
    assert.equal(put.statusCode, 200, put.body);
    pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
    for (const [apiKey, value] of Object.entries(payload)) {
      const stripped = apiKey.replace(/^feedback/, '');
      const publicKey = stripped[0].toLowerCase() + stripped.slice(1);
      assert.equal(pubCfg.json().feedback[publicKey], value, `边界 ${apiKey}`);
    }
  }
  // 非法边界 400，且保持上次成功值（900/1800/512/512）
  for (const [payload, pattern] of [
    [{ feedbackE2eeTempViewTtlSeconds: 29 }, /E2EE 解密临时文件外部查看保留秒数/],
    [{ feedbackE2eeTempViewTtlSeconds: 901 }, /E2EE 解密临时文件外部查看保留秒数/],
    [{ feedbackE2eeTempBackgroundTtlSeconds: 29 }, /E2EE 解密临时文件后台保留秒数/],
    [{ feedbackE2eeTempBackgroundTtlSeconds: 1801 }, /E2EE 解密临时文件后台保留秒数/],
    [{ feedbackAttachmentMemCacheMB: 0 }, /解密附件内存缓存上限/],
    [{ feedbackAttachmentMemCacheMB: 513 }, /解密附件内存缓存上限/],
    [{ feedbackImageMemCacheMB: 0 }, /解密图片位图缓存上限/],
    [{ feedbackImageMemCacheMB: 513 }, /解密图片位图缓存上限/],
  ]) {
    put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload });
    assert.equal(put.statusCode, 400, put.body);
    assert.match(put.json().error.message, pattern);
  }
  pubCfg = await app.inject({ method: 'GET', url: '/api/client-config' });
  assert.equal(pubCfg.json().feedback.e2eeTempViewTtlSeconds, 900);
  assert.equal(pubCfg.json().feedback.e2eeTempBackgroundTtlSeconds, 1800);
  assert.equal(pubCfg.json().feedback.attachmentMemCacheMB, 512);
  assert.equal(pubCfg.json().feedback.imageMemCacheMB, 512);
  // 恢复契约默认值，避免影响同文件后续用例
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackE2eeTempViewTtlSeconds: 120, feedbackE2eeTempBackgroundTtlSeconds: 180, feedbackAttachmentMemCacheMB: 24, feedbackImageMemCacheMB: 12 } });
  assert.equal(put.statusCode, 200, put.body);
});

test('WS 用户自行关闭：设备与管理员连接均收到 thread.closed（closeReason=user, closedBy=null），管理员重开恢复 open', async (t) => {
  const { app, auth } = await createApp(t);
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const wsBase = `ws://127.0.0.1:${new URL(address).port}/ws/feedback`;
  const dev = 'device-life-ws-userclose-0001';
  const thread = await createThread(app, dev, 'WS 用户关闭广播测试');
  const userTicket = await app.inject({ method: 'POST', url: '/api/feedback/ws-ticket', payload: { deviceId: dev } });
  const adminTicket = await app.inject({ method: 'POST', url: '/api/admin/feedback/ws-ticket', headers: auth });
  const userSocket = await connectWs(`${wsBase}?ticket=${encodeURIComponent(userTicket.json().ticket)}`);
  const adminSocket = await connectWs(`${wsBase}?ticket=${encodeURIComponent(adminTicket.json().ticket)}`);
  try {
    await userSocket.wait((m) => m.type === 'connected' && m.role === 'user');
    await adminSocket.wait((m) => m.type === 'connected' && m.role === 'admin');
    let res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/close`, payload: { deviceId: dev } });
    assert.equal(res.statusCode, 200, res.body);
    const closedAt = res.json().thread.closedAt;
    for (const sock of [userSocket, adminSocket]) {
      const event = await sock.wait((m) => m.type === 'thread.closed' && m.threadId === thread.id);
      assert.equal(event.status, 'closed'); assert.equal(event.closeReason, 'user'); assert.equal(event.closedBy, null); assert.equal(event.closedAt, closedAt);
      assert.ok(Number.isFinite(Date.parse(event.at)));
      assert.equal(event.thread.id, thread.id); assert.equal(event.thread.status, 'closed'); assert.equal(event.thread.closeReason, 'user'); assert.equal(event.thread.closedBy, null);
    }
    // 幂等重复关闭不应重复广播：再调用 changed=false，短等后应没有第二个 thread.closed
    res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/close`, payload: { deviceId: dev } });
    assert.equal(res.json().changed, false);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(userSocket.messages.filter((m) => m.type === 'thread.closed' && m.threadId === thread.id).length, 1);
    assert.equal(adminSocket.messages.filter((m) => m.type === 'thread.closed' && m.threadId === thread.id).length, 1);
    // 管理员重开 → thread.reopened（恢复 open）
    res = await reopenThread(app, auth, thread.id);
    assert.equal(res.statusCode, 200, res.body);
    for (const sock of [userSocket, adminSocket]) {
      const event = await sock.wait((m) => m.type === 'thread.reopened' && m.threadId === thread.id);
      assert.equal(event.status, 'open'); assert.equal(event.closedAt, null); assert.equal(event.closedBy, null); assert.equal(event.closeReason, null);
      assert.equal(event.thread.status, 'open');
    }
  } finally { userSocket.close(); adminSocket.close(); }
});

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages = [];
    const waiters = [];
    const flush = () => {
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        const waiter = waiters[i];
        const found = messages.find(waiter.predicate);
        if (found) { waiters.splice(i, 1); clearTimeout(waiter.timer); waiter.resolve(found); }
      }
    };
    socket.addEventListener('message', (event) => { try { messages.push(JSON.parse(String(event.data))); flush(); } catch {} });
    socket.addEventListener('open', () => resolve({
      socket, messages,
      wait(predicate, timeout = 4000) {
        const found = messages.find(predicate);
        if (found) return Promise.resolve(found);
        return new Promise((resolveWait, rejectWait) => {
          const waiter = { predicate, resolve: resolveWait, timer: setTimeout(() => { const index = waiters.indexOf(waiter); if (index >= 0) waiters.splice(index, 1); rejectWait(new Error(`WS wait timeout; got ${JSON.stringify(messages.map((m) => m.type))}`)); }, timeout) };
          waiters.push(waiter);
        });
      },
      close() { try { socket.close(); } catch {} },
    }));
    socket.addEventListener('error', () => reject(new Error('WS connection error')));
  });
}

test('WS 广播：人工 close/reopen 与自动结束均向该设备用户与所有管理员发送 thread.closed / thread.reopened', async (t) => {
  const { app, auth } = await createApp(t);
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const wsBase = `ws://127.0.0.1:${new URL(address).port}/ws/feedback`;
  const dev = 'device-life-ws-0001';
  const thread = await createThread(app, dev, 'WS 广播测试');
  const userTicket = await app.inject({ method: 'POST', url: '/api/feedback/ws-ticket', payload: { deviceId: dev } });
  assert.equal(userTicket.statusCode, 201, userTicket.body);
  const adminTicket = await app.inject({ method: 'POST', url: '/api/admin/feedback/ws-ticket', headers: auth });
  assert.equal(adminTicket.statusCode, 201, adminTicket.body);
  const userSocket = await connectWs(`${wsBase}?ticket=${encodeURIComponent(userTicket.json().ticket)}`);
  const adminSocket = await connectWs(`${wsBase}?ticket=${encodeURIComponent(adminTicket.json().ticket)}`);
  try {
    await userSocket.wait((m) => m.type === 'connected' && m.role === 'user');
    await adminSocket.wait((m) => m.type === 'connected' && m.role === 'admin');

    // 人工结束
    let res = await closeThread(app, auth, thread.id);
    assert.equal(res.statusCode, 200, res.body);
    const closedBy = res.json().thread.closedBy;
    for (const sock of [userSocket, adminSocket]) {
      const event = await sock.wait((m) => m.type === 'thread.closed' && m.threadId === thread.id);
      assert.equal(event.status, 'closed'); assert.equal(event.closeReason, 'manual'); assert.equal(event.closedBy, closedBy);
      assert.ok(Number.isFinite(Date.parse(event.closedAt))); assert.ok(Number.isFinite(Date.parse(event.at)));
      assert.equal(event.thread.id, thread.id); assert.equal(event.thread.status, 'closed'); assert.equal(event.thread.closedBy, closedBy);
    }
    // 人工重开（关闭前为 open，恢复 open）
    res = await reopenThread(app, auth, thread.id);
    assert.equal(res.statusCode, 200, res.body);
    for (const sock of [userSocket, adminSocket]) {
      const event = await sock.wait((m) => m.type === 'thread.reopened' && m.threadId === thread.id);
      assert.equal(event.status, 'open'); assert.equal(event.closedAt, null); assert.equal(event.closedBy, null); assert.equal(event.closeReason, null);
      assert.ok(Number.isFinite(Date.parse(event.at)));
      assert.equal(event.thread.id, thread.id); assert.equal(event.thread.status, 'open');
    }

    // 自动结束广播：最后消息 8 天前的 pending 会话（与当前用户同一 deviceId，便于验证设备侧也收到）
    const now = Date.now();
    const oldIso = new Date(now - 8 * DAY).toISOString();
    const autoId = insertRawThread(app.db, { deviceId: dev, status: 'pending', createdAt: oldIso, updatedAt: new Date(now).toISOString() });
    insertMessage(app.db, autoId, oldIso, { body: '很久以前的消息' });
    let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { feedbackAutoCloseDays: 7 } });
    assert.equal(put.statusCode, 200, put.body);
    const run = await app.inject({ method: 'POST', url: '/api/admin/feedback/cleanup/run', headers: auth, payload: {} });
    assert.equal(run.statusCode, 200, run.body);
    assert.equal(run.json().lastCleanup.autoClosed, 1);
    for (const sock of [userSocket, adminSocket]) {
      const event = await sock.wait((m) => m.type === 'thread.closed' && m.threadId === autoId);
      assert.equal(event.status, 'closed'); assert.equal(event.closedBy, null); assert.equal(event.closeReason, 'auto');
      assert.ok(Number.isFinite(Date.parse(event.closedAt))); assert.equal(event.thread.status, 'closed'); assert.equal(event.thread.closeReason, 'auto');
    }
  } finally {
    userSocket.close(); adminSocket.close();
  }
});
