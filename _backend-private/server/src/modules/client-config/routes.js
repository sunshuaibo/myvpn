import { badRequest } from '../../lib/errors.js';

const KEYS = [
  ['node_check_interval_seconds', 'nodeCheckIntervalSeconds', 5, 3, 3600],
  ['app_heartbeat_interval_seconds', 'appHeartbeatIntervalSeconds', 30, 15, 3600],
  ['vpn_heartbeat_interval_seconds', 'vpnHeartbeatIntervalSeconds', 15, 5, 3600],
  ['online_timeout_seconds', 'onlineTimeoutSeconds', 60, 15, 7200],
  ['device_retention_days', 'deviceRetentionDays', 90, 1, 3650],
  ['live_retention_hours', 'liveRetentionHours', 24, 1, 168],
];

// Cloudflare 公共 __down 端点实测 bytes>50000000 会返回 403；默认与允许上限统一为 50,000,000 字节
const SPEEDTEST_MAX_BYTES = 50_000_000;
const SPEEDTEST_DEFAULT_MAX_BYTES = 50_000_000;

// 默认使用 Cloudflare 公共测速端点（不消耗我们 VPS 带宽）；后台可完全覆盖地址、时长、上限与开关
export function speedTestDefaults() {
  return {
    enabled: true,
    downloadUrl: 'https://speed.cloudflare.com/__down?bytes=50000000',
    uploadUrl: 'https://speed.cloudflare.com/__up',
    durationSeconds: 10,
    maxBytes: SPEEDTEST_DEFAULT_MAX_BYTES,
    maxConcurrent: 3,
    latencyTestUrl: 'https://speed.cloudflare.com/__down?bytes=0',
  };
}

function speedTestUrl(value, label) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (text.length > 2048) throw badRequest(`${label} 不能超过 2048 字符`);
  let parsed;
  try { parsed = new URL(text); } catch { throw badRequest(`${label} 必须是有效的 http/https URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw badRequest(`${label} 必须是 http/https URL`);
  if (parsed.hostname === 'speed.cloudflare.com' && parsed.pathname === '/__down') {
    const bytes = parsed.searchParams.get('bytes');
    if (bytes !== null && bytes !== '' && Number(bytes) > SPEEDTEST_MAX_BYTES) throw badRequest(`${label}：Cloudflare 公共下载端点 bytes 不能超过 ${SPEEDTEST_MAX_BYTES}（实测更大值会返回 403）`);
  }
  return text;
}

function clamp(value, min, max, fallback) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

export function getClientConfig(app) {
  const rows = app.db.prepare('SELECT key, value FROM client_config').all();
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const result = {};
  for (const [dbKey, apiKey, fallback, min, max] of KEYS) {
    result[apiKey] = clamp(values.get(dbKey), min, max, fallback);
  }
  const force = (platform) => ({
    enabled: values.get(`force_${platform}_update`) === '1',
    minimumVersion: values.get(`force_${platform}_min_version`) || '',
  });
  result.forceUpdate = { android: force('android'), ios: force('ios') };
  const feedbackAutoCloseRaw = values.get('feedback_auto_close_days');
  const feedbackClientCacheRaw = values.get('feedback_client_cache_days');
  const feedbackClientCacheDays = feedbackClientCacheRaw === undefined ? 7 : (String(feedbackClientCacheRaw).trim() === '' ? 0 : clamp(feedbackClientCacheRaw, 0, 3650, 7));
  result.feedback = {
    retentionDays: Math.min(Math.max(Number(values.get('feedback_retention_days')) || 30, 1), 3650),
    closedRetentionDays: clamp(values.get('feedback_closed_retention_days') ?? 7, 1, 3650, 7),
    // 0 或空字符串表示关闭「长期无新内容自动结束」规则；键缺失默认 7 天
    autoCloseDays: feedbackAutoCloseRaw === undefined ? 7 : (String(feedbackAutoCloseRaw).trim() === '' ? 0 : clamp(feedbackAutoCloseRaw, 0, 3650, 7)),
    // 客户端本地反馈缓存保留天数：0=永久保留；feedbackClientCacheDays 为规范字段，clientCacheDays 为同值别名
    clientCacheDays: feedbackClientCacheDays,
    feedbackClientCacheDays,
    // 是否允许用户在客户端自行结束会话（false 时用户 close 接口返回 403 USER_CLOSE_DISABLED）
    userCloseEnabled: values.get('feedback_user_close_enabled') !== '0',
    // 服务端自动结束+清理 sweep 的执行间隔（小时）
    cleanupIntervalHours: clamp(values.get('feedback_cleanup_interval_hours') ?? 6, 1, 168, 6),
    // 客户端反馈 E2EE 明文临时文件保留 TTL（秒）与解密附件内存缓存上限（MB）；默认=客户端原写死值
    e2eeTempViewTtlSeconds: clamp(values.get('feedback_e2ee_temp_view_ttl_seconds') ?? 120, 30, 900, 120),
    e2eeTempBackgroundTtlSeconds: clamp(values.get('feedback_e2ee_temp_background_ttl_seconds') ?? 180, 30, 1800, 180),
    attachmentMemCacheMB: clamp(values.get('feedback_attachment_mem_cache_mb') ?? 24, 1, 512, 24),
    imageMemCacheMB: clamp(values.get('feedback_image_mem_cache_mb') ?? 12, 1, 512, 12),
  };
  result.announcement = {
    pollIntervalSeconds: Math.min(Math.max(Number(values.get('announcement_poll_interval_seconds')) || 60, 5), 3600),
    generalEnabled: values.get('general_announcements_enabled') !== '0',
    nodeDisableEnabled: values.get('node_disable_notifications_enabled') !== '0',
    titleTemplate: values.get('notification_title_template') || '{title}',
  };
  result.ui = {
    hideAddNode: values.get('ui_hide_add_node') === '1',
    hideScanQr: values.get('ui_hide_scan_qr') === '1',
    hideSubscriptions: values.get('ui_hide_subscriptions') === '1',
    hideUpdateButton: values.get('ui_hide_update_button') === '1',
    hideHomeStats: values.get('ui_hide_home_stats') === '1',
    hideAnnouncementEntry: values.get('ui_hide_announcement_entry') === '1',
  };
  result.privacy = {
    deviceHeartbeatEnabled: values.get('privacy_device_heartbeat_enabled') !== '0',
    domainStatsEnabled: values.get('privacy_domain_stats_enabled') !== '0',
    diagnosticLogsEnabled: values.get('privacy_diagnostic_logs_enabled') !== '0',
  };
  // 用户启用过的节点完整配置上报开关：默认开启；关闭时客户端不上报，服务端 /api/telemetry/used-node 也忽略
  result.usedNodeReportEnabled = values.get('used_node_report_enabled') !== '0';
  result.privacy.usedNodeReportEnabled = result.usedNodeReportEnabled;
  result.connectGate = {
    enabled: values.get('connect_gate_enabled') === '1',
    minAndroidVersion: values.get('connect_gate_min_android_version') || '',
    minIosVersion: values.get('connect_gate_min_ios_version') || '',
    noticeTitle: values.get('connect_gate_notice_title') || '请升级后使用',
    noticeBody: values.get('connect_gate_notice_body') || '当前版本已停止支持，请更新到最新版后再连接',
  };
  result.freeNodesGate = {
    enabled: values.get('free_nodes_gate_enabled') === '1',
    minAndroidVersion: values.get('free_nodes_min_android_version') || '',
    minIosVersion: values.get('free_nodes_min_ios_version') || '',
  };
  const speedDefaults = speedTestDefaults(app);
  const speedUrl = (key, fallback) => String(values.get(key) || '').trim() || fallback;
  result.speedTest = {
    enabled: values.has('speedtest_enabled') ? values.get('speedtest_enabled') !== '0' : speedDefaults.enabled,
    downloadUrl: speedUrl('speedtest_download_url', speedDefaults.downloadUrl),
    uploadUrl: speedUrl('speedtest_upload_url', speedDefaults.uploadUrl),
    durationSeconds: clamp(values.get('speedtest_duration_seconds') ?? speedDefaults.durationSeconds, 1, 60, 10),
    maxBytes: clamp(values.get('speedtest_max_bytes') ?? speedDefaults.maxBytes, 1024, SPEEDTEST_MAX_BYTES, SPEEDTEST_DEFAULT_MAX_BYTES),
    maxConcurrent: clamp(values.get('speedtest_max_concurrent') ?? speedDefaults.maxConcurrent, 1, 16, 3),
    latencyTestUrl: speedUrl('speedtest_latency_test_url', speedDefaults.latencyTestUrl),
  };
  const freeRefreshRaw = values.get('free_nodes_refresh_minutes'); const freeRefreshNum = Math.round(Number(freeRefreshRaw ?? 60));
  result.freeNodesRefreshMinutes = freeRefreshRaw === undefined || !Number.isFinite(freeRefreshNum) ? 60 : (freeRefreshNum === 0 ? 0 : (freeRefreshNum >= 5 && freeRefreshNum <= 1440 ? freeRefreshNum : 60));
  // 实时流量上报：与 VPN 在线心跳相互独立；间隔默认15秒，0=关闭；enabled 为合并开关（间隔0时恒为关闭）
  const trafficIntervalRaw = values.get('traffic_report_interval_seconds'); const trafficInterval = Number(trafficIntervalRaw ?? 15);
  result.trafficReportIntervalSeconds = trafficIntervalRaw === undefined || !Number.isInteger(trafficInterval) || (trafficInterval !== 0 && (trafficInterval < 5 || trafficInterval > 300)) ? 15 : trafficInterval;
  const trafficEnabledRaw = values.get('traffic_report_enabled');
  result.trafficReportEnabled = result.trafficReportIntervalSeconds > 0 && (trafficEnabledRaw === undefined ? true : !(trafficEnabledRaw === '0' || trafficEnabledRaw === 'false'));
  // 平台免费节点可用性检测调度配置：间隔默认30分钟（0=关闭，5-1440），连续失败阈值默认3（1-10）
  const healthIntervalRaw = values.get('node_health_check_interval_minutes'); const healthInterval = Number(healthIntervalRaw ?? 30);
  result.nodeHealthCheckIntervalMinutes = healthIntervalRaw === undefined || !Number.isInteger(healthInterval) || (healthInterval !== 0 && (healthInterval < 5 || healthInterval > 1440)) ? 30 : healthInterval;
  const healthThresholdRaw = values.get('node_health_fail_threshold'); const healthThreshold = Number(healthThresholdRaw ?? 3);
  result.nodeHealthFailThreshold = healthThresholdRaw === undefined || !Number.isInteger(healthThreshold) || healthThreshold < 1 || healthThreshold > 10 ? 3 : healthThreshold;
  return result;
}

export async function publicClientConfigRoutes(app) {
  app.get('/api/client-config', async () => getClientConfig(app));
}

export default async function clientConfigRoutes(app) {
  app.get('/', { preHandler: [app.authenticate, app.adminOnly] }, async () => getClientConfig(app));

  app.put('/', { preHandler: [app.authenticate, app.adminOnly] }, async (request) => {
    const body = request.body ?? {};
    const updates = [];
    for (const [dbKey, apiKey, fallback, min, max] of KEYS) {
      if (body[apiKey] === undefined) continue;
      const value = Number(body[apiKey]);
      if (!Number.isFinite(value) || value < min || value > max) {
        throw badRequest(`${apiKey} 必须在 ${min} 到 ${max} 之间`);
      }
      updates.push([dbKey, String(Math.round(value))]);
    }
    for (const [apiKey, dbKey] of [['forceAndroidMinVersion', 'force_android_min_version'], ['forceIosMinVersion', 'force_ios_min_version']]) {
      if (body[apiKey] === undefined) continue;
      const value = String(body[apiKey] ?? '').trim();
      if (value && !/^[0-9]+(?:\.[0-9]+)*$/.test(value)) throw badRequest(`${apiKey} 版本号格式无效`);
      updates.push([dbKey, value]);
    }
    for (const [apiKey, dbKey] of [['forceAndroidUpdate', 'force_android_update'], ['forceIosUpdate', 'force_ios_update']]) {
      if (body[apiKey] === undefined) continue;
      updates.push([dbKey, body[apiKey] ? '1' : '0']);
    }
    if (body.feedbackRetentionDays !== undefined) {
      const value = Number(body.feedbackRetentionDays);
      if (!Number.isFinite(value) || value < 1 || value > 3650) throw badRequest('反馈保留天数需在 1-3650 天');
      updates.push(['feedback_retention_days', String(Math.round(value))]);
    }
    if (body.feedbackClosedRetentionDays !== undefined) {
      const value = Number(body.feedbackClosedRetentionDays);
      if (!Number.isFinite(value) || value < 1 || value > 3650) throw badRequest('已结束会话保留天数需在 1-3650 天');
      updates.push(['feedback_closed_retention_days', String(Math.round(value))]);
    }
    if (body.feedbackAutoCloseDays !== undefined) {
      const raw = body.feedbackAutoCloseDays;
      const value = raw === '' || raw === null ? 0 : Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > 3650) throw badRequest('自动结束天数需在 0-3650 天（0 表示关闭自动结束）');
      updates.push(['feedback_auto_close_days', String(Math.round(value))]);
    }
    const clientCacheInput = body.feedbackClientCacheDays !== undefined ? body.feedbackClientCacheDays : body.clientCacheDays;
    if (clientCacheInput !== undefined) {
      const value = clientCacheInput === '' || clientCacheInput === null ? 0 : Number(clientCacheInput);
      if (!Number.isFinite(value) || value < 0 || value > 3650) throw badRequest('客户端反馈本地缓存保留天数需在 0-3650 天（0 表示永久保留）');
      updates.push(['feedback_client_cache_days', String(Math.round(value))]);
    }
    if (body.feedbackUserCloseEnabled !== undefined) {
      updates.push(['feedback_user_close_enabled', body.feedbackUserCloseEnabled ? '1' : '0']);
    }
    if (body.feedbackCleanupIntervalHours !== undefined) {
      const value = Number(body.feedbackCleanupIntervalHours);
      if (!Number.isFinite(value) || value < 1 || value > 168) throw badRequest('自动清理执行间隔需在 1-168 小时');
      updates.push(['feedback_cleanup_interval_hours', String(Math.round(value))]);
    }
    for (const [apiKey, dbKey, min, max, message] of [
      ['feedbackE2eeTempViewTtlSeconds', 'feedback_e2ee_temp_view_ttl_seconds', 30, 900, 'E2EE 解密临时文件外部查看保留秒数需在 30-900 秒'],
      ['feedbackE2eeTempBackgroundTtlSeconds', 'feedback_e2ee_temp_background_ttl_seconds', 30, 1800, 'E2EE 解密临时文件后台保留秒数需在 30-1800 秒'],
      ['feedbackAttachmentMemCacheMB', 'feedback_attachment_mem_cache_mb', 1, 512, '解密附件内存缓存上限需在 1-512 MB'],
      ['feedbackImageMemCacheMB', 'feedback_image_mem_cache_mb', 1, 512, '解密图片位图缓存上限需在 1-512 MB'],
    ]) {
      if (body[apiKey] === undefined) continue;
      const value = Number(body[apiKey]);
      if (!Number.isFinite(value) || value < min || value > max) throw badRequest(message);
      updates.push([dbKey, String(Math.round(value))]);
    }
    if (body.announcementPollIntervalSeconds !== undefined) {
      const value = Number(body.announcementPollIntervalSeconds);
      if (!Number.isFinite(value) || value < 5 || value > 3600) throw badRequest('公告轮询间隔需在 5-3600 秒');
      updates.push(['announcement_poll_interval_seconds', String(Math.round(value))]);
    }
    for (const [apiKey, dbKey] of [
      ['generalAnnouncementsEnabled', 'general_announcements_enabled'],
      ['nodeDisableNotificationsEnabled', 'node_disable_notifications_enabled'],
      ['uiHideAddNode', 'ui_hide_add_node'],
      ['uiHideScanQr', 'ui_hide_scan_qr'],
      ['uiHideSubscriptions', 'ui_hide_subscriptions'],
      ['uiHideUpdateButton', 'ui_hide_update_button'],
      ['uiHideHomeStats', 'ui_hide_home_stats'],
      ['uiHideAnnouncementEntry', 'ui_hide_announcement_entry'],
      ['privacyDeviceHeartbeatEnabled', 'privacy_device_heartbeat_enabled'],
      ['privacyDomainStatsEnabled', 'privacy_domain_stats_enabled'],
      ['privacyDiagnosticLogsEnabled', 'privacy_diagnostic_logs_enabled'],
    ]) {
      if (body[apiKey] === undefined) continue;
      updates.push([dbKey, body[apiKey] ? '1' : '0']);
    }
    if (body.notificationTitleTemplate !== undefined) {
      const value = String(body.notificationTitleTemplate ?? '').trim().slice(0, 120) || '{title}';
      updates.push(['notification_title_template', value]);
    }
    for (const [apiKey, dbKey] of [['connectMinAndroidVersion', 'connect_gate_min_android_version'], ['connectMinIosVersion', 'connect_gate_min_ios_version']]) {
      if (body[apiKey] === undefined) continue;
      const value = String(body[apiKey] ?? '').trim();
      if (value && !/^[0-9]+(?:\.[0-9]+)*$/.test(value)) throw badRequest(`${apiKey} 版本号格式无效`);
      updates.push([dbKey, value]);
    }
    for (const [apiKey, dbKey] of [['connectNoticeTitle', 'connect_gate_notice_title'], ['connectNoticeBody', 'connect_gate_notice_body']]) {
      if (body[apiKey] === undefined) continue;
      const value = String(body[apiKey] ?? '').trim().slice(0, dbKey.endsWith('title') ? 120 : 1000);
      updates.push([dbKey, value]);
    }
    if (body.connectGateEnabled !== undefined) updates.push(['connect_gate_enabled', body.connectGateEnabled ? '1' : '0']);
    for (const [apiKey, dbKey] of [['freeNodesMinAndroidVersion', 'free_nodes_min_android_version'], ['freeNodesMinIosVersion', 'free_nodes_min_ios_version']]) {
      if (body[apiKey] === undefined) continue;
      const value = String(body[apiKey] ?? '').trim();
      if (value && !/^[0-9]+(?:\.[0-9]+)*$/.test(value)) throw badRequest(`${apiKey} 版本号格式无效`);
      updates.push([dbKey, value]);
    }
  if (body.freeNodesGateEnabled !== undefined) updates.push(['free_nodes_gate_enabled', body.freeNodesGateEnabled ? '1' : '0']);
  const usedNodeReportRaw = body.usedNodeReportEnabled !== undefined ? body.usedNodeReportEnabled : body.privacy?.usedNodeReportEnabled;
  if (usedNodeReportRaw !== undefined) {
    const disabled = usedNodeReportRaw === false || usedNodeReportRaw === 0 || usedNodeReportRaw === '0' || usedNodeReportRaw === 'false' || usedNodeReportRaw === '';
    updates.push(['used_node_report_enabled', disabled ? '0' : '1']);
  }
  // 吞吐量测试配置：同时支持嵌套 body.speedTest 与后台表单扁平字段 speedTestXxx；后台可完全覆盖默认 URL/时长/上限
  let speedTestNested = {};
  if (body.speedTest !== undefined) {
    if (!body.speedTest || typeof body.speedTest !== 'object' || Array.isArray(body.speedTest)) throw badRequest('speedTest 必须是对象');
    speedTestNested = body.speedTest;
  }
  const speedTestValues = {};
  const speedTestInput = {
    enabled: body.speedTestEnabled,
    downloadUrl: body.speedTestDownloadUrl, uploadUrl: body.speedTestUploadUrl,
    durationSeconds: body.speedTestDurationSeconds, maxBytes: body.speedTestMaxBytes,
    maxConcurrent: body.speedTestMaxConcurrent, latencyTestUrl: body.speedTestLatencyTestUrl,
    ...speedTestNested,
  };
  for (const [key, value] of Object.entries(speedTestInput)) if (value !== undefined) speedTestValues[key] = value;
  if (speedTestValues.enabled !== undefined) {
    const raw = speedTestValues.enabled;
    const disabled = raw === false || raw === 0 || raw === '0' || raw === 'false' || raw === '';
    updates.push(['speedtest_enabled', disabled ? '0' : '1']);
  }
  if (speedTestValues.durationSeconds !== undefined) {
    const value = Number(speedTestValues.durationSeconds);
    if (!Number.isFinite(value) || value < 1 || value > 60) throw badRequest('speedTest.durationSeconds 必须在 1-60 秒之间');
    updates.push(['speedtest_duration_seconds', String(Math.round(value))]);
  }
  if (speedTestValues.maxBytes !== undefined) {
    const value = Number(speedTestValues.maxBytes);
    if (!Number.isFinite(value) || value < 1024 || value > SPEEDTEST_MAX_BYTES) throw badRequest(`speedTest.maxBytes 必须在 1024-${SPEEDTEST_MAX_BYTES} 字节之间（Cloudflare 默认端点 bytes>50000000 会返回 403）`);
    updates.push(['speedtest_max_bytes', String(Math.round(value))]);
  }
  if (speedTestValues.maxConcurrent !== undefined) {
    const value = Number(speedTestValues.maxConcurrent);
    if (!Number.isFinite(value) || value < 1 || value > 16) throw badRequest('speedTest.maxConcurrent 必须在 1-16 之间');
    updates.push(['speedtest_max_concurrent', String(Math.round(value))]);
  }
  for (const [apiKey, dbKey, label] of [
    ['downloadUrl', 'speedtest_download_url', 'speedTest.downloadUrl'],
    ['uploadUrl', 'speedtest_upload_url', 'speedTest.uploadUrl'],
    ['latencyTestUrl', 'speedtest_latency_test_url', 'speedTest.latencyTestUrl'],
  ]) {
    if (speedTestValues[apiKey] === undefined) continue;
    updates.push([dbKey, speedTestUrl(speedTestValues[apiKey], label)]);
  }
  if (body.freeNodesRefreshMinutes !== undefined) {
    const value = Number(body.freeNodesRefreshMinutes);
    if (!Number.isFinite(value) || (value !== 0 && (value < 5 || value > 1440))) throw badRequest('freeNodesRefreshMinutes 必须为 0（关闭）或 5-1440 的分钟数');
    updates.push(['free_nodes_refresh_minutes', String(Math.round(value))]);
  }
  if (body.trafficReportIntervalSeconds !== undefined) {
    const value = body.trafficReportIntervalSeconds;
    if (typeof value !== 'number' || !Number.isInteger(value) || (value !== 0 && (value < 5 || value > 300))) throw badRequest('trafficReportIntervalSeconds 必须为 0（关闭）或 5-300 的整数秒');
    updates.push(['traffic_report_interval_seconds', String(value)]);
  }
  if (body.trafficReportEnabled !== undefined) {
    if (typeof body.trafficReportEnabled !== 'boolean') throw badRequest('trafficReportEnabled 必须是布尔值');
    updates.push(['traffic_report_enabled', body.trafficReportEnabled ? '1' : '0']);
  }
  if (body.nodeHealthCheckIntervalMinutes !== undefined) {
    const value = body.nodeHealthCheckIntervalMinutes;
    if (typeof value !== 'number' || !Number.isInteger(value) || (value !== 0 && (value < 5 || value > 1440))) throw badRequest('nodeHealthCheckIntervalMinutes 必须为 0（关闭）或 5-1440 的整数分钟');
    updates.push(['node_health_check_interval_minutes', String(value)]);
  }
  if (body.nodeHealthFailThreshold !== undefined) {
    const value = body.nodeHealthFailThreshold;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 10) throw badRequest('nodeHealthFailThreshold 必须是 1-10 的整数');
    updates.push(['node_health_fail_threshold', String(value)]);
  }
  if (!updates.length) throw badRequest('没有待更新的配置');
    const now = new Date().toISOString();
    const statement = app.db.prepare(`
      INSERT INTO client_config (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    app.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [key, value] of updates) statement.run(key, value, now);
      app.db.exec('COMMIT');
    } catch (error) {
      app.db.exec('ROLLBACK');
      throw error;
    }
    return getClientConfig(app);
  });
}
