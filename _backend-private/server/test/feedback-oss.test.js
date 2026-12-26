import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { bearer, login, register } from './helpers.js';
import { cleanupOldFeedback } from '../src/modules/feedback/routes.js';
import { ossObjectKeyRegex, createOssStorage } from '../src/lib/oss.js';

const IMAGE_MAX = 3 * 1024 * 1024;
const PNG_SAMPLE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=', 'base64');

let deviceSeq = 0;
const dev = (label) => `device-oss-${label}-${++deviceSeq}-${randomBytes(2).toString('hex')}`;
const KEY_RX = ossObjectKeyRegex('feedback/');
const EXPECTED_KEY_RX = /^feedback\/[0-9]{6}\/[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|[a-z0-9]{1,10})$/;

function makeFakeOss() {
  const objects = new Map();
  const calls = { head: [], signPut: [], signGet: [], delete: [], getBuffer: [], build: [] };
  const fake = {
    prefix: 'feedback/', objects, calls, failDelete: new Set(),
    buildObjectKey(ext, now = new Date()) {
      const yyyyMM = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const key = `feedback/${yyyyMM}/${randomUUID()}.${ext}`;
      calls.build.push(key);
      return key;
    },
    signPut(key, mime, expires = 600) {
      calls.signPut.push({ key, mime, expires });
      const expiresSeconds = Math.floor(Date.now() / 1000) + expires;
      return { uploadUrl: `https://myvpn-test.oss-cn-hongkong.aliyuncs.com/${key}?OSSAccessKeyId=TEST&Expires=${expiresSeconds}&Signature=FAKE`, headers: { 'Content-Type': mime }, expiresAt: new Date(expiresSeconds * 1000).toISOString() };
    },
    signGet(key, options = {}) {
      calls.signGet.push({ key, options });
      const extra = options && options.disposition === 'attachment' ? '&response-content-disposition=attachment' : '';
      return `https://myvpn-test.oss-cn-hongkong.aliyuncs.com/${key}?OSSAccessKeyId=TEST&Expires=9999999999&Signature=FAKE${extra}`;
    },
    async head(key) {
      calls.head.push(key);
      const item = objects.get(key);
      if (!item) return { exists: false, status: 404, size: 0, contentType: '' };
      return { exists: true, status: 200, size: item.size, contentType: item.contentType };
    },
    async getBuffer(key) {
      calls.getBuffer.push(key);
      const item = objects.get(key);
      if (!item || !item.buffer) throw new Error('not found');
      return Buffer.from(item.buffer);
    },
    async deleteObject(key) {
      calls.delete.push(key);
      if (this.failDelete.has(key)) throw new Error('delete failed');
      this.objects.delete(key);
      return true;
    },
    stage(key, { size, mime, buffer }) {
      objects.set(key, { size: size ?? buffer.length, contentType: mime, buffer: buffer || Buffer.alloc(size || 0, 7) });
    },
  };
  return fake;
}

async function createOssApp(t, { fake = makeFakeOss(), ossConfig = {} } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myvpn-oss-test-'));
  const app = await buildApp({
    databasePath: path.join(directory, 'test.sqlite'),
    ...(fake ? { ossStorage: fake } : {}),
    config: {
      logger: Boolean(process.env.OSS_TEST_LOG), jwtSecret: 'test-secret-with-at-least-32-characters', adminEmail: 'admin@example.com', adminPassword: 'ChangeMe123!',
      rateLimitMax: 100000, loginRateLimitMax: 10000, patchStorageDir: path.join(directory, 'patches'), ...ossConfig,
    },
  });
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const admin = await login(app);
  return { app, directory, fake, admin, auth: bearer(admin) };
}

async function categoryId(app) {
  const response = await app.inject({ method: 'GET', url: '/api/feedback/types' });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().items[0].id;
}

async function createPlainThread(app, deviceId, permissions = null) {
  const created = await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId, categoryId: await categoryId(app), description: 'OSS 测试会话', platform: 'android', appVersion: '1.0.44', deviceModel: 'OSS Test Phone' } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().thread.id;
  if (permissions) await setPermissions(app, id, permissions);
  return id;
}

async function setPermissions(app, threadId, overrides = {}) {
  const admin = await login(app);
  const payload = { allowImage: true, allowFile: true, allowVideo: true, fileMaxMB: 5, videoMaxMB: 30, ...overrides };
  const response = await app.inject({ method: 'PATCH', url: `/api/admin/feedback/threads/${threadId}/permissions`, headers: bearer(admin), payload });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().thread;
}

function insertE2eeThread(app, deviceId) {
  const now = new Date().toISOString();
  const result = app.db.prepare(`INSERT INTO feedback_threads (device_id, platform, app_version, device_model, ip, node_name, last_error, category_id, category_name, description, contact, encryption_mode, status, created_at, updated_at)
    VALUES (?, 'android', '1.0.44', 'OSS E2EE Phone', '', '', '', 1, '连接失败', '', '', 'e2ee', 'open', ?, ?)`).run(deviceId, now, now);
  return Number(result.lastInsertRowid);
}

function addUpload(app, overrides = {}) {
  const row = { objectKey: `feedback/202612/${randomUUID()}.jpg`, deviceId: dev('upload'), purpose: 'message', kind: 'image', mime: 'image/jpeg', size: 1000, expiresAt: new Date(Date.now() + 600000).toISOString(), usedAt: null, ...overrides };
  app.db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(row.objectKey, row.deviceId, row.purpose, row.kind, row.mime, row.size, row.expiresAt, row.usedAt);
  return row;
}

const presign = (app, payload) => app.inject({ method: 'POST', url: '/api/feedback/attachments/presign', payload });
async function presignOk(app, payload) {
  const response = await presign(app, payload);
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}
function expectError(response, status, pattern) {
  assert.equal(response.statusCode, status, response.body);
  if (pattern) assert.match(response.json().error.message, pattern);
}

// ---------- MVFB v1 / AES-256-GCM helpers（用于模拟客户端与管理员） ----------
function buildBundle(name, mime, type, payload) {
  const header = Buffer.from(JSON.stringify({ name, mime, type, size: payload.length }), 'utf8');
  const bundle = Buffer.alloc(9 + header.length + payload.length);
  bundle.write('MVFB', 0, 4, 'ascii'); bundle[4] = 1; bundle.writeUInt32BE(header.length, 5); header.copy(bundle, 9); payload.copy(bundle, 9 + header.length);
  return bundle;
}
function parseBundle(bundle) {
  assert.equal(bundle.subarray(0, 4).toString('ascii'), 'MVFB');
  assert.equal(bundle[4], 1);
  const headerLen = bundle.readUInt32BE(5);
  const header = JSON.parse(bundle.subarray(9, 9 + headerLen).toString('utf8'));
  const payload = bundle.subarray(9 + headerLen);
  assert.equal(header.size, payload.length);
  return { header, payload };
}
function encryptGcm(key, plain) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), nonce: nonce.toString('base64') };
}
function decryptGcm(key, ciphertext, nonceBase64) {
  const all = Buffer.from(ciphertext);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonceBase64, 'base64'));
  decipher.setAuthTag(all.subarray(all.length - 16));
  return Buffer.concat([decipher.update(all.subarray(0, all.length - 16)), decipher.final()]);
}

// =====================================================================
// 1) 真实 ali-oss 签名器（不联网）：URL 结构 / 仅 https / CSP / 配置
// =====================================================================
test('OSS 真实签名器：presign 返回 https PUT URL、短时过期、不泄露 SK；CSP 放行私有 Bucket 与 blob', async (t) => {
  const config = { ossAccessKeyId: 'test-ak-id', ossAccessKeySecret: 'test-secret-should-never-appear', ossBucket: 'myvpn-test-bucket', ossRegion: 'oss-cn-hongkong', ossEndpoint: 'oss-cn-hongkong.aliyuncs.com', ossPrefix: 'feedback/' };
  const { app } = await createOssApp(t, { fake: null, ossConfig: config });
  const deviceId = dev('real-signer');
  const before = Math.floor(Date.now() / 1000);
  const body = await presignOk(app, { deviceId, purpose: 'thread', kind: 'image', filename: 'Photo.JPG', mime: 'image/jpeg', size: 123456 });
  const after = Math.floor(Date.now() / 1000);
  assert.match(body.objectKey, EXPECTED_KEY_RX);
  assert.match(body.objectKey, /^feedback\/\d{6}\/[a-f0-9-]{36}\.jpg$/);
  assert.equal(body.method, 'PUT');
  assert.deepEqual(body.headers, { 'Content-Type': 'image/jpeg' });
  const url = new URL(body.uploadUrl);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.host, 'myvpn-test-bucket.oss-cn-hongkong.aliyuncs.com');
  assert.equal(url.pathname, `/${body.objectKey}`);
  assert.equal(url.searchParams.get('OSSAccessKeyId'), 'test-ak-id');
  const expires = Number(url.searchParams.get('Expires'));
  assert.ok(Number.isInteger(expires) && expires >= before + 598 && expires <= after + 603, 'PUT URL 有效期应为 10 分钟（允许 1–2 秒时钟边界）');
  assert.ok(url.searchParams.get('Signature') && url.searchParams.get('Signature').length > 10);
  assert.equal(new Date(body.expiresAt).getTime(), expires * 1000);
  assert.equal(JSON.stringify(body).includes(config.ossAccessKeySecret), false, '响应绝不能包含 SK');
  // 持久化的签发记录与返回一致
  const row = app.db.prepare('SELECT * FROM feedback_uploads WHERE object_key = ?').get(body.objectKey);
  assert.equal(row.device_id, deviceId);
  assert.equal(row.purpose, 'thread');
  assert.equal(row.kind, 'image');
  assert.equal(row.mime, 'image/jpeg');
  assert.equal(Number(row.size), 123456);
  assert.equal(row.expires_at, body.expiresAt);
  assert.equal(row.used_at, null);

  // 真实签名 GET：image 无强制下载；file 带 response-content-disposition=attachment；有效期 1 小时
  const imageKey = `feedback/202612/${randomUUID()}.webp`;
  const fileKey = `feedback/202612/${randomUUID()}.pdf`;
  const now = new Date().toISOString();
  const threadId = Number(app.db.prepare("INSERT INTO feedback_threads (device_id, category_name, description, created_at, updated_at) VALUES (?, '其他', '', ?, ?)").run(deviceId, now, now).lastInsertRowid);
  app.db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at) VALUES (?, 'user', '', ?, 'a.webp', 100, 'image', ?)").run(threadId, imageKey, now);
  app.db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at) VALUES (?, 'user', '', ?, 'b.pdf', 100, 'file', ?)").run(threadId, fileKey, now);
  const admin = await login(app);
  const detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${threadId}`, headers: bearer(admin) });
  assert.equal(detail.statusCode, 200, detail.body);
  const [imageMsg, fileMsg] = detail.json().messages;
  const imageUrl = new URL(imageMsg.attachmentUrl);
  assert.equal(imageUrl.protocol, 'https:'); assert.equal(imageUrl.pathname, `/${imageKey}`);
  assert.equal(imageUrl.searchParams.get('OSSAccessKeyId'), 'test-ak-id');
  const imageExpires = Number(imageUrl.searchParams.get('Expires'));
  assert.ok(imageExpires >= before + 3598 && imageExpires <= after + 3603, 'GET 签名有效期应为 1 小时（允许 1–2 秒时钟边界）');
  assert.equal(imageUrl.searchParams.has('response-content-disposition'), false);
  assert.equal(imageMsg.attachmentEncrypted, false); assert.equal(imageMsg.attachmentNonce, '');
  const fileUrl = new URL(fileMsg.attachmentUrl);
  assert.equal(fileUrl.searchParams.get('response-content-disposition'), 'attachment', 'file 类型签名 GET 必须强制附件下载');
  assert.ok(fileUrl.searchParams.get('Signature'));
  // 给 messageItem 的 URL 生成不应改写/泄露真实附件名到密文场景：明文 file 名字保持
  assert.equal(fileMsg.attachmentName, 'b.pdf');

  // CSP：允许私有 Bucket 源的 img/media（明文附件显示）与 blob:（解密后的加密附件）
  const adminPage = await app.inject({ method: 'GET', url: '/admin/' });
  assert.equal(adminPage.statusCode, 200);
  const csp = String(adminPage.headers['content-security-policy'] || '');
  assert.match(csp, /img-src[^;]*https:\/\/myvpn-test-bucket\.oss-cn-hongkong\.aliyuncs\.com/);
  assert.match(csp, /img-src[^;]*blob:/);
  assert.match(csp, /media-src[^;]*blob:/);
  assert.match(csp, /media-src[^;]*https:\/\/myvpn-test-bucket\.oss-cn-hongkong\.aliyuncs\.com/);
  assert.match(csp, /connect-src[^;]*https:\/\/myvpn-test-bucket\.oss-cn-hongkong\.aliyuncs\.com/, '管理后台直传 PUT 需放行私有 Bucket 源');

  // 直接验证 createOssStorage：HTTPS 强制、signGet attachment 参数
  const storage = createOssStorage({ oss: { accessKeyId: 'ak', accessKeySecret: 'sk', bucket: 'bkt', region: 'oss-cn-hongkong', endpoint: 'http://oss-cn-hongkong.aliyuncs.com', prefix: 'feedback/' } });
  assert.ok(storage.signPut(`feedback/202612/${randomUUID()}.jpg`, 'image/jpeg').uploadUrl.startsWith('https://bkt.oss-cn-hongkong.aliyuncs.com/'), '即使 endpoint 配了 http 也必须签发 https');
  const signedFile = new URL(storage.signGet(`feedback/202612/${randomUUID()}.pdf`, { disposition: 'attachment' }));
  assert.equal(signedFile.searchParams.get('response-content-disposition'), 'attachment');
});

test('未配置 OSS 时 presign 给出可读错误，旧 multipart 上传仍然可用', async (t) => {
  const { app } = await createOssApp(t, { fake: null });
  const deviceId = dev('no-oss');
  expectError(await presign(app, { deviceId, purpose: 'thread', kind: 'image', filename: 'a.jpg', mime: 'image/jpeg', size: 100 }), 400, /对象存储未配置/);
  const admin = await login(app);
  const tid = await createPlainThread(app, deviceId, { allowImage: true, allowFile: false, allowVideo: false });
  const boundary = '----myvpnosslegacy';
  const parts = [];
  for (const [name, value] of Object.entries({ deviceId, body: '旧版 multipart' })) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="legacy.png"\r\nContent-Type: image/png\r\n\r\n`)); parts.push(PNG_SAMPLE); parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  const sent = await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) });
  assert.equal(sent.statusCode, 201, sent.body);
  const message = sent.json().message;
  assert.equal(message.attachmentType, 'image');
  assert.match(message.attachmentUrl, /^\/api\/feedback\/attachments\/[a-f0-9-]+\.png$/);
  assert.equal(message.attachmentEncrypted, false); assert.equal(message.attachmentNonce, '');
  const image = await app.inject({ method: 'GET', url: message.attachmentUrl });
  assert.equal(image.statusCode, 200); assert.deepEqual(image.rawPayload, PNG_SAMPLE);
});

// =====================================================================
// 2) presign 参数/权限/大小/类型 与 限流
// =====================================================================
test('presign：device/purpose/kind/mime/size 校验、线程归属、权限位、明文大小上限、file 拒绝可执行类型', async (t) => {
  const { app, admin, auth } = await createOssApp(t);
  // 基础参数（每个 device 用独立 id，避免误触 10 次/分钟限流）
  expectError(await presign(app, { deviceId: 'bad id', purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: 10 }), 400, /deviceId 无效/);
  expectError(await presign(app, { deviceId: dev('p'), purpose: 'other', kind: 'image', mime: 'image/jpeg', size: 10 }), 400, /purpose 仅支持/);
  expectError(await presign(app, { deviceId: dev('k'), purpose: 'thread', kind: 'audio', mime: 'image/jpeg', size: 10 }), 400, /kind 仅支持/);
  expectError(await presign(app, { deviceId: dev('m'), purpose: 'thread', kind: 'image', mime: 'bad-mime', size: 10 }), 400, /mime 无效/);
  expectError(await presign(app, { deviceId: dev('s1'), purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: 0 }), 400, /附件大小无效/);
  expectError(await presign(app, { deviceId: dev('s2'), purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: 12.5 }), 400, /附件大小无效/);
  expectError(await presign(app, { deviceId: dev('s3'), purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: '100' }), 400, /附件大小无效/);
  expectError(await presign(app, { deviceId: dev('t1'), purpose: 'thread', kind: 'video', mime: 'video/mp4', size: 100 }), 400, /仅支持图片附件/);
  expectError(await presign(app, { deviceId: dev('t2'), purpose: 'thread', kind: 'file', mime: 'application/pdf', filename: 'a.pdf', size: 100 }), 400, /仅支持图片附件/);
  expectError(await presign(app, { deviceId: dev('t3'), purpose: 'thread', kind: 'image', mime: 'image/gif', size: 100 }), 400, /图片仅支持 JPG \/ PNG \/ WebP/);
  expectError(await presign(app, { deviceId: dev('t4'), purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: IMAGE_MAX + 1 }), 400, /图片不能超过 3MB/);

  // 权限位关闭的明文线程
  const deviceA = dev('plainA');
  const threadA = await createPlainThread(app, deviceA); // 默认所有权限关闭
  expectError(await presign(app, { deviceId: deviceA, purpose: 'message', kind: 'image', mime: 'image/jpeg', size: 100 }), 400, /threadId 无效/);
  expectError(await presign(app, { deviceId: deviceA, purpose: 'message', kind: 'image', mime: 'image/jpeg', threadId: 99999, size: 100 }), 400, /反馈会话不存在/);
  expectError(await presign(app, { deviceId: dev('other'), purpose: 'message', kind: 'image', mime: 'image/jpeg', threadId: threadA, size: 100 }), 400, /反馈会话不存在/);
  expectError(await presign(app, { deviceId: deviceA, purpose: 'message', threadId: threadA, kind: 'image', mime: 'image/jpeg', size: 100 }), 400, /尚未开放图片发送权限/);
  expectError(await presign(app, { deviceId: deviceA, purpose: 'message', threadId: threadA, kind: 'video', mime: 'video/mp4', size: 100 }), 400, /尚未开放视频发送权限/);
  expectError(await presign(app, { deviceId: deviceA, purpose: 'message', threadId: threadA, kind: 'file', filename: 'a.pdf', mime: 'application/pdf', size: 100 }), 400, /尚未开放文件发送权限/);

  // 开启全部权限后：明文 presign MIME/扩展名/大小（新 device 组，避免 deviceA 已用 5 次后超过 10 次/分钟）
  const deviceMedia = dev('plainMedia');
  const threadMedia = await createPlainThread(app, deviceMedia, { fileMaxMB: 5, videoMaxMB: 30 });
  for (const [mime, ext] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]) {
    const out = await presignOk(app, { deviceId: deviceMedia, purpose: 'message', threadId: threadMedia, kind: 'image', filename: 'x.bin', mime, size: 1000 });
    assert.match(out.objectKey, new RegExp(`^feedback/\\d{6}/[a-f0-9-]{36}\\.${ext}$`));
    assert.deepEqual(out.headers, { 'Content-Type': mime });
    assert.equal(out.method, 'PUT'); assert.ok(out.uploadUrl.startsWith('https://'));
  }
  for (const [mime, ext] of [['video/mp4', 'mp4'], ['video/quicktime', 'mov'], ['video/webm', 'webm']]) {
    const out = await presignOk(app, { deviceId: deviceMedia, purpose: 'message', threadId: threadMedia, kind: 'video', filename: 'v.bin', mime, size: 2 * 1024 * 1024 });
    assert.match(out.objectKey, new RegExp(`^feedback/\\d{6}/[a-f0-9-]{36}\\.${ext}$`));
  }
  const filePdf = await presignOk(app, { deviceId: deviceMedia, purpose: 'message', threadId: threadMedia, kind: 'file', filename: '../weird/Receipt.PDF', mime: 'application/pdf', size: 2048 });
  assert.match(filePdf.objectKey, /^feedback\/\d{6}\/[a-f0-9-]{36}\.pdf$/);
  assert.deepEqual(filePdf.headers, { 'Content-Type': 'application/pdf' });
  const fileBin = await presignOk(app, { deviceId: deviceMedia, purpose: 'message', threadId: threadMedia, kind: 'file', filename: 'noext', mime: 'application/octet-stream', size: 10 });
  assert.match(fileBin.objectKey, /\.bin$/);
  expectError(await presign(app, { deviceId: deviceMedia, purpose: 'message', threadId: threadMedia, kind: 'file', filename: 'a.pdf', mime: 'application/pdf', size: 5 * 1024 * 1024 + 1 }), 400, /文件不能超过 5MB/);

  // 非法组合：新线程/设备分别建组，避免 limit 干扰
  const deviceB = dev('plainB');
  const threadB = await createPlainThread(app, deviceB, { fileMaxMB: 5, videoMaxMB: 30 });
  expectError(await presign(app, { deviceId: deviceB, purpose: 'message', threadId: threadB, kind: 'file', filename: 'photo.JPG', mime: 'application/octet-stream', size: 10 }), 400, /文件扩展名与文件类型不匹配/);
  expectError(await presign(app, { deviceId: deviceB, purpose: 'message', threadId: threadB, kind: 'file', filename: 'a.txt', mime: 'image/jpeg', size: 10 }), 400, /图片或视频请使用对应的 kind/);
  for (const mime of ['text/html', 'application/javascript', 'text/javascript', 'image/svg+xml', 'application/xhtml+xml', 'application/wasm']) {
    expectError(await presign(app, { deviceId: deviceB, purpose: 'message', threadId: threadB, kind: 'file', filename: 'x.bin', mime, size: 10 }), 400, /不允许上传网页、脚本等可执行文件/);
  }
  expectError(await presign(app, { deviceId: deviceB, purpose: 'message', threadId: threadB, kind: 'file', filename: 'page.html', mime: 'text/plain', size: 10 }), 400, /不允许上传网页、脚本等可执行文件/);
  expectError(await presign(app, { deviceId: deviceB, purpose: 'message', threadId: threadB, kind: 'file', filename: 'run.js', mime: 'application/octet-stream', size: 10 }), 400, /不允许上传网页、脚本等可执行文件/);
  // Office OpenXML 标准 MIME 含 "openxmlformats"（子串 xml）不得被危险类型正则误拒；真正的 XML/HTML/SVG/JS 仍拒绝
  const deviceOffice = dev('office');
  const officeNow = new Date().toISOString();
  const threadOffice = Number(app.db.prepare(`INSERT INTO feedback_threads (device_id, platform, app_version, device_model, category_id, category_name, description, file_permission_image, file_permission_file, file_permission_video, file_max_mb, video_max_mb, status, created_at, updated_at)
    VALUES (?, 'android', '1.0.45', 'Office Test Phone', 1, '连接失败', '', 1, 1, 1, 5, 30, 'open', ?, ?)`).run(deviceOffice, officeNow, officeNow).lastInsertRowid);
  for (const [filename, mime, ext] of [
    ['report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
    ['sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
    ['slides.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ]) {
    const office = await presignOk(app, { deviceId: deviceOffice, purpose: 'message', threadId: threadOffice, kind: 'file', filename, mime, size: 2048 });
    assert.match(office.objectKey, new RegExp(`\\.${ext}$`));
    assert.deepEqual(office.headers, { 'Content-Type': mime });
  }
  for (const mime of ['application/xml', 'text/html', 'application/xhtml+xml', 'image/svg+xml', 'application/javascript']) {
    expectError(await presign(app, { deviceId: deviceOffice, purpose: 'message', threadId: threadOffice, kind: 'file', filename: 'x.bin', mime, size: 10 }), 400, /不允许上传网页、脚本等可执行文件/);
  }
  // 视频/图片大小上限（每个 device 独立，避免限流）
  expectError(await presign(app, { deviceId: dev('lim1'), purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: IMAGE_MAX + 1 }), 400, /图片不能超过 3MB/);
  const deviceC = dev('plainC'); const threadC = await createPlainThread(app, deviceC, { fileMaxMB: 5, videoMaxMB: 30 });
  expectError(await presign(app, { deviceId: deviceC, purpose: 'message', threadId: threadC, kind: 'video', mime: 'video/mp4', size: 30 * 1024 * 1024 + 1 }), 400, /视频不能超过 30MB/);
  // 配置 videoMaxMB=100 时，单次 PUT 硬上限 60MB 截断
  await setPermissions(app, threadC, { fileMaxMB: 50, videoMaxMB: 100 });
  expectError(await presign(app, { deviceId: deviceC, purpose: 'message', threadId: threadC, kind: 'video', mime: 'video/mp4', size: 61 * 1024 * 1024 }), 400, /视频不能超过 60MB/);
  // 明文会话附件不接受 attachmentNonce/attachmentType，且 e2ee 会话权限关闭时拒绝加密申请
  const deviceE = dev('e2ee-off'); const e2eeId = insertE2eeThread(app, deviceE);
  expectError(await presign(app, { deviceId: deviceE, purpose: 'message', threadId: e2eeId, kind: 'image', mime: 'application/octet-stream', filename: 'x.bin', size: 1000 }), 400, /尚未开放图片发送权限/);
});

test('presign：E2EE 会话只接受加密后的不透明密文申请（kind 声明、mime=application/octet-stream、size=密文长度）', async (t) => {
  const { app } = await createOssApp(t);
  const device = dev('e2ee-presign');
  const tid = insertE2eeThread(app, device);
  await setPermissions(app, tid, { fileMaxMB: 5, videoMaxMB: 30 });
  const base = { deviceId: device, purpose: 'message', threadId: tid, filename: 'secret-name.png' };
  // 明文 mime 不被接受
  expectError(await presign(app, { ...base, kind: 'image', mime: 'image/jpeg', size: 1000 }), 400, /端到端加密会话的附件必须先加密后上传，mime 必须为 application\/octet-stream/);
  expectError(await presign(app, { ...base, kind: 'file', mime: 'text/html', size: 1000 }), 400, /mime 必须为 application\/octet-stream/);
  // 三种声明 kind 都接受，objectKey 固定 .bin（不泄露类型/文件名）
  for (const kind of ['image', 'video', 'file']) {
    const out = await presignOk(app, { ...base, kind, mime: 'application/octet-stream', size: 4096 });
    assert.match(out.objectKey, /^feedback\/\d{6}\/[a-f0-9-]{36}\.bin$/);
    assert.deepEqual(out.headers, { 'Content-Type': 'application/octet-stream' });
    const row = app.db.prepare('SELECT * FROM feedback_uploads WHERE object_key = ?').get(out.objectKey);
    assert.equal(row.kind, kind); assert.equal(row.mime, 'application/octet-stream'); assert.equal(row.purpose, 'message'); assert.equal(Number(row.size), 4096);
  }
  // 密文长度也要服从权限上限（密文字节数计入）
  expectError(await presign(app, { ...base, kind: 'image', mime: 'application/octet-stream', size: IMAGE_MAX + 1 }), 400, /图片不能超过 3MB/);
  expectError(await presign(app, { ...base, kind: 'file', mime: 'application/octet-stream', size: 5 * 1024 * 1024 + 1 }), 400, /文件不能超过 5MB/);
  // 权限关闭后立刻拒绝
  await setPermissions(app, tid, { allowVideo: false });
  expectError(await presign(app, { ...base, kind: 'video', mime: 'application/octet-stream', size: 1000 }), 400, /尚未开放视频发送权限/);
});

test('presign 限流：每 device 10 次/分钟，第 11 次 429 RATE_LIMITED；其他 device 不受影响', async (t) => {
  const { app } = await createOssApp(t);
  const device = dev('ratelimit');
  const body = { deviceId: device, purpose: 'thread', kind: 'image', filename: 'a.jpg', mime: 'image/jpeg', size: 500 };
  for (let i = 0; i < 10; i += 1) {
    const ok = await presign(app, body);
    assert.equal(ok.statusCode, 200, `第 ${i + 1} 次应通过: ${ok.body}`);
  }
  const blocked = await presign(app, body);
  assert.equal(blocked.statusCode, 429, blocked.body);
  assert.equal(blocked.json().error.code, 'RATE_LIMITED');
  assert.match(blocked.json().error.message, /过于频繁/);
  const other = await presign(app, { ...body, deviceId: dev('ratelimit-other') });
  assert.equal(other.statusCode, 200, other.body);
  // 第 10 次之后未被消费的申请记录仍存在且均未被使用
  const rows = app.db.prepare('SELECT used_at FROM feedback_uploads WHERE device_id = ?').all(device);
  assert.equal(rows.length, 10);
  assert.ok(rows.every((row) => row.used_at === null));
});

// =====================================================================
// 3) 明文会话：新会话 / 发消息 attachmentKey 的 HEAD 校验与入库
// =====================================================================
test('明文新会话 attachmentKey：presign→PUT(模拟)→提交 → HEAD 校验(存在/大小/类型) → 入库并核销；旧附件与旧路由不坏', async (t) => {
  const { app, fake, admin, auth } = await createOssApp(t);
  const device = dev('plain-new');
  const category = await categoryId(app);
  const out = await presignOk(app, { deviceId: device, purpose: 'thread', kind: 'image', filename: 'shot.jpg', mime: 'image/jpeg', size: PNG_SAMPLE.length });
  const key = out.objectKey;
  const submit = (overrides = {}) => app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId: device, categoryId: category, description: '带 OSS 图片的反馈', platform: 'android', appVersion: '1.0.44', deviceModel: 'OSS Test Phone', attachmentKey: key, ...overrides } });

  // 未上传（HEAD 不存在）→ 拒绝，不建会话
  expectError(await submit(), 400, /尚未上传完成或不存在/);
  let threads = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${device}` });
  assert.equal(threads.json().items.length, 0);
  // 大小与申请不一致
  fake.stage(key, { size: PNG_SAMPLE.length + 1, mime: 'image/jpeg', buffer: Buffer.concat([PNG_SAMPLE, Buffer.from([0])]) });
  expectError(await submit(), 400, /大小与申请不一致/);
  // Content-Type 与申请不一致
  fake.stage(key, { size: PNG_SAMPLE.length, mime: 'image/png', buffer: PNG_SAMPLE });
  expectError(await submit(), 400, /内容类型与申请不一致/);
  // 图片最大 3MB：即使 size 一致也按上限拒绝（伪造一个 3MB+1 的 presign 不可能成功，所以直接改 upload row 模拟配置变化）
  fake.stage(key, { size: PNG_SAMPLE.length, mime: 'image/jpeg', buffer: PNG_SAMPLE });
  app.db.prepare('UPDATE feedback_uploads SET size = ? WHERE object_key = ?').run(IMAGE_MAX + 1, key);
  fake.stage(key, { size: IMAGE_MAX + 1, mime: 'image/jpeg' });
  expectError(await submit(), 400, /图片不能超过 3MB/);
  app.db.prepare('UPDATE feedback_uploads SET size = ? WHERE object_key = ?').run(PNG_SAMPLE.length, key);
  fake.stage(key, { size: PNG_SAMPLE.length, mime: 'image/jpeg', buffer: PNG_SAMPLE });

  // 非法 key 形态直接拒绝
  for (const badKey of ['../etc/passwd', 'feedback/../../x.jpg', `other/202612/${randomUUID()}.jpg`, 'feedback/202612/not-a-uuid.jpg', `feedback/20261/${randomUUID()}.jpg`, `feedback/202612/${randomUUID().toUpperCase()}.jpg`, `feedback/202612/${randomUUID()}.html`, `feedback/202612/${randomUUID()}.jpg/../../x`]) {
    expectError(await submit({ attachmentKey: badKey }), 400, /attachmentKey 格式无效|附件凭证无效/);
  }
  expectError(await submit({ attachmentKey: 123 }), 400, /attachmentKey 格式无效/);
  // 非本 device 申请（已上传的合法 key）→ 拒绝
  const otherDevice = dev('plain-other');
  expectError(await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId: otherDevice, categoryId: category, description: 'x', attachmentKey: key } }), 400, /凭证无效或不属于当前设备/);
  // purpose=thread 的凭证不能用于 message 场景（反之亦然）在消息测试里覆盖
  threads = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${device}` });
  assert.equal(threads.json().items.length, 0, '所有失败提交都不得创建会话');

  // 合法提交
  const created = await submit();
  assert.equal(created.statusCode, 201, created.body);
  const thread = created.json().thread;
  assert.equal(thread.encryptionMode, 'server');
  const used = app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(key);
  assert.ok(used.used_at, '成功提交后上传凭证必须核销 used_at');
  const detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${thread.id}`, headers: auth });
  assert.equal(detail.statusCode, 200, detail.body);
  const message = detail.json().messages[0];
  assert.equal(message.attachmentType, 'image');
  assert.equal(message.attachmentSize, PNG_SAMPLE.length);
  assert.equal(message.attachmentEncrypted, false);
  assert.equal(message.attachmentNonce, '');
  assert.equal(message.attachmentName, 'shot.jpg', '明文新会话 OSS 附件应保留用户原始文件名');
  assert.equal(app.db.prepare('SELECT filename FROM feedback_uploads WHERE object_key = ?').get(key).filename, 'shot.jpg');
  assert.equal(message.attachmentUrl.startsWith('https://myvpn-test.oss-cn-hongkong.aliyuncs.com/feedback/'), true, '明文 OSS 附件返回签名 GET 绝对 URL');
  assert.ok(message.attachmentUrl.includes(key));
  assert.equal(message.body, '带 OSS 图片的反馈');
  const row = app.db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(message.id);
  assert.equal(row.attachment_path, key);
  assert.equal(row.attachment_type, 'image');
  assert.equal(Number(row.attachment_encrypted), 0);
  assert.equal(row.attachment_nonce, '');
  // 未落本地磁盘
  const localFiles = await fs.readdir(path.join(path.dirname(app.databasePath), 'feedback')).catch(() => []);
  assert.deepEqual(localFiles, []);
  // 同一凭证不可复用
  expectError(await submit(), 400, /已使用/);
  // 伪造的白名单形状 key（无签发记录）也不接受
  expectError(await submit({ attachmentKey: `feedback/202612/${randomUUID()}.jpg`, description: '伪造 key' }), 400, /凭证无效或不属于当前设备/);

  // 旧 multipart 新会话（明文）仍正常并写本地附件；本地附件 URL 仍为相对路径
  const legacyDevice = dev('legacy-mp');
  const boundary = '----myvpnlegacynew';
  const parts = [];
  for (const [name, value] of Object.entries({ deviceId: legacyDevice, categoryId: String(category), description: '旧版图片反馈', platform: 'ios', appVersion: '1.0.39' })) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="old.png"\r\nContent-Type: image/png\r\n\r\n`)); parts.push(PNG_SAMPLE); parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  const legacy = await app.inject({ method: 'POST', url: '/api/feedback/threads', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) });
  assert.equal(legacy.statusCode, 201, legacy.body);
  const legacyDetail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${legacy.json().thread.id}`, headers: auth });
  const legacyMessage = legacyDetail.json().messages[0];
  assert.match(legacyMessage.attachmentUrl, /^\/api\/feedback\/attachments\/[a-f0-9-]+\.png$/);
  assert.equal(legacyMessage.attachmentName, 'old.png');
  const legacyImg = await app.inject({ method: 'GET', url: legacyMessage.attachmentUrl });
  assert.equal(legacyImg.statusCode, 200); assert.deepEqual(legacyImg.rawPayload, PNG_SAMPLE);
});

test('明文会话发消息 attachmentKey：权限/大小/类型/HEAD 校验、入库、核销与 multipart 兼容', async (t) => {
  const { app, fake, auth } = await createOssApp(t);
  const device = dev('plain-msg');
  const tid = await createPlainThread(app, device, { allowImage: true, allowFile: true, allowVideo: true, fileMaxMB: 2, videoMaxMB: 10 });
  const stageFromPresign = async (payload, actual = {}) => {
    const out = await presignOk(app, payload);
    fake.stage(out.objectKey, { size: actual.size ?? payload.size, mime: actual.mime ?? payload.mime, buffer: Buffer.alloc(actual.size ?? payload.size, 9) });
    return out.objectKey;
  };
  // 图片 key：用途绑定、非本 device、非法格式、缺记录
  const imageKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'image', mime: 'image/jpeg', size: 1200 });
  const send = (payload) => app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, payload: { deviceId: device, ...payload } });
  expectError(await send({ attachmentKey: imageKey, body: 'x', attachmentNonce: Buffer.alloc(12).toString('base64'), attachmentType: 'image' }), 400, /明文会话的附件为明文直传，不需要/);
  expectError(await send({ attachmentKey: `feedback/202612/${randomUUID()}.jpg`, body: 'x' }), 400, /凭证无效或不属于当前设备/);
  expectError(await send({ attachmentKey: '../../etc/passwd', body: 'x' }), 400, /attachmentKey 格式无效/);
  expectError(await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, payload: { deviceId: dev('intruder'), attachmentKey: imageKey } }), 400, /反馈会话不存在/);
  // purpose=thread 的凭证不能用于 message
  const threadPurposeKey = await stageFromPresign({ deviceId: device, purpose: 'thread', kind: 'image', mime: 'image/jpeg', size: 800 });
  expectError(await send({ attachmentKey: threadPurposeKey, body: 'x' }), 400, /使用场景不匹配/);
  // 大小与申请不一致 / 内容类型不一致 / 超上限
  const mismatchKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'image', mime: 'image/png', size: 700 }, { size: 701 });
  expectError(await send({ attachmentKey: mismatchKey }), 400, /大小与申请不一致/);
  fake.stage(mismatchKey, { size: 700, mime: 'image/jpeg' });
  expectError(await send({ attachmentKey: mismatchKey }), 400, /内容类型与申请不一致/);
  const bigKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'image', mime: 'image/jpeg', size: 1200 });
  app.db.prepare('UPDATE feedback_uploads SET size = ? WHERE object_key = ?').run(IMAGE_MAX + 1, bigKey);
  fake.stage(bigKey, { size: IMAGE_MAX + 1, mime: 'image/jpeg' });
  expectError(await send({ attachmentKey: bigKey }), 400, /图片不能超过 3MB/);
  // 失败提交不得核销任何凭证
  assert.equal(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(imageKey).used_at, null);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(tid).c, 1, '只有建会话时的首条文本消息，失败提交不得新增');

  // 图片成功：纯附件（body 空）
  const imgOk = await send({ attachmentKey: imageKey });
  assert.equal(imgOk.statusCode, 201, imgOk.body);
  const imgMsg = imgOk.json().message;
  assert.equal(imgMsg.body, ''); assert.equal(imgMsg.attachmentType, 'image'); assert.equal(imgMsg.attachmentSize, 1200);
  assert.equal(imgMsg.attachmentEncrypted, false); assert.equal(imgMsg.attachmentNonce, '');
  assert.ok(imgMsg.attachmentUrl.startsWith('https://myvpn-test.oss-cn-hongkong.aliyuncs.com/feedback/'));
  assert.equal(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(imageKey).used_at.length > 0, true);
  expectError(await send({ attachmentKey: imageKey }), 400, /已使用/);

  // 视频成功：带文本说明；attachmentUrl 无强制下载；大小按 videoMaxMB(10MB)
  const videoKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'video', mime: 'video/mp4', size: 9 * 1024 * 1024 });
  const videoOk = await send({ attachmentKey: videoKey, body: '视频说明' });
  assert.equal(videoOk.statusCode, 201, videoOk.body);
  assert.equal(videoOk.json().message.attachmentType, 'video'); assert.equal(videoOk.json().message.body, '视频说明');
  assert.equal(new URL(videoOk.json().message.attachmentUrl).searchParams.has('response-content-disposition'), false);
  // 视频超限（videoMaxMB=10）
  const bigVideoKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'video', mime: 'video/mp4', size: 9 * 1024 * 1024 });
  app.db.prepare('UPDATE feedback_uploads SET size = ? WHERE object_key = ?').run(10 * 1024 * 1024 + 1, bigVideoKey);
  fake.stage(bigVideoKey, { size: 10 * 1024 * 1024 + 1, mime: 'video/mp4' });
  expectError(await send({ attachmentKey: bigVideoKey }), 400, /视频不能超过 10MB/);

  // 文件成功：application/pdf 明文件 → 签名 GET 带 response-content-disposition=attachment
  const fileKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'file', filename: 'report.pdf', mime: 'application/pdf', size: 2048 });
  const fileOk = await send({ attachmentKey: fileKey });
  assert.equal(fileOk.statusCode, 201, fileOk.body);
  const fileMsg = fileOk.json().message;
  assert.equal(fileMsg.attachmentType, 'file'); assert.equal(fileMsg.attachmentName, 'report.pdf', '明文消息 OSS 附件应保留用户原始文件名');
  assert.equal(new URL(fileMsg.attachmentUrl).searchParams.get('response-content-disposition'), 'attachment');
  // 文件超限（fileMaxMB=2）
  const bigFileKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'file', filename: 'big.zip', mime: 'application/zip', size: 1024 });
  app.db.prepare('UPDATE feedback_uploads SET size = ? WHERE object_key = ?').run(2 * 1024 * 1024 + 1, bigFileKey);
  fake.stage(bigFileKey, { size: 2 * 1024 * 1024 + 1, mime: 'application/zip' });
  expectError(await send({ attachmentKey: bigFileKey }), 400, /文件不能超过 2MB/);

  // 权限收回后提交被拒（即使已有签发凭证）
  const lateKey = await stageFromPresign({ deviceId: device, purpose: 'message', threadId: tid, kind: 'image', mime: 'image/png', size: 500 });
  await setPermissions(app, tid, { allowImage: false, allowFile: true, allowVideo: true, fileMaxMB: 2, videoMaxMB: 10 });
  expectError(await send({ attachmentKey: lateKey }), 400, /尚未开放图片发送权限/);

  // 旧 multipart 仍可用（同会话、视频权限开、文本权限不受影响）
  const boundary = '----myvpnlegacymsg';
  const parts = [];
  for (const [name, value] of Object.entries({ deviceId: device, body: '旧版 multipart 消息' })) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="legacy.png"\r\nContent-Type: image/png\r\n\r\n`)); parts.push(PNG_SAMPLE); parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  await setPermissions(app, tid, { allowImage: true, allowFile: true, allowVideo: true, fileMaxMB: 2, videoMaxMB: 10 });
  const legacy = await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) });
  assert.equal(legacy.statusCode, 201, legacy.body);
  assert.match(legacy.json().message.attachmentUrl, /^\/api\/feedback\/attachments\/[a-f0-9-]+\.png$/);

  // 用户侧详情/列表：绝对 URL 与 imageCount/attachmentCount 统计
  const userDetail = await app.inject({ method: 'GET', url: `/api/feedback/threads/${tid}?deviceId=${device}` });
  assert.equal(userDetail.statusCode, 200, userDetail.body);
  const msgs = userDetail.json().messages;
  assert.equal(msgs.length, 5); // 建会话首条文本 + OSS 图片 + OSS 视频 + OSS 文件 + 旧 multipart 图片
  const list = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${device}` });
  const item = list.json().items[0];
  assert.equal(item.imageCount, 2, '1 条 OSS 图片 + 1 条旧 multipart 图片');
  assert.equal(item.attachmentCount, 4, 'OSS 图片/视频/文件 + 旧 multipart 图片');
  assert.ok(!JSON.stringify(userDetail.json()).includes('test-secret'));
  assert.equal(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(lateKey).used_at, null, '未成功提交的凭证不得核销');
  assert.equal(JSON.stringify(userDetail.json()).includes('QkFTRTY0'), false);
});

test('明文 OSS 附件保留原始文件名（含 Office OpenXML docx/xlsx/pptx）：presign filename 持久化 → attachmentName 原文件名；路径/控制字符清洗；E2EE 不落明文 filename', async (t) => {
  const { app, fake } = await createOssApp(t);
  const device = dev('orig-name');
  const tid = await createPlainThread(app, device, { allowImage: true, allowFile: true, allowVideo: true, fileMaxMB: 10, videoMaxMB: 30 });
  const cases = [
    { filename: '..\\folder\\年度 报告 (final).docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx', expected: '年度 报告 (final).docx' },
    { filename: 'C:\\Users\\demo\\预算表.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx', expected: '预算表.xlsx' },
    { filename: '..\\..\\演示 文稿.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx', expected: '演示 文稿.pptx' },
    { filename: '..\\..\\evil\r\nname\u0000.pdf', mime: 'application/pdf', ext: 'pdf', expected: 'evilname.pdf' },
  ];
  for (const item of cases) {
    const out = await presignOk(app, { deviceId: device, purpose: 'message', threadId: tid, kind: 'file', filename: item.filename, mime: item.mime, size: 2048 });
    assert.match(out.objectKey, new RegExp(`\\.${item.ext}$`), 'objectKey 仍只用随机 UUID + 白名单扩展名');
    assert.equal(app.db.prepare('SELECT filename FROM feedback_uploads WHERE object_key = ?').get(out.objectKey).filename, item.expected, 'presign 记录清洗后的安全原文件名');
    fake.stage(out.objectKey, { size: 2048, mime: item.mime });
    const res = await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, payload: { deviceId: device, attachmentKey: out.objectKey } });
    assert.equal(res.statusCode, 201, res.body);
    const msg = res.json().message;
    assert.equal(msg.attachmentType, 'file');
    assert.equal(msg.attachmentName, item.expected, '明文消息 attachmentName 应为用户原始文件名（非随机 objectKey basename）');
    assert.equal(new URL(msg.attachmentUrl).searchParams.get('response-content-disposition'), 'attachment');
    assert.equal(app.db.prepare('SELECT attachment_name FROM feedback_messages WHERE id = ?').get(msg.id).attachment_name, item.expected);
  }
  // 兼容历史记录：filename 为空时回退 objectKey basename（旧行为）
  const legacyKey = `feedback/202612/${randomUUID()}.pdf`;
  fake.stage(legacyKey, { size: 100, mime: 'application/pdf', buffer: Buffer.alloc(100) });
  app.db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(legacyKey, device, 'message', 'file', 'application/pdf', 100, new Date(Date.now() + 600000).toISOString());
  const legacyRes = await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, payload: { deviceId: device, attachmentKey: legacyKey } });
  assert.equal(legacyRes.statusCode, 201, legacyRes.body);
  assert.equal(legacyRes.json().message.attachmentName, path.basename(legacyKey));

  // E2EE presign 不持久化明文 filename（真实文件名只应在 MVFB 加密头里）
  const e2eeDevice = dev('orig-name-e2ee');
  const e2eeTid = insertE2eeThread(app, e2eeDevice);
  await setPermissions(app, e2eeTid, { fileMaxMB: 10, videoMaxMB: 30 });
  const e2eePresign = await presignOk(app, { deviceId: e2eeDevice, purpose: 'message', threadId: e2eeTid, kind: 'file', filename: '机密合同.docx', mime: 'application/octet-stream', size: 100 });
  assert.match(e2eePresign.objectKey, /\.bin$/);
  assert.equal(app.db.prepare('SELECT filename FROM feedback_uploads WHERE object_key = ?').get(e2eePresign.objectKey).filename, '', 'E2EE 附件的明文 filename 不得落库');
});

// =====================================================================
// 4) v2 E2EE 加密附件：加密上传 → 管理员解密 → 加密回复（含附件）
// =====================================================================
test('E2EE 加密附件全链路：用户加密直传→管理员读密文解密 MVFB→管理员带附件加密回复→用户解密', async (t) => {
  const { app, fake, auth } = await createOssApp(t);
  const deviceId = dev('e2ee-flow');
  const tid = insertE2eeThread(app, deviceId);
  await setPermissions(app, tid, { fileMaxMB: 5, videoMaxMB: 30 });
  const threadKey = randomBytes(32);

  // --- 用户：原始 bytes → MVFB 封装（文件名/MIME 隐私）→ AES-256-GCM → presign → PUT 密文 ---
  const fileName = '机密截图 2026.png';
  const plainMime = 'image/png';
  const payload = Buffer.concat([PNG_SAMPLE, randomBytes(4096)]);
  const bundle = buildBundle(fileName, plainMime, 'image', payload);
  const enc = encryptGcm(threadKey, bundle);
  const ciphertextLength = enc.ciphertext.length;
  assert.equal(ciphertextLength, 9 + Buffer.byteLength(JSON.stringify({ name: fileName, mime: plainMime, type: 'image', size: payload.length }), 'utf8') + payload.length + 16);
  const pre = await presignOk(app, { deviceId, purpose: 'message', threadId: tid, kind: 'image', filename: fileName, mime: 'application/octet-stream', size: ciphertextLength });
  assert.match(pre.objectKey, /^feedback\/\d{6}\/[a-f0-9-]{36}\.bin$/);
  assert.deepEqual(pre.headers, { 'Content-Type': 'application/octet-stream' });
  fake.stage(pre.objectKey, { size: ciphertextLength, mime: 'application/octet-stream', buffer: enc.ciphertext });
  const sent = await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, payload: { deviceId, attachmentKey: pre.objectKey, attachmentNonce: enc.nonce, attachmentType: 'image' } });
  assert.equal(sent.statusCode, 201, sent.body);
  const userMsg = sent.json().message;
  assert.equal(userMsg.sender, 'user');
  assert.equal(userMsg.body, ''); assert.equal(userMsg.ciphertext, ''); assert.equal(userMsg.nonce, '');
  assert.equal(userMsg.encryptionMode, 'e2ee');
  assert.equal(userMsg.attachmentEncrypted, true);
  assert.equal(userMsg.attachmentNonce, enc.nonce);
  assert.equal(userMsg.attachmentType, 'image');
  assert.equal(userMsg.attachmentName, '', '加密附件的真实文件名不能在明文字段里泄露');
  assert.equal(userMsg.attachmentSize, ciphertextLength, 'attachmentSize 为密文字节数');
  assert.ok(userMsg.attachmentUrl.startsWith('https://myvpn-test.oss-cn-hongkong.aliyuncs.com/feedback/'));
  assert.ok(userMsg.attachmentUrl.includes(pre.objectKey));
  assert.equal(userMsg.attachmentUrl.endsWith('.bin') || userMsg.attachmentUrl.includes('.bin?'), true);
  const dbRow = app.db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(userMsg.id);
  assert.equal(Number(dbRow.attachment_encrypted), 1);
  assert.equal(dbRow.attachment_nonce, enc.nonce);
  assert.equal(dbRow.attachment_path, pre.objectKey);
  assert.equal(dbRow.attachment_name, '');
  assert.equal(dbRow.attachment_type, 'image');
  assert.equal(Number(dbRow.attachment_size), ciphertextLength);
  assert.ok(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(pre.objectKey).used_at, '提交成功后核销上传凭证');
  // 同一凭证不能被重复提交
  expectError(await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, payload: { deviceId, attachmentKey: pre.objectKey, attachmentNonce: enc.nonce, attachmentType: 'image' } }), 400, /已使用/);

  // --- 管理员：详情字段 + 同源接口读取密文（非签名 URL；无 AK/SK）→ AES-GCM 解密 → MVFB 还原文件名/MIME/原始字节 ---
  const detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${tid}`, headers: auth });
  assert.equal(detail.statusCode, 200, detail.body);
  const adminMsg = detail.json().messages.find((m) => m.id === userMsg.id);
  assert.equal(adminMsg.attachmentEncrypted, true);
  assert.equal(adminMsg.attachmentNonce, enc.nonce);
  assert.equal(adminMsg.attachmentType, 'image');
  assert.equal(adminMsg.attachmentName, '');
  assert.equal(adminMsg.attachmentSize, ciphertextLength);
  assert.ok(adminMsg.attachmentUrl.startsWith('https://'));
  assert.equal(JSON.stringify(detail.json()).includes(fileName), false, '加密附件的原始文件名不得出现在接口响应中');
  assert.equal(JSON.stringify(detail.json()).includes('test-secret'), false);
  expectError(await app.inject({ method: 'GET', url: `/api/admin/feedback/attachments/object?key=${encodeURIComponent(pre.objectKey)}` }), 401);
  const proxy = await app.inject({ method: 'GET', url: `/api/admin/feedback/attachments/object?key=${encodeURIComponent(pre.objectKey)}`, headers: auth });
  assert.equal(proxy.statusCode, 200, proxy.body);
  assert.match(String(proxy.headers['content-type']), /^application\/octet-stream/);
  assert.equal(proxy.headers['cache-control'], 'no-store');
  assert.deepEqual(proxy.rawPayload, enc.ciphertext, '管理员接口返回的是 OSS 密文字节');
  const decryptedBundle = decryptGcm(threadKey, proxy.rawPayload, adminMsg.attachmentNonce);
  const parsed = parseBundle(decryptedBundle);
  assert.equal(parsed.header.name, fileName);
  assert.equal(parsed.header.mime, plainMime);
  assert.equal(parsed.header.type, 'image');
  assert.deepEqual(parsed.payload, payload, '解密后的原始字节必须与加密前完全一致');
  // 管理员接口只允许读取被消息引用且加密标记为 1 的对象
  const unreferenced = `feedback/202612/${randomUUID()}.bin`;
  expectError(await app.inject({ method: 'GET', url: `/api/admin/feedback/attachments/object?key=${encodeURIComponent(unreferenced)}`, headers: auth }), 400, /附件不存在/);
  expectError(await app.inject({ method: 'GET', url: '/api/admin/feedback/attachments/object?key=../etc/passwd', headers: auth }), 400, /附件 key 无效/);
  // 普通用户不能调用管理员密文读取接口
  await register(app, 'oss-plain-user@example.com', 'Password123!');
  const plainUser = await login(app, 'oss-plain-user@example.com', 'Password123!');
  expectError(await app.inject({ method: 'GET', url: `/api/admin/feedback/attachments/object?key=${encodeURIComponent(pre.objectKey)}`, headers: bearer(plainUser) }), 403);

  // --- 管理员加密回复：文本 + 图片附件（同一线程密钥，各自独立 nonce）---
  const replyName = '管理员回复截图.webp';
  const replyMime = 'image/webp';
  const replyPayload = randomBytes(2048);
  const replyBundle = buildBundle(replyName, replyMime, 'image', replyPayload);
  const replyEnc = encryptGcm(threadKey, replyBundle);
  const replyText = '管理员加密回复：已看到截图，正在处理。';
  const replyTextEnc = encryptGcm(threadKey, Buffer.from(replyText, 'utf8'));
  assert.notEqual(replyEnc.nonce, replyTextEnc.nonce);
  // 管理员用公开 presign（deviceId 填会话所属设备），和用户端完全相同的加密上传流程
  const preReply = await presignOk(app, { deviceId, purpose: 'message', threadId: tid, kind: 'image', filename: replyName, mime: 'application/octet-stream', size: replyEnc.ciphertext.length });
  fake.stage(preReply.objectKey, { size: replyEnc.ciphertext.length, mime: 'application/octet-stream', buffer: replyEnc.ciphertext });
  // 管理员回复同样要求权限位（本会话已开启图片权限）；明文 body 会被拒绝
  expectError(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { body: '明文回复', attachmentKey: preReply.objectKey, attachmentNonce: replyEnc.nonce, attachmentType: 'image' } }), 400, /不接受明文回复|不接受明文/);
  expectError(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { attachmentKey: preReply.objectKey, attachmentType: 'image' } }), 400, /加密附件 nonce/);
  const replied = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { ciphertext: replyTextEnc.ciphertext.toString('base64'), nonce: replyTextEnc.nonce, attachmentKey: preReply.objectKey, attachmentNonce: replyEnc.nonce, attachmentType: 'image' } });
  assert.equal(replied.statusCode, 201, replied.body);
  const adminReply = replied.json().message;
  assert.equal(adminReply.sender, 'admin');
  assert.equal(adminReply.body, '');
  assert.equal(adminReply.encryptionMode, 'e2ee');
  assert.equal(adminReply.ciphertext, replyTextEnc.ciphertext.toString('base64'));
  assert.equal(adminReply.nonce, replyTextEnc.nonce);
  assert.equal(adminReply.attachmentEncrypted, true);
  assert.equal(adminReply.attachmentNonce, replyEnc.nonce);
  assert.equal(adminReply.attachmentType, 'image');
  assert.equal(adminReply.attachmentName, '');
  assert.equal(adminReply.attachmentSize, replyEnc.ciphertext.length);
  assert.ok(adminReply.attachmentUrl.startsWith('https://myvpn-test.oss-cn-hongkong.aliyuncs.com/feedback/'));
  assert.equal(JSON.stringify(replied.json()).includes(replyText), false, '管理员回复响应不包含明文文本');
  assert.equal(JSON.stringify(replied.json()).includes(replyName), false, '管理员回复响应不包含明文文件名');
  assert.ok(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(preReply.objectKey).used_at);
  // 管理员自己也能读到刚发的密文并解密展示
  const proxyReply = await app.inject({ method: 'GET', url: `/api/admin/feedback/attachments/object?key=${encodeURIComponent(preReply.objectKey)}`, headers: auth });
  assert.equal(proxyReply.statusCode, 200, proxyReply.body);
  assert.equal(decryptGcm(threadKey, Buffer.from(adminReply.ciphertext, 'base64'), adminReply.nonce).toString('utf8'), replyText);
  const parsedReply = parseBundle(decryptGcm(threadKey, proxyReply.rawPayload, adminReply.attachmentNonce));
  assert.equal(parsedReply.header.name, replyName); assert.equal(parsedReply.header.mime, replyMime); assert.deepEqual(parsedReply.payload, replyPayload);

  // --- 管理员加密回复：纯附件（无文本 ciphertext/nonce），file 类型（PDF）---
  const pdfName = '诊断报告.pdf'; const pdfPayload = randomBytes(777);
  const pdfBundle = buildBundle(pdfName, 'application/pdf', 'file', pdfPayload);
  const pdfEnc = encryptGcm(threadKey, pdfBundle);
  const prePdf = await presignOk(app, { deviceId, purpose: 'message', threadId: tid, kind: 'file', filename: pdfName, mime: 'application/octet-stream', size: pdfEnc.ciphertext.length });
  fake.stage(prePdf.objectKey, { size: pdfEnc.ciphertext.length, mime: 'application/octet-stream', buffer: pdfEnc.ciphertext });
  const pdfReply = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { attachmentKey: prePdf.objectKey, attachmentNonce: pdfEnc.nonce, attachmentType: 'file' } });
  assert.equal(pdfReply.statusCode, 201, pdfReply.body);
  const pdfMsg = pdfReply.json().message;
  assert.equal(pdfMsg.body, ''); assert.equal(pdfMsg.ciphertext, ''); assert.equal(pdfMsg.nonce, '');
  assert.equal(pdfMsg.encryptionMode, 'e2ee');
  assert.equal(pdfMsg.attachmentEncrypted, true);
  assert.equal(pdfMsg.attachmentType, 'file');
  assert.equal(pdfMsg.attachmentName, '');
  assert.equal(pdfMsg.attachmentSize, pdfEnc.ciphertext.length);
  assert.equal(new URL(pdfMsg.attachmentUrl).searchParams.get('response-content-disposition'), 'attachment');
  const parsedPdf = parseBundle(decryptGcm(threadKey, fake.objects.get(prePdf.objectKey).buffer, pdfMsg.attachmentNonce));
  assert.equal(parsedPdf.header.name, pdfName); assert.equal(parsedPdf.header.mime, 'application/pdf'); assert.deepEqual(parsedPdf.payload, pdfPayload);

  // --- 用户侧拉取：看到的也是密文 URL/nonce/加密标记；用线程密钥可解出管理员回复的文本+附件 ---
  const userView = await app.inject({ method: 'GET', url: `/api/feedback/threads/${tid}?deviceId=${deviceId}` });
  assert.equal(userView.statusCode, 200, userView.body);
  assert.equal(userView.json().thread.encryptionMode, 'e2ee');
  const userMessages = userView.json().messages;
  assert.equal(userMessages.length, 3);
  const seenAdminReply = userMessages.find((m) => m.id === adminReply.id);
  assert.equal(seenAdminReply.attachmentEncrypted, true);
  assert.equal(seenAdminReply.attachmentNonce, replyEnc.nonce);
  assert.ok(seenAdminReply.attachmentUrl.startsWith('https://'));
  assert.equal(decryptGcm(threadKey, Buffer.from(seenAdminReply.ciphertext, 'base64'), seenAdminReply.nonce).toString('utf8'), replyText);
  const seenAdminAttachment = parseBundle(decryptGcm(threadKey, fake.objects.get(preReply.objectKey).buffer, seenAdminReply.attachmentNonce));
  assert.equal(seenAdminAttachment.header.name, replyName); assert.deepEqual(seenAdminAttachment.payload, replyPayload);
  const seenPdf = userMessages.find((m) => m.id === pdfMsg.id);
  assert.equal(seenPdf.attachmentEncrypted, true); assert.equal(seenPdf.attachmentType, 'file');
  assert.equal(JSON.stringify(userView.json()).includes(replyText), false);
  assert.equal(JSON.stringify(userView.json()).includes(replyName), false);
  assert.equal(JSON.stringify(userView.json()).includes(pdfName), false);
  // 管理端详情同样不泄露文件名/明文
  const detailFinal = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${tid}`, headers: auth });
  const finalMessages = detailFinal.json().messages;
  assert.equal(finalMessages.length, 3);
  assert.ok(finalMessages.every((m) => m.encryptionMode === 'e2ee' && m.body === '' && m.attachmentEncrypted === true));
  assert.equal(JSON.stringify(detailFinal.json()).includes(replyName), false);
  assert.equal(JSON.stringify(detailFinal.json()).includes(pdfName), false);
  // 列表预览仍为加密消息（纯附件消息 body 空）
  const list = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads`, headers: auth });
  const item = list.json().items.find((row) => row.id === tid);
  assert.equal(item.encryptionMode, 'e2ee'); assert.equal(item.lastMessage, ''); assert.equal(item.lastMessageSender, 'admin'); assert.ok(item.attachmentCount >= 1);
});

test('E2EE 加密附件校验：nonce/type/凭证绑定/用途/过期/已用/HEAD，以及管理员回复的凭证校验', async (t) => {
  const { app, fake, auth } = await createOssApp(t);
  const deviceA = dev('e2ee-neg');
  const tid = insertE2eeThread(app, deviceA);
  await setPermissions(app, tid, { fileMaxMB: 5, videoMaxMB: 30 });
  const send = (payload, deviceId = deviceA, threadId = tid) => app.inject({ method: 'POST', url: `/api/feedback/threads/${threadId}/messages`, payload: { deviceId, ...payload } });
  const nonce12 = () => randomBytes(12).toString('base64');
  // 凭证 1：有效签发并已上传（对象内容任意密文，服务端不解析）
  const key1 = (await presignOk(app, { deviceId: deviceA, purpose: 'message', threadId: tid, kind: 'image', filename: 'a.png', mime: 'application/octet-stream', size: 1000 })).objectKey;
  fake.stage(key1, { size: 1000, mime: 'application/octet-stream', buffer: randomBytes(1000) });
  const good = { attachmentKey: key1, attachmentNonce: nonce12(), attachmentType: 'image' };
  expectError(await send({ attachmentKey: key1, attachmentType: 'image' }), 400, /加密附件 nonce/);
  expectError(await send({ ...good, attachmentNonce: Buffer.alloc(8).toString('base64') }), 400, /加密附件 nonce 必须为 12 字节/);
  expectError(await send({ ...good, attachmentNonce: '!!!!' }), 400, /加密附件 nonce必须是标准 Base64|加密附件 nonce/);
  expectError(await send({ attachmentKey: key1, attachmentNonce: nonce12() }), 400, /attachmentType 仅支持/);
  expectError(await send({ attachmentKey: key1, attachmentNonce: nonce12(), attachmentType: 'audio' }), 400, /attachmentType 仅支持/);
  expectError(await send({ ...good, attachmentType: 'video' }), 400, /附件类型与上传申请不一致/);
  expectError(await send({ ...good, body: '明文混入' }), 400, /不接受明文消息/);
  expectError(await send({ attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /加密附件缺少 attachmentKey/);
  expectError(await send({ attachmentKey: `feedback/202612/${randomUUID()}.bin`, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /凭证无效或不属于当前设备/);
  expectError(await send({ ...good, attachmentKey: '../etc/passwd' }), 400, /attachmentKey 格式无效/);
  // 别人的凭证：deviceB 有自己的 e2ee 线程，但拿 deviceA 的 key 提交
  const deviceB = dev('e2ee-neg-other');
  const tidB = insertE2eeThread(app, deviceB);
  await setPermissions(app, tidB, { fileMaxMB: 5, videoMaxMB: 30 });
  expectError(await send({ ...good }, deviceB, tidB), 400, /凭证无效或不属于当前设备/);
  // 用途绑定：purpose=thread 的明文图片凭证不能用于 e2ee 消息（即使 device 相同）
  const threadPurpose = await presignOk(app, { deviceId: deviceA, purpose: 'thread', kind: 'image', filename: 'a.jpg', mime: 'image/jpeg', size: 500 });
  fake.stage(threadPurpose.objectKey, { size: 500, mime: 'image/jpeg', buffer: randomBytes(500) });
  expectError(await send({ deviceId: deviceA, body: '', attachmentKey: threadPurpose.objectKey, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /使用场景不匹配/);
  // HEAD：对象不存在
  const missingKey = (await presignOk(app, { deviceId: deviceA, purpose: 'message', threadId: tid, kind: 'image', mime: 'application/octet-stream', size: 1000 })).objectKey;
  expectError(await send({ attachmentKey: missingKey, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /尚未上传完成或不存在/);
  // HEAD：大小与申请不一致
  const sizeKey = (await presignOk(app, { deviceId: deviceA, purpose: 'message', threadId: tid, kind: 'image', mime: 'application/octet-stream', size: 1000 })).objectKey;
  fake.stage(sizeKey, { size: 999, mime: 'application/octet-stream', buffer: randomBytes(999) });
  expectError(await send({ attachmentKey: sizeKey, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /大小与申请不一致/);
  // HEAD：Content-Type 不是不透明密文类型
  const mimeKey = (await presignOk(app, { deviceId: deviceA, purpose: 'message', threadId: tid, kind: 'image', mime: 'application/octet-stream', size: 1000 })).objectKey;
  fake.stage(mimeKey, { size: 1000, mime: 'image/png', buffer: randomBytes(1000) });
  expectError(await send({ attachmentKey: mimeKey, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /内容类型与申请不一致/);
  // 过期凭证
  const expiredKey = (await presignOk(app, { deviceId: deviceA, purpose: 'message', threadId: tid, kind: 'image', mime: 'application/octet-stream', size: 1000 })).objectKey;
  fake.stage(expiredKey, { size: 1000, mime: 'application/octet-stream', buffer: randomBytes(1000) });
  app.db.prepare('UPDATE feedback_uploads SET expires_at = ? WHERE object_key = ?').run(new Date(Date.now() - 1000).toISOString(), expiredKey);
  expectError(await send({ attachmentKey: expiredKey, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /已过期/);
  // 已使用凭证
  const usedKey = (await presignOk(app, { deviceId: deviceA, purpose: 'message', threadId: tid, kind: 'image', mime: 'application/octet-stream', size: 1000 })).objectKey;
  fake.stage(usedKey, { size: 1000, mime: 'application/octet-stream', buffer: randomBytes(1000) });
  app.db.prepare('UPDATE feedback_uploads SET used_at = ? WHERE object_key = ?').run(new Date().toISOString(), usedKey);
  expectError(await send({ attachmentKey: usedKey, attachmentNonce: nonce12(), attachmentType: 'image' }), 400, /已使用/);
  // 所有失败都不能落消息 / 核销 good 凭证
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(tid).c, 0);
  assert.equal(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(key1).used_at, null);
  // 管理员回复：凭证 device 绑定、缺 nonce、明文 body
  expectError(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { attachmentKey: key1, attachmentType: 'image' } }), 400, /加密附件 nonce/);
  expectError(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { ...good, body: '明文' } }), 400, /不接受明文回复/);
  const crossKey = (await presignOk(app, { deviceId: deviceB, purpose: 'message', threadId: tidB, kind: 'image', mime: 'application/octet-stream', size: 1000 })).objectKey;
  fake.stage(crossKey, { size: 1000, mime: 'application/octet-stream', buffer: randomBytes(1000) });
  expectError(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${tid}/messages`, headers: auth, payload: { attachmentKey: crossKey, attachmentNonce: nonce12(), attachmentType: 'image' } }), 400, /凭证无效或不属于当前设备/);
  // 权限关闭后（即使凭证早已签发并上传）加密消息提交也被拒
  await setPermissions(app, tid, { allowImage: false, allowFile: true, allowVideo: true, fileMaxMB: 5, videoMaxMB: 30 });
  expectError(await send({ ...good }), 400, /尚未开放图片发送权限/);
  await setPermissions(app, tid, { allowImage: true, allowFile: true, allowVideo: true, fileMaxMB: 5, videoMaxMB: 30 });
  // 旧 multipart 在 e2ee 会话仍被拒绝（只接受加密附件直传）
  const boundary = '----myvpne2eemultipart';
  const parts = [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="deviceId"\r\n\r\n${deviceA}\r\n`), Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), PNG_SAMPLE, Buffer.from(`\r\n--${boundary}--\r\n`)];
  expectError(await app.inject({ method: 'POST', url: `/api/feedback/threads/${tid}/messages`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(parts) }), 400, /请使用加密附件直传/);
  // 最终用 good 凭证正常提交一次（密文可被客户端解密）
  const ok = await send(good);
  assert.equal(ok.statusCode, 201, ok.body);
  const msg = ok.json().message;
  assert.equal(msg.attachmentEncrypted, true); assert.equal(msg.attachmentNonce, good.attachmentNonce); assert.equal(msg.attachmentType, 'image');
  assert.ok(app.db.prepare('SELECT used_at FROM feedback_uploads WHERE object_key = ?').get(key1).used_at, '成功提交后凭证 used_at 被置位');
});

// =====================================================================
// 5) 过期清理：删 OSS 对象 / 本地文件失败不阻塞；只清理过期会话
// =====================================================================
test('cleanupOldFeedback：旧会话的 OSS 对象调 DeleteObject、本地文件 fs.unlink、失败不阻塞并删除会话；新会话不动', async (t) => {
  const { app, fake, directory } = await createOssApp(t);
  const uploadDir = path.join(directory, 'feedback');
  const oldTime = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();
  const oldThreadId = Number(app.db.prepare("INSERT INTO feedback_threads (device_id, category_name, description, created_at, updated_at) VALUES ('device-old-oss-0001', '其他', '', ?, ?)").run(oldTime, oldTime).lastInsertRowid);
  const freshThreadId = Number(app.db.prepare("INSERT INTO feedback_threads (device_id, category_name, description, created_at, updated_at) VALUES ('device-fresh-oss-0001', '其他', '', ?, ?)").run(now, now).lastInsertRowid);
  const keyOk = `feedback/202612/${randomUUID()}.bin`;
  const keyFail = `feedback/202612/${randomUUID()}.bin`;
  const keyFresh = `feedback/202612/${randomUUID()}.jpg`;
  fake.stage(keyOk, { size: 10, mime: 'application/octet-stream', buffer: randomBytes(10) });
  fake.stage(keyFail, { size: 10, mime: 'application/octet-stream', buffer: randomBytes(10) });
  fake.stage(keyFresh, { size: 10, mime: 'image/jpeg', buffer: randomBytes(10) });
  fake.failDelete.add(keyFail);
  const localName = `${randomUUID()}.png`;
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, localName), PNG_SAMPLE);
  const insertMsg = app.db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at) VALUES (?, 'user', '', ?, '', 10, 'file', ?)");
  insertMsg.run(oldThreadId, keyOk, oldTime);
  insertMsg.run(oldThreadId, keyFail, oldTime);
  insertMsg.run(oldThreadId, localName, oldTime);
  insertMsg.run(freshThreadId, keyFresh, now);
  // presign 记录：超过保留期的记录清理，未过期保留
  app.db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(keyOk, 'device-old-oss-0001', 'message', 'image', 'application/octet-stream', 10, oldTime);
  app.db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(keyFresh, 'device-fresh-oss-0001', 'message', 'image', 'image/jpeg', 10, new Date(Date.now() + 600000).toISOString());

  const summary = await cleanupOldFeedback({ db: app.db, uploadDir, oss: fake, isOssKey: (file) => KEY_RX.test(file), days: 30 });
  assert.equal(summary.threads, 1);
  assert.equal(summary.ossObjects, 1, 'keyOk 删除成功计 1；keyFail 失败不计成功');
  assert.equal(summary.failedOss, 1, 'OSS DeleteObject 失败只计数、不阻塞清理');
  assert.equal(summary.localFiles, 1);
  assert.deepEqual(fake.calls.delete.sort(), [keyOk, keyFail].sort());
  assert.equal(fake.objects.has(keyOk), false, '成功的 OSS 对象已从模拟桶删除');
  assert.equal(fake.objects.has(keyFresh), true, '新会话对象不得删除');
  await assert.rejects(fs.access(path.join(uploadDir, localName)), '本地旧附件文件已删除');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(oldThreadId).c, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(oldThreadId).c, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_threads WHERE id = ?').get(freshThreadId).c, 1);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_messages WHERE thread_id = ?').get(freshThreadId).c, 1);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads WHERE object_key = ?').get(keyOk).c, 0, '过期 presign 记录清理');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM feedback_uploads WHERE object_key = ?').get(keyFresh).c, 1, '未过期 presign 记录保留');
});
