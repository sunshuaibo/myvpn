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
