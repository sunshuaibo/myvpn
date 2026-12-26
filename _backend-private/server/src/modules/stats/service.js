import { notFound } from '../../lib/errors.js';
import { auditItem } from '../audit/service.js';
import { friendlyDeviceModel } from '../../lib/device-model.js';
import { effectiveVpnOnlineTimeoutSeconds, vpnOnlineCutoffIso } from '../../lib/online-status.js';

export function utcDate(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(daysAgo = 0) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString();
}

function beijingDate(date = new Date()) {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function startOfBeijingDay(daysAgo = 0) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return new Date(date.getTime() + 8 * 3600 * 1000 - 8 * 3600 * 1000).toISOString();
}
function beijingDayStartIso(date = beijingDate()) {
  return new Date(`${date}T00:00:00+08:00`).toISOString();
}

function scalar(db, sql, ...params) {
  return Number(db.prepare(sql).get(...params).count);
}

export function registrationStats(db) {
  const total = scalar(db, 'SELECT COUNT(*) AS count FROM users');
  const today = scalar(db, 'SELECT COUNT(*) AS count FROM users WHERE created_at >= ?', startOfUtcDay());
  const last7Days = scalar(db, 'SELECT COUNT(*) AS count FROM users WHERE created_at >= ?', startOfUtcDay(6));
  const rows = db.prepare(`SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS count FROM users
    WHERE created_at >= ? GROUP BY substr(created_at, 1, 10)`).all(startOfUtcDay(13));
  const counts = new Map(rows.map((row) => [row.date, Number(row.count)]));
  const trend = [];
  for (let daysAgo = 13; daysAgo >= 0; daysAgo -= 1) {
    const date = beijingDate(new Date(Date.now() - daysAgo * 86400000));
    trend.push({ date, count: counts.get(date) ?? 0 });
  }
  return { total, today, last7Days, trend };
}

export function deviceStats(db) {
  const todayDay = beijingDate();
  const start = beijingDayStartIso(todayDay);
  const start7 = beijingDayStartIso(beijingDate(new Date(Date.now() - 6 * 86400000)));
  const total = scalar(db, 'SELECT COUNT(*) AS count FROM client_devices');
  const today = scalar(db, 'SELECT COUNT(*) AS count FROM client_devices WHERE first_seen_at >= ?', start);
  const last7Days = scalar(db, 'SELECT COUNT(*) AS count FROM client_devices WHERE first_seen_at >= ?', start7);
  const todayActive = scalar(db, 'SELECT COUNT(DISTINCT device_id) AS count FROM client_device_daily WHERE day = ?', todayDay);
  const rows = db.prepare(`SELECT day, COUNT(DISTINCT device_id) AS count FROM client_device_daily
    WHERE day >= ? GROUP BY day`).all(beijingDate(new Date(Date.now() - 13 * 86400000)));
  const counts = new Map(rows.map((row) => [row.day, Number(row.count)]));
  const trend = [];
  for (let daysAgo = 13; daysAgo >= 0; daysAgo -= 1) {
    const date = beijingDate(new Date(Date.now() - daysAgo * 86400000));
    trend.push({ date, count: counts.get(date) ?? 0 });
  }
  return { total, today, last7Days, todayActive, trend };
}

export function overviewStats(db) {
  const registrations = registrationStats(db);
  const traffic = db.prepare(`SELECT COALESCE(SUM(upload), 0) AS upload, COALESCE(SUM(download), 0) AS download
    FROM daily_usage WHERE usage_date = ?`).get(utcDate());
  const domainTraffic = db.prepare(`SELECT COALESCE(SUM(upload_bytes), 0) AS upload, COALESCE(SUM(download_bytes), 0) AS download
FROM domain_usage_daily WHERE day = ?`).get(beijingDate());
  // 设备流量（心跳/设备侧实时上报累计到设备日表）：按北京日期汇总所有设备，口径与 domainTrafficToday 的 day 一致；
  // 表里已有数据（含验证/历史数据）照实求和，不做设备过滤。与旧 daily_usage 的 trafficToday、域名统计 domainTrafficToday 三套口径并列保留。
  const deviceTraffic = db.prepare(`SELECT COALESCE(SUM(upload_bytes), 0) AS upload, COALESCE(SUM(download_bytes), 0) AS download
FROM client_device_daily WHERE day = ?`).get(beijingDate());
  const devices = deviceStats(db);
  const recentAudit = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 8').all().map(auditItem);
  return {
    users: { total: registrations.total, today: registrations.today, last7Days: registrations.last7Days },
    activeNodes: scalar(db, 'SELECT COUNT(*) AS count FROM nodes WHERE enabled = 1'),
    subscriptions: scalar(db, 'SELECT COUNT(*) AS count FROM subscriptions'),
  trafficToday: { upload: Number(traffic.upload), download: Number(traffic.download), total: Number(traffic.upload) + Number(traffic.download) },
  domainTrafficToday: { upload: Number(domainTraffic.upload), download: Number(domainTraffic.download), total: Number(domainTraffic.upload) + Number(domainTraffic.download) },
  deviceTrafficToday: { upload: Number(deviceTraffic.upload), download: Number(deviceTraffic.download), total: Number(deviceTraffic.upload) + Number(deviceTraffic.download) },
    devices,
    deviceTrend: devices.trend,
    nodes: {
      total: scalar(db, 'SELECT COUNT(*) AS count FROM nodes'),
      enabled: scalar(db, 'SELECT COUNT(*) AS count FROM nodes WHERE enabled = 1'),
    },
    registrationTrend: registrations.trend,
    protocolDistribution: db.prepare('SELECT protocol, COUNT(*) AS count FROM nodes GROUP BY protocol ORDER BY protocol').all().map((row) => ({ protocol: row.protocol, count: Number(row.count) })),
    recentAudit,
  };
}

export function liveStats(db, config) {
  const cutoff = new Date(Date.now() - config.onlineTimeoutSeconds * 1000).toISOString();
  const vpnCutoff = vpnOnlineCutoffIso(config);
  const rows = db.prepare('SELECT * FROM client_devices').all();
  const vpn = rows.filter((row) => row.last_vpn_at && row.last_vpn_at >= vpnCutoff);
  const software = rows.filter((row) => row.last_app_at && row.last_app_at >= cutoff);
  const onlineDetails = rows.filter((row) =>
    (row.last_app_at && row.last_app_at >= cutoff) || (row.last_vpn_at && row.last_vpn_at >= vpnCutoff));
  const vpnIds = new Set(vpn.map((row) => row.device_id));
  const byNodeMap = new Map();
  for (const row of vpn) {
    const key = row.node_key || 'unknown';
    const item = byNodeMap.get(key) || { nodeKey: key, nodeName: row.node_name || '未知节点', devices: 0 };
    item.devices += 1;
    byNodeMap.set(key, item);
  }
  function byVersion(list) {
    const map = new Map();
    for (const row of list) {
      const key = `${row.platform}|${row.app_version}`;
      const item = map.get(key) || { platform: row.platform, appVersion: row.app_version, devices: 0 };
      item.devices += 1;
      map.set(key, item);
    }
    return [...map.values()].sort((a, b) => b.devices - a.devices);
  }
  const todayDay = beijingDate();
  const currentTraffic = vpn.reduce((sum, row) => {
    sum.upload += Number(row.last_upload_bytes || 0);
    sum.download += Number(row.last_download_bytes || 0);
    return sum;
  }, { upload: 0, download: 0 });
  return {
    updatedAt: new Date().toISOString(),
    onlineTimeoutSeconds: config.onlineTimeoutSeconds,
    effectiveVpnOnlineTimeoutSeconds: effectiveVpnOnlineTimeoutSeconds(config),
    currentTraffic: { ...currentTraffic, total: currentTraffic.upload + currentTraffic.download },
    totalDevices: rows.length,
    todayNew: db.prepare('SELECT COUNT(*) AS count FROM client_devices WHERE first_seen_day = ?').get(todayDay).count,
    softwareOnline: software.length,
    vpnOnline: vpn.length,
    byNode: [...byNodeMap.values()].sort((a, b) => b.devices - a.devices),
    byVersion: { software: byVersion(software), vpn: byVersion(vpn) },
    devices: onlineDetails
      .map((row) => ({
        deviceId: row.device_id,
        platform: row.platform,
        appVersion: row.app_version,
        deviceModel: friendlyDeviceModel(row.platform, row.device_model),
        deviceName: row.device_name || '',
        fingerprint: row.fingerprint || '',
        vpnConnected: vpnIds.has(row.device_id),
        nodeKey: row.node_key,
        nodeName: row.node_name,
        lastSeenAt: row.last_seen_at,
        lastAppAt: row.last_app_at,
        lastVpnAt: row.last_vpn_at,
        firstSeenAt: row.first_seen_at,
      }))
      .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt))),
  };
}

export function deviceHistory(db, query = {}) {
  const to = query.to || beijingDate();
  const from = query.from || beijingDate(new Date(Date.now() - 13 * 86400000));
  const rows = db.prepare('SELECT * FROM client_device_daily WHERE day >= ? AND day <= ?').all(from, to);
  const devices = db.prepare('SELECT * FROM client_devices WHERE first_seen_day >= ? AND first_seen_day <= ?').all(from, to);
  const dailyMap = new Map();
  for (let day = from; day <= to; day = beijingDate(new Date(new Date(`${day}T00:00:00+08:00`).getTime() + 86400000))) {
    dailyMap.set(day, { day, newDevices: 0, activeDevices: 0, vpnDevices: 0 });
  }
  const activeSets = new Map();
  const vpnSets = new Map();
  for (const row of rows) {
    if (!dailyMap.has(row.day)) dailyMap.set(row.day, { day: row.day, newDevices: 0, activeDevices: 0, vpnDevices: 0 });
    if (!activeSets.has(row.day)) activeSets.set(row.day, new Set());
    if (!vpnSets.has(row.day)) vpnSets.set(row.day, new Set());
    if (row.app_active || row.vpn_active) activeSets.get(row.day).add(row.device_id);
    if (row.vpn_active) vpnSets.get(row.day).add(row.device_id);
  }
  for (const row of devices) {
    if (dailyMap.has(row.first_seen_day)) dailyMap.get(row.first_seen_day).newDevices += 1;
  }
  for (const [day, item] of dailyMap) {
    item.activeDevices = activeSets.get(day)?.size ?? 0;
    item.vpnDevices = vpnSets.get(day)?.size ?? 0;
  }
  const versionMap = new Map();
  for (const row of rows) {
    const key = `${row.day}|${row.platform}|${row.app_version}`;
    const item = versionMap.get(key) || {
      day: row.day, platform: row.platform, appVersion: row.app_version,
      activeDevices: new Set(), vpnDevices: new Set(),
      sessionSeconds: 0, uploadBytes: 0, downloadBytes: 0,
    };
    if (row.app_active || row.vpn_active) item.activeDevices.add(row.device_id);
    if (row.vpn_active) item.vpnDevices.add(row.device_id);
    item.sessionSeconds += Number(row.session_seconds || 0);
    item.uploadBytes += Number(row.upload_bytes || 0);
    item.downloadBytes += Number(row.download_bytes || 0);
    versionMap.set(key, item);
  }
  const byVersion = [...versionMap.values()].map((item) => ({
    day: item.day, platform: item.platform, appVersion: item.appVersion,
    activeDevices: item.activeDevices.size, vpnDevices: item.vpnDevices.size,
    sessionSeconds: item.sessionSeconds, uploadBytes: item.uploadBytes, downloadBytes: item.downloadBytes,
  }));
  const nodeRows = db.prepare('SELECT * FROM client_device_node_daily WHERE day >= ? AND day <= ?').all(from, to);
  const nodeMap = new Map();
  for (const row of nodeRows) {
    const key = `${row.day}|${row.node_key}`;
    const item = nodeMap.get(key) || {
      day: row.day, nodeKey: row.node_key, nodeName: row.node_name,
      devices: new Set(), sessionSeconds: 0, uploadBytes: 0, downloadBytes: 0,
    };
    item.devices.add(row.device_id);
    item.sessionSeconds += Number(row.session_seconds || 0);
    item.uploadBytes += Number(row.upload_bytes || 0);
    item.downloadBytes += Number(row.download_bytes || 0);
    nodeMap.set(key, item);
  }
  const byNode = [...nodeMap.values()].map((item) => ({
    day: item.day, nodeKey: item.nodeKey, nodeName: item.nodeName, devices: item.devices.size,
    sessionSeconds: item.sessionSeconds, uploadBytes: item.uploadBytes, downloadBytes: item.downloadBytes,
  }));
  return { from, to, daily: [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day)), byVersion, byNode };
}

export function personalStats(db, userId) {
  const now = new Date().toISOString();
  const today = db.prepare('SELECT upload, download FROM daily_usage WHERE user_id = ? AND usage_date = ?').get(userId, utcDate());
  const total = db.prepare(`SELECT COALESCE(SUM(upload), 0) AS upload, COALESCE(SUM(download), 0) AS download
    FROM daily_usage WHERE user_id = ?`).get(userId);
  return {
    subscriptions: scalar(db, 'SELECT COUNT(*) AS count FROM subscriptions WHERE user_id = ?', userId),
    activeSubscriptions: scalar(db, `SELECT COUNT(*) AS count FROM subscriptions WHERE user_id = ?
      AND enabled = 1 AND (expires_at IS NULL OR expires_at > ?)`, userId, now),
    availableNodes: scalar(db, 'SELECT COUNT(*) AS count FROM nodes WHERE enabled = 1'),
    trafficToday: { upload: Number(today?.upload ?? 0), download: Number(today?.download ?? 0) },
    trafficTotal: { upload: Number(total.upload), download: Number(total.download) },
  };
}

export function upsertTraffic(db, { userId, upload, download, date = utcDate() }) {
  if (!db.prepare('SELECT id FROM users WHERE id = ?').get(userId)) throw notFound('流量所属用户不存在');
  db.prepare(`INSERT INTO daily_usage (user_id, usage_date, upload, download, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, usage_date) DO UPDATE SET
    upload = daily_usage.upload + excluded.upload,
    download = daily_usage.download + excluded.download,
    updated_at = excluded.updated_at`).run(userId, date, upload, download, new Date().toISOString());
  const row = db.prepare('SELECT * FROM daily_usage WHERE user_id = ? AND usage_date = ?').get(userId, date);
  return { userId: Number(row.user_id), date: row.usage_date, upload: Number(row.upload), download: Number(row.download), updatedAt: row.updated_at };
}
