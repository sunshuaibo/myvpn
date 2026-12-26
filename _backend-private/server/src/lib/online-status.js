// 设备在线判定：VPN 在线不能只看配置的 onlineTimeoutSeconds（可能被配得比心跳还短）。
// 有效阈值始终至少为 VPN 心跳间隔的 3 倍 + 10 秒安全余量，避免 Doze/省电/网络抖动导致后台误显示未连接。
export function effectiveVpnOnlineTimeoutSeconds(config = {}) {
  const base = Number(config?.onlineTimeoutSeconds);
  const baseTimeout = Number.isFinite(base) && base > 0 ? base : 60;
  const heartbeat = Number(config?.vpnHeartbeatIntervalSeconds);
  const hb = Number.isFinite(heartbeat) && heartbeat > 0 ? heartbeat : 15;
  return Math.max(baseTimeout, hb * 3 + 10);
}

export function vpnOnlineCutoffIso(config = {}, now = Date.now()) {
  return new Date(now - effectiveVpnOnlineTimeoutSeconds(config) * 1000).toISOString();
}

export function isVpnOnline(row, config = {}, now = Date.now()) {
  return Boolean(row?.last_vpn_at && row.last_vpn_at >= vpnOnlineCutoffIso(config, now));
}
