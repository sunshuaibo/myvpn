import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createNode, createTestContext, login, register } from './helpers.js';
import { runNodeHealthChecks, checkNodeHealthSchedule, resetNodeHealthState, startNodeHealthScheduler, formatHealthError } from '../src/modules/nodes/health.js';

const probeOK = async () => ({ ok: true, latencyMs: 42 });
const probeCode = (code, detail = '') => async () => ({ ok: false, errorCode: code, detail });
const adminFixture = async (t) => { const { app } = await createTestContext(t, { nodeImportScheduler: false, nodeHealthScheduler: false }); const admin = await login(app); return { app, admin, auth: bearer(admin) }; };
const healthHealth = (app, id) => app.db.prepare('SELECT health_status, health_checked_at, health_fail_count, health_last_error, health_latency_ms, auto_disabled_by_health, enabled, is_free FROM nodes WHERE id = ?').get(id);
const freeNode = (app, admin, overrides = {}) => createNode(app, admin, { name: '免费检测节点', server: `${Math.random().toString(36).slice(2)}.example.invalid`, port: 443, isFree: true, enabled: true, ...overrides });

test('节点健康检测配置：默认30分钟/阈值3、0关闭、范围校验、公开 config/announcements 同步', async (t) => {
  const { app, auth } = await adminFixture(t);
  let pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.nodeHealthCheckIntervalMinutes, 30); assert.equal(pub.nodeHealthFailThreshold, 3);
  let active = (await app.inject({ method: 'GET', url: '/api/announcements/active' })).json(); assert.equal(active.nodeHealthCheckIntervalMinutes, 30); assert.equal(active.nodeHealthFailThreshold, 3);
  for (const [interval, threshold] of [[0, 3], [5, 1], [1440, 10], [30, 3]]) { const r = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: interval, nodeHealthFailThreshold: threshold } }); assert.equal(r.statusCode, 200, r.body); pub = (await app.inject({ method: 'GET', url: '/api/client-config' })).json(); assert.equal(pub.nodeHealthCheckIntervalMinutes, interval); assert.equal(pub.nodeHealthFailThreshold, threshold); }
  for (const bad of [4, 1441, -1, 5.5, null, '30']) assert.equal((await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: bad } })).statusCode, 400, String(bad));
  for (const bad of [0, 11, -1, 2.5, null]) assert.equal((await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthFailThreshold: bad } })).statusCode, 400, String(bad));
});

test('健康探测：成功/ENOTFOUND/ETIMEDOUT/ECONNREFUSED，连续3次才停用、恢复仅恢复健康停用、非免费/手动停用不测、hysteria2 skipped 不停用、审计摘要与脱敏', async (t) => {
  const { app, admin, auth } = await adminFixture(t); app.db.prepare('UPDATE client_config SET value = ? WHERE key = ?').run('3', 'node_health_fail_threshold');
  const okNode = await freeNode(app, admin, { name: '正常节点', server: 'ok.health.example' });
  const badNode = await freeNode(app, admin, { name: 'NXDOMAIN节点', server: 'bad.health.example' });
  const timeoutNode = await freeNode(app, admin, { name: '超时节点', server: 'timeout.health.example' });
  const refusedNode = await freeNode(app, admin, { name: '拒绝节点', server: 'refused.health.example' });
  const hy2Node = await freeNode(app, admin, { name: 'UDP节点', protocol: 'hysteria2', server: 'udp.health.example', config: { password: 'pw' } });
  const manualDisabled = await freeNode(app, admin, { name: '手动停用', server: 'manual-disabled.health.example', enabled: false });
  const nonFree = await freeNode(app, admin, { name: '非免费手建', server: 'nonfree.health.example', isFree: false, enabled: true });
  const probes = new Map([['ok.health.example', probeOK], ['bad.health.example', probeCode('ENOTFOUND')], ['timeout.health.example', probeCode('ETIMEDOUT')], ['refused.health.example', probeCode('ECONNREFUSED')]]); const called = [];
  const probeImpl = async (node) => { called.push(node.server); if (node.server === 'udp.health.example') throw new Error('hysteria2 不应走 TCP probe'); return (probes.get(node.server) || probeOK)(node); };
  // 第1轮
  let result = await runNodeHealthChecks(app, { probeImpl }); assert.equal(result.running, false); assert.equal(result.summary.total, 5, '仅4个启用免费TCP节点 + 1个hy2；非免费/手动停用不测'); assert.deepEqual(result.summary, { ...result.summary, healthy: 1, unhealthy: 3, skipped: 1, disabled: 0, restored: 0, threshold: 3 });
  assert.ok(!called.includes('udp.health.example') && !called.includes('manual-disabled.health.example') && !called.includes('nonfree.health.example'));
  let okRow = healthHealth(app, okNode.id); assert.equal(okRow.health_status, 'healthy'); assert.equal(okRow.health_latency_ms, 42); assert.equal(okRow.health_fail_count, 0); assert.equal(okRow.health_last_error, ''); assert.equal(okRow.enabled, 1);
  let badRow = healthHealth(app, badNode.id); assert.equal(badRow.health_status, 'unhealthy'); assert.equal(badRow.health_fail_count, 1); assert.equal(badRow.enabled, 1); assert.match(badRow.health_last_error, /DNS 解析失败（ENOTFOUND）/);
  assert.match(healthHealth(app, timeoutNode.id).health_last_error, /连接超时（ETIMEDOUT，5秒）/); assert.match(healthHealth(app, refusedNode.id).health_last_error, /连接被拒绝（ECONNREFUSED）/);
  const hy2Row = healthHealth(app, hy2Node.id); assert.equal(hy2Row.health_status, 'skipped'); assert.equal(hy2Row.health_last_error, 'udp-unverified'); assert.equal(hy2Row.enabled, 1); assert.equal(hy2Row.auto_disabled_by_health, 0); assert.equal(hy2Row.health_latency_ms, null);
  assert.equal(healthHealth(app, manualDisabled.id).health_status, 'unknown'); assert.equal(healthHealth(app, nonFree.id).health_status, 'unknown'); assert.equal(healthHealth(app, manualDisabled.id).enabled, 0); assert.equal(healthHealth(app, nonFree.id).enabled, 1);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS c FROM node_health_checks').get().c, 5);
  // 第2轮失败仍不停用
  await runNodeHealthChecks(app, { probeImpl }); badRow = healthHealth(app, badNode.id); assert.equal(badRow.health_fail_count, 2); assert.equal(badRow.enabled, 1); assert.equal(badRow.auto_disabled_by_health, 0);
  // 第3轮连续失败达阈值 → 自动停用（不物理删除）
  result = await runNodeHealthChecks(app, { probeImpl }); assert.equal(result.summary.disabled, 3); badRow = healthHealth(app, badNode.id); assert.equal(badRow.health_fail_count, 3); assert.equal(badRow.enabled, 0); assert.equal(badRow.auto_disabled_by_health, 1); assert.equal(badRow.is_free, 1); assert.ok(app.db.prepare('SELECT 1 FROM nodes WHERE id = ?').get(badNode.id));
  assert.equal(healthHealth(app, timeoutNode.id).enabled, 0); assert.equal(healthHealth(app, refusedNode.id).enabled, 0);
  // /api/nodes 带 health 字段；/api/admin/nodes/health 鉴权+字段汇总
  const nodesApi = await app.inject({ method: 'GET', url: '/api/nodes?page=1&pageSize=50', headers: auth }); assert.equal(nodesApi.statusCode, 200); const item = nodesApi.json().items.find((x) => x.id === badNode.id); assert.equal(item.healthStatus, 'unhealthy'); assert.equal(item.autoDisabledByHealth, true); assert.equal(item.healthFailCount, 3); assert.equal(item.healthLatencyMs, null); assert.match(item.healthLastError, /ENOTFOUND/);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/nodes/health' })).statusCode, 401); const normal = await register(app); assert.equal((await app.inject({ method: 'GET', url: '/api/admin/nodes/health', headers: bearer(normal) })).statusCode, 403);
  const healthApi = await app.inject({ method: 'GET', url: '/api/admin/nodes/health', headers: auth }); assert.equal(healthApi.statusCode, 200, healthApi.body); const hd = healthApi.json(); assert.equal(hd.items.length, 7); assert.equal(hd.summary.healthy, 1); assert.equal(hd.summary.unhealthy, 3); assert.equal(hd.summary.skipped, 1); assert.equal(hd.summary.autoDisabled, 3); assert.equal(hd.config.intervalMinutes, 30); assert.equal(hd.config.failThreshold, 3);
  // 审计：每轮一条摘要 + 自动停用条目；脱敏不落 token/password
  assert.equal(app.db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'node_health_check.run'").get().c, 3); assert.equal(app.db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'node_health_check.auto_disable'").get().c, 3);
  const audits = app.db.prepare("SELECT detail_json FROM audit_logs WHERE action IN ('node_health_check.run','node_health_check.auto_disable')").all(); assert.ok(audits.length >= 6); assert.ok(audits.every((a) => !/password|secret|token=/i.test(a.detail_json)));
  assert.equal(formatHealthError({ errorCode: 'ECONNECT', detail: 'https://user:supersecret@host/path?token=abc123 password=hunter2' }).includes('supersecret'), false); assert.equal(formatHealthError({ errorCode: 'ECONNECT', detail: 'https://user:supersecret@host/path?token=abc123 password=hunter2' }).includes('hunter2'), false);
  // 恢复：只恢复健康自动停用节点；复查成功并写 auto_restore 审计
  result = await runNodeHealthChecks(app, { probeImpl: probeOK }); assert.equal(result.summary.restored, 3); badRow = healthHealth(app, badNode.id); assert.equal(badRow.enabled, 1); assert.equal(badRow.auto_disabled_by_health, 0); assert.equal(badRow.health_status, 'healthy'); assert.equal(badRow.health_fail_count, 0); assert.equal(badRow.health_last_error, ''); assert.equal(app.db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'node_health_check.auto_restore'").get().c, 3);
  // 管理员手动停用：清除 health 标志，不复查；成功也不会自动启用
  await app.inject({ method: 'PATCH', url: `/api/nodes/${okNode.id}`, headers: auth, payload: { enabled: false } }); assert.equal(healthHealth(app, okNode.id).enabled, 0); assert.equal(healthHealth(app, okNode.id).auto_disabled_by_health, 0); const beforeCalls = called.length; await runNodeHealthChecks(app, { probeImpl: probeOK }); assert.ok(!called.slice(beforeCalls).includes('ok.health.example')); assert.equal(healthHealth(app, okNode.id).enabled, 0);
  // HA2 多轮也不停用
  await runNodeHealthChecks(app, { probeImpl }); await runNodeHealthChecks(app, { probeImpl }); assert.equal(healthHealth(app, hy2Node.id).enabled, 1); assert.equal(healthHealth(app, hy2Node.id).health_status, 'skipped');
  // 立即检测 API：用 hy2 skipped 节点即可无外网完成
  const runApi = await app.inject({ method: 'POST', url: '/api/admin/nodes/health/run', headers: auth, payload: {} }); assert.equal(runApi.statusCode, 200, runApi.body); assert.equal(runApi.json().ok, true); assert.ok(runApi.json().summary.total >= 1);
});

test('调度动态 interval、启动延迟执行、0关闭、并发最多4、导入同步不覆盖健康停用且恢复不启用 import missing 节点', async (t) => {
  const { app, admin, auth } = await adminFixture(t); resetNodeHealthState(app);
  const node = await freeNode(app, admin, { name: '调度节点', server: 'schedule.health.example' });
  const T0 = new Date('2026-12-26T00:00:00.000Z'); let calls = 0; const countedProbe = async () => { calls += 1; return { ok: true, latencyMs: 5 }; };
  // interval=5
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: 5 } });
  let r = await checkNodeHealthSchedule(app, { now: T0, probeImpl: countedProbe }); assert.equal(r.ran, true); assert.equal(calls, 1);
  r = await checkNodeHealthSchedule(app, { now: new Date(T0.getTime() + 4 * 60000), probeImpl: countedProbe }); assert.equal(r.ran, false); assert.equal(r.reason, 'not-due'); assert.equal(calls, 1);
  // 动态改30：+6min 仍未到期
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: 30 } }); r = await checkNodeHealthSchedule(app, { now: new Date(T0.getTime() + 6 * 60000), probeImpl: countedProbe }); assert.equal(r.ran, false); assert.equal(calls, 1);
  // 改回5：+6min 到期
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: 5 } }); r = await checkNodeHealthSchedule(app, { now: new Date(T0.getTime() + 6 * 60000), probeImpl: countedProbe }); assert.equal(r.ran, true); assert.equal(calls, 2);
  // 0=关闭
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: 0 } }); r = await checkNodeHealthSchedule(app, { now: new Date(T0.getTime() + 100 * 60000), probeImpl: countedProbe }); assert.equal(r.ran, false); assert.equal(r.reason, 'disabled'); assert.equal(calls, 2);
  // 启动延迟：设置5，reset state，startNodeHealthScheduler 初始延迟执行一次
  await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { nodeHealthCheckIntervalMinutes: 5 } }); resetNodeHealthState(app); calls = 0; const stop = startNodeHealthScheduler(app, { initialDelayMs: 20, tickMs: 60000, probeImpl: countedProbe }); await new Promise((resolve) => setTimeout(resolve, 80)); stop(); assert.equal(calls, 1);
  // 并发限制：创建额外免费节点，全部延迟探测，观察最大并发≤4
  for (let i = 0; i < 7; i += 1) await freeNode(app, admin, { name: `并发节点 ${i}`, server: `concurrency-${i}.health.example` });
  resetNodeHealthState(app); let active = 0; let maxActive = 0; const slowProbe = async () => { active += 1; maxActive = Math.max(maxActive, active); await new Promise((resolve) => setTimeout(resolve, 25)); active -= 1; return { ok: true, latencyMs: 10 }; };
  const many = await runNodeHealthChecks(app, { probeImpl: slowProbe, concurrency: 9 }); assert.equal(many.running, false); assert.equal(many.summary.total, 8); assert.ok(maxActive <= 4, `maxActive=${maxActive}`); assert.ok(maxActive >= 2, `maxActive=${maxActive}`);
  // 导入源协调：import 更新/重现不得覆盖 health 停用；健康恢复后正常；import missing时健康成功不清除 import 停用
  const originalFetch = globalThis.fetch; let fetchText = 'vless://11111111-1111-4111-8111-111111111111@import-health.example.com:443?security=tls&sni=import-health.example.com#Import%20Health'; let fetchVersion = 1;
  globalThis.fetch = async () => { const body = fetchVersion === 1 ? fetchText : fetchText.replace('#Import%20Health', '#Import%20Health%20Renamed'); const b = Buffer.from(body); return { ok: true, status: 200, url: 'https://sub.example.com/x', headers: new Headers({ 'content-length': String(b.length) }), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  t.after(() => { globalThis.fetch = originalFetch; });
  const src = await app.inject({ method: 'POST', url: '/api/admin/node-import-sources', headers: auth, payload: { name: '健康协调源', url: 'https://sub.example.com/x', intervalHours: 6, enabled: true, defaultEnabled: true } }); const sid = src.json().source.id;
  await app.inject({ method: 'POST', url: `/api/admin/node-import-sources/${sid}/refresh`, headers: auth, payload: {} }); let imported = app.db.prepare('SELECT * FROM nodes WHERE import_source_id = ?').get(sid); assert.equal(imported.enabled, 1); assert.equal(imported.auto_disabled_by_health, 0);
  const failProbe = async (n) => n.id === imported.id ? { ok: false, errorCode: 'ENOTFOUND' } : { ok: true, latencyMs: 1 };
  for (let i = 0; i < 3; i += 1) await runNodeHealthChecks(app, { probeImpl: failProbe });
  imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.enabled, 0); assert.equal(imported.auto_disabled_by_health, 1); assert.equal(imported.auto_disabled, 0); assert.equal(imported.import_state, 'active');
  fetchVersion = 2; await app.inject({ method: 'POST', url: `/api/admin/node-import-sources/${sid}/refresh`, headers: auth, payload: {} }); imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.name, 'Import Health Renamed'); assert.equal(imported.enabled, 0, 'import 更新不能覆盖健康停用为启用'); assert.equal(imported.auto_disabled_by_health, 1);
  await runNodeHealthChecks(app, { probeImpl: (n) => ({ ok: true, latencyMs: 2 }) }); imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.enabled, 1); assert.equal(imported.auto_disabled_by_health, 0);
  // 再停用，然后源中消失（import missing），健康成功也不得重新启用；源重现后 import 恢复
  for (let i = 0; i < 3; i += 1) await runNodeHealthChecks(app, { probeImpl: failProbe }); imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.enabled, 0); assert.equal(imported.auto_disabled_by_health, 1);
  globalThis.fetch = async () => { const body = 'trojan://pw@other.example.com:443?sni=other.example.com#Other'; const b = Buffer.from(body); return { ok: true, status: 200, url: 'https://sub.example.com/x', headers: new Headers({ 'content-length': String(b.length) }), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  await app.inject({ method: 'POST', url: `/api/admin/node-import-sources/${sid}/refresh`, headers: auth, payload: {} }); imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.import_state, 'missing'); assert.equal(imported.enabled, 0); assert.equal(imported.auto_disabled_by_health, 1);
  await runNodeHealthChecks(app, { probeImpl: (n) => n.id === imported.id ? { ok: true, latencyMs: 3 } : { ok: true, latencyMs: 1 } }); imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.health_status, 'healthy'); assert.equal(imported.enabled, 0, 'import missing 时健康成功不能启用'); assert.equal(imported.auto_disabled_by_health, 0); assert.equal(imported.import_state, 'missing');
  globalThis.fetch = async () => { const body = fetchText; const b = Buffer.from(body); return { ok: true, status: 200, url: 'https://sub.example.com/x', headers: new Headers({ 'content-length': String(b.length) }), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  await app.inject({ method: 'POST', url: `/api/admin/node-import-sources/${sid}/refresh`, headers: auth, payload: {} }); imported = app.db.prepare('SELECT * FROM nodes WHERE id = ?').get(imported.id); assert.equal(imported.import_state, 'active'); assert.equal(imported.enabled, 1);
});
