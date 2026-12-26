import { createHash } from 'node:crypto';
import { badRequest } from '../../lib/errors.js';
import { canonicalNodeKey, parseNodeKey } from './observed.js';
import { getClientConfig } from '../client-config/routes.js';

export const USED_NODE_PROTOCOLS = ['vless', 'vmess', 'anytls', 'trojan', 'hysteria2', 'shadowsocks'];
const CREDENTIAL_FINGERPRINT_FIELDS = ['uuid', 'password', 'auth', 'method', 'username', 'privateKey', 'publicKey', 'shortId', 'short_id', 'obfsPassword', 'obfs-password', 'alterId', 'flow'];
const DEVICE_ID_RE = /^[A-Za-z0-9._-]{8,128}$/;

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function credentialFingerprint(protocol, config) {
  const credentials = {};
  for (const key of CREDENTIAL_FINGERPRINT_FIELDS) {
    const value = config[key];
    if (value === undefined || value === null) continue;
    const normalized = typeof value === 'string' ? value.trim() : value;
    if (normalized === '') continue;
    credentials[key] = normalized;
  }
  return createHash('sha256').update(`${protocol}|${stableStringify(credentials)}`).digest('hex');
}

function nonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }

function validateProtocolCredentials(protocol, config) {
  if (protocol === 'vless' || protocol === 'vmess') {
    if (!nonEmptyString(config.uuid)) throw badRequest(`node.config.uuid 必填（${protocol}）`, { field: 'node.config.uuid' });
  } else if (protocol === 'trojan') {
    if (!nonEmptyString(config.password)) throw badRequest('node.config.password 必填（trojan）', { field: 'node.config.password' });
  } else if (protocol === 'hysteria2') {
    if (!nonEmptyString(config.password) && !nonEmptyString(config.auth)) throw badRequest('node.config.password 或 node.config.auth 必填（hysteria2）', { field: 'node.config.password' });
  } else if (protocol === 'anytls') {
    if (!nonEmptyString(config.password)) throw badRequest('node.config.password 必填（anytls）', { field: 'node.config.password' });
  } else if (protocol === 'shadowsocks') {
    if (!nonEmptyString(config.method) || !nonEmptyString(config.password)) throw badRequest('node.config.method 与 node.config.password 必填（shadowsocks）', { field: 'node.config' });
  }
}

export function normalizeUsedNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) throw badRequest('node 必须是对象', { field: 'node' });
  if (typeof node.name !== 'string') throw badRequest('node.name 必填', { field: 'node.name' });
  const nodeName = node.name.trim();
  if (!nodeName || nodeName.length > 120) throw badRequest('node.name 必填且不能超过 120 字符', { field: 'node.name' });
  if (typeof node.protocol !== 'string') throw badRequest('node.protocol 必填', { field: 'node.protocol' });
  const protocol = node.protocol.trim().toLowerCase();
  if (!USED_NODE_PROTOCOLS.includes(protocol)) throw badRequest('node.protocol 不支持（仅支持 vless/vmess/anytls/trojan/hysteria2/shadowsocks）', { field: 'node.protocol' });
  if (typeof node.server !== 'string') throw badRequest('node.server 必填', { field: 'node.server' });
  const rawServer = node.server.trim();
  if (!rawServer || rawServer.length > 253) throw badRequest('node.server 必填且不能超过 253 字符', { field: 'node.server' });
  if (!Number.isInteger(node.port) || node.port < 1 || node.port > 65535) throw badRequest('node.port 必须是 1-65535 的整数', { field: 'node.port' });
  const nodeKey = canonicalNodeKey(rawServer, node.port);
  if (!nodeKey) throw badRequest('node.server 或 node.port 格式无效', { field: 'node.server' });
  const parsed = parseNodeKey(nodeKey); const server = parsed.server; const port = parsed.port;
  const config = node.config;
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw badRequest('node.config 必须是对象', { field: 'node.config' });
  let configJson;
  try { configJson = JSON.stringify(config); } catch { throw badRequest('node.config 无法序列化', { field: 'node.config' }); }
  if (configJson.length > 32768) throw badRequest('node.config 不能超过 32KB', { field: 'node.config' });
  validateProtocolCredentials(protocol, config);
  let shareLink = null;
  if (node.shareLink !== undefined && node.shareLink !== null) {
    if (typeof node.shareLink !== 'string') throw badRequest('node.shareLink 必须是字符串', { field: 'node.shareLink' });
    shareLink = node.shareLink.trim() || null;
    if (shareLink && shareLink.length > 8192) throw badRequest('node.shareLink 不能超过 8192 字符', { field: 'node.shareLink' });
  }
  const fingerprint = credentialFingerprint(protocol, config);
  return { name: nodeName, protocol, server, port, nodeKey, config, configJson, shareLink, fingerprint };
}

export function recordUsedNode(db, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求格式无效');
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  if (!DEVICE_ID_RE.test(deviceId)) throw badRequest('deviceId 无效', { field: 'deviceId' });
  const normalizedNode = normalizeUsedNode(body.node);
  const { name: nodeName, protocol, server, port, nodeKey, configJson, shareLink, fingerprint } = normalizedNode;
  const now = new Date().toISOString();
  const existing = db.prepare(`SELECT * FROM observed_node_configs WHERE server = ? AND port = ? AND protocol = ? AND credential_fingerprint = ?`).get(server, port, protocol, fingerprint);
  if (existing) {
    let devices = [];
    try { const parsedDevices = JSON.parse(existing.device_ids_json || '[]'); if (Array.isArray(parsedDevices)) devices = parsedDevices.filter((item) => typeof item === 'string'); } catch { devices = []; }
    if (!devices.includes(deviceId)) devices.push(deviceId);
    if (devices.length > 500) devices = devices.slice(-500);
    db.prepare(`UPDATE observed_node_configs SET node_key = ?, node_name = ?, config_json = ?, share_link = COALESCE(?, share_link),
      last_device_id = ?, last_seen_at = ?, report_count = report_count + 1, device_ids_json = ?
      WHERE id = ?`).run(nodeKey, nodeName, configJson, shareLink, deviceId, now, JSON.stringify(devices), existing.id);
    const updated = db.prepare('SELECT id, report_count FROM observed_node_configs WHERE id = ?').get(existing.id);
    return { created: false, id: Number(updated.id), nodeKey, protocol, reportCount: Number(updated.report_count), deviceCount: devices.length, lastSeenAt: now };
  }
  const result = db.prepare(`INSERT INTO observed_node_configs
    (server, port, protocol, credential_fingerprint, node_key, node_name, config_json, share_link, last_device_id, first_device_id, first_seen_at, last_seen_at, report_count, device_ids_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`).run(
    server, port, protocol, fingerprint, nodeKey, nodeName, configJson, shareLink, deviceId, deviceId, now, now, JSON.stringify([deviceId]),
  );
  return { created: true, id: Number(result.lastInsertRowid), nodeKey, protocol, reportCount: 1, deviceCount: 1, lastSeenAt: now };
}

export async function publicUsedNodeRoutes(app) {
  app.post('/api/telemetry/used-node', async (request, reply) => {
    if (getClientConfig(app).usedNodeReportEnabled === false) return reply.code(202).send({ ok: true, ignored: true });
    const result = recordUsedNode(app.db, request.body);
    reply.code(result.created ? 201 : 200).send({ ok: true, id: result.id, nodeKey: result.nodeKey, protocol: result.protocol, reportCount: result.reportCount, deviceCount: result.deviceCount, duplicate: !result.created });
  });
}
