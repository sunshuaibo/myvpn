import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { badRequest } from '../../lib/errors.js';
import { friendlyDeviceModel } from '../../lib/device-model.js';
import { lookupIpLocation } from '../../lib/ip-location.js';
import { getClientConfig } from '../client-config/routes.js';

const text = (value, max) => String(value ?? '').trim().slice(0, max);
const deviceRx = /^[A-Za-z0-9._-]{8,128}$/;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
const ATTACHMENT_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const ATTACHMENT_NAME_RX = /^[a-f0-9-]+(\.(jpg|jpeg|png|webp|mp4|mov|webm|bin|[a-zA-Z0-9]{1,12})|(jpg|png|webp|mp4|mov|webm|bin))$/;
const presence = new Map();
const IMAGE_MAX = 3 * 1024 * 1024;
const sockets = { devices: new Map(), admins: new Set() };

function send(socket, payload) { try { if (socket.readyState === 1) socket.send(JSON.stringify(payload)); } catch {} }
function toDevice(deviceId, payload) { for (const socket of sockets.devices.get(deviceId) || []) send(socket, payload); }
function toAdmins(payload) { for (const socket of sockets.admins) send(socket, payload); }
function broadcast(payload, deviceId) { toAdmins(payload); if (deviceId) toDevice(deviceId, payload); }

function attachmentUrl(file) { return file ? `/api/feedback/attachments/${file}` : ''; }

function messageItem(row) {
  return {
    id: Number(row.id), threadId: Number(row.thread_id), sender: row.sender, body: row.body,
    attachmentUrl: attachmentUrl(row.attachment_path), attachmentName: row.attachment_name || '',
    attachmentType: row.attachment_type || '', attachmentSize: Number(row.attachment_size || 0),
    createdAt: row.created_at, userReadAt: row.user_read_at || null, adminReadAt: row.admin_read_at || null,
    ciphertext: row.ciphertext || '', nonce: row.nonce || '', encryptionMode: row.encryption_mode || 'server',
  };
}

function threadItem(row, admin = false) {
  return {
    id: Number(row.id), deviceId: row.device_id, platform: row.platform, appVersion: row.app_version,
    deviceModel: friendlyDeviceModel(row.platform, row.device_model), nodeName: row.node_name || '',
    lastError: row.last_error || '', categoryId: row.category_id ? Number(row.category_id) : null,
    categoryName: row.category_name || '', description: row.description || '', contact: row.contact || '',
    filePermissionImage: row.file_permission_image === 1, filePermissionFile: row.file_permission_file === 1,
    filePermissionVideo: row.file_permission_video === 1, fileMaxMB: Number(row.file_max_mb || 5), videoMaxMB: Number(row.video_max_mb || 30), status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    lastMessage: row.last_message || '', lastMessageSender: row.last_message_sender || '', lastMessageAt: row.last_message_at || '',
    lastMessageType: row.last_message_type || '', imageCount: Number(row.image_count || 0), attachmentCount: Number(row.attachment_count || 0),
    encryptionMode: row.encryption_mode || 'server',
    unreadAdmin: Number(row.unread_admin || 0), unreadUser: Number(row.unread_user || 0),
    ...(admin ? { ip: row.ip || '', note: row.device_note || '', banned: row.banned === 1 } : {}),
  };
}

function threadBaseQuery(db) {
  return `SELECT t.*,
    (SELECT body FROM feedback_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message,
    (SELECT sender FROM feedback_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message_sender,
    (SELECT created_at FROM feedback_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message_at,
    (SELECT attachment_type FROM feedback_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message_type,
    (SELECT COUNT(*) FROM feedback_messages m WHERE m.thread_id = t.id AND m.attachment_type = 'image') AS image_count,
    (SELECT COUNT(*) FROM feedback_messages m WHERE m.thread_id = t.id AND m.attachment_type != '') AS attachment_count,
    (SELECT COUNT(*) FROM feedback_messages m WHERE m.thread_id = t.id AND m.sender = 'user' AND m.admin_read_at IS NULL) AS unread_admin,
    (SELECT COUNT(*) FROM feedback_messages m WHERE m.thread_id = t.id AND m.sender = 'admin' AND m.user_read_at IS NULL) AS unread_user
    FROM feedback_threads t`;
}

async function parseUpload(request, maxBytes) {
  if (request.isMultipart()) {
    let part;
    try { part = await request.file(); } catch { throw badRequest('上传请求无效'); }
    if (!part) return { fields: {}, file: null };
    let buffer;
    try { buffer = await part.toBuffer(); } catch { throw badRequest('读取上传文件失败'); }
    if (part.file?.truncated || buffer.length > maxBytes) throw badRequest('文件大小超过限制');
    const fields = {};
    for (const [key, value] of Object.entries(part.fields || {})) if (value && typeof value.value === 'string') fields[key] = value.value;
    return { fields, file: { buffer, filename: part.filename || 'file', mimetype: part.mimetype || 'application/octet-stream' } };
  }
  const body = request.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求格式无效');
  return { fields: body, file: null };
}

export async function publicFeedbackRoutes(app) {
  const dataDir = path.dirname(app.databasePath || process.env.DATABASE_PATH || app.config?.databasePath || path.resolve('data/app.sqlite'));
  const uploadDir = path.join(dataDir, 'feedback');
  await fs.mkdir(uploadDir, { recursive: true });
  const db = app.db;

  function issueTicket(role, { deviceId = '', adminId = null } = {}) {
    const ticket = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(ticket).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 1000).toISOString();
    db.prepare('INSERT INTO feedback_ws_tickets (ticket_hash, role, device_id, admin_id, expires_at) VALUES (?, ?, ?, ?, ?)').run(hash, role, deviceId, adminId, expiresAt);
    return { ticket, expiresIn: 60 };
  }

  async function cleanupOldFeedback() {
    const days = Math.min(Math.max(Number(db.prepare("SELECT value FROM client_config WHERE key = 'feedback_retention_days'").get()?.value || 30), 1), 3650);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const threads = db.prepare('SELECT id FROM feedback_threads WHERE updated_at < ?').all(cutoff);
    for (const thread of threads) {
      const files = db.prepare("SELECT attachment_path FROM feedback_messages WHERE thread_id = ? AND attachment_path != ''").all(thread.id);
      for (const file of files) await fs.unlink(path.join(uploadDir, file.attachment_path)).catch(() => {});
      db.prepare('DELETE FROM feedback_messages WHERE thread_id = ?').run(thread.id);
      db.prepare('DELETE FROM feedback_threads WHERE id = ?').run(thread.id);
    }
  }

  app.addHook('onReady', async () => {
    await cleanupOldFeedback().catch(() => {});
    const timer = setInterval(() => cleanupOldFeedback().catch(() => {}), 6 * 60 * 60 * 1000);
    timer.unref?.();
  });

  async function saveFile(file, threadId) {
    if (!file) return null;
    const image = IMAGE_TYPES[file.mimetype];
    const video = VIDEO_TYPES[file.mimetype];
    // 图片/视频必须带扩展名（此前漏了点号，导致 /api/feedback/attachments/:name 一律 404）
    const ext = image ? `.${image}` : video ? `.${video}` : (path.extname(file.filename).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin');
    const name = `${randomUUID()}${ext}`;
    await fs.writeFile(path.join(uploadDir, name), file.buffer);
    return { name, size: file.buffer.length, type: image ? 'image' : video ? 'video' : 'file' };
  }

  app.get('/api/feedback/types', async () => ({
    items: db.prepare('SELECT id, name, sort_order AS sortOrder FROM feedback_types WHERE enabled = 1 ORDER BY sort_order ASC, id ASC').all().map((row) => ({ id: Number(row.id), name: row.name, sortOrder: Number(row.sortOrder) }))
  }));

  app.get('/api/feedback/attachments/:name', async (request, reply) => {
    const name = String(request.params.name || '');
    // 兼容历史文件：旧版本把图片/视频存成了「uuid + jpg/png/...」（没有点号）
    if (!ATTACHMENT_NAME_RX.test(name)) return reply.code(404).send();
    try {
      const body = await fs.readFile(path.join(uploadDir, name));
      let ext = path.extname(name).slice(1).toLowerCase();
      if (!ext) { const legacy = name.match(/(jpg|png|webp|mp4|mov|webm|bin)$/i); ext = legacy ? legacy[1].toLowerCase() : ''; }
      const mime = ATTACHMENT_TYPES[ext] || 'application/octet-stream';
      reply.type(mime);
      if (!ATTACHMENT_TYPES[ext]) {
        const info = db.prepare('SELECT attachment_name FROM feedback_messages WHERE attachment_path = ? LIMIT 1').get(name);
        if (info?.attachment_name) reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(info.attachment_name)}`);
      }
      return reply.send(body);
    } catch { return reply.code(404).send(); }
  });

  app.get('/api/feedback/unread', async (request) => {
    const deviceId = text(request.query?.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    const rows = db.prepare(`SELECT m.id, m.thread_id, m.body, m.attachment_type, m.created_at
      FROM feedback_messages m JOIN feedback_threads t ON t.id = m.thread_id
      WHERE t.device_id = ? AND m.sender = 'admin' AND m.user_read_at IS NULL
      ORDER BY m.id ASC LIMIT 50`).all(deviceId);
    return { items: rows.map((row) => ({ id: Number(row.id), threadId: Number(row.thread_id), body: row.body || '', attachmentType: row.attachment_type || '', createdAt: row.created_at })) };
  });

  app.get('/api/feedback/e2ee/keys', async () => ({
    items: db.prepare('SELECT id, admin_id AS adminId, label, public_key AS publicKey FROM feedback_e2ee_keys WHERE revoked_at IS NULL ORDER BY id ASC').all().map((row) => ({ id: Number(row.id), adminId: Number(row.adminId), label: row.label, publicKey: row.publicKey }))
  }));

  app.get('/api/feedback/threads', async (request) => {
    const deviceId = text(request.query?.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    const rows = db.prepare(`${threadBaseQuery(db)} WHERE t.device_id = ? ORDER BY t.updated_at DESC LIMIT 100`).all(deviceId);
    return { items: rows.map((row) => threadItem(row)) };
  });

  app.post('/api/feedback/threads', async (request, reply) => {
    const { fields, file } = await parseUpload(request, IMAGE_MAX + 1024);
    const deviceId = text(fields.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    if (file && !IMAGE_TYPES[file.mimetype]) throw badRequest('只允许上传 JPG / PNG / WebP 图片');
    const description = text(fields.description, 500);
    const categoryId = Number(fields.categoryId || 0) || null;
    const category = categoryId ? db.prepare('SELECT name FROM feedback_types WHERE id = ?').get(categoryId) : null;
    if (!description) throw badRequest('请填写问题描述');
    if (!categoryId || !category) throw badRequest('请选择问题类型');
    const now = new Date().toISOString();
    const result = db.prepare(`INSERT INTO feedback_threads
      (device_id, platform, app_version, device_model, ip, node_name, last_error, category_id, category_name, description, contact, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      deviceId, text(fields.platform, 16), text(fields.appVersion, 64), text(fields.deviceModel, 120), text(request.ip, 64),
      text(fields.nodeName, 160), text(fields.lastError, 500), categoryId, category.name,
      description, text(fields.contact, 120), now, now
    );
    const threadId = Number(result.lastInsertRowid);
    const stored = await saveFile(file, threadId);
    db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at, admin_read_at)
      VALUES (?, 'user', ?, ?, ?, ?, ?, ?, NULL)`).run(threadId, description, stored?.name || '', file?.filename || '', stored?.size || 0, stored?.type || '', now);
    const row = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(threadId);
    const item = threadItem(row, true);
    broadcast({ type: 'thread.created', thread: item }, deviceId);
    reply.code(201).send({ thread: threadItem(row) });
  });

  app.post('/api/feedback/threads/e2ee', async (request, reply) => {
    const b = request.body || {}; const deviceId = text(b.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    const categoryId = Number(b.categoryId || 0); const category = categoryId ? db.prepare('SELECT name FROM feedback_types WHERE id = ?').get(categoryId) : null;
    if (!category) throw badRequest('请选择问题类型');
    const ciphertext = text(b.ciphertext, 16384); const nonce = text(b.nonce, 256);
    if (!ciphertext || !nonce) throw badRequest('端到端加密首条消息缺少密文或 nonce');
    const envelopes = Array.isArray(b.envelopes) ? b.envelopes : [];
    if (!envelopes.length || envelopes.length > 100) throw badRequest('必须提供管理员密钥信封');
    for (const env of envelopes) if (!Number.isInteger(Number(env.adminKeyId)) || !text(env.ephemeralKey, 4096) || !text(env.nonce, 256) || !text(env.ciphertext, 8192)) throw badRequest('加密钥信封格式无效');
    const now = new Date().toISOString();
    const result = db.prepare(`INSERT INTO feedback_threads (device_id, platform, app_version, device_model, ip, node_name, last_error, category_id, category_name, description, contact, encryption_mode, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 'e2ee', ?, ?)`).run(deviceId, text(b.platform, 16), text(b.appVersion, 64), text(b.deviceModel, 120), text(request.ip, 64), text(b.nodeName, 160), text(b.lastError, 500), categoryId, category.name, text(b.contact, 120), now, now);
    const id = Number(result.lastInsertRowid);
    for (const env of envelopes) db.prepare('INSERT INTO feedback_e2ee_envelopes (thread_id, admin_key_id, ephemeral_key, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)').run(id, Number(env.adminKeyId), text(env.ephemeralKey, 4096), text(env.nonce, 256), text(env.ciphertext, 8192));
    db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, admin_read_at) VALUES (?, 'user', '', ?, ?, 'e2ee', ?, NULL)").run(id, ciphertext, nonce, now);
    const row = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    broadcast({ type: 'thread.created', thread: threadItem(row, true) }, deviceId);
    reply.code(201).send({ thread: threadItem(row) });
  });

  app.get('/api/feedback/threads/:id', async (request) => {
    const id = Number(request.params.id);
    const deviceId = text(request.query?.deviceId, 128);
    const row = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ? AND t.device_id = ?`).get(id, deviceId);
    if (!row) throw badRequest('反馈会话不存在');
    const now = new Date().toISOString();
    const changed = db.prepare(`UPDATE feedback_messages SET user_read_at = ? WHERE thread_id = ? AND sender = 'admin' AND user_read_at IS NULL`).run(now, id).changes;
    if (changed) toAdmins({ type: 'thread.read', threadId: id, reader: 'user', readAt: now });
    const messages = db.prepare('SELECT * FROM feedback_messages WHERE thread_id = ? ORDER BY id ASC').all(id).map(messageItem);
    return { thread: threadItem(row), messages };
  });

  app.post('/api/feedback/threads/:id/read', async (request, reply) => {
    const id = Number(request.params.id);
    const deviceId = text(request.body?.deviceId, 128);
    if (!db.prepare('SELECT 1 FROM feedback_threads WHERE id = ? AND device_id = ?').get(id, deviceId)) throw badRequest('反馈会话不存在');
    const now = new Date().toISOString();
    db.prepare(`UPDATE feedback_messages SET user_read_at = ? WHERE thread_id = ? AND sender = 'admin' AND user_read_at IS NULL`).run(now, id);
    toAdmins({ type: 'thread.read', threadId: id, reader: 'user', readAt: now });
    reply.code(200).send({ ok: true });
  });

  app.get('/api/feedback/threads/:id/e2ee', async (request) => {
    const id = Number(request.params.id); const deviceId = text(request.query?.deviceId, 128);
    const thread = db.prepare('SELECT * FROM feedback_threads WHERE id = ? AND device_id = ?').get(id, deviceId);
    if (!thread) throw badRequest('反馈会话不存在');
    const envelopes = db.prepare('SELECT admin_key_id AS adminKeyId, ephemeral_key AS ephemeralKey, nonce, ciphertext FROM feedback_e2ee_envelopes WHERE thread_id = ? ORDER BY id ASC').all(id);
    return { encryptionMode: thread.encryption_mode || 'server', envelopes };
  });

  app.post('/api/feedback/threads/:id/e2ee', async (request, reply) => {
    const id = Number(request.params.id); const deviceId = text(request.body?.deviceId, 128);
    const thread = db.prepare('SELECT * FROM feedback_threads WHERE id = ? AND device_id = ?').get(id, deviceId);
    if (!thread) throw badRequest('反馈会话不存在');
    const envelopes = Array.isArray(request.body?.envelopes) ? request.body.envelopes : [];
    if (!envelopes.length || envelopes.length > 100) throw badRequest('必须提供管理员密钥信封');
    for (const env of envelopes) {
      if (!Number.isInteger(Number(env.adminKeyId)) || !text(env.ephemeralKey, 4096) || !text(env.nonce, 256) || !text(env.ciphertext, 8192)) throw badRequest('加密钥信封格式无效');
    }
    for (const env of envelopes) db.prepare(`INSERT INTO feedback_e2ee_envelopes (thread_id, admin_key_id, ephemeral_key, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(thread_id, admin_key_id) DO UPDATE SET ephemeral_key = excluded.ephemeral_key, nonce = excluded.nonce, ciphertext = excluded.ciphertext`).run(id, Number(env.adminKeyId), text(env.ephemeralKey, 4096), text(env.nonce, 256), text(env.ciphertext, 8192));
    db.prepare("UPDATE feedback_threads SET encryption_mode = 'e2ee', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    broadcast({ type: 'thread.e2ee', threadId: id, encryptionMode: 'e2ee' }, deviceId);
    reply.code(200).send({ ok: true, encryptionMode: 'e2ee' });
  });

  app.post('/api/feedback/threads/:id/messages', async (request, reply) => {
    const id = Number(request.params.id);
    const { fields, file } = await parseUpload(request, 60 * 1024 * 1024);
    const deviceId = text(fields.deviceId, 128);
    const thread = db.prepare('SELECT * FROM feedback_threads WHERE id = ? AND device_id = ?').get(id, deviceId);
    if (!thread) throw badRequest('反馈会话不存在');
    if ((thread.encryption_mode || 'server') === 'e2ee') {
      if (file) throw badRequest('端到端加密模式下暂不支持附件');
      const ciphertext = text(fields.ciphertext, 16384); const nonce = text(fields.nonce, 256);
      if (!ciphertext || !nonce) throw badRequest('端到端加密消息缺少密文或 nonce');
      const nowE = new Date().toISOString();
      const resE = db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, admin_read_at) VALUES (?, 'user', '', ?, ?, 'e2ee', ?, NULL)").run(id, ciphertext, nonce, nowE);
      db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(nowE, id);
      const msgE = messageItem(db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(Number(resE.lastInsertRowid)));
      const rowE = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
      broadcast({ type: 'message.new', threadId: id, message: msgE, thread: threadItem(rowE, true) }, deviceId);
      reply.code(201).send({ message: msgE });
      return;
    }
    const body = text(fields.body, 2000);
    if (!body && !file) throw badRequest('消息内容为空');
    let stored = null;
    if (file) {
      const isImage = Boolean(IMAGE_TYPES[file.mimetype]);
      const isVideo = Boolean(VIDEO_TYPES[file.mimetype]);
      if (isImage) {
        if (!thread.file_permission_image) throw badRequest('管理员尚未开放图片发送权限');
        if (file.buffer.length > IMAGE_MAX) throw badRequest('图片不能超过 3MB');
      } else if (isVideo) {
        if (!thread.file_permission_video) throw badRequest('管理员尚未开放视频发送权限');
        if (file.buffer.length > Number(thread.video_max_mb || 30) * 1024 * 1024) throw badRequest(`视频不能超过 ${thread.video_max_mb || 30}MB`);
      } else {
        if (!thread.file_permission_file) throw badRequest('管理员尚未开放文件发送权限');
        if (file.buffer.length > Number(thread.file_max_mb || 5) * 1024 * 1024) throw badRequest(`文件不能超过 ${thread.file_max_mb || 5}MB`);
      }
      stored = await saveFile(file, id);
    }
    const now = new Date().toISOString();
    const result = db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at, admin_read_at)
      VALUES (?, 'user', ?, ?, ?, ?, ?, ?, NULL)`).run(id, body, stored?.name || '', file?.filename || '', stored?.size || 0, stored?.type || '', now);
    db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(now, id);
    const message = messageItem(db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(Number(result.lastInsertRowid)));
    const row = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    broadcast({ type: 'message.new', threadId: id, message, thread: threadItem(row, true) }, deviceId);
    reply.code(201).send({ message });
  });

  app.post('/api/feedback/ws-ticket', async (request, reply) => {
    const deviceId = text(request.body?.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    reply.code(201).send(issueTicket('user', { deviceId }));
  });

  app.get('/ws/feedback', { websocket: true }, (socket, request) => {
    const ticket = text(request.query?.ticket, 256);
    const hash = createHash('sha256').update(ticket).digest('hex');
    const row = ticket ? db.prepare('SELECT * FROM feedback_ws_tickets WHERE ticket_hash = ?').get(hash) : null;
    if (!row || row.expires_at <= new Date().toISOString()) { try { socket.close(4401, 'invalid ticket'); } catch {} return; }
    db.prepare('DELETE FROM feedback_ws_tickets WHERE ticket_hash = ?').run(hash);
    if (row.role === 'admin') {
      sockets.admins.add(socket);
      socket.on('close', () => sockets.admins.delete(socket));
      socket.on('message', (raw) => { try { const data = JSON.parse(String(raw)); if (data?.type === 'ping') send(socket, { type: 'pong' }); } catch {} });
      send(socket, { type: 'connected', role: 'admin' });
      return;
    }
    const deviceId = row.device_id;
    if (!sockets.devices.has(deviceId)) sockets.devices.set(deviceId, new Set());
    sockets.devices.get(deviceId).add(socket);
    socket.on('close', () => {
      sockets.devices.get(deviceId)?.delete(socket);
      if (!sockets.devices.get(deviceId)?.size) {
        sockets.devices.delete(deviceId);
        for (const [threadId, entry] of presence.entries()) if (entry.deviceId === deviceId) { presence.delete(threadId); toAdmins({ type: 'thread.presence', threadId, inChat: false, at: Date.now() }); }
      }
    });
    socket.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw));
        if (data?.type === 'ping') { send(socket, { type: 'pong' }); return; }
        if (data?.type === 'typing') {
          const threadId = Number(data.threadId);
          if (!Number.isInteger(threadId) || threadId < 1) return;
          if (!db.prepare('SELECT 1 FROM feedback_threads WHERE id = ? AND device_id = ?').get(threadId, deviceId)) return;
          toAdmins({ type: 'thread.typing', threadId, deviceId, isTyping: data.isTyping === true, at: Date.now() });
        }
        if (data?.type === 'presence') {
          const threadId = Number(data.threadId);
          if (!Number.isInteger(threadId) || threadId < 1) return;
          if (!db.prepare('SELECT 1 FROM feedback_threads WHERE id = ? AND device_id = ?').get(threadId, deviceId)) return;
          const inChat = data.inChat === true;
          if (inChat) presence.set(threadId, { inChat: true, lastSeen: Date.now(), deviceId });
          else presence.delete(threadId);
          toAdmins({ type: 'thread.presence', threadId, inChat, at: Date.now() });
        }
      } catch {}
    });
    send(socket, { type: 'connected', role: 'user', deviceId });
  });
}

export async function feedbackAdminRoutes(app) {
  const db = app.db;
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.adminOnly);

  app.post('/ws-ticket', async (request, reply) => {
    const ticket = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(ticket).digest('hex');
    db.prepare('INSERT INTO feedback_ws_tickets (ticket_hash, role, device_id, admin_id, expires_at) VALUES (?, ?, ?, ?, ?)').run(hash, 'admin', '', request.user.id, new Date(Date.now() + 60 * 1000).toISOString());
    reply.code(201).send({ ticket, expiresIn: 60 });
  });

  app.get('/e2ee/keys', async (request) => ({ items: db.prepare('SELECT id, admin_id AS adminId, label, public_key AS publicKey, created_at AS createdAt, revoked_at AS revokedAt FROM feedback_e2ee_keys WHERE admin_id = ? ORDER BY id DESC').all(request.user.id) }));
  app.post('/e2ee/keys', async (request, reply) => {
    const publicKey = text(request.body?.publicKey, 4096); const label = text(request.body?.label, 80) || '管理员设备';
    if (!publicKey) throw badRequest('公钥不能为空');
    const result = db.prepare('INSERT INTO feedback_e2ee_keys (admin_id, label, public_key) VALUES (?, ?, ?)').run(request.user.id, label, publicKey);
    reply.code(201).send({ ok: true, id: Number(result.lastInsertRowid) });
  });
  app.delete('/e2ee/keys/:id', async (request, reply) => {
    const id = Number(request.params.id); const row = db.prepare('SELECT * FROM feedback_e2ee_keys WHERE id = ? AND admin_id = ?').get(id, request.user.id);
    if (!row) throw badRequest('密钥不存在');
    db.prepare('UPDATE feedback_e2ee_keys SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    reply.code(200).send({ ok: true });
  });

  app.get('/types', async () => ({ items: db.prepare('SELECT id, name, enabled, sort_order AS sortOrder FROM feedback_types ORDER BY sort_order ASC, id ASC').all().map((row) => ({ id: Number(row.id), name: row.name, enabled: row.enabled === 1, sortOrder: Number(row.sortOrder) })) }));
  app.post('/types', async (request, reply) => {
    const name = text(request.body?.name, 80); if (!name) throw badRequest('类型名称不能为空');
    const result = db.prepare('INSERT INTO feedback_types (name, enabled, sort_order) VALUES (?, ?, ?)').run(name, request.body?.enabled === false ? 0 : 1, Number(request.body?.sortOrder) || 0);
    reply.code(201).send({ ok: true, id: Number(result.lastInsertRowid) });
  });
  app.patch('/types/:id', async (request, reply) => {
    const id = Number(request.params.id); if (!Number.isInteger(id) || id < 1) throw badRequest('类型 ID 无效');
    const row = db.prepare('SELECT * FROM feedback_types WHERE id = ?').get(id); if (!row) throw badRequest('类型不存在');
    db.prepare('UPDATE feedback_types SET name = ?, enabled = ?, sort_order = ? WHERE id = ?').run(
      request.body?.name !== undefined ? text(request.body.name, 80) || row.name : row.name,
      request.body?.enabled !== undefined ? (request.body.enabled ? 1 : 0) : row.enabled,
      request.body?.sortOrder !== undefined ? Number(request.body.sortOrder) || 0 : row.sort_order, id);
    reply.code(200).send({ ok: true });
  });
  app.delete('/types/:id', async (request, reply) => {
    const id = Number(request.params.id); if (!Number.isInteger(id) || id < 1) throw badRequest('类型 ID 无效');
    db.prepare('DELETE FROM feedback_types WHERE id = ?').run(id); reply.code(204).send();
  });

  app.get('/threads', async () => {
    const rows = db.prepare(`${threadBaseQuery(db)} ORDER BY t.updated_at DESC LIMIT 100`).all();
    return { items: rows.map((row) => threadItem(row, true)) };
  });

  app.get('/threads/:id', async (request) => {
    const id = Number(request.params.id);
    let row = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    if (!row) throw badRequest('反馈会话不存在');
    const now = new Date().toISOString();
    const readChanges = db.prepare(`UPDATE feedback_messages SET admin_read_at = ? WHERE thread_id = ? AND sender = 'user' AND admin_read_at IS NULL`).run(now, id).changes;
    if (readChanges) {
      toAdmins({ type: 'thread.read', threadId: id, reader: 'admin', readAt: now });
      row = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    }
    const messages = db.prepare('SELECT * FROM feedback_messages WHERE thread_id = ? ORDER BY id ASC').all(id).map(messageItem);
    const onlineTimeout = Number(getClientConfig(app).onlineTimeoutSeconds || 60);
    const onlineCutoff = new Date(Date.now() - onlineTimeout * 1000).toISOString();
    const device = db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(row.device_id);
    const logs = db.prepare(`SELECT * FROM crashes WHERE ip = ? OR device = ? ORDER BY id DESC LIMIT 50`).all(row.ip || '', device?.device_model || '').map((item) => ({
      id: Number(item.id), platform: item.platform, appVersion: item.app_version, device: friendlyDeviceModel(item.platform, item.device), osVersion: item.os_version,
      message: item.message, stack: item.stack, ip: item.ip, createdAt: item.created_at,
    }));
    const currentTraffic = device ? db.prepare('SELECT upload_bytes, download_bytes, session_seconds FROM client_device_daily WHERE device_id = ? AND day = ?').get(device.device_id, new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)) : null;
    return {
      thread: { ...threadItem(row, true), ipLocation: await lookupIpLocation(row.ip || '') },
      presence: (() => { const p = presence.get(id); return p && Date.now() - p.lastSeen < 15000 ? { inChat: p.inChat, lastSeen: p.lastSeen } : { inChat: false, lastSeen: 0 }; })(),
      messages,
      device: device ? {
        deviceId: device.device_id, platform: device.platform, appVersion: device.app_version, deviceModel: friendlyDeviceModel(device.platform, device.device_model),
        deviceName: device.device_name || '', firstSeenAt: device.first_seen_at, lastSeenAt: device.last_seen_at, lastVpnAt: device.last_vpn_at,
        lastIp: device.last_ip || '', fingerprint: device.fingerprint || '', nodeKey: device.node_key || '', nodeName: device.node_name || '',
        softwareOnline: Boolean(device.last_app_at && device.last_app_at >= onlineCutoff),
        vpnOnline: Boolean(device.last_vpn_at && device.last_vpn_at >= onlineCutoff),
      } : null,
      logs,
      envelopes: db.prepare('SELECT admin_key_id AS adminKeyId, ephemeral_key AS ephemeralKey, nonce, ciphertext FROM feedback_e2ee_envelopes WHERE thread_id = ? ORDER BY id ASC').all(id),
      traffic: currentTraffic ? { upload: Number(currentTraffic.upload_bytes || 0), download: Number(currentTraffic.download_bytes || 0), sessionSeconds: Number(currentTraffic.session_seconds || 0) } : null,
    };
  });

  app.post('/threads/:id/messages', async (request, reply) => {
    const id = Number(request.params.id);
    const row = db.prepare('SELECT * FROM feedback_threads WHERE id = ?').get(id);
    if (!row) throw badRequest('反馈会话不存在');
    const e2ee = (row.encryption_mode || 'server') === 'e2ee';
    const ciphertext = text(request.body?.ciphertext, 16384); const nonce = text(request.body?.nonce, 256);
    const body = e2ee ? '' : text(request.body?.body, 4000);
    if (e2ee && (!ciphertext || !nonce)) throw badRequest('端到端加密回复缺少密文或 nonce');
    if (!e2ee && !body) throw badRequest('回复内容不能为空');
    const now = new Date().toISOString();
    const result = e2ee
      ? db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, user_read_at) VALUES (?, 'admin', '', ?, ?, 'e2ee', ?, NULL)").run(id, ciphertext, nonce, now)
      : db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, created_at, user_read_at) VALUES (?, 'admin', ?, ?, NULL)`).run(id, body, now);
    db.prepare('UPDATE feedback_threads SET updated_at = ?, status = ? WHERE id = ?').run(now, 'pending', id);
    const message = messageItem(db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(Number(result.lastInsertRowid)));
    const updated = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    broadcast({ type: 'message.new', threadId: id, message, thread: threadItem(updated, true) }, row.device_id);
    reply.code(201).send({ message });
  });

  app.patch('/threads/:id/permissions', async (request, reply) => {
    const id = Number(request.params.id);
    const row = db.prepare('SELECT * FROM feedback_threads WHERE id = ?').get(id);
    if (!row) throw badRequest('反馈会话不存在');
    const allowImage = request.body?.allowImage === true ? 1 : 0;
    const allowFile = request.body?.allowFile === true ? 1 : 0;
    const allowVideo = request.body?.allowVideo === true ? 1 : 0;
    const fileMaxMB = Math.min(Math.max(Number(request.body?.fileMaxMB) || row.file_max_mb || 5, 1), 50);
    const videoMaxMB = Math.min(Math.max(Number(request.body?.videoMaxMB) || row.video_max_mb || 30, 1), 200);
    db.prepare('UPDATE feedback_threads SET file_permission_image = ?, file_permission_file = ?, file_permission_video = ?, file_max_mb = ?, video_max_mb = ?, updated_at = ? WHERE id = ?').run(allowImage, allowFile, allowVideo, fileMaxMB, videoMaxMB, new Date().toISOString(), id);
    const updated = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    broadcast({ type: 'thread.permissions', threadId: id, filePermissionImage: allowImage === 1, filePermissionFile: allowFile === 1, filePermissionVideo: allowVideo === 1, fileMaxMB, videoMaxMB }, row.device_id);
    reply.code(200).send({ ok: true, thread: threadItem(updated, true) });
  });
}
