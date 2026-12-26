import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createNode, createTestContext, login } from './helpers.js';
import { effectiveVpnOnlineTimeoutSeconds } from '../src/lib/online-status.js';

test('设备心跳进入总览，流量取域名统计数据', async (t) => {
  const { app } = await createTestContext(t);
  const adminSession = await login(app);
  const node = await createNode(app, adminSession);
  const day = new Date().toISOString().slice(0, 10);
  const heartbeat = await app.inject({
    method: 'POST', url: '/api/telemetry/device',
    payload: { deviceId: 'device-test-0001', platform: 'android', appVersion: '1.0.26', deviceModel: 'iQOO Neo11', deviceName: '测试手机', appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' },
  });
  assert.equal(heartbeat.statusCode, 201, heartbeat.body);
  const telemetry = await app.inject({
    method: 'POST', url: '/api/telemetry/domains',
    payload: { day, batchId: 'overview-test', items: [{ host: 'youtube.com', upload: 10, download: 20, requests: 1 }] },
  });
  assert.equal(telemetry.statusCode, 201, telemetry.body);
  const admin = await login(app);
  const overview = await app.inject({ method: 'GET', url: '/api/stats/overview', headers: bearer(admin) });
  assert.equal(overview.statusCode, 200);
  const stats = overview.json();
  assert.equal(stats.devices.total, 1);
  assert.equal(stats.devices.today, 1);
  assert.equal(stats.devices.todayActive, 1);
  assert.equal(stats.deviceTrend.at(-1).count, 1);
  assert.equal(stats.domainTrafficToday.total, 30);
  const live = await app.inject({ method: 'GET', url: '/api/stats/live', headers: bearer(admin) });
  assert.equal(live.statusCode, 200, live.body);
  assert.equal(live.json().softwareOnline, 1);
  assert.equal(live.json().vpnOnline, 1);
  assert.equal(live.json().todayNew, 1);
  assert.equal(live.json().byNode[0].nodeName, '香港 VLESS');
  assert.equal(live.json().devices[0].vpnConnected, true);
  assert.equal(live.json().devices[0].deviceModel, 'iQOO Neo11');
  assert.equal(live.json().devices[0].deviceName, '测试手机');
  const history = await app.inject({ method: 'GET', url: '/api/stats/device-history', headers: bearer(admin) });
  assert.equal(history.statusCode, 200, history.body);
  assert.equal(history.json().daily.at(-1).vpnDevices, 1);
  assert.equal(history.json().byNode[0].devices, 1);
  const nodes = await app.inject({ method: 'GET', url: '/api/nodes', headers: bearer(adminSession) });
  assert.equal(nodes.json().items.find((item) => item.id === node.id).onlineDevices, 1);
});

test('VPN 在线安全余量：有效阈值=max(onlineTimeoutSeconds, vpnHeartbeatIntervalSeconds*3+10)；设备列表/实时统计/节点在线数/反馈详情统一用 last_vpn_at，不受 vpn_connected 列影响', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  const node = await createNode(app, admin);
  // 纯函数直接覆盖阈值公式
  assert.equal(effectiveVpnOnlineTimeoutSeconds({ onlineTimeoutSeconds: 20, vpnHeartbeatIntervalSeconds: 15 }), 55);
  assert.equal(effectiveVpnOnlineTimeoutSeconds({ onlineTimeoutSeconds: 90, vpnHeartbeatIntervalSeconds: 15 }), 90);
  assert.equal(effectiveVpnOnlineTimeoutSeconds({ onlineTimeoutSeconds: 60, vpnHeartbeatIntervalSeconds: 30 }), 100);
  assert.equal(effectiveVpnOnlineTimeoutSeconds({}), 60);

  const deviceId = 'device-online-margin-0001';
  const heartbeat = await app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { deviceId, platform: 'android', appVersion: '1.0.49', deviceModel: 'Pixel Online', deviceName: '在线测试', appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' } });
  assert.equal(heartbeat.statusCode, 201, heartbeat.body);
  let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { onlineTimeoutSeconds: 20, vpnHeartbeatIntervalSeconds: 15 } });
  assert.equal(put.statusCode, 200, put.body);
  const isoAgo = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
  const setTimes = (vpnAgo, appAgo, vpnConnected) => app.db.prepare('UPDATE client_devices SET last_vpn_at = ?, last_app_at = ?, vpn_connected = ? WHERE device_id = ?').run(isoAgo(vpnAgo), isoAgo(appAgo), vpnConnected, deviceId);
  const deviceItem = async () => { const res = await app.inject({ method: 'GET', url: '/api/admin/devices', headers: auth }); assert.equal(res.statusCode, 200, res.body); return res.json().items.find((item) => item.deviceId === deviceId); };
  const live = async () => { const res = await app.inject({ method: 'GET', url: '/api/stats/live', headers: auth }); assert.equal(res.statusCode, 200, res.body); return res.json(); };
  const nodeOnline = async () => { const res = await app.inject({ method: 'GET', url: '/api/nodes', headers: auth }); assert.equal(res.statusCode, 200, res.body); return res.json().items.find((item) => item.id === node.id).onlineDevices; };
  // 反馈详情同样使用安全阈值
  const types = await app.inject({ method: 'GET', url: '/api/feedback/types' });
  const createdFeedback = await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId, categoryId: types.json().items[0].id, description: '在线状态测试' } });
  assert.equal(createdFeedback.statusCode, 201, createdFeedback.body);
  const feedbackId = createdFeedback.json().thread.id;
  const feedbackDeviceOnline = async () => { const res = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${feedbackId}`, headers: auth }); assert.equal(res.statusCode, 200, res.body); return res.json().device.vpnOnline; };

  // 配置 onlineTimeoutSeconds=20 < 心跳15*3+10=55：有效阈值应为 55s
  // 1) last_vpn_at 50s 前（超过配置的20s但在安全阈值55s内），且 App 误上报 vpn_connected=0 → 仍算 VPN 在线
  setTimes(50, 50, 0);
  let item = await deviceItem();
  assert.equal(item.vpnOnline, true, '50s < 有效阈值55s，VPN 应在线');
  assert.equal(item.softwareOnline, false, '软件在线仍按配置的 onlineTimeoutSeconds=20s 判定（50s 前=离线）');
  assert.equal(item.nodeName, '香港 VLESS'); assert.equal(item.nodeKey, 'hk.example.com:443');
  assert.equal(app.db.prepare('SELECT vpn_connected FROM client_devices WHERE device_id = ?').get(deviceId).vpn_connected, 0, '数据库 vpn_connected=0 不应影响可靠判定');
  let stats = await live();
  assert.equal(stats.onlineTimeoutSeconds, 20, '返回的配置超时仍为界面配置值');
  assert.equal(stats.effectiveVpnOnlineTimeoutSeconds, 55, '返回有效 VPN 阈值便于诊断');
  assert.equal(stats.vpnOnline, 1);
  assert.equal(stats.devices.find((d) => d.deviceId === deviceId).vpnConnected, true, '实时统计的 vpnConnected 也由可靠判定派生');
  assert.equal(await nodeOnline(), 1, '节点在线设备数使用有效阈值');
  assert.equal(await feedbackDeviceOnline(), true, '反馈详情 device.vpnOnline 使用有效阈值');

  // 2) last_vpn_at 58s 前（超过安全阈值55s），即使 vpn_connected=1（陈旧 true）也应为离线
  setTimes(58, 50, 1);
  item = await deviceItem();
  assert.equal(item.vpnOnline, false, '58s > 阈值55s 应离线');
  assert.equal(item.nodeName, ''); assert.equal(item.nodeKey, '');
  stats = await live();
  assert.equal(stats.vpnOnline, 0);
  assert.equal(stats.devices.some((d) => d.deviceId === deviceId), false);
  assert.equal(await nodeOnline(), 0);
  assert.equal(await feedbackDeviceOnline(), false);

  // 3) 配置 onlineTimeoutSeconds=90（>=55）：有效阈值取 90s
  put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { onlineTimeoutSeconds: 90 } });
  assert.equal(put.statusCode, 200, put.body);
  setTimes(80, 50, 0);
  item = await deviceItem();
  assert.equal(item.vpnOnline, true, '配置90s且80s < 90s，VPN 在线（vpn_connected=0 不影响）');
  stats = await live();
  assert.equal(stats.effectiveVpnOnlineTimeoutSeconds, 90); assert.equal(stats.vpnOnline, 1); assert.equal(await nodeOnline(), 1); assert.equal(await feedbackDeviceOnline(), true);
  setTimes(95, 50, 0);
  item = await deviceItem();
  assert.equal(item.vpnOnline, false, '95s > 90s 应离线');
  stats = await live();
  assert.equal(stats.vpnOnline, 0); assert.equal(await nodeOnline(), 0); assert.equal(await feedbackDeviceOnline(), false);
});

test('显式下线即时生效：vpnExplicitOff/appExplicitOff 立即清时间戳；普通 vpnConnected:false / appForeground:false 不清；无信号仍按有效阈值超时', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  const deviceId = 'device-explicit-off-0001';
  const post = (payload) => app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { deviceId, platform: 'android', appVersion: '1.0.49', deviceModel: 'Explicit Off Phone', deviceName: '初始设备名', ...payload } });
  const row = () => app.db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(deviceId);
  const item = async () => { const res = await app.inject({ method: 'GET', url: '/api/admin/devices', headers: auth }); assert.equal(res.statusCode, 200, res.body); return res.json().items.find((d) => d.deviceId === deviceId); };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // 初始：VPN + App 都在线
  let res = await post({ appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  let r = row();
  assert.equal(r.vpn_connected, 1); assert.ok(r.last_vpn_at); assert.ok(r.last_app_at);
  const firstVpnAt = r.last_vpn_at;
  let d = await item();
  assert.equal(d.vpnOnline, true); assert.equal(d.softwareOnline, true); assert.equal(d.nodeName, '香港 VLESS');

  // 1) 普通 vpnConnected:false（iOS 前台 App 心跳）不得清 last_vpn_at / vpn_connected；普通 appForeground:false 不得清 last_app_at
  await wait(10);
  res = await post({ appForeground: true, vpnConnected: false });
  assert.equal(res.statusCode, 201, res.body);
  r = row();
  assert.equal(r.last_vpn_at, firstVpnAt, '普通 vpnConnected:false 不得清 last_vpn_at');
  assert.equal(r.vpn_connected, 1, '普通 vpnConnected:false 不得把 vpn_connected 置 0');
  assert.notEqual(r.last_app_at, null);
  const secondAppAt = r.last_app_at;
  d = await item();
  assert.equal(d.vpnOnline, true, 'iOS 前台 App 心跳 vpnConnected:false 时 VPN 仍在线'); assert.equal(d.softwareOnline, true);
  await wait(10);
  res = await post({ appForeground: false, vpnConnected: false });
  assert.equal(res.statusCode, 201, res.body);
  r = row();
  assert.equal(r.last_vpn_at, firstVpnAt, '普通 vpnConnected:false 仍不得清 last_vpn_at');
  assert.equal(r.last_app_at, secondAppAt, '普通 appForeground:false 不得清 last_app_at');
  assert.equal(r.vpn_connected, 1);
  d = await item();
  assert.equal(d.vpnOnline, true); assert.equal(d.softwareOnline, true);

  // 2) vpnExplicitOff=true：立即清 last_vpn_at → NULL、vpn_connected=0；App 在线状态不受影响
  res = await post({ appForeground: true, vpnConnected: false, vpnExplicitOff: true });
  assert.equal(res.statusCode, 201, res.body);
  r = row();
  assert.equal(r.last_vpn_at, null, 'vpnExplicitOff 立即把 last_vpn_at 置 NULL');
  assert.equal(r.vpn_connected, 0, 'vpnExplicitOff 立即把 vpn_connected 置 0');
  assert.notEqual(r.last_app_at, null, '未传 appExplicitOff 时 last_app_at 保持/正常更新');
  d = await item();
  assert.equal(d.vpnOnline, false, '显式 VPN 下线立即生效'); assert.equal(d.softwareOnline, true); assert.equal(d.nodeName, ''); assert.equal(d.nodeKey, '');
  // 普通 vpnConnected:true 重新连接：立即恢复在线
  res = await post({ appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  r = row(); assert.ok(r.last_vpn_at); assert.equal(r.vpn_connected, 1);
  d = await item(); assert.equal(d.vpnOnline, true); assert.equal(d.nodeName, '香港 VLESS');
  const vpnAt = r.last_vpn_at;

  // 3) appExplicitOff=true 且同时 appForeground:true：显式下线优先，立即清 last_app_at；VPN 在线不受影响
  await wait(10);
  res = await post({ appForeground: true, vpnConnected: false, appExplicitOff: true });
  assert.equal(res.statusCode, 201, res.body);
  r = row();
  assert.equal(r.last_app_at, null, 'appExplicitOff 立即把 last_app_at 置 NULL（即使同时带 appForeground:true）');
  assert.equal(r.last_vpn_at, vpnAt, '未传 vpnExplicitOff 时 last_vpn_at 不变');
  assert.equal(r.vpn_connected, 1);
  d = await item(); assert.equal(d.softwareOnline, false, '显式 App 离线立即生效'); assert.equal(d.vpnOnline, true);
  // 正常 appForeground:true 心跳恢复软件在线（普通 vpnConnected:false 仍不影响 VPN）
  res = await post({ appForeground: true, vpnConnected: false });
  assert.equal(res.statusCode, 201, res.body);
  r = row(); assert.ok(r.last_app_at); assert.equal(r.last_vpn_at, vpnAt);
  d = await item(); assert.equal(d.softwareOnline, true); assert.equal(d.vpnOnline, true);

  // 4) 两个显式标记同时为 true（即使同时带 vpnConnected:true/appForeground:true，显式下线优先）；其它字段照常更新
  res = await post({ appForeground: true, vpnConnected: true, vpnExplicitOff: true, appExplicitOff: true, appVersion: '1.0.50', deviceModel: 'Explicit Off Phone v2', deviceName: '更新后的设备名', nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS', uploadBytes: 1234, downloadBytes: 5678 });
  assert.equal(res.statusCode, 201, res.body);
  r = row();
  assert.equal(r.last_vpn_at, null); assert.equal(r.last_app_at, null); assert.equal(r.vpn_connected, 0);
  assert.equal(r.app_version, '1.0.50'); assert.equal(r.device_model, 'Explicit Off Phone v2'); assert.equal(r.device_name, '更新后的设备名');
  assert.equal(r.last_upload_bytes, 1234); assert.equal(r.last_download_bytes, 5678); assert.ok(r.last_seen_at);
  d = await item(); assert.equal(d.vpnOnline, false); assert.equal(d.softwareOnline, false);

  // 5) 无信号超时兜底不变：重新上线后不再发心跳，超过有效阈值后自动离线
  res = await post({ appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  d = await item(); assert.equal(d.vpnOnline, true); assert.equal(d.softwareOnline, true);
  const isoAgo = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
  // 默认 onlineTimeoutSeconds=60、vpnHeartbeatIntervalSeconds=15 → VPN 有效阈值 60s；App 心跳 30s、阈值 60s
  app.db.prepare('UPDATE client_devices SET last_vpn_at = ?, last_app_at = ? WHERE device_id = ?').run(isoAgo(70), isoAgo(70), deviceId);
  d = await item();
  assert.equal(d.vpnOnline, false, '无信号 70s > 有效阈值 60s → 自动离线');
  assert.equal(d.softwareOnline, false, '无信号 70s > onlineTimeoutSeconds 60s → 软件离线');
  assert.equal(row().vpn_connected, 1, '超时离线不改写 vpn_connected 列（显示统一基于可靠时间戳阈值）');
});

test('设备最后离线时间：显式即时记录、超时估算（软件 last_app_at+onlineTimeoutSeconds；VPN last_vpn_at+有效阈值）、重连保留历史、再次离线更新；admin 列表与反馈详情字段/来源标记', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  const post = (deviceId, payload) => app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { deviceId, platform: 'android', appVersion: '1.0.50', deviceModel: 'Offline Time Phone', ...payload } });
  const row = (deviceId) => app.db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(deviceId);
  const item = async (deviceId) => { const res = await app.inject({ method: 'GET', url: '/api/admin/devices', headers: auth }); assert.equal(res.statusCode, 200, res.body); return res.json().items.find((d) => d.deviceId === deviceId); };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const near = (actual, expectedMs, tolerance = 1500) => { assert.ok(actual, '离线时间应有值'); const t = Date.parse(actual); assert.ok(Number.isFinite(t), actual); assert.ok(Math.abs(t - expectedMs) <= tolerance, `${actual} vs expected ${new Date(expectedMs).toISOString()}`); };

  // ── 设备1：显式离线即时记录时刻；普通重连保留历史；再次显式离线更新；反馈详情也带字段 ──
  const d1 = 'device-offline-explicit-0001';
  let res = await post(d1, { appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal((await item(d1)).lastAppOfflineAt, null); assert.equal((await item(d1)).lastVpnOfflineAt, null);
  // 仅 App 显式离线
  const appBefore = Date.now();
  res = await post(d1, { appForeground: false, vpnConnected: false, appExplicitOff: true });
  const appAfter = Date.now();
  assert.equal(res.statusCode, 201, res.body);
  let r = row(d1);
  assert.equal(r.last_app_at, null); assert.equal(r.last_app_offline_source, 'explicit');
  assert.ok(Date.parse(r.last_app_offline_at) >= appBefore - 5 && Date.parse(r.last_app_offline_at) <= appAfter + 5);
  let d = await item(d1);
  assert.equal(d.softwareOnline, false); assert.equal(d.vpnOnline, true);
  assert.equal(d.lastAppOfflineAt, r.last_app_offline_at); assert.equal(d.lastAppOfflineSource, 'explicit'); assert.equal(d.lastAppOfflineEstimated, false);
  assert.equal(d.lastVpnOfflineAt, null); assert.equal(d.lastVpnOfflineSource, null); assert.equal(d.lastVpnOfflineEstimated, false);
  const appExplicitAt = r.last_app_offline_at;
  // 仅 VPN 显式离线（App 仍保持离线）
  await wait(15);
  const vpnBefore = Date.now();
  res = await post(d1, { appForeground: false, vpnConnected: false, vpnExplicitOff: true });
  const vpnAfter = Date.now();
  assert.equal(res.statusCode, 201, res.body);
  r = row(d1);
  assert.equal(r.last_vpn_at, null); assert.equal(r.vpn_connected, 0); assert.equal(r.last_vpn_offline_source, 'explicit');
  assert.ok(Date.parse(r.last_vpn_offline_at) >= vpnBefore - 5 && Date.parse(r.last_vpn_offline_at) <= vpnAfter + 5);
  assert.equal(r.last_app_offline_at, appExplicitAt, '未再次显式 App 离线时不改 App 离线时间');
  d = await item(d1);
  assert.equal(d.vpnOnline, false); assert.equal(d.lastVpnOfflineAt, r.last_vpn_offline_at); assert.equal(d.lastVpnOfflineSource, 'explicit'); assert.equal(d.lastVpnOfflineEstimated, false);
  const vpnExplicitAt = r.last_vpn_offline_at;

  // 普通 online 心跳重连：在线，但保留历史上次离线时间与来源
  await wait(15);
  res = await post(d1, { appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  d = await item(d1);
  assert.equal(d.softwareOnline, true); assert.equal(d.vpnOnline, true);
  assert.equal(d.lastAppOfflineAt, appExplicitAt); assert.equal(d.lastAppOfflineSource, 'explicit'); assert.equal(d.lastAppOfflineEstimated, false);
  assert.equal(d.lastVpnOfflineAt, vpnExplicitAt); assert.equal(d.lastVpnOfflineSource, 'explicit'); assert.equal(d.lastVpnOfflineEstimated, false);
  const fbTypes = await app.inject({ method: 'GET', url: '/api/feedback/types' });
  const fbCreated = await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId: d1, categoryId: fbTypes.json().items[0].id, description: '最后离线字段测试' } });
  assert.equal(fbCreated.statusCode, 201, fbCreated.body);
  const fbDetail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${fbCreated.json().thread.id}`, headers: auth });
  assert.equal(fbDetail.statusCode, 200, fbDetail.body);
  assert.equal(fbDetail.json().device.lastAppOfflineAt, appExplicitAt); assert.equal(fbDetail.json().device.lastAppOfflineSource, 'explicit'); assert.equal(fbDetail.json().device.lastAppOfflineEstimated, false);
  assert.equal(fbDetail.json().device.lastVpnOfflineAt, vpnExplicitAt); assert.equal(fbDetail.json().device.lastVpnOfflineSource, 'explicit'); assert.equal(fbDetail.json().device.lastVpnOfflineEstimated, false);
  // 再次显式离线：离线时间更新为新的当前时刻
  await wait(15);
  const againBefore = Date.now();
  res = await post(d1, { appExplicitOff: true, vpnExplicitOff: true });
  assert.equal(res.statusCode, 201, res.body);
  d = await item(d1);
  assert.ok(d.lastAppOfflineAt > appExplicitAt, '再次离线 App 时间更新'); assert.ok(d.lastVpnOfflineAt > vpnExplicitAt, '再次离线 VPN 时间更新');
  assert.ok(Date.parse(d.lastAppOfflineAt) >= againBefore - 5); assert.ok(Date.parse(d.lastVpnOfflineAt) >= againBefore - 5);
  assert.equal(d.lastAppOfflineSource, 'explicit'); assert.equal(d.lastVpnOfflineSource, 'explicit');

  // ── 设备2：超时估算（不显式上报）；lazy 查询落库；重连保留 timeout 来源；未查询期间超时后重连也能记录 ──
  let put = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { onlineTimeoutSeconds: 20, vpnHeartbeatIntervalSeconds: 15 } });
  assert.equal(put.statusCode, 200, put.body);
  const d2 = 'device-offline-timeout-0002';
  res = await post(d2, { appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  // 软件阈值=20s；VPN 有效阈值=max(20,15*3+10)=55s。先让两者最后心跳都在 50s 前：软件超时离线、VPN 仍在线
  const baseNow = Date.now();
  app.db.prepare('UPDATE client_devices SET last_app_at = ?, last_vpn_at = ?, vpn_connected = 0 WHERE device_id = ?').run(new Date(baseNow - 50_000).toISOString(), new Date(baseNow - 50_000).toISOString(), d2);
  d = await item(d2);
  assert.equal(d.softwareOnline, false, '50s > 软件阈值20s → 软件离线');
  assert.equal(d.vpnOnline, true, '50s < VPN 有效阈值55s → VPN 仍在线');
  near(d.lastAppOfflineAt, baseNow - 50_000 + 20_000, 2000);
  assert.equal(d.lastAppOfflineSource, 'timeout'); assert.equal(d.lastAppOfflineEstimated, true, '超时估算标记');
  assert.equal(d.lastVpnOfflineAt, null, 'VPN 仍在线且此前未离线过');
  r = row(d2);
  assert.equal(r.last_app_offline_at, d.lastAppOfflineAt, 'lazy 查询后超时估算值已持久化'); assert.equal(r.last_app_offline_source, 'timeout');
  assert.equal(r.last_vpn_offline_at, null);
  // 再让最后 VPN 心跳在 60s 前（>55s）→ VPN 超时离线，离线时间=最后心跳+有效阈值55s
  const vpnStaleNow = Date.now();
  const vpnStaleAt = new Date(vpnStaleNow - 60_000).toISOString();
  app.db.prepare('UPDATE client_devices SET last_vpn_at = ? WHERE device_id = ?').run(vpnStaleAt, d2);
  d = await item(d2);
  assert.equal(d.vpnOnline, false);
  near(d.lastVpnOfflineAt, Date.parse(vpnStaleAt) + 55_000, 2000);
  assert.equal(d.lastVpnOfflineSource, 'timeout'); assert.equal(d.lastVpnOfflineEstimated, true);
  assert.equal(row(d2).last_vpn_offline_at, d.lastVpnOfflineAt, 'VPN 超时估算值已落库');
  const timeoutAppAt = d.lastAppOfflineAt; const timeoutVpnAt = d.lastVpnOfflineAt;

  // 重连（普通 online 心跳）：在线但保留上次离线时间为 timeout 估算历史
  res = await post(d2, { appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  d = await item(d2);
  assert.equal(d.softwareOnline, true); assert.equal(d.vpnOnline, true);
  assert.equal(d.lastAppOfflineAt, timeoutAppAt); assert.equal(d.lastAppOfflineSource, 'timeout'); assert.equal(d.lastAppOfflineEstimated, true);
  assert.equal(d.lastVpnOfflineAt, timeoutVpnAt); assert.equal(d.lastVpnOfflineSource, 'timeout'); assert.equal(d.lastVpnOfflineEstimated, true);

  // 模拟“超时离线期间没人查列表，随后设备直接重连”：心跳入库前应补记上一轮超时离线时间，并保留为历史
  await wait(40);
  const silentNow = Date.now();
  const silentAppAt = new Date(silentNow - 25_000).toISOString(); // +20s = silentNow-5s > 上一次 timeoutAppAt
  const silentVpnAt = new Date(silentNow - 60_000).toISOString(); // +55s = silentNow-5s > 上一次 timeoutVpnAt
  app.db.prepare('UPDATE client_devices SET last_app_at = ?, last_vpn_at = ?, vpn_connected = 0 WHERE device_id = ?').run(silentAppAt, silentVpnAt, d2);
  // 不发任何 admin 列表查询，直接普通心跳重连
  res = await post(d2, { appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港 VLESS' });
  assert.equal(res.statusCode, 201, res.body);
  d = await item(d2);
  assert.equal(d.softwareOnline, true); assert.equal(d.vpnOnline, true);
  assert.ok(d.lastAppOfflineAt > timeoutAppAt, '未查询期间软件超时离线也应在重连时补记');
  assert.ok(d.lastVpnOfflineAt > timeoutVpnAt, '未查询期间 VPN 超时离线也应在重连时补记');
  near(d.lastAppOfflineAt, Date.parse(silentAppAt) + 20_000, 2000);
  near(d.lastVpnOfflineAt, Date.parse(silentVpnAt) + 55_000, 2000);
  assert.equal(d.lastAppOfflineSource, 'timeout'); assert.equal(d.lastAppOfflineEstimated, true);
  assert.equal(d.lastVpnOfflineSource, 'timeout'); assert.equal(d.lastVpnOfflineEstimated, true);
  assert.equal(row(d2).last_app_offline_at, d.lastAppOfflineAt); assert.equal(row(d2).last_vpn_offline_at, d.lastVpnOfflineAt);
});
