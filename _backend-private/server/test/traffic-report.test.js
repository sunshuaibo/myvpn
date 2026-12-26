import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createTestContext, login } from './helpers.js';
import { recordTrafficReport, cleanupTrafficReports, validateTrafficReport, TRAFFIC_REPORT_MAX_SINGLE_BYTES } from '../src/modules/analytics/traffic.js';

const U = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const minutes = (db) => db.prepare('SELECT minute, upload_bytes, download_bytes FROM traffic_minute_stats ORDER BY minute').all().map((r) => ({ ...r }));
const deviceRow = (db, id) => db.prepare('SELECT * FROM client_devices WHERE device_id = ?').get(id);
const dailyRow = (db, id) => db.prepare('SELECT upload_bytes, download_bytes FROM client_device_daily WHERE device_id = ?').get(id);

test('实时流量配置：默认15秒、范围0或5-300、trafficReportEnabled 合并、公开 config 与 announcements/active 同步、非法400', async (t) => {
  const { app } = await createTestContext(t, { nodeImportScheduler: false }); const admin = await login(app); const auth = bearer(admin);
  let pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json();
  assert.equal(pub.trafficReportIntervalSeconds, 15); assert.equal(pub.trafficReportEnabled, true);
  assert.equal(pub.vpnHeartbeatIntervalSeconds, 15, '原有 VPN 在线心跳间隔保持默认独立');
  let active = (await app.inject({ method: 'GET', url: '/api/announcements/active' })).json(); assert.equal(active.trafficReportIntervalSeconds, 15); assert.equal(active.trafficReportEnabled, true); assert.ok(Array.isArray(active.items));
  assert.equal((await app.inject({ method: 'PUT', url: '/api/admin/client-config', payload: { trafficReportIntervalSeconds: 30 } })).statusCode, 401);
  for (const value of [5, 15, 30, 300]) { const r = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportIntervalSeconds: value } }); assert.equal(r.statusCode, 200, r.body); pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.trafficReportIntervalSeconds, value); assert.equal(pub.trafficReportEnabled, true); }
  let r = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportIntervalSeconds: 0 } }); assert.equal(r.statusCode, 200); pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.trafficReportIntervalSeconds, 0); assert.equal(pub.trafficReportEnabled, false, '0 即关闭');
  active = (await app.inject({ method: 'GET', url: '/api/announcements/active' })).json(); assert.equal(active.trafficReportIntervalSeconds, 0); assert.equal(active.trafficReportEnabled, false);
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportIntervalSeconds: 15, trafficReportEnabled: true } });
  r = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportEnabled: false } }); assert.equal(r.statusCode, 200); pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.trafficReportEnabled, false); assert.equal(pub.trafficReportIntervalSeconds, 15);
  r = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportEnabled: true } }); assert.equal(r.statusCode, 200); pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.trafficReportEnabled, true);
  for (const bad of [4, 301, -1, 5.5, 'abc', null]) { const res = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportIntervalSeconds: bad } }); assert.equal(res.statusCode, 400, `${bad} ${res.body}`); }
  for (const bad of ['true', 1, null]) { const res = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportEnabled: bad } }); assert.equal(res.statusCode, 400, `${bad} ${res.body}`); }
  pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.trafficReportIntervalSeconds, 15); assert.equal(pub.trafficReportEnabled, true, '非法请求不改变配置');
});

test('独立流量上报：幂等 reportId、分钟桶累加、device last 字节与 live 数据、at±5min、非法400、设备不存在/ban/开关关闭204、旧心跳兼容且0不清零', async (t) => {
  const { app } = await createTestContext(t, { nodeImportScheduler: false }); const db = app.db; const admin = await login(app); const auth = bearer(admin);
  const postHeartbeat = (payload) => app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { deviceId: 'traffic-device-0001', platform: 'ios', appVersion: '1.0.46', appForeground: true, vpnConnected: true, nodeKey: 'a.example.com:443', nodeName: 'A', ...payload } });
  assert.equal((await postHeartbeat({ uploadBytes: 0, downloadBytes: 0 })).statusCode, 201);
  assert.equal(deviceRow(db, 'traffic-device-0001').last_upload_bytes, 0);
  const postTraffic = (payload, headers = {}) => app.inject({ method: 'POST', url: '/api/telemetry/traffic', headers, payload: { deviceId: 'traffic-device-0001', ...payload } });
  // 首次 201，分钟桶 & device last & daily 累加
  let r = await postTraffic({ reportId: U(1), nodeKey: 'a.example.com:443', uploadBytes: 1000, downloadBytes: 2000 }); assert.equal(r.statusCode, 201, r.body); assert.deepEqual(r.json(), { ok: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM traffic_reports').get().c, 1);
  let row = deviceRow(db, 'traffic-device-0001'); assert.equal(row.last_upload_bytes, 1000); assert.equal(row.last_download_bytes, 2000); assert.deepEqual({ ...dailyRow(db, 'traffic-device-0001') }, { upload_bytes: 1000, download_bytes: 2000 });
  let mins = minutes(db); assert.equal(mins.length, 1); assert.equal(mins[0].upload_bytes, 1000); assert.equal(mins[0].download_bytes, 2000); const firstMinute = mins[0].minute;
  // 重复 reportId（即使金额不同）200 duplicate 不重复累计
  r = await postTraffic({ reportId: U(1).toUpperCase(), uploadBytes: 9999, downloadBytes: 9999 }); assert.equal(r.statusCode, 200, r.body); assert.deepEqual(r.json(), { ok: true, duplicate: true });
  row = deviceRow(db, 'traffic-device-0001'); assert.equal(row.last_upload_bytes, 1000); assert.equal(row.last_download_bytes, 2000); assert.equal(minutes(db)[0].upload_bytes, 1000); assert.deepEqual({ ...dailyRow(db, 'traffic-device-0001') }, { upload_bytes: 1000, download_bytes: 2000 });
  // 新 report 增量累加（含0值一侧）
  r = await postTraffic({ reportId: U(2), uploadBytes: 500, downloadBytes: 0 }); assert.equal(r.statusCode, 201); row = deviceRow(db, 'traffic-device-0001'); assert.equal(row.last_upload_bytes, 1500); assert.equal(row.last_download_bytes, 2000); mins = minutes(db); assert.equal(mins.reduce((a, m) => a + m.upload_bytes, 0), 1500); assert.equal(mins.reduce((a, m) => a + m.download_bytes, 0), 2000);
  // 新版客户端：device heartbeat 发 0，不清空 traffic 累的 last_*，也不重复加 minute
  r = await postHeartbeat({ uploadBytes: 0, downloadBytes: 0 }); assert.equal(r.statusCode, 201); row = deviceRow(db, 'traffic-device-0001'); assert.equal(row.last_upload_bytes, 1500); assert.equal(row.last_download_bytes, 2000); assert.equal(minutes(db).reduce((a, m) => a + m.upload_bytes, 0), 1500, 'heartbeat 0 不应重复累计');
  // 旧客户端：device heartbeat 仍按旧行为累加 minute/daily；last_* 替换为旧心跳上报值
  await postHeartbeat({ uploadBytes: 300, downloadBytes: 400 }); row = deviceRow(db, 'traffic-device-0001'); assert.equal(row.last_upload_bytes, 300); assert.equal(row.last_download_bytes, 400); assert.equal(minutes(db).reduce((a, m) => a + m.upload_bytes, 0), 1800); assert.equal(minutes(db).reduce((a, m) => a + m.download_bytes, 0), 2400);
  // at 在 ±5min 内用 at 分钟；超窗回退接收时间；直接调 service 精确控制 now
  const T = new Date('2026-12-26T12:00:00.000Z'); const d2 = { deviceId: 'traffic-device-0002' };
  await app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { ...d2, platform: 'android', appVersion: '1.0.46', appForeground: true, vpnConnected: true } });
  let res = recordTrafficReport(app, { ...d2, reportId: U(10), uploadBytes: 7, downloadBytes: 8, at: '2026-12-26T11:58:30.000Z' }, T); assert.equal(res.status, 201); assert.ok(db.prepare('SELECT 1 FROM traffic_minute_stats WHERE minute = ?').get('2026-12-26T11:58:00.000Z'));
  res = recordTrafficReport(app, { ...d2, reportId: U(11), uploadBytes: 9, downloadBytes: 10, at: '2026-12-26T11:00:00.000Z' }, T); assert.equal(res.status, 201); assert.equal(db.prepare('SELECT upload_bytes FROM traffic_minute_stats WHERE minute = ?').get('2026-12-26T12:00:00.000Z').upload_bytes, 9, '超出±5min的 at 回退接收时间桶');
  // 非法值 400 且不落库
  const countReportsBefore = db.prepare('SELECT COUNT(*) AS c FROM traffic_reports').get().c; const minsBefore = minutes(db);
  const bads = [
    { reportId: U(20), uploadBytes: -1, downloadBytes: 0 }, { reportId: U(21), uploadBytes: 0, downloadBytes: 2.5 }, { reportId: U(22), uploadBytes: '100', downloadBytes: 0 },
    { reportId: U(23), uploadBytes: TRAFFIC_REPORT_MAX_SINGLE_BYTES + 1, downloadBytes: 0 }, { reportId: U(24), uploadBytes: 0, downloadBytes: 0, at: 'not-a-date' },
    { reportId: U(25), uploadBytes: 0, downloadBytes: 0, nodeKey: 123 }, { reportId: 'not-a-uuid', uploadBytes: 1, downloadBytes: 1 }, { uploadBytes: 1, downloadBytes: 1 },
  ];
  for (const bad of bads) { const rr = await postTraffic(bad); assert.equal(rr.statusCode, 400, `${JSON.stringify(bad)} -> ${rr.statusCode} ${rr.body}`); }
  assert.equal((await app.inject({ method: 'POST', url: '/api/telemetry/traffic', payload: { deviceId: 'x', reportId: U(26), uploadBytes: 1, downloadBytes: 1 } })).statusCode, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM traffic_reports').get().c, countReportsBefore); assert.deepEqual(minutes(db), minsBefore);
  // 设备不存在 / 被 ban(banned/ban_stats) → 204 不落库
  for (const [evidence, deviceId] of [['missing', 'traffic-device-ghost'], ['banned', 'traffic-device-ban1'], ['banstats', 'traffic-device-ban2']]) {
    if (evidence !== 'missing') { await app.inject({ method: 'POST', url: '/api/telemetry/device', payload: { deviceId, platform: 'ios', appForeground: true } }); db.prepare(`INSERT INTO device_policies (device_id, ${evidence === 'banned' ? 'banned' : 'ban_stats'}) VALUES (?, 1)`).run(deviceId); }
    const before = db.prepare('SELECT COUNT(*) AS c FROM traffic_reports').get().c; const resp = await app.inject({ method: 'POST', url: '/api/telemetry/traffic', payload: { deviceId, reportId: U(30 + before), uploadBytes: 50, downloadBytes: 50 } }); assert.equal(resp.statusCode, 204, `${evidence}: ${resp.body}`); assert.equal(resp.body, ''); assert.equal(db.prepare('SELECT COUNT(*) AS c FROM traffic_reports').get().c, before);
  }
  // 开关关闭（interval=0 或 enabled=false）→ 204 不入库；恢复后可写入
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportIntervalSeconds: 0 } });
  r = await postTraffic({ reportId: U(40), uploadBytes: 11, downloadBytes: 12 }); assert.equal(r.statusCode, 204); assert.equal(db.prepare('SELECT 1 FROM traffic_reports WHERE report_id = ?').get(U(40)), undefined);
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { trafficReportIntervalSeconds: 15, trafficReportEnabled: true } });
  r = await postTraffic({ reportId: U(41), uploadBytes: 11, downloadBytes: 12 }); assert.equal(r.statusCode, 201);
  // 7天保留期清理
  db.prepare('INSERT INTO traffic_reports (report_id, device_id, upload_bytes, download_bytes, received_at) VALUES (?, ?, 0, 0, ?)').run(U(99), 'traffic-device-0001', '2026-01-01T00:00:00.000Z');
  const removed = cleanupTrafficReports(db, new Date('2026-12-26T12:00:00.000Z')); assert.ok(removed >= 1); assert.equal(db.prepare('SELECT 1 FROM traffic_reports WHERE report_id = ?').get(U(99)), undefined); assert.ok(db.prepare('SELECT 1 FROM traffic_reports WHERE report_id = ?').get(U(1)));
  // 校验器边界：10GiB 上限允许、超1字节拒绝；0值增量允许
  assert.doesNotThrow(() => validateTrafficReport({ deviceId: 'traffic-device-0001', reportId: U(50), uploadBytes: TRAFFIC_REPORT_MAX_SINGLE_BYTES, downloadBytes: 0 }));
  assert.throws(() => validateTrafficReport({ deviceId: 'traffic-device-0001', reportId: U(51), uploadBytes: 0, downloadBytes: TRAFFIC_REPORT_MAX_SINGLE_BYTES + 1 }), /上限10GB/);
});
