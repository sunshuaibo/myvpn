import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createTestContext, login } from './helpers.js';

const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const dayOffset = (offset) => new Date(Date.parse(`${today()}T00:00:00Z`) - offset * 86400000).toISOString().slice(0, 10);

test('域名上报可选 deviceId：设备明细入库、全局只计一次、旧客户端兼容、非法 deviceId/隐私开关生效', async (t) => {
  const { app } = await createTestContext(t);
  const day = today();
  const deviceA = 'history-device-0001'; const deviceB = 'history-device-0002';
  const post = (payload) => app.inject({ method: 'POST', url: '/api/telemetry/domains', payload });
  const a1 = { day, batchId: 'dev-a-1', deviceId: deviceA, items: [
    { host: 'ip:162.159.207.0', upload: 10, download: 20, requests: 5 },
    { host: 'SF26-Sign.DouyinStatic.com', upload: 30, download: 300, requests: 3 },
  ] };
  assert.equal((await post(a1)).statusCode, 201);
  assert.equal((await post({ day, batchId: 'dev-a-2', deviceId: deviceA, items: [{ host: 'ip:162.159.207.0', upload: 1, download: 2, requests: 2 }] })).statusCode, 201);
  assert.equal((await post({ day, batchId: 'dev-b-1', deviceId: deviceB, items: [{ host: 'ip:162.159.207.0', upload: 5, download: 6, requests: 4 }] })).statusCode, 201);
  // 旧客户端不携带 deviceId：仅进全局
  assert.equal((await post({ day, batchId: 'legacy-1', items: [{ host: 'legacy-only.example', upload: 1, download: 1, requests: 2 }] })).statusCode, 201);
  // 重复 batchId（重试）不重复写设备表/全局表
  const duplicate = await post(a1); assert.equal(duplicate.statusCode, 200); assert.equal(duplicate.json().duplicate, true);

  const globalIp = app.db.prepare('SELECT requests, upload_bytes, download_bytes FROM domain_usage_daily WHERE day = ? AND host = ?').get(day, 'ip:162.159.207.0');
  assert.deepEqual({ requests: globalIp.requests, upload: globalIp.upload_bytes, download: globalIp.download_bytes }, { requests: 11, upload: 16, download: 28 });
  const deviceRows = app.db.prepare('SELECT device_id, host, requests, upload_bytes, download_bytes FROM device_domain_usage_daily WHERE day = ? ORDER BY device_id, host').all(day);
  const rowA = deviceRows.find((row) => row.device_id === deviceA && row.host === 'ip:162.159.207.0');
  const rowB = deviceRows.find((row) => row.device_id === deviceB && row.host === 'ip:162.159.207.0');
  assert.deepEqual({ requests: rowA.requests, upload: rowA.upload_bytes, download: rowA.download_bytes }, { requests: 7, upload: 11, download: 22 });
  assert.equal(rowB.requests, 4);
  assert.ok(deviceRows.some((row) => row.device_id === deviceA && row.host === 'sf26-sign.douyinstatic.com' && row.requests === 3), 'host 应规范化后写入设备表');
  assert.equal(app.db.prepare("SELECT COUNT(*) AS count FROM device_domain_usage_daily WHERE host = 'legacy-only.example'").get().count, 0, '无 deviceId 的旧客户端不写设备表');
  const legacy = app.db.prepare("SELECT requests FROM domain_usage_daily WHERE day = ? AND host = 'legacy-only.example'").get(day); assert.equal(legacy.requests, 2);

  // 非法 deviceId 拒绝
  assert.equal((await post({ day, batchId: 'bad-id-1', deviceId: 'bad id', items: [{ host: 'x.example', requests: 1 }] })).statusCode, 400);
  assert.equal((await post({ day, batchId: 'bad-id-2', deviceId: 'short', items: [{ host: 'x.example', requests: 1 }] })).statusCode, 400);
  // 隐私开关关闭：带/不带 deviceId 都不入库（202 ignored）
  app.db.prepare("INSERT INTO client_config (key, value) VALUES ('privacy_domain_stats_enabled', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
  const ignored = await post({ day, batchId: 'private-off', deviceId: 'history-device-0003', items: [{ host: 'ignored.example', requests: 9 }] });
  assert.equal(ignored.statusCode, 202); assert.equal(ignored.json().ignored, true);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS count FROM device_domain_usage_daily WHERE device_id = 'history-device-0003'").get().count, 0);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS count FROM domain_usage_daily WHERE host = 'ignored.example'").get().count, 0);
});

test('设备访问历史：days=1/7/30 过滤、域名分类、每日汇总、设备活跃/节点记录与空结果', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app); const auth = bearer(admin); const deviceId = 'history-device-0001';
  const todayDay = today(); const yesterday = dayOffset(1); const threeDaysAgo = dayOffset(3); const eightDaysAgo = dayOffset(8); const thirtyOneDaysAgo = dayOffset(31);
  const heartbeat = await app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { deviceId, platform: 'ios', appVersion: '1.0.44', deviceModel: 'iPhone18,4', deviceName: '测试访问历史', appForeground: true, vpnConnected: true, nodeKey: 'hk.example.com:443', nodeName: '香港节点' } });
  assert.equal(heartbeat.statusCode, 201, heartbeat.body);
  const putDaily = app.db.prepare(`INSERT INTO client_device_daily (device_id, day, platform, app_version, app_active, vpn_active, session_seconds, upload_bytes, download_bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(device_id, day) DO UPDATE SET app_active = excluded.app_active, vpn_active = excluded.vpn_active,
    session_seconds = excluded.session_seconds, upload_bytes = excluded.upload_bytes, download_bytes = excluded.download_bytes`);
  putDaily.run(deviceId, todayDay, 'ios', '1.0.44', 1, 1, 3661, 111, 222);
  putDaily.run(deviceId, yesterday, 'ios', '1.0.43', 1, 0, 120, 5, 6);
  app.db.prepare('DELETE FROM client_device_node_daily WHERE device_id = ?').run(deviceId);
  app.db.prepare(`INSERT INTO client_device_node_daily (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(deviceId, todayDay, 'hk.example.com:443', '香港节点', 'ios', '1.0.44', 3600, 100, 200);
  const post = (day, batchId, items) => app.inject({ method: 'POST', url: '/api/telemetry/domains', payload: { day, batchId, deviceId, items } });
  assert.equal((await post(todayDay, 'hist-today', [
    { host: 'ip:162.159.207.0', requests: 5, upload: 10, download: 20 },
    { host: 'sf26-sign.douyinstatic.com', requests: 3, upload: 30, download: 300 },
    { host: 'unknown-history.example', requests: 2, upload: 2, download: 2 },
  ])).statusCode, 201);
  assert.equal((await post(yesterday, 'hist-yesterday', [{ host: 'github.com', requests: 4, upload: 40, download: 400 }])).statusCode, 201);
  assert.equal((await post(threeDaysAgo, 'hist-3d', [{ host: 'www.google.com', requests: 1, upload: 1, download: 1 }])).statusCode, 201);
  assert.equal((await post(eightDaysAgo, 'hist-8d', [{ host: 'old-history.example', requests: 6, upload: 6, download: 6 }])).statusCode, 201);
  assert.equal((await post(thirtyOneDaysAgo, 'hist-31d', [{ host: 'too-old-history.example', requests: 9, upload: 9, download: 9 }])).statusCode, 201);

  const unauth = await app.inject({ method: 'GET', url: `/api/admin/devices/${deviceId}/history?days=7` }); assert.equal(unauth.statusCode, 401);
  for (const bad of ['0', '5', '31', 'abc', '7.5']) { const res = await app.inject({ method: 'GET', url: `/api/admin/devices/${deviceId}/history?days=${bad}`, headers: auth }); assert.equal(res.statusCode, 400, `days=${bad}`); }
  const badDevice = await app.inject({ method: 'GET', url: '/api/admin/devices/bad%20id/history?days=7', headers: auth }); assert.equal(badDevice.statusCode, 400);

  const res7 = await app.inject({ method: 'GET', url: `/api/admin/devices/${deviceId}/history?days=7`, headers: auth });
  assert.equal(res7.statusCode, 200, res7.body); const d7 = res7.json();
  assert.equal(d7.deviceId, deviceId); assert.equal(d7.days, 7); assert.equal(d7.from, dayOffset(6)); assert.equal(d7.to, todayDay);
  assert.equal(d7.device.platform, 'ios'); assert.equal(d7.device.appVersion, '1.0.44'); assert.equal(d7.device.deviceName, '测试访问历史');
  assert.ok(d7.device.deviceModel && d7.device.deviceModel !== 'unknown');
  assert.deepEqual(d7.daily.map((group) => group.day), [todayDay, yesterday, threeDaysAgo]);
  const todayGroup = d7.daily[0];
  assert.deepEqual(todayGroup.summary, { domainCount: 3, requests: 10, upload: 42, download: 322 });
  const byHost = new Map(todayGroup.domains.map((item) => [item.host, item]));
  assert.equal(byHost.get('ip:162.159.207.0').category, 'stun'); assert.match(byHost.get('ip:162.159.207.0').categoryDisplayName, /STUN/);
  assert.equal(byHost.get('sf26-sign.douyinstatic.com').category, 'app'); assert.match(byHost.get('sf26-sign.douyinstatic.com').categoryDisplayName, /抖音/);
  assert.equal(byHost.get('sf26-sign.douyinstatic.com').categoryColor.startsWith('#'), true);
  assert.equal(byHost.get('unknown-history.example').category, 'unknown');
  assert.equal(byHost.get('ip:162.159.207.0').requests, 5); assert.equal(byHost.get('ip:162.159.207.0').upload, 10); assert.equal(byHost.get('ip:162.159.207.0').download, 20);
  assert.equal(todayGroup.activity.appActive, true); assert.equal(todayGroup.activity.vpnActive, true); assert.equal(todayGroup.activity.sessionSeconds, 3661); assert.equal(todayGroup.activity.upload, 111); assert.equal(todayGroup.activity.download, 222);
  assert.equal(todayGroup.nodes.length, 1); assert.equal(todayGroup.nodes[0].nodeName, '香港节点'); assert.equal(todayGroup.nodes[0].sessionSeconds, 3600); assert.equal(todayGroup.nodes[0].vpnActive, true);
  const yesterdayGroup = d7.daily[1]; assert.equal(yesterdayGroup.activity.vpnActive, false); assert.equal(yesterdayGroup.domains[0].host, 'github.com');
  assert.deepEqual(d7.totals, { requests: 15, upload: 83, download: 723, domainCount: 5, appActiveDays: 2, vpnActiveDays: 1, sessionSeconds: 3781 });
  assert.equal(d7.activity.length, 2); assert.equal(d7.nodeDaily.length, 1);

  const res1 = await app.inject({ method: 'GET', url: `/api/admin/devices/${deviceId}/history?days=1`, headers: auth }); assert.equal(res1.statusCode, 200); const d1 = res1.json();
  assert.deepEqual(d1.daily.map((group) => group.day), [todayDay]); assert.equal(d1.totals.requests, 10); assert.equal(d1.totals.sessionSeconds, 3661);
  const res30 = await app.inject({ method: 'GET', url: `/api/admin/devices/${deviceId}/history?days=30`, headers: auth }); assert.equal(res30.statusCode, 200); const d30 = res30.json();
  assert.ok(d30.daily.some((group) => group.day === eightDaysAgo)); assert.ok(!d30.daily.some((group) => group.day === thirtyOneDaysAgo)); assert.equal(d30.from, dayOffset(29));
  const defaults = await app.inject({ method: 'GET', url: `/api/admin/devices/${deviceId}/history`, headers: auth }); assert.equal(defaults.statusCode, 200); assert.equal(defaults.json().days, 7);

  // 全局排行保持只计一次（今天的设备上报总量 10，不因设备明细翻倍）
  const globalToday = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${todayDay}&to=${todayDay}`, headers: auth }); assert.equal(globalToday.statusCode, 200); assert.equal(globalToday.json().total.requests, 10);

  const empty = await app.inject({ method: 'GET', url: '/api/admin/devices/no-such-history-device/history?days=7', headers: auth });
  assert.equal(empty.statusCode, 200, empty.body); const dEmpty = empty.json();
  assert.deepEqual(dEmpty.daily, []); assert.deepEqual(dEmpty.activity, []); assert.deepEqual(dEmpty.nodeDaily, []); assert.equal(dEmpty.device, null);
  assert.deepEqual(dEmpty.totals, { requests: 0, upload: 0, download: 0, domainCount: 0, appActiveDays: 0, vpnActiveDays: 0, sessionSeconds: 0 });
});
