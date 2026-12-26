import { badRequest } from '../../lib/errors.js';
import { getClientConfig } from '../client-config/routes.js';
import { friendlyDeviceModel } from '../../lib/device-model.js';
import { lookupIpLocation } from '../../lib/ip-location.js';
import { devicePresence, persistOfflineTimes } from '../../lib/offline-status.js';
import { classificationSnapshot, classifyHost } from '../analytics/routes.js';

const text = (value, max) => String(value ?? '').trim().slice(0, max);

export async function publicDeviceRoutes(app) {
  app.get('/api/device-policy', async (request) => {
    const deviceId = text(request.query?.deviceId, 128);
    if (!deviceId) return { ok: true };
    const row = app.db.prepare('SELECT banned, ban_connect, ban_notifications, ban_stats, assigned_node_id FROM device_policies WHERE device_id = ?').get(deviceId);
    return { banned: row?.banned === 1, banConnect: row?.ban_connect === 1 || row?.banned === 1,
      banNotifications: row?.ban_notifications === 1 || row?.banned === 1,
      banStats: row?.ban_stats === 1 || row?.banned === 1, assignedNodeId: row?.assigned_node_id ? Number(row.assigned_node_id) : null };
  });
}

export default async function deviceAdminRoutes(app) {
  app.get('/', { preHandler: [app.authenticate, app.adminOnly] }, async (request) => {
    const config = getClientConfig(app);
    const nowMs = Date.now();
    const hasPage = request.query?.page !== undefined;
    const page = Math.max(Number(request.query?.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(request.query?.pageSize) || 30, 1), 100);
    const selectRows = `SELECT c.*, p.note AS policy_note, p.banned, p.ban_connect, p.ban_notifications, p.ban_stats, p.assigned_node_id
      FROM client_devices c LEFT JOIN device_policies p ON p.device_id = c.device_id`;
    const search = text(request.query?.search, 128);
    const where = search ? 'WHERE c.device_id LIKE ? OR c.device_model LIKE ? OR c.device_name LIKE ?' : '';
    const params = search ? [`%${search}%`, `%${search}%`, `%${search}%`] : [];
    const rows = hasPage
      ? app.db.prepare(`${selectRows} ${where} ORDER BY c.last_seen_at DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize)
      : app.db.prepare(`${selectRows} ${where} ORDER BY c.last_seen_at DESC LIMIT 500`).all(...params);
    const total = Number(app.db.prepare(`SELECT COUNT(*) AS count FROM client_devices c ${where}`).get(...params).count);
    const locationByIp = new Map();
    await Promise.all([...new Set(rows.map((row) => row.last_ip).filter(Boolean))].map(async (ip) => {
      locationByIp.set(ip, await lookupIpLocation(ip));
    }));
    return {
      pagination: hasPage ? { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } : undefined,
      items: rows.map((row) => {
        // 在线状态统一以可靠时间戳判定；离线时间：显式上报优先，无信号则按最后心跳+有效超时估算并 lazy 落库
        const presence = persistOfflineTimes(app.db, row.device_id, devicePresence(row, config, nowMs));
        const vpnOnline = presence.vpnOnline;
        const softwareOnline = presence.softwareOnline;
        return {
          deviceId: row.device_id,
          platform: row.platform,
          appVersion: row.app_version,
          deviceModel: friendlyDeviceModel(row.platform, row.device_model),
          deviceName: row.device_name || '',
          lastIp: row.last_ip || '',
          ipLocation: locationByIp.get(row.last_ip) || '',
          fingerprint: row.fingerprint || '',
          firstSeenAt: row.first_seen_at,
          firstSeenDay: row.first_seen_day,
          lastSeenAt: row.last_seen_at,
          lastAppAt: row.last_app_at,
          lastVpnAt: row.last_vpn_at,
          softwareOnline,
          vpnOnline,
          lastAppOfflineAt: presence.lastAppOfflineAt || null,
          lastAppOfflineSource: presence.lastAppOfflineSource || null,
          lastAppOfflineEstimated: presence.lastAppOfflineEstimated,
          lastVpnOfflineAt: presence.lastVpnOfflineAt || null,
          lastVpnOfflineSource: presence.lastVpnOfflineSource || null,
          lastVpnOfflineEstimated: presence.lastVpnOfflineEstimated,
          nodeKey: vpnOnline ? (row.node_key || '') : '',
          nodeName: vpnOnline ? (row.node_name || '') : '',
          note: row.policy_note || '',
          banned: row.banned === 1,
          banConnect: row.ban_connect === 1,
          banNotifications: row.ban_notifications === 1,
          banStats: row.ban_stats === 1,
          assignedNodeId: row.assigned_node_id ? Number(row.assigned_node_id) : null,
        };
      }),
    };
  });

  app.patch('/:deviceId/policy', { preHandler: [app.authenticate, app.adminOnly] }, async (request) => {
    const deviceId = text(request.params.deviceId, 128);
    const device = app.db.prepare('SELECT device_id FROM client_devices WHERE device_id = ?').get(deviceId);
    if (!device) throw badRequest('设备不存在');
    const body = request.body || {};
    const note = text(body.note, 500);
    const banned = body.banned === true ? 1 : 0;
    const banConnect = body.banConnect === true ? 1 : 0;
    const banNotifications = body.banNotifications === true ? 1 : 0;
    const banStats = body.banStats === true ? 1 : 0;
    const assignedNodeId = body.assignedNodeId === undefined || body.assignedNodeId === null || body.assignedNodeId === ''
      ? null : Number(body.assignedNodeId);
    if (assignedNodeId !== null && (!Number.isInteger(assignedNodeId) || assignedNodeId < 1)) throw badRequest('节点 ID 无效');
    app.db.prepare(`INSERT INTO device_policies (device_id, note, banned, ban_connect, ban_notifications, ban_stats, assigned_node_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET note = excluded.note, banned = excluded.banned,
        ban_connect = excluded.ban_connect, ban_notifications = excluded.ban_notifications,
        ban_stats = excluded.ban_stats, assigned_node_id = excluded.assigned_node_id, updated_at = excluded.updated_at`).run(
      deviceId, note, banned, banConnect, banNotifications, banStats, assignedNodeId, new Date().toISOString()
    );
    return { ok: true };
  });

  app.get('/:deviceId/history', { preHandler: [app.authenticate, app.adminOnly] }, async (request) => {
    const deviceId = text(request.params.deviceId, 128);
    if (!/^[A-Za-z0-9._-]{8,128}$/.test(deviceId)) throw badRequest('deviceId 无效');
    const rawDays = request.query?.days === undefined || request.query?.days === '' ? 7 : Number(request.query.days);
    if (!Number.isInteger(rawDays) || ![1, 7, 30].includes(rawDays)) throw badRequest('days 仅支持 1、7 或 30');
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - (rawDays - 1) * 86400000).toISOString().slice(0, 10);
    const deviceRow = app.db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(deviceId);
    const domainRows = app.db.prepare(`SELECT day, host, requests, upload_bytes, download_bytes
      FROM device_domain_usage_daily WHERE device_id = ? AND day >= ? AND day <= ?
      ORDER BY day DESC, requests DESC, download_bytes DESC, host ASC`).all(deviceId, from, today);
    const activityRows = app.db.prepare(`SELECT day, platform, app_version, app_active, vpn_active, session_seconds, upload_bytes, download_bytes
      FROM client_device_daily WHERE device_id = ? AND day >= ? AND day <= ? ORDER BY day DESC`).all(deviceId, from, today);
    const nodeRows = app.db.prepare(`SELECT day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes
      FROM client_device_node_daily WHERE device_id = ? AND day >= ? AND day <= ? ORDER BY day DESC, session_seconds DESC, node_key ASC`).all(deviceId, from, today);
    const snapshot = classificationSnapshot(app.db);
    const groups = new Map();
    const ensureGroup = (day) => { if (!groups.has(day)) groups.set(day, { day, domains: [], activity: null, nodes: [] }); return groups.get(day); };
    let totalRequests = 0; let totalUpload = 0; let totalDownload = 0; const hosts = new Set();
    for (const row of domainRows) {
      const group = ensureGroup(row.day); const category = classifyHost(row.host, snapshot);
      const requests = Number(row.requests || 0); const upload = Number(row.upload_bytes || 0); const download = Number(row.download_bytes || 0);
      group.domains.push({ host: row.host, category: category.category, categoryName: category.categoryName, categoryLabel: category.categoryLabel, categoryDisplayName: category.categoryDisplayName, categoryColor: category.categoryColor, categoryRuleId: category.categoryRuleId, requests, upload, download });
      totalRequests += requests; totalUpload += upload; totalDownload += download; hosts.add(row.host);
    }
    const activityList = activityRows.map((row) => ({
      day: row.day, platform: row.platform, appVersion: row.app_version,
      appActive: Number(row.app_active) === 1, vpnActive: Number(row.vpn_active) === 1,
      sessionSeconds: Number(row.session_seconds || 0), upload: Number(row.upload_bytes || 0), download: Number(row.download_bytes || 0),
    }));
    const nodeDaily = nodeRows.map((row) => ({
      day: row.day, nodeKey: row.node_key, nodeName: row.node_name || '', platform: row.platform, appVersion: row.app_version,
      vpnActive: Number(row.vpn_active) === 1, sessionSeconds: Number(row.session_seconds || 0), upload: Number(row.upload_bytes || 0), download: Number(row.download_bytes || 0),
    }));
    for (const activity of activityList) ensureGroup(activity.day).activity = activity;
    for (const node of nodeDaily) ensureGroup(node.day).nodes.push(node);
    const daily = [...groups.values()].sort((a, b) => b.day.localeCompare(a.day)).map((group) => {
      const requests = group.domains.reduce((sum, item) => sum + item.requests, 0);
      const upload = group.domains.reduce((sum, item) => sum + item.upload, 0);
      const download = group.domains.reduce((sum, item) => sum + item.download, 0);
      return { ...group, summary: { domainCount: group.domains.length, requests, upload, download } };
    });
    return {
      deviceId, days: rawDays, from, to: today,
      device: deviceRow ? {
        deviceId: deviceRow.device_id, platform: deviceRow.platform, appVersion: deviceRow.app_version,
        deviceModel: friendlyDeviceModel(deviceRow.platform, deviceRow.device_model), deviceName: deviceRow.device_name || '',
        lastIp: deviceRow.last_ip || '', lastSeenAt: deviceRow.last_seen_at,
      } : null,
      daily, activity: activityList, nodeDaily,
      totals: {
        requests: totalRequests, upload: totalUpload, download: totalDownload, domainCount: hosts.size,
        appActiveDays: activityList.filter((item) => item.appActive).length,
        vpnActiveDays: activityList.filter((item) => item.vpnActive).length,
        sessionSeconds: activityList.reduce((sum, item) => sum + item.sessionSeconds, 0),
      },
    };
  });

  app.delete('/:deviceId', { preHandler: [app.authenticate, app.adminOnly] }, async (request, reply) => {
    const deviceId = text(request.params.deviceId, 128);
    if (!deviceId) throw badRequest('设备 ID 无效');
    app.db.prepare('DELETE FROM device_policies WHERE device_id = ?').run(deviceId);
    app.db.prepare('DELETE FROM client_devices WHERE device_id = ?').run(deviceId);
    reply.code(204).send();
  });

  app.get('/candidates', { preHandler: [app.authenticate, app.adminOnly] }, async () => {
    const groups = app.db.prepare(`
      SELECT fingerprint, COUNT(*) AS count FROM client_devices
      WHERE fingerprint != '' GROUP BY fingerprint HAVING COUNT(*) > 1
      ORDER BY count DESC LIMIT 50
    `).all();
    const items = groups.map((group) => ({
      fingerprint: group.fingerprint,
      count: Number(group.count),
      devices: app.db.prepare(`
        SELECT device_id, platform, app_version, device_model, device_name, first_seen_day,
               last_seen_at, last_vpn_at
        FROM client_devices WHERE fingerprint = ? ORDER BY last_seen_at DESC
      `).all(group.fingerprint).map((row) => ({
        deviceId: row.device_id,
        platform: row.platform,
        appVersion: row.app_version,
        deviceModel: friendlyDeviceModel(row.platform, row.device_model),
        deviceName: row.device_name,
        firstSeenDay: row.first_seen_day,
        lastSeenAt: row.last_seen_at,
        lastVpnAt: row.last_vpn_at,
      })),
    }));
    return { items };
  });

  app.post('/merge', { preHandler: [app.authenticate, app.adminOnly] }, async (request) => {
    const sourceId = text(request.body?.sourceDeviceId, 128);
    const targetId = text(request.body?.targetDeviceId, 128);
    if (!sourceId || !targetId || sourceId === targetId) throw badRequest('源设备和目标设备无效');
    const source = app.db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(sourceId);
    const target = app.db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(targetId);
    if (!source || !target) throw badRequest('设备不存在');
    if (source.platform !== target.platform) throw badRequest('只允许合并同平台设备');

    app.db.exec('BEGIN IMMEDIATE');
    try {
      const mergeDaily = app.db.prepare(`
        INSERT INTO client_device_daily
          (device_id, day, platform, app_version, app_active, vpn_active, session_seconds, upload_bytes, download_bytes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id, day) DO UPDATE SET
          platform = excluded.platform, app_version = excluded.app_version,
          app_active = MAX(client_device_daily.app_active, excluded.app_active),
          vpn_active = MAX(client_device_daily.vpn_active, excluded.vpn_active),
          session_seconds = client_device_daily.session_seconds + excluded.session_seconds,
          upload_bytes = client_device_daily.upload_bytes + excluded.upload_bytes,
          download_bytes = client_device_daily.download_bytes + excluded.download_bytes
      `);
      for (const row of app.db.prepare('SELECT * FROM client_device_daily WHERE device_id = ?').all(sourceId)) {
        mergeDaily.run(targetId, row.day, row.platform, row.app_version, row.app_active, row.vpn_active, row.session_seconds, row.upload_bytes, row.download_bytes);
      }
      app.db.prepare('DELETE FROM client_device_daily WHERE device_id = ?').run(sourceId);

      const mergeNode = app.db.prepare(`
        INSERT INTO client_device_node_daily
          (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(device_id, day, node_key) DO UPDATE SET
          node_name = excluded.node_name, platform = excluded.platform, app_version = excluded.app_version,
          session_seconds = client_device_node_daily.session_seconds + excluded.session_seconds,
          upload_bytes = client_device_node_daily.upload_bytes + excluded.upload_bytes,
          download_bytes = client_device_node_daily.download_bytes + excluded.download_bytes
      `);
      for (const row of app.db.prepare('SELECT * FROM client_device_node_daily WHERE device_id = ?').all(sourceId)) {
        mergeNode.run(targetId, row.day, row.node_key, row.node_name, row.platform, row.app_version, row.session_seconds, row.upload_bytes, row.download_bytes);
      }
      app.db.prepare('DELETE FROM client_device_node_daily WHERE device_id = ?').run(sourceId);

      app.db.prepare(`INSERT OR IGNORE INTO announcement_receipts (announcement_id, device_id, received_at)
        SELECT announcement_id, ?, received_at FROM announcement_receipts WHERE device_id = ?`).run(targetId, sourceId);
      app.db.prepare('DELETE FROM announcement_receipts WHERE device_id = ?').run(sourceId);

      const update = app.db.prepare(`UPDATE client_devices SET
        first_seen_at = MIN(first_seen_at, ?), first_seen_day = MIN(COALESCE(first_seen_day, ''), COALESCE(?, '')),
        last_seen_at = MAX(last_seen_at, ?), last_app_at = MAX(COALESCE(last_app_at, ''), COALESCE(?, '')),
        last_vpn_at = MAX(COALESCE(last_vpn_at, ''), COALESCE(?, '')),
        device_model = CASE WHEN device_model = '' THEN ? ELSE device_model END,
        device_name = CASE WHEN device_name = '' THEN ? ELSE device_name END,
        fingerprint = CASE WHEN fingerprint = '' THEN ? ELSE fingerprint END
        WHERE device_id = ?`);
      update.run(source.first_seen_at, source.first_seen_day, source.last_seen_at, source.last_app_at, source.last_vpn_at,
        source.device_model, source.device_name, source.fingerprint, targetId);
      app.db.prepare('DELETE FROM client_devices WHERE device_id = ?').run(sourceId);
      app.db.exec('COMMIT');
    } catch (error) {
      app.db.exec('ROLLBACK');
      throw error;
    }
    return { ok: true, targetDeviceId: targetId, mergedDeviceId: sourceId };
  });
}
