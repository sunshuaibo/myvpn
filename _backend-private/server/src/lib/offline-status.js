import { effectiveVpnOnlineTimeoutSeconds } from './online-status.js';

// 软件在线严格按配置的 onlineTimeoutSeconds；VPN 在线使用含心跳安全余量的有效阈值。
export function appOnlineTimeoutSeconds(config = {}) {
  const value = Number(config?.onlineTimeoutSeconds);
  return Number.isFinite(value) && value > 0 ? value : 60;
}

// 计算设备在线状态与「最后离线时间」：
// - 在线：保留数据库里历史上次离线时间（上线不清除历史）。
// - 显式离线：数据库已记录即时报文到达时间（source=explicit）。
// - 无信号超时离线：last_at + 有效超时 估算（source=timeout），并标记 estimated。
export function devicePresence(row, config = {}, now = Date.now()) {
  const appTimeoutSeconds = appOnlineTimeoutSeconds(config);
  const vpnTimeoutSeconds = effectiveVpnOnlineTimeoutSeconds(config);
  const appCutoff = new Date(now - appTimeoutSeconds * 1000).toISOString();
  const vpnCutoff = new Date(now - vpnTimeoutSeconds * 1000).toISOString();
  const softwareOnline = Boolean(row?.last_app_at && row.last_app_at >= appCutoff);
  const vpnOnline = Boolean(row?.last_vpn_at && row.last_vpn_at >= vpnCutoff);

  let lastAppOfflineAt = row?.last_app_offline_at || null;
  let lastAppOfflineSource = lastAppOfflineAt ? String(row.last_app_offline_source || '') : '';
  if (!softwareOnline && row?.last_app_at) {
    const heartbeatMs = Date.parse(row.last_app_at);
    if (Number.isFinite(heartbeatMs)) {
      const estimatedAt = new Date(heartbeatMs + appTimeoutSeconds * 1000).toISOString();
      if (!lastAppOfflineAt || estimatedAt > lastAppOfflineAt) {
        lastAppOfflineAt = estimatedAt;
        lastAppOfflineSource = 'timeout';
      }
    }
  }
  let lastVpnOfflineAt = row?.last_vpn_offline_at || null;
  let lastVpnOfflineSource = lastVpnOfflineAt ? String(row.last_vpn_offline_source || '') : '';
  if (!vpnOnline && row?.last_vpn_at) {
    const heartbeatMs = Date.parse(row.last_vpn_at);
    if (Number.isFinite(heartbeatMs)) {
      const estimatedAt = new Date(heartbeatMs + vpnTimeoutSeconds * 1000).toISOString();
      if (!lastVpnOfflineAt || estimatedAt > lastVpnOfflineAt) {
        lastVpnOfflineAt = estimatedAt;
        lastVpnOfflineSource = 'timeout';
      }
    }
  }
  const appOfflineDirty = !softwareOnline && Boolean(row?.last_app_at) && lastAppOfflineSource === 'timeout'
    && (lastAppOfflineAt !== row.last_app_offline_at || lastAppOfflineSource !== row.last_app_offline_source);
  const vpnOfflineDirty = !vpnOnline && Boolean(row?.last_vpn_at) && lastVpnOfflineSource === 'timeout'
    && (lastVpnOfflineAt !== row.last_vpn_offline_at || lastVpnOfflineSource !== row.last_vpn_offline_source);
  return {
    softwareOnline,
    vpnOnline,
    appTimeoutSeconds,
    vpnTimeoutSeconds,
    lastAppOfflineAt,
    lastAppOfflineSource: lastAppOfflineSource || null,
    lastAppOfflineEstimated: lastAppOfflineSource === 'timeout',
    lastVpnOfflineAt,
    lastVpnOfflineSource: lastVpnOfflineSource || null,
    lastVpnOfflineEstimated: lastVpnOfflineSource === 'timeout',
    appOfflineDirty,
    vpnOfflineDirty,
  };
}

// 查询时 lazy 落地超时估算的离线时间，保证之后重新上线仍保留「上次离线」历史。
export function persistOfflineTimes(db, deviceId, presence) {
  if (presence.appOfflineDirty) {
    db.prepare("UPDATE client_devices SET last_app_offline_at = ?, last_app_offline_source = 'timeout' WHERE device_id = ?")
      .run(presence.lastAppOfflineAt, deviceId);
    presence.appOfflineDirty = false;
  }
  if (presence.vpnOfflineDirty) {
    db.prepare("UPDATE client_devices SET last_vpn_offline_at = ?, last_vpn_offline_source = 'timeout' WHERE device_id = ?")
      .run(presence.lastVpnOfflineAt, deviceId);
    presence.vpnOfflineDirty = false;
  }
  return presence;
}
