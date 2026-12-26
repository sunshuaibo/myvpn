import { badRequest } from '../../lib/errors.js';
import { getClientConfig } from '../client-config/routes.js';
import { effectiveVpnOnlineTimeoutSeconds } from '../../lib/online-status.js';
import { devicePresence } from '../../lib/offline-status.js';

const text = (value, max) => String(value ?? '').trim().slice(0, max);
const number = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};
function beijingDay(date = new Date()) {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function publicDeviceRoutes(app) {
  app.post('/api/telemetry/device', async (request, reply) => {
    const body = request.body;
    if (getClientConfig(app).privacy?.deviceHeartbeatEnabled === false) return reply.code(204).send();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('设备心跳格式无效');
    const deviceId = text(body.deviceId, 128);
    if (!/^[A-Za-z0-9._-]{8,128}$/.test(deviceId)) throw badRequest('deviceId 无效');
    const policy = app.db.prepare('SELECT banned, ban_stats FROM device_policies WHERE device_id = ?').get(deviceId);
    if (policy?.banned === 1 || policy?.ban_stats === 1) return reply.code(204).send();
    const platform = ['android', 'ios', 'unknown'].includes(body.platform) ? body.platform : 'unknown';
    const appVersion = text(body.appVersion, 64) || 'unknown';
    const nodeKey = text(body.nodeKey, 255) || null;
    const deviceModel = text(body.deviceModel, 160);
    const deviceName = text(body.deviceName, 160);
    const fingerprint = text(body.fingerprint, 160);
    const lastIp = text(request.ip, 64);
    const nodeName = text(body.nodeName, 255) || null;
    const appForeground = body.appForeground === true;
    // 显式下线标记：只有客户端明确告知“VPN 已断开”/“App 已离开前台”才立即清时间戳；
    // 普通 vpnConnected:false / appForeground:false 可能只是 App 前台心跳或省略字段，不能当作下线。
    const vpnExplicitOff = body.vpnExplicitOff === true;
    const appExplicitOff = body.appExplicitOff === true;
    const appActive = appForeground && !appExplicitOff;
    const isPlaceholderNode = Boolean((nodeName && nodeName.includes('请升级到最新版')) || (nodeKey && /^127\.0\.0\.1:1(?:$|[/?#])/.test(nodeKey)));
    const vpnConnected = body.vpnConnected === true && !isPlaceholderNode && !vpnExplicitOff;
    const sessionSeconds = Math.min(number(body.sessionSeconds), 86400);
    const uploadBytes = Math.min(number(body.uploadBytes), 9_000_000_000_000);
    const downloadBytes = Math.min(number(body.downloadBytes), 9_000_000_000_000);
    const now = new Date().toISOString();
    const day = beijingDay();
    const initialCursor = Number(app.db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM announcements WHERE kind = 'general'").get().id);
    const prior = app.db.prepare(`SELECT last_app_at, last_vpn_at, last_app_offline_at, last_app_offline_source, last_vpn_offline_at, last_vpn_offline_source
      FROM client_devices WHERE device_id = ?`).get(deviceId);
    const clientConfig = getClientConfig(app);
    const vpnOnlineTimeout = effectiveVpnOnlineTimeoutSeconds(clientConfig);
    const priorPresence = prior ? devicePresence(prior, clientConfig, Date.parse(now)) : null;
    const wasVpnOnline = priorPresence?.vpnOnline === true;
    // 先承接历史/超时估算的上次离线时间；显式下线再以当前时刻覆盖
    let nextAppOfflineAt = priorPresence?.lastAppOfflineAt ?? null;
    let nextAppOfflineSource = priorPresence?.lastAppOfflineSource ?? '';
    let nextVpnOfflineAt = priorPresence?.lastVpnOfflineAt ?? null;
    let nextVpnOfflineSource = priorPresence?.lastVpnOfflineSource ?? '';
    if (appExplicitOff) { nextAppOfflineAt = now; nextAppOfflineSource = 'explicit'; }
    if (vpnExplicitOff) { nextVpnOfflineAt = now; nextVpnOfflineSource = 'explicit'; }

    app.db.prepare(`
      INSERT INTO client_devices
        (device_id, platform, app_version, first_seen_at, last_seen_at, last_app_at, last_vpn_at,
         vpn_connected, node_key, node_name, first_seen_day, last_upload_bytes, last_download_bytes, device_model, device_name, fingerprint, last_ip, announcement_cursor,
         last_app_offline_at, last_app_offline_source, last_vpn_offline_at, last_vpn_offline_source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET
        platform = excluded.platform,
        app_version = excluded.app_version,
        last_seen_at = excluded.last_seen_at,
        last_app_at = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(excluded.last_app_at, client_devices.last_app_at) END,
        last_vpn_at = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(excluded.last_vpn_at, client_devices.last_vpn_at) END,
        last_app_offline_at = COALESCE(excluded.last_app_offline_at, client_devices.last_app_offline_at),
        last_app_offline_source = CASE WHEN excluded.last_app_offline_at IS NOT NULL THEN excluded.last_app_offline_source ELSE client_devices.last_app_offline_source END,
        last_vpn_offline_at = COALESCE(excluded.last_vpn_offline_at, client_devices.last_vpn_offline_at),
        last_vpn_offline_source = CASE WHEN excluded.last_vpn_offline_at IS NOT NULL THEN excluded.last_vpn_offline_source ELSE client_devices.last_vpn_offline_source END,
        vpn_connected = CASE
          WHEN ? = 1 THEN 0
          WHEN excluded.vpn_connected = 1 THEN 1
          ELSE client_devices.vpn_connected END,
        node_key = COALESCE(excluded.node_key, client_devices.node_key),
        node_name = COALESCE(excluded.node_name, client_devices.node_name),
        first_seen_day = COALESCE(client_devices.first_seen_day, excluded.first_seen_day),
        last_upload_bytes = CASE WHEN excluded.last_upload_bytes > 0 THEN excluded.last_upload_bytes ELSE client_devices.last_upload_bytes END,
        last_download_bytes = CASE WHEN excluded.last_download_bytes > 0 THEN excluded.last_download_bytes ELSE client_devices.last_download_bytes END,
        device_model = excluded.device_model,
        device_name = excluded.device_name,
        fingerprint = CASE WHEN excluded.fingerprint != '' THEN excluded.fingerprint ELSE client_devices.fingerprint END,
        last_ip = excluded.last_ip
    `).run(
      deviceId, platform, appVersion, now, now,
      appActive ? now : null, vpnConnected ? now : null,
      vpnConnected ? 1 : 0, nodeKey, nodeName, day, uploadBytes, downloadBytes, deviceModel, deviceName, fingerprint, lastIp, initialCursor,
      nextAppOfflineAt, nextAppOfflineSource, nextVpnOfflineAt, nextVpnOfflineSource,
      appExplicitOff ? 1 : 0, vpnExplicitOff ? 1 : 0, vpnExplicitOff ? 1 : 0
    );

    app.db.prepare(`
      INSERT INTO client_device_daily
        (device_id, day, platform, app_version, app_active, vpn_active, session_seconds, upload_bytes, download_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id, day) DO UPDATE SET
        platform = excluded.platform,
        app_version = excluded.app_version,
        app_active = MAX(client_device_daily.app_active, excluded.app_active),
        vpn_active = MAX(client_device_daily.vpn_active, excluded.vpn_active),
        session_seconds = client_device_daily.session_seconds + excluded.session_seconds,
        upload_bytes = client_device_daily.upload_bytes + excluded.upload_bytes,
        download_bytes = client_device_daily.download_bytes + excluded.download_bytes
    `).run(
      deviceId, day, platform, appVersion,
      appActive ? 1 : 0, vpnConnected ? 1 : 0,
      sessionSeconds, uploadBytes, downloadBytes
    );

    if (vpnConnected && nodeKey) {
      app.db.prepare(`
        INSERT INTO client_device_node_daily
          (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(device_id, day, node_key) DO UPDATE SET
          node_name = excluded.node_name,
          platform = excluded.platform,
          app_version = excluded.app_version,
          session_seconds = client_device_node_daily.session_seconds + excluded.session_seconds,
          upload_bytes = client_device_node_daily.upload_bytes + excluded.upload_bytes,
          download_bytes = client_device_node_daily.download_bytes + excluded.download_bytes
      `).run(deviceId, day, nodeKey, nodeName || '', platform, appVersion, sessionSeconds, uploadBytes, downloadBytes);
    }

    if (vpnConnected && !wasVpnOnline) {
      const recentSuccess = app.db.prepare(`SELECT 1 FROM crashes
        WHERE ip = ? AND device = ? AND message LIKE 'event:connect_success%' AND created_at >= ? LIMIT 1`)
        .get(lastIp, deviceModel, new Date(Date.now() - vpnOnlineTimeout * 1000).toISOString());
      if (!recentSuccess) {
        app.db.prepare(`INSERT INTO crashes (platform, app_version, device, os_version, message, stack, ip)
          VALUES (?, ?, ?, '', ?, '', ?)`).run(
          platform, appVersion, deviceModel,
          `event:connect_success node=${nodeName || nodeKey || ''} source=heartbeat`, lastIp
        );
      }
    }

    if (vpnConnected && (uploadBytes > 0 || downloadBytes > 0)) {
      const minute = now.slice(0, 16) + ':00.000Z';
      app.db.prepare(`
        INSERT INTO traffic_minute_stats (minute, upload_bytes, download_bytes)
        VALUES (?, ?, ?)
        ON CONFLICT(minute) DO UPDATE SET
          upload_bytes = traffic_minute_stats.upload_bytes + excluded.upload_bytes,
          download_bytes = traffic_minute_stats.download_bytes + excluded.download_bytes
      `).run(minute, uploadBytes, downloadBytes);
    }

    reply.code(201).send({ ok: true });
  });
}
