import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { AppError, badRequest } from '../../lib/errors.js';
import { friendlyDeviceModel } from '../../lib/device-model.js';
import { lookupIpLocation } from '../../lib/ip-location.js';
import { createOssStorage, isOssConfigured, ossObjectKeyRegex, OSS_PUT_TTL_SECONDS } from '../../lib/oss.js';
import { devicePresence, persistOfflineTimes } from '../../lib/offline-status.js';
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
const MAX_E2EE_ENVELOPES = 100;
const E2EE_ENVELOPE_ALG = 'rsa-oaep-256';
const BASE64_RX = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64URL_RX = /^[A-Za-z0-9_-]+$/;
const PRESIGN_RATE_MAX = 10; // 每 device 每 60 秒最多 10 次 presign
const PRESIGN_RATE_WINDOW_MS = 60 * 1000;
const OSS_KIND_LABEL = { image: '图片', video: '视频', file: '文件' };
const OSS_IMAGE_EXTENSIONS = new Set(['jpg', 'png', 'webp']);
const OSS_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm']);
const OSS_RESERVED_MEDIA_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'mp4', 'mov', 'webm']);
const OSS_MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const DANGEROUS_FILE_EXTENSIONS = new Set(['html', 'htm', 'xhtml', 'xht', 'shtml', 'shtm', 'svg', 'svgz', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'xml', 'xsl', 'xslt', 'swf', 'wasm', 'jsp', 'jspx', 'php', 'php3', 'php4', 'php5', 'phtml', 'asp', 'aspx', 'ashx', 'asmx', 'cer', 'cgi', 'pl', 'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'jar', 'css', 'dll', 'so', 'dylib', 'apk', 'ipa', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'hta', 'lnk', 'reg']);
const DAY_MS = 24 * 60 * 60 * 1000;
const FEEDBACK_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
// 每个 app.db 独立保存清理调度状态（测试多 app 并行互不串）
const feedbackCleanupStates = new WeakMap();

function isClosedStatus(status) { return String(status || '').toLowerCase() === 'closed'; }
function threadClosedError(message) { return new AppError(409, 'THREAD_CLOSED', message); }
function clampDays(value, fallback, min = 1, max = 3650) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.round(number), min), max);
}
function feedbackRetentionSettings(db) {
  const read = (key) => { try { return db.prepare('SELECT value FROM client_config WHERE key = ?').get(key)?.value; } catch { return undefined; } };
  const autoRaw = read('feedback_auto_close_days');
  const clientCacheRaw = read('feedback_client_cache_days');
  return {
    retentionDays: clampDays(read('feedback_retention_days'), 30, 1, 3650),
    closedRetentionDays: clampDays(read('feedback_closed_retention_days'), 7, 1, 3650),
    // 键缺失时默认 7；显式配置为 0 或空字符串表示关闭自动结束规则
    autoCloseDays: autoRaw === undefined || autoRaw === null ? 7 : (String(autoRaw).trim() === '' ? 0 : clampDays(autoRaw, 7, 0, 3650)),
    clientCacheDays: clientCacheRaw === undefined || clientCacheRaw === null ? 7 : (String(clientCacheRaw).trim() === '' ? 0 : clampDays(clientCacheRaw, 7, 0, 3650)),
    userCloseEnabled: read('feedback_user_close_enabled') !== '0',
    cleanupIntervalHours: clampDays(read('feedback_cleanup_interval_hours'), 6, 1, 168),
  };
}
function getFeedbackCleanupState(db) {
  let state = feedbackCleanupStates.get(db);
  if (!state) {
    state = { intervalMs: FEEDBACK_CLEANUP_INTERVAL_MS, scheduledIntervalMs: null, lastCleanupAt: null, lastCleanup: null, nextCleanupAt: null, running: null, runner: null };
    feedbackCleanupStates.set(db, state);
  }
  return state;
}

function normalizeMime(value) { return String(value ?? '').trim().toLowerCase().split(';')[0].trim(); }
// 标准 Office Open XML 文档（docx/xlsx/pptx 等）MIME 含 "openxmlformats"，不能被子串 xml 规则误判为 XML；它们是下载型文件，不是可执行网页/脚本
const SAFE_OPENXML_OFFICE_MIME_RX = /^application\/vnd\.openxmlformats-officedocument\.[a-z0-9.+-]+$/;
function isDangerousFileMime(mime) {
  const value = normalizeMime(mime);
  if (!value) return true;
  if (SAFE_OPENXML_OFFICE_MIME_RX.test(value)) return false;
  return /(html|javascript|ecmascript|svg|xml|shockwave|wasm|x-msdownload|x-dosexec|x-executable|x-sharedlib|java-archive|x-httpd-php|android\.package-archive|apple-diskimage|debian\.binary-package|redhat\.package-manager|x-shellscript|x-sh$|^text\/css$)/.test(value);
}
// 非媒体文件扩展名清洗：仅小写字母数字、最多 10 位；无扩展名回退 bin（最终白名单还会整体校验）
function sanitizeFileExtension(filename) {
  const base = String(filename || '').split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  let ext = dot > 0 ? base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) : '';
  if (!ext) ext = 'bin';
  return ext;
}
// 附件展示文件名：仅保留安全 basename 文本（去路径/控制字符、限长）；原始名称用于 attachmentName / 下载名。
// objectKey 仍只用随机 UUID + 白名单扩展名，不使用用户文件名；E2EE 附件不把 filename 写入数据库。
function sanitizeAttachmentFilename(value) {
  let name = String(value ?? '').split(/[\\/]/).pop() || '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!name || name === '.' || name === '..') return '';
  return name.slice(0, 200);
}
function extensionFromObjectKey(key) { const index = key.lastIndexOf('.'); return index >= 0 ? key.slice(index + 1).toLowerCase() : ''; }
function basenameFromObjectKey(key) { return key.slice(key.lastIndexOf('/') + 1); }
function readAttachmentKey(fields) {
  const value = fields?.attachmentKey;
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw badRequest('attachmentKey 格式无效');
  const key = value.trim();
  if (!key) return '';
  if (key.length > 256) throw badRequest('attachmentKey 格式无效');
  return key;
}
// E2EE 加密附件 nonce：标准 Base64，解码后必须 12 字节（AES-GCM）
function decodeAttachmentNonce(value) {
  const decoded = decodeBase64Field(value, '加密附件 nonce');
  if (decoded.buffer.length !== 12) throw badRequest('加密附件 nonce 必须为 12 字节');
  return decoded.raw;
}
// OSS 直传单次 PUT 上限 60MB；同时不超过会话权限位配置的大小上限
function ossAttachmentLimit(kind, thread) {
  if (kind === 'image') return { bytes: IMAGE_MAX, mb: 3 };
  const raw = Number(kind === 'video' ? (thread?.video_max_mb || 30) : (thread?.file_max_mb || 5));
  const configured = Number.isFinite(raw) && raw >= 1 ? raw : (kind === 'video' ? 30 : 5);
  const mb = Math.min(Math.floor(configured), 60);
  return { bytes: mb * 1024 * 1024, mb };
}
function assertAttachmentSize(kind, size, limit) {
  if (size > limit.bytes) throw badRequest(`${OSS_KIND_LABEL[kind] || '附件'}不能超过 ${limit.mb}MB`);
}
function feedbackOssContext(app) {
  const oss = app.ossStorage || (isOssConfigured(app.config) ? createOssStorage(app.config) : null);
  const prefix = oss?.prefix || app.config?.oss?.prefix || 'feedback/';
  const rx = ossObjectKeyRegex(prefix);
  return { oss, isOssKey: (file) => typeof file === 'string' && rx.test(file) };
}

function decodeBase64Field(value, label) {
  if (typeof value !== 'string') throw badRequest(`${label}格式无效`);
  const raw = value.trim();
  if (!raw || raw.length > 65536 || raw.length % 4 !== 0 || !BASE64_RX.test(raw)) throw badRequest(`${label}必须是标准 Base64`);
  return { raw, buffer: Buffer.from(raw, 'base64') };
}

function decodeBase64UrlField(value, label) {
  if (typeof value !== 'string') throw badRequest(`${label}格式无效`);
  const raw = value.trim();
  if (!raw || raw.length > 2048 || !BASE64URL_RX.test(raw)) throw badRequest(`${label}格式无效`);
  return Buffer.from(raw, 'base64url');
}

// 管理员公钥：只接受 RSA-OAEP-256 公钥 JWK（2048–4096 位），拒绝私钥参数
function normalizeAdminPublicKey(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) throw badRequest('公钥不能为空');
  if (raw.length > 4096) throw badRequest('公钥过长');
  let jwk;
  try { jwk = JSON.parse(raw); } catch { throw badRequest('公钥必须是有效的 JWK JSON'); }
  if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk) || jwk.kty !== 'RSA') throw badRequest('公钥必须是 RSA JWK');
  for (const secretPart of ['d', 'p', 'q', 'dp', 'dq', 'qi']) if (jwk[secretPart] !== undefined) throw badRequest('只能上传公钥，不能包含私钥参数');
  if (jwk.alg !== undefined && jwk.alg !== 'RSA-OAEP-256') throw badRequest('仅支持 RSA-OAEP-256 公钥');
  if (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes('encrypt'))) throw badRequest('公钥用途必须支持 encrypt');
  const modulus = decodeBase64UrlField(jwk.n, '公钥模数');
  if (modulus.length < 256) throw badRequest('RSA 公钥长度不能低于 2048 位');
  if (modulus.length > 512) throw badRequest('RSA 公钥长度不能超过 4096 位');
  const exponent = decodeBase64UrlField(jwk.e, '公钥指数');
  if (exponent.length < 3 || exponent.length > 8) throw badRequest('公钥指数无效');
  const exponentValue = BigInt(`0x${exponent.toString('hex')}`);
  if (exponentValue < 65537n || exponentValue % 2n === 0n || exponentValue > 0xffffffffn) throw badRequest('公钥指数无效');
  return {
    publicKey: JSON.stringify({ kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RSA-OAEP-256', ext: true, key_ops: ['encrypt'] }),
    modulusBytes: modulus.length, n: jwk.n, e: jwk.e,
  };
}

// 端到端加密消息：AES-256-GCM，WebCrypto/JCE 的「密文+16 字节 tag」与 12 字节 nonce
function parseEncryptedContent(source, label = '端到端加密消息') {
  if (!source || typeof source !== 'object') throw badRequest(`${label}缺少密文或 nonce`);
  if (typeof source.ciphertext !== 'string' || typeof source.nonce !== 'string' || !source.ciphertext.trim() || !source.nonce.trim()) throw badRequest(`${label}缺少密文或 nonce`);
  const cipher = decodeBase64Field(source.ciphertext, `${label}密文`);
  if (source.ciphertext.trim().length > 16384) throw badRequest(`${label}密文过长`);
  const nonce = decodeBase64Field(source.nonce, 'nonce');
  if (nonce.buffer.length !== 12) throw badRequest(`${label} nonce 必须为 12 字节`);
  if (cipher.buffer.length < 17) throw badRequest(`${label}密文长度无效`);
  return { ciphertext: cipher.raw, nonce: nonce.raw };
}

function activeAdminE2eeKeys(db) {
  return db.prepare(`SELECT k.id, k.admin_id, k.label, k.public_key FROM feedback_e2ee_keys k
    JOIN users u ON u.id = k.admin_id
    WHERE k.revoked_at IS NULL AND u.role = 'admin' AND u.status = 'active' ORDER BY k.id ASC`).all();
}

// 校验信封：必须指向当前启用且账号正常的管理员公钥；密文长度必须等于该 RSA 公钥模长
function parseEnvelopes(db, input, { requireAllActive = true } = {}) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_E2EE_ENVELOPES) throw badRequest('必须提供管理员密钥信封');
  const activeRows = activeAdminE2eeKeys(db);
  if (!activeRows.length) throw badRequest('管理员尚未配置加密密钥');
  const activeById = new Map(activeRows.map((row) => [Number(row.id), row]));
  const seen = new Set();
  const envelopes = [];
  for (const env of input) {
    if (!env || typeof env !== 'object' || Array.isArray(env)) throw badRequest('加密钥信封格式无效');
    const rawKeyId = env.adminKeyId;
    if (typeof rawKeyId !== 'number' && typeof rawKeyId !== 'string') throw badRequest('加密钥信封格式无效：adminKeyId 无效');
    const adminKeyId = typeof rawKeyId === 'number' ? rawKeyId : Number(rawKeyId.trim() || NaN);
    if (!Number.isInteger(adminKeyId) || adminKeyId < 1) throw badRequest('加密钥信封格式无效：adminKeyId 无效');
    if (seen.has(adminKeyId)) throw badRequest(`加密钥信封重复：adminKeyId ${adminKeyId}`);
    seen.add(adminKeyId);
    const keyRow = activeById.get(adminKeyId);
    if (!keyRow) throw badRequest(`信封引用的管理员密钥不可用（ID ${adminKeyId}）`);
    if (String(env.ephemeralKey ?? '').trim() !== E2EE_ENVELOPE_ALG) throw badRequest('加密钥信封算法无效，仅支持 rsa-oaep-256');
    const nonce = decodeBase64Field(env.nonce, '信封 nonce');
    if (nonce.buffer.length !== 12) throw badRequest('加密钥信封 nonce 必须为 12 字节');
    const cipher = decodeBase64Field(env.ciphertext, '信封密文');
    let modulusBytes = 256;
    try { modulusBytes = decodeBase64UrlField(JSON.parse(keyRow.public_key).n, '公钥模数').length; } catch {}
    if (cipher.buffer.length !== modulusBytes) throw badRequest('加密钥信封密文长度与管理员公钥不匹配');
    envelopes.push({ adminKeyId, ephemeralKey: E2EE_ENVELOPE_ALG, nonce: nonce.raw, ciphertext: cipher.raw });
  }
  if (requireAllActive) {
    const missing = activeRows.filter((row) => !seen.has(Number(row.id)));
    if (missing.length) throw badRequest(`管理员密钥已更新，请重新获取公钥后重试（缺少 ${missing.length} 把启用密钥的信封）`);
  }
  return envelopes;
}

function inTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
}

function send(socket, payload) { try { if (socket.readyState === 1) socket.send(JSON.stringify(payload)); } catch {} }
function toDevice(deviceId, payload) { for (const socket of sockets.devices.get(deviceId) || []) send(socket, payload); }
function toAdmins(payload) { for (const socket of sockets.admins) send(socket, payload); }
function broadcast(payload, deviceId) { toAdmins(payload); if (deviceId) toDevice(deviceId, payload); }

function attachmentUrl(file) { return file ? `/api/feedback/attachments/${file}` : ''; }

function messageItem(row, attachments = null) {
  const file = row.attachment_path || '';
  let attachmentSignedUrl = '';
  if (file) {
    if (attachments?.isOssKey(file)) {
      // 仅对 OSS 对象生成短时签名 GET（1 小时）；file 类型强制 attachment 下载，避免被浏览器当页面渲染
      try { attachmentSignedUrl = attachments.oss ? attachments.oss.signGet(file, { disposition: row.attachment_type === 'file' ? 'attachment' : '' }) : ''; }
      catch { attachmentSignedUrl = ''; } // 不为生成签名 URL 失败写日志（避免 signed URL / 配置落日志）
    } else {
      attachmentSignedUrl = attachmentUrl(file); // 旧本地附件：仍走 /api/feedback/attachments/<name>
    }
  }
  return {
    id: Number(row.id), threadId: Number(row.thread_id), sender: row.sender, body: row.body,
    attachmentUrl: attachmentSignedUrl, attachmentName: row.attachment_name || '',
    attachmentType: row.attachment_type || '', attachmentSize: Number(row.attachment_size || 0),
    attachmentNonce: row.attachment_nonce || '', attachmentEncrypted: Number(row.attachment_encrypted || 0) === 1,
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
    closedAt: row.closed_at || null, closedBy: row.closed_by ? Number(row.closed_by) : null, closeReason: row.close_reason || null,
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
    (SELECT COUNT(*) FROM feedback_messages m WHERE m.thread_id = t.id AND m.sender = 'user' AND m.admin_read_at IS NULL AND t.status != 'closed') AS unread_admin,
    (SELECT COUNT(*) FROM feedback_messages m WHERE m.thread_id = t.id AND m.sender = 'admin' AND m.user_read_at IS NULL AND t.status != 'closed') AS unread_user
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

// 自动结束长期无新内容的会话（导出便于测试）：最后一条消息 created_at（无消息用 created_at）距今严格超过 N 天；
// 不看 lastError / 权限 / 其他 updated_at 变更；刚好 N 天不关闭；已 closed 的不重复处理。只改状态，不在此处删数据。
export function autoCloseInactiveThreads({ db, days = 7, now = Date.now(), onClosed = null }) {
  const dayCount = Number(days);
  if (!Number.isFinite(dayCount) || dayCount <= 0) return [];
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) return [];
  const nowIso = new Date(nowMs).toISOString();
  const cutoffMs = nowMs - dayCount * DAY_MS;
  const rows = db.prepare(`SELECT t.id, t.device_id, t.status, t.created_at, t.updated_at,
      COALESCE((SELECT MAX(m.created_at) FROM feedback_messages m WHERE m.thread_id = t.id), t.created_at) AS last_content_at
    FROM feedback_threads t WHERE t.status != 'closed'`).all();
  const closed = [];
  for (const row of rows) {
    const lastMs = Date.parse(row.last_content_at || row.created_at);
    if (!Number.isFinite(lastMs) || !(lastMs < cutoffMs)) continue; // 必须严格超过 N 天；刚好 N 天 / N-1 天都不关
    const previousStatus = String(row.status || '').toLowerCase() === 'pending' ? 'pending' : 'open';
    const result = db.prepare(`UPDATE feedback_threads SET status = 'closed', closed_at = ?, closed_by = NULL, close_reason = 'auto', status_before_closed = ?, updated_at = ? WHERE id = ? AND status != 'closed'`).run(nowIso, previousStatus, nowIso, row.id);
    if (Number(result.changes) !== 1) continue;
    const entry = { id: Number(row.id), deviceId: row.device_id, previousStatus, closedAt: nowIso, lastContentAt: row.last_content_at || row.created_at };
    closed.push(entry);
    if (typeof onClosed === 'function') { try { onClosed(entry); } catch {} }
  }
  return closed;
}

// 过期清理（导出便于测试）：删除两类会话——① status='closed' 且关闭时间超过 closedRetentionDays；② 任意状态超过 inactivity days 无活动（updated_at）。
// 删除时一并删 OSS/本地附件、E2EE 信封、消息、对应 uploads 记录、会话本身；失败只计数不阻塞。
export async function cleanupOldFeedback({ db, uploadDir, oss = null, isOssKey = null, days = 30, closedRetentionDays = 7, now = Date.now() }) {
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const safeDays = clampDays(days, 30, 1, 3650);
  const safeClosedDays = clampDays(closedRetentionDays, 7, 1, 3650);
  const cutoff = new Date(nowMs - safeDays * DAY_MS).toISOString();
  const closedCutoff = new Date(nowMs - safeClosedDays * DAY_MS).toISOString();
  const threads = db.prepare(`SELECT id, status, updated_at,
      CASE WHEN status = 'closed' AND COALESCE(closed_at, updated_at) < ? THEN 1 ELSE 0 END AS closed_due
    FROM feedback_threads
    WHERE (status = 'closed' AND COALESCE(closed_at, updated_at) < ?) OR updated_at < ?`).all(closedCutoff, closedCutoff, cutoff);
  const summary = { threads: 0, closedThreads: 0, inactiveThreads: 0, messages: 0, envelopes: 0, uploads: 0, localFiles: 0, ossObjects: 0, failedOss: 0, failedLocal: 0 };
  for (const thread of threads) {
    const files = db.prepare("SELECT attachment_path FROM feedback_messages WHERE thread_id = ? AND attachment_path != ''").all(thread.id);
    for (const file of files) {
      const name = file.attachment_path;
      if (typeof isOssKey === 'function' && isOssKey(name)) {
        if (oss) {
          try { await oss.deleteObject(name); summary.ossObjects += 1; }
          catch { summary.failedOss += 1; } // 失败不阻塞后续清理，也不记录 signed URL
        } else summary.failedOss += 1;
      } else {
        try { await fs.unlink(path.join(uploadDir, name)); summary.localFiles += 1; }
        catch { summary.failedLocal += 1; }
      }
      // 已用签发记录随附件一起清理；未过期的无关 presign 不动
      try { summary.uploads += Number(db.prepare('DELETE FROM feedback_uploads WHERE object_key = ?').run(name).changes || 0); } catch {}
    }
    try { summary.envelopes += Number(db.prepare('DELETE FROM feedback_e2ee_envelopes WHERE thread_id = ?').run(thread.id).changes || 0); } catch {}
    summary.messages += Number(db.prepare('DELETE FROM feedback_messages WHERE thread_id = ?').run(thread.id).changes || 0);
    db.prepare('DELETE FROM feedback_threads WHERE id = ?').run(thread.id);
    summary.threads += 1;
    if (Number(thread.closed_due) === 1) summary.closedThreads += 1; else summary.inactiveThreads += 1;
  }
  // 顺带清理超过 inactivity 保留期的 presign 记录（只删记录，不再触碰对象）
  try { db.prepare('DELETE FROM feedback_uploads WHERE expires_at < ?').run(cutoff); } catch {}
  return summary;
}

// 提交 attachmentKey 时读取签发记录：必须同 device 申请、用途一致、未使用、未过期；且 key 必须匹配严格白名单正则
function requireUploadRecordRow(db, isOssKey, objectKey, deviceId, purpose) {
  if (!isOssKey(objectKey)) throw badRequest('attachmentKey 格式无效');
  const row = db.prepare('SELECT * FROM feedback_uploads WHERE object_key = ?').get(objectKey);
  if (!row || row.device_id !== deviceId) throw badRequest('附件凭证无效或不属于当前设备，请重新上传');
  if (row.purpose !== purpose) throw badRequest('附件凭证与使用场景不匹配，请重新上传');
  if (row.used_at) throw badRequest('附件凭证已使用，请重新上传');
  if (!(Date.parse(row.expires_at) > Date.now())) throw badRequest('附件凭证已过期，请重新上传');
  return row;
}

// HEAD 校验 OSS 对象：存在、Content-Length 与申请时 size 严格一致、Content-Type 与申请一致且在白名单内
async function validateUploadedAttachmentRow(oss, upload) {
  if (!oss) throw badRequest('对象存储未配置，暂时无法校验附件');
  const objectKey = upload.object_key;
  const ext = extensionFromObjectKey(objectKey);
  let meta;
  try { meta = await oss.head(objectKey); }
  catch { throw badRequest('附件校验失败，无法读取上传结果，请稍后重试'); }
  if (!meta || !meta.exists) throw badRequest('附件尚未上传完成或不存在，请先上传后重试');
  const size = Number(meta.size);
  if (!Number.isFinite(size) || !Number.isInteger(size) || size <= 0) throw badRequest('附件校验失败：无法读取附件大小');
  if (size !== Number(upload.size)) throw badRequest('附件上传内容大小与申请不一致，请重新上传');
  const headMime = normalizeMime(meta.contentType);
  if (!headMime || headMime !== upload.mime) throw badRequest('附件内容类型与申请不一致，请重新上传');
  if (upload.kind === 'image') {
    if (!OSS_IMAGE_EXTENSIONS.has(ext) || headMime !== OSS_MIME_BY_EXT[ext] || !IMAGE_TYPES[headMime]) throw badRequest('图片附件类型校验失败，仅支持 JPG / PNG / WebP');
  } else if (upload.kind === 'video') {
    if (!OSS_VIDEO_EXTENSIONS.has(ext) || headMime !== OSS_MIME_BY_EXT[ext] || !VIDEO_TYPES[headMime]) throw badRequest('视频附件类型校验失败，仅支持 MP4 / MOV / WebM');
  } else {
    if (OSS_RESERVED_MEDIA_EXTENSIONS.has(ext)) throw badRequest('文件附件类型校验失败');
    if (isDangerousFileMime(headMime) || DANGEROUS_FILE_EXTENSIONS.has(ext)) throw badRequest('不允许上传网页、脚本等可执行文件');
  }
  const displayName = sanitizeAttachmentFilename(upload.filename) || basenameFromObjectKey(objectKey);
  return { objectKey, name: displayName, size, type: upload.kind };
}

// E2EE 加密附件：OSS 只存密文。服务端只校验 objectKey、HEAD 大小/不透明类型是否与申请一致；
// 不解析内容、不校验明文类型（真正的明文 MIME/文件名/类型都封在 AES-GCM 加密的 MVFB bundle 里）。
async function validateEncryptedAttachmentRow(oss, upload) {
  if (!oss) throw badRequest('对象存储未配置，暂时无法校验附件');
  if (upload.mime !== 'application/octet-stream') throw badRequest('端到端加密附件必须使用密文上传类型');
  const objectKey = upload.object_key;
  if (extensionFromObjectKey(objectKey) !== 'bin') throw badRequest('加密附件 objectKey 格式无效');
  let meta;
  try { meta = await oss.head(objectKey); }
  catch { throw badRequest('附件校验失败，无法读取上传结果，请稍后重试'); }
  if (!meta || !meta.exists) throw badRequest('附件尚未上传完成或不存在，请先上传后重试');
  const size = Number(meta.size);
  if (!Number.isFinite(size) || !Number.isInteger(size) || size <= 0) throw badRequest('附件校验失败：无法读取附件大小');
  if (size !== Number(upload.size)) throw badRequest('附件上传内容大小与申请不一致，请重新上传');
  const headMime = normalizeMime(meta.contentType);
  if (!headMime || headMime !== upload.mime) throw badRequest('附件内容类型与申请不一致，请重新上传');
  return { objectKey, name: '', size, type: upload.kind };
}

function assertThreadAttachmentPermission(thread, kind) {
  if (kind === 'image' && !thread.file_permission_image) throw badRequest('管理员尚未开放图片发送权限');
  if (kind === 'video' && !thread.file_permission_video) throw badRequest('管理员尚未开放视频发送权限');
  if (kind === 'file' && !thread.file_permission_file) throw badRequest('管理员尚未开放文件发送权限');
}

export async function publicFeedbackRoutes(app) {
  const dataDir = path.dirname(app.databasePath || process.env.DATABASE_PATH || app.config?.databasePath || path.resolve('data/app.sqlite'));
  const uploadDir = path.join(dataDir, 'feedback');
  await fs.mkdir(uploadDir, { recursive: true });
  const db = app.db;
  const { oss, isOssKey } = feedbackOssContext(app);
  const attachmentCtx = { oss, isOssKey };
  const presignHits = new Map();

  function issueTicket(role, { deviceId = '', adminId = null } = {}) {
    const ticket = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(ticket).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 1000).toISOString();
    db.prepare('INSERT INTO feedback_ws_tickets (ticket_hash, role, device_id, admin_id, expires_at) VALUES (?, ?, ?, ?, ?)').run(hash, role, deviceId, adminId, expiresAt);
    return { ticket, expiresIn: 60 };
  }

  // 清理调度状态挂在 app.db 上：启动时 + 每 6 小时先自动结束长期无新内容会话，再清理到期会话
  const cleanupState = getFeedbackCleanupState(db);
  async function runFeedbackSweep(trigger = 'timer') {
    if (cleanupState.running) return cleanupState.running;
    const startedAt = new Date().toISOString();
    cleanupState.running = (async () => {
      try {
        const settings = feedbackRetentionSettings(db);
        const autoClosed = autoCloseInactiveThreads({
          db, days: settings.autoCloseDays, now: Date.now(),
          onClosed: (entry) => {
            const full = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(entry.id);
            if (!full) return;
            broadcast({ type: 'thread.closed', threadId: entry.id, status: 'closed', closedAt: entry.closedAt, closedBy: null, closeReason: 'auto', thread: threadItem(full, true), at: entry.closedAt }, full.device_id || entry.deviceId);
          },
        });
        const summary = await cleanupOldFeedback({ db, uploadDir, oss, isOssKey, days: settings.retentionDays, closedRetentionDays: settings.closedRetentionDays });
        const finishedAt = new Date().toISOString();
        cleanupState.lastCleanupAt = finishedAt;
        cleanupState.lastCleanup = { trigger, startedAt, finishedAt, autoClosed: autoClosed.length, autoClosedThreadIds: autoClosed.map((entry) => entry.id), ...summary };
        return cleanupState.lastCleanup;
      } catch (error) {
        cleanupState.lastCleanup = { trigger, startedAt, finishedAt: new Date().toISOString(), error: 'cleanup failed' };
        throw error;
      } finally { cleanupState.running = null; }
    })();
    return cleanupState.running;
  }
  cleanupState.runner = runFeedbackSweep;
  app.addHook('onReady', async () => {
    await runFeedbackSweep('startup').catch(() => {});
    const initialIntervalMs = feedbackRetentionSettings(db).cleanupIntervalHours * 60 * 60 * 1000;
    cleanupState.scheduledIntervalMs = initialIntervalMs;
    cleanupState.nextCleanupAt = new Date(Date.now() + initialIntervalMs).toISOString();
    // 每 60 秒检查配置与到期时间：后台修改 feedbackCleanupIntervalHours 后 1 分钟内动态生效，无需重启
    const tick = () => {
      try {
        const intervalMs = feedbackRetentionSettings(db).cleanupIntervalHours * 60 * 60 * 1000;
        if (cleanupState.scheduledIntervalMs !== intervalMs) {
          cleanupState.scheduledIntervalMs = intervalMs;
          cleanupState.nextCleanupAt = new Date(Date.now() + intervalMs).toISOString();
        }
        const due = !cleanupState.nextCleanupAt || Date.now() >= Date.parse(cleanupState.nextCleanupAt);
        if (due) {
          cleanupState.nextCleanupAt = new Date(Date.now() + intervalMs).toISOString();
          runFeedbackSweep('timer').catch(() => {});
        }
      } catch {}
    };
    const timer = setInterval(tick, 60 * 1000);
    timer.unref?.();
  });

  // 每 device 10 次/分钟的 presign 限流（内存滑动窗口，独立于全局 IP 限流）
  function enforcePresignRate(deviceId) {
    const now = Date.now(); const cutoff = now - PRESIGN_RATE_WINDOW_MS;
    let hits = (presignHits.get(deviceId) || []).filter((stamp) => stamp > cutoff);
    if (hits.length >= PRESIGN_RATE_MAX) {
      presignHits.set(deviceId, hits);
      throw new AppError(429, 'RATE_LIMITED', '附件上传申请过于频繁，请稍后再试');
    }
    hits.push(now); presignHits.set(deviceId, hits);
    if (presignHits.size > 5000) {
      for (const [key, stamps] of presignHits) if (!stamps.some((stamp) => stamp > cutoff)) presignHits.delete(key);
    }
  }

  // 公共/管理端路由共用的校验实现（见模块级函数）；这里绑定当前 app 的 db/oss/isOssKey
  const requireUploadRecord = (objectKey, deviceId, purpose) => requireUploadRecordRow(db, isOssKey, objectKey, deviceId, purpose);
  const validateUploadedAttachment = (upload) => validateUploadedAttachmentRow(oss, upload);
  const validateEncryptedAttachment = (upload) => validateEncryptedAttachmentRow(oss, upload);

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

  // 申请 OSS 直传预签名：只签发短时 PUT URL，并把 objectKey 绑定到 device/purpose/kind/mime/size/expires_at
  app.post('/api/feedback/attachments/presign', async (request, reply) => {
    const b = request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {};
    const deviceId = text(b.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    enforcePresignRate(deviceId);
    if (!oss) throw badRequest('对象存储未配置，暂时无法上传附件');
    const purpose = text(b.purpose, 16);
    if (purpose !== 'thread' && purpose !== 'message') throw badRequest('purpose 仅支持 thread 或 message');
    const kind = text(b.kind, 16);
    if (kind !== 'image' && kind !== 'video' && kind !== 'file') throw badRequest('kind 仅支持 image、video 或 file');
    const mime = normalizeMime(b.mime);
    if (mime.length > 127 || !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)) throw badRequest('附件类型 mime 无效');
    const filename = typeof b.filename === 'string' ? b.filename.trim().slice(0, 255) : '';
    const size = b.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) throw badRequest('附件大小无效');
    let thread = null;
    let encryptedThread = false;
    if (purpose === 'thread') {
      if (kind !== 'image') throw badRequest('新建反馈仅支持图片附件，kind 必须为 image');
    } else {
      const threadId = Number(b.threadId);
      if (!Number.isInteger(threadId) || threadId < 1) throw badRequest('threadId 无效');
    thread = db.prepare('SELECT * FROM feedback_threads WHERE id = ? AND device_id = ?').get(threadId, deviceId);
    if (!thread) throw badRequest('反馈会话不存在');
    if (isClosedStatus(thread.status)) throw threadClosedError('该反馈会话已结束，无法发送附件');
    encryptedThread = (thread.encryption_mode || 'server') === 'e2ee';
      assertThreadAttachmentPermission(thread, kind);
    }
    let ext;
    if (encryptedThread) {
      // E2EE 会话：只接受客户端已加密的不透明密文（mime=application/octet-stream，kind 为声明类型，size 为密文字节数）
      if (mime !== 'application/octet-stream') throw badRequest('端到端加密会话的附件必须先加密后上传，mime 必须为 application/octet-stream');
      ext = 'bin';
    } else if (kind === 'image') {
      ext = IMAGE_TYPES[mime];
      if (!ext) throw badRequest('图片仅支持 JPG / PNG / WebP（image/jpeg、image/png、image/webp）');
    } else if (kind === 'video') {
      ext = VIDEO_TYPES[mime];
      if (!ext) throw badRequest('视频仅支持 MP4 / MOV / WebM（video/mp4、video/quicktime、video/webm）');
    } else {
      if (IMAGE_TYPES[mime] || VIDEO_TYPES[mime]) throw badRequest('图片或视频请使用对应的 kind 申请上传');
      if (isDangerousFileMime(mime)) throw badRequest('不允许上传网页、脚本等可执行文件');
      ext = sanitizeFileExtension(filename);
      if (OSS_RESERVED_MEDIA_EXTENSIONS.has(ext)) throw badRequest('文件扩展名与文件类型不匹配，请使用对应的 kind 申请上传');
      if (DANGEROUS_FILE_EXTENSIONS.has(ext)) throw badRequest('不允许上传网页、脚本等可执行文件');
    }
    const limit = ossAttachmentLimit(kind, thread);
    assertAttachmentSize(kind, size, limit);
    const objectKey = oss.buildObjectKey(ext, new Date());
  if (!isOssKey(objectKey)) throw new Error('生成的附件 objectKey 未通过白名单校验');
  const signed = oss.signPut(objectKey, mime, OSS_PUT_TTL_SECONDS);
  // 明文附件记录原始展示文件名（用于 attachmentName）；E2EE 附件保持空字符串，不把真实文件名落明文库
  const storedFilename = encryptedThread ? '' : sanitizeAttachmentFilename(filename);
  db.prepare('INSERT INTO feedback_uploads (object_key, device_id, purpose, kind, mime, size, expires_at, filename) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(objectKey, deviceId, purpose, kind, mime, size, signed.expiresAt, storedFilename);
    reply.code(200).send({ objectKey, uploadUrl: signed.uploadUrl, method: 'PUT', headers: signed.headers, expiresAt: signed.expiresAt });
  });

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
      WHERE t.device_id = ? AND t.status != 'closed' AND m.sender = 'admin' AND m.user_read_at IS NULL
      ORDER BY m.id ASC LIMIT 50`).all(deviceId);
    return { items: rows.map((row) => ({ id: Number(row.id), threadId: Number(row.thread_id), body: row.body || '', attachmentType: row.attachment_type || '', createdAt: row.created_at })) };
  });

  app.get('/api/feedback/e2ee/keys', async () => ({
    // 只下发「启用中 + 管理员账号正常」的公钥；吊销或禁用账号的密钥不再收到新会话的信封
    items: activeAdminE2eeKeys(db).map((row) => ({ id: Number(row.id), adminId: Number(row.admin_id), label: row.label, publicKey: row.public_key }))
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
    // 明文创建接口绝不接收密文字段：客户端若带着密文/信封走到这里，必须明确报错而不是静默存成明文
    if (text(fields.ciphertext, 1) || text(fields.nonce, 1) || (Array.isArray(fields.envelopes) ? fields.envelopes.length > 0 : Boolean(fields.envelopes))) {
      throw badRequest('该接口仅创建明文反馈；端到端加密反馈请使用端到端加密创建接口');
    }
    const attachmentKey = readAttachmentKey(fields);
    if (file && attachmentKey) throw badRequest('file 与 attachmentKey 只能二选一');
    if (file && !IMAGE_TYPES[file.mimetype]) throw badRequest('只允许上传 JPG / PNG / WebP 图片');
    const description = text(fields.description, 500);
    const categoryId = Number(fields.categoryId || 0) || null;
    const category = categoryId ? db.prepare('SELECT name FROM feedback_types WHERE id = ?').get(categoryId) : null;
    if (!description) throw badRequest('请填写问题描述');
    if (!categoryId || !category) throw badRequest('请选择问题类型');
    // OSS 直传附件：先校验签发凭证 + HEAD（存在/大小/类型），全部通过才创建会话，附件不落本地磁盘
    let ossAttachment = null;
    if (attachmentKey) {
      const uploadRow = requireUploadRecord(attachmentKey, deviceId, 'thread');
      if (uploadRow.kind !== 'image') throw badRequest('新建反馈仅支持图片附件');
      ossAttachment = await validateUploadedAttachment(uploadRow);
      assertAttachmentSize('image', ossAttachment.size, ossAttachmentLimit('image', null));
    }
    const now = new Date().toISOString();
    const insertThread = () => Number(db.prepare(`INSERT INTO feedback_threads
      (device_id, platform, app_version, device_model, ip, node_name, last_error, category_id, category_name, description, contact, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      deviceId, text(fields.platform, 16), text(fields.appVersion, 64), text(fields.deviceModel, 120), text(request.ip, 64),
      text(fields.nodeName, 160), text(fields.lastError, 500), categoryId, category.name,
      description, text(fields.contact, 120), now, now
    ).lastInsertRowid);
    let threadId;
    if (ossAttachment) {
      // 会话 + 首条消息 + 核销上传凭证：同一事务；并发重复提交只会有一个成功
      threadId = inTransaction(db, () => {
        const id = insertThread();
        db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at, admin_read_at)
          VALUES (?, 'user', ?, ?, ?, ?, ?, ?, NULL)`).run(id, description, ossAttachment.objectKey, ossAttachment.name, ossAttachment.size, ossAttachment.type, now);
        const used = db.prepare('UPDATE feedback_uploads SET used_at = ? WHERE object_key = ? AND used_at IS NULL').run(now, ossAttachment.objectKey);
        if (Number(used.changes) !== 1) throw badRequest('附件凭证已使用，请重新上传');
        return id;
      });
    } else {
      threadId = insertThread();
      const stored = await saveFile(file, threadId);
      db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at, admin_read_at)
        VALUES (?, 'user', ?, ?, ?, ?, ?, ?, NULL)`).run(threadId, description, stored?.name || '', file?.filename || '', stored?.size || 0, stored?.type || '', now);
    }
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
    const { ciphertext, nonce } = parseEncryptedContent(b, '端到端加密首条消息');
    const envelopes = parseEnvelopes(db, b.envelopes, { requireAllActive: true });
    const now = new Date().toISOString();
    const id = inTransaction(db, () => {
      const result = db.prepare(`INSERT INTO feedback_threads (device_id, platform, app_version, device_model, ip, node_name, last_error, category_id, category_name, description, contact, encryption_mode, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 'e2ee', ?, ?)`).run(deviceId, text(b.platform, 16), text(b.appVersion, 64), text(b.deviceModel, 120), text(request.ip, 64), text(b.nodeName, 160), text(b.lastError, 500), categoryId, category.name, text(b.contact, 120), now, now);
      const threadId = Number(result.lastInsertRowid);
      for (const env of envelopes) db.prepare('INSERT INTO feedback_e2ee_envelopes (thread_id, admin_key_id, ephemeral_key, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)').run(threadId, env.adminKeyId, env.ephemeralKey, env.nonce, env.ciphertext);
      db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, admin_read_at) VALUES (?, 'user', '', ?, ?, 'e2ee', ?, NULL)").run(threadId, ciphertext, nonce, now);
      return threadId;
    });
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
    const messages = db.prepare('SELECT * FROM feedback_messages WHERE thread_id = ? ORDER BY id ASC').all(id).map((row) => messageItem(row, attachmentCtx));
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

  // task-19: 用户端自行结束会话（幂等；仅用户本人 deviceId 可操作；重开仍仅管理员可用）
  app.post('/api/feedback/threads/:id/close', async (request, reply) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw badRequest('反馈会话不存在');
    const deviceId = text(request.body?.deviceId, 128);
    if (!deviceRx.test(deviceId)) throw badRequest('deviceId 无效');
    const settings = feedbackRetentionSettings(db);
    if (!settings.userCloseEnabled) throw new AppError(403, 'USER_CLOSE_DISABLED', '当前暂不支持用户自行结束反馈会话');
    const thread = db.prepare('SELECT * FROM feedback_threads WHERE id = ? AND device_id = ?').get(id, deviceId);
    if (!thread) throw badRequest('反馈会话不存在');
    if (isClosedStatus(thread.status)) {
      const current = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
      reply.code(200).send({ ok: true, changed: false, thread: threadItem(current) });
      return;
    }
    const now = new Date().toISOString();
    const previousStatus = String(thread.status || '').toLowerCase() === 'pending' ? 'pending' : 'open';
    db.prepare("UPDATE feedback_threads SET status = 'closed', closed_at = ?, closed_by = NULL, close_reason = 'user', status_before_closed = ?, updated_at = ? WHERE id = ?").run(now, previousStatus, now, id);
    const updated = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    broadcast({ type: 'thread.closed', threadId: id, status: 'closed', closedAt: now, closedBy: null, closeReason: 'user', thread: threadItem(updated, true), at: now }, updated.device_id);
    reply.code(200).send({ ok: true, changed: true, thread: threadItem(updated) });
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
    if (isClosedStatus(thread.status)) throw threadClosedError('该反馈会话已结束，无法继续操作');
    // 升级边界：已有明文消息的会话无法追溯加密，绝不能把 encryption_mode 直接翻成 e2ee（否则整段历史会被误标为端到端加密）。
    if ((thread.encryption_mode || 'server') !== 'e2ee') {
      throw badRequest('明文会话不能升级为端到端加密：历史明文消息无法追溯加密，请新建端到端加密会话');
    }
    const plain = db.prepare("SELECT COUNT(*) AS count FROM feedback_messages WHERE thread_id = ? AND (encryption_mode != 'e2ee' OR ciphertext = '')").get(id);
    if (Number(plain?.count || 0) > 0) throw badRequest('该会话包含非加密消息，不能作为端到端加密会话继续使用');
    // 已加密会话只允许「补充」缺失的信封（例如管理员轮换了公钥），已有信封一律不覆盖（同一线程密钥重复提交无副作用）
    const envelopes = parseEnvelopes(db, request.body?.envelopes, { requireAllActive: false });
    let added = 0;
    inTransaction(db, () => {
      for (const env of envelopes) {
        const result = db.prepare(`INSERT INTO feedback_e2ee_envelopes (thread_id, admin_key_id, ephemeral_key, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(thread_id, admin_key_id) DO NOTHING`).run(id, env.adminKeyId, env.ephemeralKey, env.nonce, env.ciphertext);
        added += Number(result.changes || 0);
      }
      if (added > 0) db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    });
    if (added > 0) broadcast({ type: 'thread.e2ee', threadId: id, encryptionMode: 'e2ee' }, deviceId);
    reply.code(200).send({ ok: true, encryptionMode: 'e2ee', added });
  });

  app.post('/api/feedback/threads/:id/messages', async (request, reply) => {
    const id = Number(request.params.id);
    const { fields, file } = await parseUpload(request, 60 * 1024 * 1024);
    const deviceId = text(fields.deviceId, 128);
    const thread = db.prepare('SELECT * FROM feedback_threads WHERE id = ? AND device_id = ?').get(id, deviceId);
    if (!thread) throw badRequest('反馈会话不存在');
    if (isClosedStatus(thread.status)) throw threadClosedError('该反馈会话已结束，无法发送消息');
    if ((thread.encryption_mode || 'server') === 'e2ee') {
      if (file) throw badRequest('端到端加密模式下请使用加密附件直传（attachmentKey + attachmentNonce），不支持 multipart 上传');
      // 加密会话里绝不落明文：带着 body 发过来直接拒绝，而不是悄悄忽略 body 或把明文存进去
      if (text(fields.body, 1)) throw badRequest('端到端加密会话不接受明文消息，请加密后发送');
      // v2：E2EE 附件必须是客户端用线程密钥加密后的密文（OSS 只存密文，服务端不解析内容/明文类型）
      const attachmentKey = readAttachmentKey(fields);
      let encryptedAttachment = null; let attachmentNonce = ''; let attachmentType = '';
      if (attachmentKey) {
        attachmentNonce = decodeAttachmentNonce(fields.attachmentNonce);
        attachmentType = text(fields.attachmentType, 10);
        if (attachmentType !== 'image' && attachmentType !== 'video' && attachmentType !== 'file') throw badRequest('attachmentType 仅支持 image、video 或 file');
        const uploadRow = requireUploadRecord(attachmentKey, deviceId, 'message');
        if (uploadRow.kind !== attachmentType) throw badRequest('附件类型与上传申请不一致，请重新上传');
        assertThreadAttachmentPermission(thread, attachmentType);
        assertAttachmentSize(attachmentType, Number(uploadRow.size), ossAttachmentLimit(attachmentType, thread));
        encryptedAttachment = await validateEncryptedAttachment(uploadRow);
      } else if (text(fields.attachmentNonce, 1) || text(fields.attachmentType, 1)) {
        throw badRequest('加密附件缺少 attachmentKey');
      }
      let textCipher = null;
      if (text(fields.ciphertext, 1) || text(fields.nonce, 1)) textCipher = parseEncryptedContent(fields, '端到端加密消息');
      if (!textCipher && !encryptedAttachment) throw badRequest('端到端加密消息缺少密文或加密附件');
      const nowE = new Date().toISOString();
      let messageId;
      if (encryptedAttachment) {
        // 消息入库 + 核销上传凭证：同一事务（纯附件时文本 ciphertext/nonce 为空）
        messageId = inTransaction(db, () => {
          const resE = db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, admin_read_at, attachment_path, attachment_name, attachment_size, attachment_type, attachment_nonce, attachment_encrypted)
            VALUES (?, 'user', '', ?, ?, 'e2ee', ?, NULL, ?, '', ?, ?, ?, 1)`).run(id, textCipher?.ciphertext || '', textCipher?.nonce || '', nowE, encryptedAttachment.objectKey, encryptedAttachment.size, attachmentType, attachmentNonce);
          db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(nowE, id);
          const used = db.prepare('UPDATE feedback_uploads SET used_at = ? WHERE object_key = ? AND used_at IS NULL').run(nowE, encryptedAttachment.objectKey);
          if (Number(used.changes) !== 1) throw badRequest('附件凭证已使用，请重新上传');
          return Number(resE.lastInsertRowid);
        });
      } else {
        const resE = db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, admin_read_at) VALUES (?, 'user', '', ?, ?, 'e2ee', ?, NULL)").run(id, textCipher.ciphertext, textCipher.nonce, nowE);
        db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(nowE, id);
        messageId = Number(resE.lastInsertRowid);
      }
      const msgE = messageItem(db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(messageId), attachmentCtx);
      const rowE = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
      broadcast({ type: 'message.new', threadId: id, message: msgE, thread: threadItem(rowE, true) }, deviceId);
      reply.code(201).send({ message: msgE });
      return;
    }
    if (text(fields.ciphertext, 1) || text(fields.nonce, 1)) throw badRequest('该会话未启用端到端加密，不能发送加密消息');
    const attachmentKey = readAttachmentKey(fields);
    if (file && attachmentKey) throw badRequest('file 与 attachmentKey 只能二选一');
    if (text(fields.attachmentNonce, 1) || text(fields.attachmentType, 1)) throw badRequest('明文会话的附件为明文直传，不需要 attachmentNonce/attachmentType');
    const body = text(fields.body, 2000);
    if (!body && !file && !attachmentKey) throw badRequest('消息内容为空');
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
    // v1 明文会话：attachmentKey 仍接受（OSS 明文直传），HEAD 校验存在/大小/类型
    let ossAttachment = null;
    if (attachmentKey) {
      const uploadRow = requireUploadRecord(attachmentKey, deviceId, 'message');
      assertThreadAttachmentPermission(thread, uploadRow.kind);
      assertAttachmentSize(uploadRow.kind, Number(uploadRow.size), ossAttachmentLimit(uploadRow.kind, thread));
      ossAttachment = await validateUploadedAttachment(uploadRow);
    }
    const now = new Date().toISOString();
    let messageId;
    if (ossAttachment) {
      messageId = inTransaction(db, () => {
        const result = db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at, admin_read_at)
          VALUES (?, 'user', ?, ?, ?, ?, ?, ?, NULL)`).run(id, body, ossAttachment.objectKey, ossAttachment.name, ossAttachment.size, ossAttachment.type, now);
        db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(now, id);
        const used = db.prepare('UPDATE feedback_uploads SET used_at = ? WHERE object_key = ? AND used_at IS NULL').run(now, ossAttachment.objectKey);
        if (Number(used.changes) !== 1) throw badRequest('附件凭证已使用，请重新上传');
        return Number(result.lastInsertRowid);
      });
    } else {
      const result = db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, attachment_path, attachment_name, attachment_size, attachment_type, created_at, admin_read_at)
        VALUES (?, 'user', ?, ?, ?, ?, ?, ?, NULL)`).run(id, body, stored?.name || '', file?.filename || '', stored?.size || 0, stored?.type || '', now);
      db.prepare('UPDATE feedback_threads SET updated_at = ? WHERE id = ?').run(now, id);
      messageId = Number(result.lastInsertRowid);
    }
    const message = messageItem(db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(messageId), attachmentCtx);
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
          if (!db.prepare("SELECT 1 FROM feedback_threads WHERE id = ? AND device_id = ? AND status != 'closed'").get(threadId, deviceId)) return;
          toAdmins({ type: 'thread.typing', threadId, deviceId, isTyping: data.isTyping === true, at: Date.now() });
        }
        if (data?.type === 'presence') {
          const threadId = Number(data.threadId);
          if (!Number.isInteger(threadId) || threadId < 1) return;
          if (!db.prepare("SELECT 1 FROM feedback_threads WHERE id = ? AND device_id = ? AND status != 'closed'").get(threadId, deviceId)) return;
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
  const { oss, isOssKey } = feedbackOssContext(app);
  const attachmentCtx = { oss, isOssKey };
  const requireUploadRecord = (objectKey, deviceId, purpose) => requireUploadRecordRow(db, isOssKey, objectKey, deviceId, purpose);
  const validateEncryptedAttachment = (upload) => validateEncryptedAttachmentRow(oss, upload);
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.adminOnly);

  app.post('/ws-ticket', async (request, reply) => {
    const ticket = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(ticket).digest('hex');
    db.prepare('INSERT INTO feedback_ws_tickets (ticket_hash, role, device_id, admin_id, expires_at) VALUES (?, ?, ?, ?, ?)').run(hash, 'admin', '', request.user.id, new Date(Date.now() + 60 * 1000).toISOString());
    reply.code(201).send({ ticket, expiresIn: 60 });
  });

  // 管理后台解密 E2EE 附件用：同源返回 OSS 密文字节（仅管理员；只允许读取被消息引用且 attachment_encrypted=1 的对象）
  app.get('/attachments/object', async (request, reply) => {
    const key = typeof request.query?.key === 'string' ? request.query.key : '';
    if (!isOssKey(key)) throw badRequest('附件 key 无效');
    const row = db.prepare('SELECT 1 AS ok FROM feedback_messages WHERE attachment_path = ? AND attachment_encrypted = 1 LIMIT 1').get(key);
    if (!row) throw badRequest('附件不存在');
    if (!oss) throw badRequest('对象存储未配置，暂时无法读取附件');
    let buffer;
    try { buffer = await oss.getBuffer(key); }
    catch { throw badRequest('附件读取失败，请稍后重试'); }
    reply.header('Cache-Control', 'no-store').type('application/octet-stream');
    return reply.send(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer));
  });

  app.get('/e2ee/keys', async (request) => ({ items: db.prepare('SELECT id, admin_id AS adminId, label, public_key AS publicKey, created_at AS createdAt, revoked_at AS revokedAt FROM feedback_e2ee_keys WHERE admin_id = ? ORDER BY id DESC').all(request.user.id).map((row) => ({ ...row, active: !row.revokedAt })) }));
  app.post('/e2ee/keys', async (request, reply) => {
    const { publicKey, n, e } = normalizeAdminPublicKey(request.body?.publicKey);
    const label = text(request.body?.label, 80) || '管理员设备';
    const activeRows = db.prepare(`SELECT k.id, k.public_key FROM feedback_e2ee_keys k JOIN users u ON u.id = k.admin_id
      WHERE k.admin_id = ? AND k.revoked_at IS NULL AND u.status = 'active'`).all(request.user.id);
    for (const row of activeRows) {
      try { const jwk = JSON.parse(row.public_key); if (jwk.n === n && jwk.e === e) { reply.code(200).send({ ok: true, id: Number(row.id), existing: true }); return; } } catch {}
    }
    const totalActive = Number(db.prepare(`SELECT COUNT(*) AS count FROM feedback_e2ee_keys k JOIN users u ON u.id = k.admin_id WHERE k.revoked_at IS NULL AND u.role = 'admin' AND u.status = 'active'`).get().count || 0);
    if (totalActive >= MAX_E2EE_ENVELOPES) throw badRequest(`启用的管理员密钥不能超过 ${MAX_E2EE_ENVELOPES} 把`);
    const result = db.prepare('INSERT INTO feedback_e2ee_keys (admin_id, label, public_key) VALUES (?, ?, ?)').run(request.user.id, label, publicKey);
    reply.code(201).send({ ok: true, id: Number(result.lastInsertRowid) });
  });
  app.delete('/e2ee/keys/:id', async (request, reply) => {
    const id = Number(request.params.id); if (!Number.isInteger(id) || id < 1) throw badRequest('密钥 ID 无效');
    const row = db.prepare('SELECT * FROM feedback_e2ee_keys WHERE id = ? AND admin_id = ?').get(id, request.user.id);
    if (!row) throw badRequest('密钥不存在');
    if (row.revoked_at) { reply.code(200).send({ ok: true, revokedAt: row.revoked_at }); return; }
    const revokedAt = new Date().toISOString();
    db.prepare('UPDATE feedback_e2ee_keys SET revoked_at = ? WHERE id = ?').run(revokedAt, id);
    reply.code(200).send({ ok: true, revokedAt });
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
    const messages = db.prepare('SELECT * FROM feedback_messages WHERE thread_id = ? ORDER BY id ASC').all(id).map((row) => messageItem(row, attachmentCtx));
    const clientConfig = getClientConfig(app);
    const device = db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(row.device_id);
    const deviceStatus = device ? persistOfflineTimes(db, device.device_id, devicePresence(device, clientConfig)) : null;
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
        softwareOnline: deviceStatus.softwareOnline,
        vpnOnline: deviceStatus.vpnOnline,
        lastAppOfflineAt: deviceStatus.lastAppOfflineAt || null,
        lastAppOfflineSource: deviceStatus.lastAppOfflineSource || null,
        lastAppOfflineEstimated: deviceStatus.lastAppOfflineEstimated,
        lastVpnOfflineAt: deviceStatus.lastVpnOfflineAt || null,
        lastVpnOfflineSource: deviceStatus.lastVpnOfflineSource || null,
        lastVpnOfflineEstimated: deviceStatus.lastVpnOfflineEstimated,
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
    if (isClosedStatus(row.status)) throw threadClosedError('该反馈会话已结束，无法回复');
    const b = request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {};
    const e2ee = (row.encryption_mode || 'server') === 'e2ee';
    if (e2ee && text(b.body, 1)) throw badRequest('端到端加密会话不接受明文回复，请加密后发送');
    let ciphertext = ''; let nonce = ''; let body = '';
    let replyAttachment = null; let attachmentNonce = ''; let attachmentType = '';
    if (!e2ee) {
      if (text(b.ciphertext, 1) || text(b.nonce, 1)) throw badRequest('该会话未启用端到端加密，不能发送加密回复');
      body = text(b.body, 4000);
      if (!body) throw badRequest('回复内容不能为空');
    } else {
      // v2：E2EE 管理员回复同样可带加密附件（文本可选；附件先由后台用线程密钥加密并 PUT 到 OSS）
      const attachmentKey = readAttachmentKey(b);
      if (attachmentKey) {
        attachmentNonce = decodeAttachmentNonce(b.attachmentNonce);
        attachmentType = text(b.attachmentType, 10);
        if (attachmentType !== 'image' && attachmentType !== 'video' && attachmentType !== 'file') throw badRequest('attachmentType 仅支持 image、video 或 file');
        const uploadRow = requireUploadRecord(attachmentKey, row.device_id, 'message');
        if (uploadRow.kind !== attachmentType) throw badRequest('附件类型与上传申请不一致，请重新上传');
        assertThreadAttachmentPermission(row, attachmentType);
        assertAttachmentSize(attachmentType, Number(uploadRow.size), ossAttachmentLimit(attachmentType, row));
        replyAttachment = await validateEncryptedAttachment(uploadRow);
      } else if (text(b.attachmentNonce, 1) || text(b.attachmentType, 1)) {
        throw badRequest('加密附件缺少 attachmentKey');
      }
      let encrypted = null;
      if (text(b.ciphertext, 1) || text(b.nonce, 1)) encrypted = parseEncryptedContent(b, '端到端加密回复');
      if (!encrypted && !replyAttachment) throw badRequest('端到端加密回复缺少密文或加密附件');
      ciphertext = encrypted?.ciphertext || ''; nonce = encrypted?.nonce || '';
    }
    const now = new Date().toISOString();
    let result;
    if (replyAttachment) {
      result = inTransaction(db, () => {
        const ins = db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, user_read_at, attachment_path, attachment_name, attachment_size, attachment_type, attachment_nonce, attachment_encrypted)
          VALUES (?, 'admin', '', ?, ?, 'e2ee', ?, NULL, ?, '', ?, ?, ?, 1)`).run(id, ciphertext, nonce, now, replyAttachment.objectKey, replyAttachment.size, attachmentType, attachmentNonce);
        db.prepare('UPDATE feedback_threads SET updated_at = ?, status = ? WHERE id = ?').run(now, 'pending', id);
        const used = db.prepare('UPDATE feedback_uploads SET used_at = ? WHERE object_key = ? AND used_at IS NULL').run(now, replyAttachment.objectKey);
        if (Number(used.changes) !== 1) throw badRequest('附件凭证已使用，请重新上传');
        return ins;
      });
    } else if (e2ee) {
      result = db.prepare("INSERT INTO feedback_messages (thread_id, sender, body, ciphertext, nonce, encryption_mode, created_at, user_read_at) VALUES (?, 'admin', '', ?, ?, 'e2ee', ?, NULL)").run(id, ciphertext, nonce, now);
      db.prepare('UPDATE feedback_threads SET updated_at = ?, status = ? WHERE id = ?').run(now, 'pending', id);
    } else {
      result = db.prepare(`INSERT INTO feedback_messages (thread_id, sender, body, created_at, user_read_at) VALUES (?, 'admin', ?, ?, NULL)`).run(id, body, now);
      db.prepare('UPDATE feedback_threads SET updated_at = ?, status = ? WHERE id = ?').run(now, 'pending', id);
    }
    const message = messageItem(db.prepare('SELECT * FROM feedback_messages WHERE id = ?').get(Number(result.lastInsertRowid)), attachmentCtx);
    const updated = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    broadcast({ type: 'message.new', threadId: id, message, thread: threadItem(updated, true) }, row.device_id);
    reply.code(201).send({ message });
  });

  // 已持有线程密钥的管理员，可为后来新增/轮换的管理员公钥补充信封（只增不改，已有信封不可覆盖）
  app.post('/threads/:id/e2ee/envelopes', async (request, reply) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw badRequest('反馈会话不存在');
    const row = db.prepare('SELECT * FROM feedback_threads WHERE id = ?').get(id);
    if (!row) throw badRequest('反馈会话不存在');
    if ((row.encryption_mode || 'server') !== 'e2ee') throw badRequest('该会话尚未启用端到端加密');
    const envelopes = parseEnvelopes(db, request.body?.envelopes, { requireAllActive: false });
    let added = 0;
    inTransaction(db, () => {
      for (const env of envelopes) {
        const result = db.prepare(`INSERT INTO feedback_e2ee_envelopes (thread_id, admin_key_id, ephemeral_key, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(thread_id, admin_key_id) DO NOTHING`).run(id, env.adminKeyId, env.ephemeralKey, env.nonce, env.ciphertext);
        added += Number(result.changes || 0);
      }
    });
    reply.code(200).send({ ok: true, added });
  });

  app.patch('/threads/:id/permissions', async (request, reply) => {
    const id = Number(request.params.id);
    const row = db.prepare('SELECT * FROM feedback_threads WHERE id = ?').get(id);
    if (!row) throw badRequest('反馈会话不存在');
    if (isClosedStatus(row.status)) throw threadClosedError('该反馈会话已结束，无法修改发送权限');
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

  // 会话生命周期：管理员人工结束 / 重新打开（幂等），并向该设备用户与所有管理员广播
  app.post('/threads/:id/close', async (request, reply) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw badRequest('反馈会话不存在');
    const row = db.prepare('SELECT * FROM feedback_threads WHERE id = ?').get(id);
    if (!row) throw badRequest('反馈会话不存在');
    if (isClosedStatus(row.status)) {
      const current = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
      reply.code(200).send({ ok: true, changed: false, thread: threadItem(current, true) });
      return;
    }
    const now = new Date().toISOString();
    const adminId = Number(request.user?.id) || null;
    const previousStatus = String(row.status || '').toLowerCase() === 'pending' ? 'pending' : 'open';
    db.prepare("UPDATE feedback_threads SET status = 'closed', closed_at = ?, closed_by = ?, close_reason = 'manual', status_before_closed = ?, updated_at = ? WHERE id = ?").run(now, adminId, previousStatus, now, id);
    const updated = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    const thread = threadItem(updated, true);
    broadcast({ type: 'thread.closed', threadId: id, status: 'closed', closedAt: now, closedBy: adminId, closeReason: 'manual', thread, at: now }, updated.device_id);
    reply.code(200).send({ ok: true, changed: true, thread });
  });

  app.post('/threads/:id/reopen', async (request, reply) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw badRequest('反馈会话不存在');
    const row = db.prepare('SELECT * FROM feedback_threads WHERE id = ?').get(id);
    if (!row) throw badRequest('反馈会话不存在');
    if (!isClosedStatus(row.status)) {
      const current = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
      reply.code(200).send({ ok: true, changed: false, thread: threadItem(current, true) });
      return;
    }
    const restoredStatus = row.status_before_closed === 'pending' ? 'pending' : 'open';
    const now = new Date().toISOString();
    db.prepare("UPDATE feedback_threads SET status = ?, closed_at = NULL, closed_by = NULL, close_reason = NULL, status_before_closed = NULL, updated_at = ? WHERE id = ?").run(restoredStatus, now, id);
    const updated = db.prepare(`${threadBaseQuery(db)} WHERE t.id = ?`).get(id);
    const thread = threadItem(updated, true);
    broadcast({ type: 'thread.reopened', threadId: id, status: restoredStatus, closedAt: null, closedBy: null, closeReason: null, thread, at: now }, updated.device_id);
    reply.code(200).send({ ok: true, changed: true, thread });
  });

  // 清理状态与手动「立即清理」（与启动/6h 定时任务同一 sweep：先自动结束长期无新内容会话，再清理到期会话）
  function feedbackCleanupPayload() {
    const state = getFeedbackCleanupState(db);
    const settings = feedbackRetentionSettings(db);
    return {
      ok: true,
      intervalHours: settings.cleanupIntervalHours,
      retentionDays: settings.retentionDays,
      closedRetentionDays: settings.closedRetentionDays,
      autoCloseDays: settings.autoCloseDays,
      clientCacheDays: settings.clientCacheDays,
      userCloseEnabled: settings.userCloseEnabled,
      lastCleanupAt: state.lastCleanupAt,
      nextCleanupAt: state.nextCleanupAt,
      lastCleanup: state.lastCleanup,
      running: Boolean(state.running),
    };
  }
  app.get('/cleanup', async () => feedbackCleanupPayload());
  app.post('/cleanup/run', async (request, reply) => {
    const state = getFeedbackCleanupState(db);
    if (typeof state.runner !== 'function') throw new AppError(503, 'CLEANUP_UNAVAILABLE', '清理任务尚未就绪，请稍后重试');
    try { await state.runner('manual'); }
    catch { throw new AppError(503, 'CLEANUP_FAILED', '清理任务执行失败，请稍后重试'); }
    reply.code(200).send(feedbackCleanupPayload());
  });
}
