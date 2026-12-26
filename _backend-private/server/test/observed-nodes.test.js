import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createNode, createTestContext, login, register } from './helpers.js';
import { beijingToday, canonicalNodeKey, parseNodeKey, shiftDay } from '../src/modules/nodes/observed.js';

const NL_KEY = '217.217.212.25:52014';
const DE_KEY = 'de35.example.net:443';
const NL_NAME = '🇳🇱NL_97|528KB/s|F003-260618';

test('nodeKey 解析：host:port、IPv6 方括号/无方括号与库匹配规范化', () => {
  assert.deepEqual({ ...parseNodeKey('Node.Example.COM:443'), raw: undefined }, { raw: undefined, nodeKey: 'node.example.com:443', server: 'node.example.com', port: 443, parseable: true });
  const v6a = parseNodeKey('[2001:DB8::1]:8443'); assert.equal(v6a.parseable, true); assert.equal(v6a.server, '2001:db8::1'); assert.equal(v6a.port, 8443); assert.equal(v6a.nodeKey, '[2001:db8::1]:8443');
  const v6b = parseNodeKey('2001:db8::1:443'); assert.equal(v6b.parseable, true); assert.equal(v6b.server, '2001:db8::1'); assert.equal(v6b.port, 443); assert.equal(v6b.nodeKey, '[2001:db8::1]:443');
  assert.equal(parseNodeKey('[2001:db8::1]:443').nodeKey, parseNodeKey('2001:db8::1:443').nodeKey);
  assert.equal(parseNodeKey('missing-port.example').parseable, false); assert.equal(parseNodeKey('missing-port.example').port, null);
  assert.equal(parseNodeKey('bad.example:99999').parseable, false); assert.equal(parseNodeKey('').parseable, false);
  assert.equal(canonicalNodeKey('2001:DB8::1', 443), '[2001:db8::1]:443'); assert.equal(canonicalNodeKey('Node.Example.COM', 443), 'node.example.com:443');
});

test('用户使用过的节点：按天聚合/设备数/使用次数/流量/节点名、days 过滤、IPv6、库匹配与空结果', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app); const auth = bearer(admin);
  // 空数据
  const empty = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth });
  assert.equal(empty.statusCode, 200, empty.body); assert.deepEqual(empty.json().items, []); assert.deepEqual(empty.json().summary, { totalNodes: 0, pending: 0, inLibrary: 0, ignored: 0 });
  const today = beijingToday(); const yesterday = shiftDay(today, -1); const oldDay = shiftDay(today, -10);
  const insert = app.db.prepare(`INSERT INTO client_device_node_daily (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // NL：两台设备、两天、3 条日记录；最常见名称=NL_NAME
  insert.run('obs-device-a', today, NL_KEY, NL_NAME, 'android', '1.0.56', 1, 100, 10, 20);
  insert.run('obs-device-a', yesterday, NL_KEY, NL_NAME, 'android', '1.0.54', 1, 50, 5, 10);
  insert.run('obs-device-b', today, NL_KEY, 'NL alias', 'ios', '1.0.45', 1, 30, 3, 4);
  // DE：今天 + 10 天前（7 天窗口排除，30 天包含）
  insert.run('obs-device-a', today, DE_KEY, '🇩🇪DE_35', 'android', '1.0.56', 1, 40, 400, 800);
  insert.run('obs-device-a', oldDay, DE_KEY, '🇩🇪DE_35（旧）', 'android', '1.0.50', 1, 70, 700, 1400);
  // IPv6：方括号与无方括号写法、两台设备，归并同一候选
  insert.run('obs-device-a', today, '[2001:DB8::1]:8443', 'IPv6 香港', 'android', '1.0.56', 1, 20, 2, 3);
  insert.run('obs-device-c', today, '2001:db8::1:8443', 'IPv6 香港', 'ios', '1.0.46', 1, 25, 5, 6);
  // 非法 key 仍展示但不可直接收录
  insert.run('obs-device-a', today, 'bad-node-key', 'Bad key', 'android', '1.0.56', 1, 5, 1, 1);

  const session = await login(app); const adminNode = await createNode(app, session, { name: '库内 NL 节点', server: '217.217.212.25', port: 52014, protocol: 'vless', enabled: true, isFree: false, config: { uuid: '123e4567-e89b-12d3-a456-426614174000' } });
  const res = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=7', headers: auth }); assert.equal(res.statusCode, 200, res.body); const data = res.json();
  assert.equal(data.days, 7); assert.equal(data.from, shiftDay(today, -6)); assert.equal(data.to, today); assert.equal(data.includeIgnored, false);
  const byKey = new Map(data.items.map((item) => [item.nodeKey, item]));
  const nl = byKey.get(NL_KEY); assert.ok(nl, 'NL 候选存在');
  assert.equal(nl.nodeName, NL_NAME); assert.equal(nl.deviceCount, 2); assert.equal(nl.usageCount, 3); assert.equal(nl.daysUsed, 2);
  assert.equal(nl.totalSessionSeconds, 180); assert.equal(nl.totalUpload, 18); assert.equal(nl.totalDownload, 34);
  assert.equal(nl.firstUsedDay, yesterday); assert.equal(nl.lastUsedDay, today); assert.equal(nl.firstUsedAt, yesterday); assert.equal(nl.lastUsedAt, today);
  assert.equal(nl.server, '217.217.212.25'); assert.equal(nl.port, 52014); assert.equal(nl.parseable, true);
  assert.equal(nl.inLibrary, true); assert.equal(nl.libraryNodeId, adminNode.id); assert.equal(nl.libraryNodeName, '库内 NL 节点'); assert.equal(nl.ignored, false);
  const de = byKey.get(DE_KEY); assert.ok(de); assert.equal(de.nodeName, '🇩🇪DE_35'); assert.equal(de.deviceCount, 1); assert.equal(de.usageCount, 1); assert.equal(de.daysUsed, 1); assert.equal(de.totalSessionSeconds, 40); assert.equal(de.inLibrary, false); assert.equal(de.libraryNodeId, null);
  const v6 = byKey.get('[2001:db8::1]:8443'); assert.ok(v6); assert.equal(v6.server, '2001:db8::1'); assert.equal(v6.port, 8443); assert.equal(v6.deviceCount, 2); assert.equal(v6.usageCount, 2); assert.equal(v6.totalSessionSeconds, 45); assert.equal(v6.inLibrary, false);
  const bad = byKey.get('bad-node-key'); assert.ok(bad); assert.equal(bad.parseable, false); assert.equal(bad.port, null); assert.equal(bad.inLibrary, false);
  assert.deepEqual(data.summary, { totalNodes: 4, pending: 3, inLibrary: 1, ignored: 0 });
  // 未入库排在已入库前；days=30 包含 10 天前的 DE 记录
  const res30 = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth }); assert.equal(res30.statusCode, 200); const d30 = res30.json();
  const de30 = d30.items.find((item) => item.nodeKey === DE_KEY); assert.equal(de30.usageCount, 2); assert.equal(de30.daysUsed, 2); assert.equal(de30.totalSessionSeconds, 110); assert.equal(de30.firstUsedDay, oldDay); assert.equal(de30.nodeName, '🇩🇪DE_35');
  assert.ok(d30.items.findIndex((item) => !item.inLibrary) < d30.items.findIndex((item) => item.inLibrary), '未入库候选排在前面');
  // 默认 days=30，别名 /api/admin/nodes/observed 同样可用
  const alias = await app.inject({ method: 'GET', url: '/api/admin/nodes/observed?days=7', headers: auth }); assert.equal(alias.statusCode, 200, alias.body); assert.equal(alias.json().items.length, data.items.length);
  const defaults = await app.inject({ method: 'GET', url: '/api/nodes/observed', headers: auth }); assert.equal(defaults.statusCode, 200); assert.equal(defaults.json().days, 30);
  for (const badDays of ['0', '366', 'abc', '1.5', '-1']) { const r = await app.inject({ method: 'GET', url: `/api/nodes/observed?days=${badDays}`, headers: auth }); assert.equal(r.statusCode, 400, `days=${badDays}`); }
  // 未登录 / 普通用户
  const normal = await register(app);
  for (const path of ['/api/nodes/observed', '/api/admin/nodes/observed']) {
    const anon = await app.inject({ method: 'GET', url: path }); assert.equal(anon.statusCode, 401, path);
    const forbidden = await app.inject({ method: 'GET', url: path, headers: bearer(normal) }); assert.equal(forbidden.statusCode, 403, `${path} normal user`);
  }
});

test('候选忽略/恢复：默认隐藏、includeIgnored 显示、不自动入库/不下发免费节点；收录后 inLibrary=true', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app); const auth = bearer(admin);
  const today = beijingToday(); const key = 'de35.example.net:443';
  app.db.prepare(`INSERT INTO client_device_node_daily (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes) VALUES (?,?,?,?,?,?,?,?,?,?)`).run('obs-ignore-device', today, key, '🇩🇪DE_35', 'android', '1.0.56', 1, 88, 880, 1880);
  const beforeNodes = app.db.prepare('SELECT COUNT(*) AS count FROM nodes').get().count;
  // 忽略（别名路径也测一下）
  const ignored = await app.inject({ method: 'POST', url: '/api/nodes/observed/ignore', headers: auth, payload: { nodeKey: key } }); assert.equal(ignored.statusCode, 200, ignored.body); assert.equal(ignored.json().ignored, true); assert.equal(ignored.json().nodeKey, key);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM nodes').get().count, beforeNodes, '忽略不会创建平台节点');
  const hidden = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=7', headers: auth }); assert.equal(hidden.json().items.length, 0); assert.equal(hidden.json().summary.ignored, 1); assert.equal(hidden.json().summary.pending, 0);
  const shown = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=7&includeIgnored=true', headers: auth }); const shownItem = shown.json().items.find((item) => item.nodeKey === key); assert.ok(shownItem); assert.equal(shownItem.ignored, true); assert.equal(shownItem.inLibrary, false);
  // 重复忽略幂等；大小写规范化
  const ignoredAgain = await app.inject({ method: 'POST', url: '/api/admin/nodes/observed/ignore', headers: auth, payload: { nodeKey: 'DE35.Example.NET:443' } }); assert.equal(ignoredAgain.statusCode, 200); assert.equal(ignoredAgain.json().nodeKey, key);
  // 恢复
  const restored = await app.inject({ method: 'POST', url: '/api/nodes/observed/restore', headers: auth, payload: { nodeKey: key } }); assert.equal(restored.statusCode, 200, restored.body); assert.equal(restored.json().ignored, false); assert.equal(restored.json().restored, true);
  const back = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=7', headers: auth }); assert.equal(back.json().items.length, 1); assert.equal(back.json().items[0].ignored, false); assert.equal(back.json().items[0].inLibrary, false);
  // 空 nodeKey -> 400；鉴权
  assert.equal((await app.inject({ method: 'POST', url: '/api/nodes/observed/ignore', headers: auth, payload: { nodeKey: '   ' } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/api/nodes/observed/restore', headers: auth, payload: {} })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/api/nodes/observed/ignore', payload: { nodeKey: key } })).statusCode, 401);
  const normal = await register(app); assert.equal((await app.inject({ method: 'POST', url: '/api/nodes/observed/ignore', headers: bearer(normal), payload: { nodeKey: key } })).statusCode, 403);
  // 管理员补全凭据后手动收录（默认给出的候选不含凭据；本测试显式提供 uuid、enabled=false、isFree=false）
  const created = await createNode(app, admin, { name: '🇩🇪DE_35', server: 'de35.example.net', port: 443, protocol: 'vless', enabled: false, isFree: false, config: { uuid: '123e4567-e89b-12d3-a456-426614174000' } });
  const matched = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=7', headers: auth }); const item = matched.json().items[0];
  assert.equal(item.inLibrary, true); assert.equal(item.libraryNodeId, created.id); assert.equal(item.libraryNodeEnabled, false); assert.equal(item.libraryNodeIsFree, false);
  // 未启用且非免费 -> 不在 /api/free-nodes 下发
  const free = await app.inject({ method: 'GET', url: '/api/free-nodes' }); const decoded = Buffer.from(free.body, 'base64').toString('utf8'); assert.ok(!decoded.includes('de35.example.net'), '停用且非免费的候选不应自动下发免费节点');
  // 删除临时节点后恢复为未入库候选（不自动忽略）
  const del = await app.inject({ method: 'DELETE', url: `/api/nodes/${created.id}`, headers: auth }); assert.equal(del.statusCode, 204);
  const afterDelete = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=7', headers: auth }); assert.equal(afterDelete.json().items[0].inLibrary, false);
});
