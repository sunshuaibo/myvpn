import { badRequest } from '../../lib/errors.js';
import { getClientConfig } from '../client-config/routes.js';

export const TRAFFIC_REPORT_INTERVAL_DEFAULT = 15;
export const TRAFFIC_REPORT_INTERVAL_MIN_ACTIVE = 5;
export const TRAFFIC_REPORT_INTERVAL_MAX = 300;
export const TRAFFIC_REPORT_MAX_SINGLE_BYTES = 10 * 1024 * 1024 * 1024; // 单次单向上限 10 GiB
export const TRAFFIC_REPORT_RETENTION_DAYS = 7;
export const TRAFFIC_REPORT_AT_WINDOW_MS = 5 * 60 * 1000;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const DEVICE_RE = /^[A-Za-z0-9._-]{8,128}$/;

export function cleanupTrafficReports(db, now = new Date(), retentionDays = TRAFFIC_REPORT_RETENTION_DAYS) {
  const at = now instanceof Date ? now : new Date(now);
  const cutoff = new Date(at.getTime() - retentionDays * 86400 * 1000).toISOString();
  return Number(db.prepare('DELETE FROM traffic_reports WHERE received_at < ?').run(cutoff).changes || 0);
}

export function validateTrafficReport(body, now = new Date()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('流量上报格式无效');
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  if (!DEVICE_RE.test(deviceId)) throw badRequest('deviceId 无效', { field: 'deviceId' });
  if (typeof body.reportId !== 'string' || !UUID_RE.test(body.reportId.trim())) throw badRequest('reportId 必须是标准 UUID（重试保持一致）', { field: 'reportId' });
  const reportId = body.reportId.trim().toLowerCase();
  const parseBytes = (value, field) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > TRAFFIC_REPORT_MAX_SINGLE_BYTES) throw badRequest(`${field} 必须是 0-${TRAFFIC_REPORT_MAX_SINGLE_BYTES} 的整数（非负，单次上限10GB）`, { field });
    return value;
  };
  const uploadBytes = parseBytes(body.uploadBytes, 'uploadBytes'); const downloadBytes = parseBytes(body.downloadBytes, 'downloadBytes');
  if (uploadBytes === 0 && downloadBytes === 0) { /* 允许空增量心跳式上报，只记幂等 */ }
  let nodeKey = null;
  if (body.nodeKey !== undefined && body.nodeKey !== null) {
    if (typeof body.nodeKey !== 'string' || body.nodeKey.trim().length > 255) throw badRequest('nodeKey 必须是不超过 255 字符的字符串', { field: 'nodeKey' });
    nodeKey = body.nodeKey.trim() || null;
  }
  const serverMs = (now instanceof Date ? now : new Date(now)).getTime(); let bucketMs = serverMs;
  if (body.at !== undefined && body.at !== null && body.at !== '') {
    const atMs = typeof body.at === 'number' ? body.at : Date.parse(String(body.at));
    if (!Number.isFinite(atMs)) throw badRequest('at 必须是有效的 ISO 时间或毫秒时间戳', { field: 'at' });
    if (Math.abs(atMs - serverMs) <= TRAFFIC_REPORT_AT_WINDOW_MS) bucketMs = atMs;
  }
  return { deviceId, reportId, uploadBytes, downloadBytes, nodeKey, bucketMs };
}

export function recordTrafficReport(app, body, now = new Date()) {
  const config = getClientConfig(app);
  if (config.trafficReportEnabled === false || Number(config.trafficReportIntervalSeconds) === 0) return { status: 204 };
  const input = validateTrafficReport(body, now);
  const db = app.db;
  const device = db.prepare('SELECT device_id, platform, app_version FROM client_devices WHERE device_id = ?').get(input.deviceId);
  if (!device) return { status: 204 }; // 未注册/不存在设备：沿用忽略策略，不写任何流量
  const policy = db.prepare('SELECT banned, ban_stats FROM device_policies WHERE device_id = ?').get(input.deviceId);
  if (policy?.banned === 1 || policy?.ban_stats === 1) return { status: 204 };
  const receivedAt = (now instanceof Date ? now : new Date(now)).toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT report_id FROM traffic_reports WHERE report_id = ?').get(input.reportId);
    if (existing) { db.exec('COMMIT'); return { status: 200, body: { ok: true, duplicate: true } }; }
    db.prepare('INSERT INTO traffic_reports (report_id, device_id, upload_bytes, download_bytes, received_at) VALUES (?, ?, ?, ?, ?)').run(input.reportId, input.deviceId, input.uploadBytes, input.downloadBytes, receivedAt);
    if (input.uploadBytes > 0 || input.downloadBytes > 0) {
      const minute = new Date(input.bucketMs).toISOString().slice(0, 16) + ':00.000Z';
      db.prepare(`INSERT INTO traffic_minute_stats (minute, upload_bytes, download_bytes) VALUES (?, ?, ?)
        ON CONFLICT(minute) DO UPDATE SET upload_bytes = traffic_minute_stats.upload_bytes + excluded.upload_bytes, download_bytes = traffic_minute_stats.download_bytes + excluded.download_bytes`).run(minute, input.uploadBytes, input.downloadBytes);
      // 增量累加到设备行的“最近/累计”字节，保证实时 liveStats 单调一致；心跳发 0 时保留现值不被清零
      db.prepare('UPDATE client_devices SET last_upload_bytes = last_upload_bytes + ?, last_download_bytes = last_download_bytes + ? WHERE device_id = ?').run(input.uploadBytes, input.downloadBytes, input.deviceId);
      const day = new Date(input.bucketMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
      db.prepare(`INSERT INTO client_device_daily (device_id, day, platform, app_version, app_active, vpn_active, session_seconds, upload_bytes, download_bytes)
        VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)
        ON CONFLICT(device_id, day) DO UPDATE SET upload_bytes = client_device_daily.upload_bytes + excluded.upload_bytes, download_bytes = client_device_daily.download_bytes + excluded.download_bytes`).run(input.deviceId, day, device.platform || 'unknown', device.app_version || 'unknown', input.uploadBytes, input.downloadBytes);
    }
    cleanupTrafficReports(db, now);
    db.exec('COMMIT');
    return { status: 201, body: { ok: true } };
  } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
}

export async function publicTrafficRoutes(app) {
  app.post('/api/telemetry/traffic', async (request, reply) => {
    const result = recordTrafficReport(app, request.body);
    if (result.status === 204) return reply.code(204).send();
    return reply.code(result.status).send(result.body);
  });
}
