import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createNode, createTestContext, login, register } from './helpers.js';

async function createSubscription(app, session, payload = {}) {
  return app.inject({ method: 'POST', url: '/api/subscriptions', headers: bearer(session), payload: { name: '我的订阅', nodeIds: [], ...payload } });
}

test('订阅创建权限与所有者隔离', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const user = await register(app, 'owner@example.com');
  const other = await register(app, 'other@example.com');
  const forbidden = await createSubscription(app, user, { userId: other.user.id });
  assert.equal(forbidden.statusCode, 403);
  const created = await createSubscription(app, admin, { userId: user.user.id, name: '分配的订阅' });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().subscription.userId, user.user.id);
  assert.ok(created.json().token);
  const ownList = await app.inject({ method: 'GET', url: '/api/subscriptions', headers: bearer(user) });
  assert.equal(ownList.json().items.length, 1);
  assert.equal('token' in ownList.json().items[0], false);
  assert.equal('tokenHash' in ownList.json().items[0], false);
  const otherGet = await app.inject({ method: 'GET', url: `/api/subscriptions/${created.json().subscription.id}`, headers: bearer(other) });
  assert.equal(otherGet.statusCode, 403);
  const otherDelete = await app.inject({ method: 'DELETE', url: `/api/subscriptions/${created.json().subscription.id}`, headers: bearer(other) });
  assert.equal(otherDelete.statusCode, 403);
});

test('公开订阅输出 iOS 兼容 Base64 列表、标准头并记录 lastUsedAt', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const node1 = await createNode(app, admin, { name: '节点一' });
  const node2 = await createNode(app, admin, { name: '节点二', protocol: 'trojan', config: { password: 'secret' }, sortOrder: 20 });
  const created = await createSubscription(app, admin, { name: 'iOS 订阅', nodeIds: [node1.id, node2.id], expiresAt: new Date(Date.now() + 86400000).toISOString() });
  assert.equal(created.statusCode, 201, created.body);
  const token = created.json().token;
  const response = await app.inject({ method: 'GET', url: `/s/${token}` });
  assert.equal(response.statusCode, 200, response.body);
  assert.match(response.headers['content-type'], /text\/plain/);
  assert.equal(response.headers['profile-title'], encodeURIComponent('iOS 订阅'));
  assert.equal(response.headers['profile-update-interval'], '24');
  assert.match(response.headers['subscription-userinfo'], /^upload=0; download=0; total=0; expire=\d+$/);
  const decoded = Buffer.from(response.body, 'base64').toString('utf8').split('\n');
  assert.deepEqual(decoded, [node1.shareLink, node2.shareLink]);
  const stored = app.db.prepare('SELECT last_used_at, token_hash, token_prefix FROM subscriptions WHERE id = ?').get(created.json().subscription.id);
  assert.ok(stored.last_used_at);
  assert.equal(stored.token_hash.length, 64);
  assert.equal(token.startsWith(stored.token_prefix), true);
  assert.ok(!JSON.stringify(stored).includes(token));
});

test('过期、禁用、空订阅和全部节点停用时公开接口返回 404', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const node = await createNode(app, admin);
  const variants = [
    { name: 'empty', nodeIds: [] },
    { name: 'expired', nodeIds: [node.id], expiresAt: '2000-01-01T00:00:00.000Z' },
    { name: 'disabled', nodeIds: [node.id], enabled: false },
  ];
  for (const variant of variants) {
    const created = await createSubscription(app, admin, variant);
    const response = await app.inject({ method: 'GET', url: `/s/${created.json().token}` });
    assert.equal(response.statusCode, 404, variant.name);
    assert.equal(response.json().error.code, 'NOT_FOUND');
  }
  const disabledNode = await createSubscription(app, admin, { name: 'node off', nodeIds: [node.id] });
  await app.inject({ method: 'PATCH', url: `/api/nodes/${node.id}`, headers: bearer(admin), payload: { enabled: false } });
  const response = await app.inject({ method: 'GET', url: `/s/${disabledNode.json().token}` });
  assert.equal(response.statusCode, 404);
});

test('轮换后旧 token 立即失效，新 token 可用且可更新节点集合', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const node1 = await createNode(app, admin, { name: 'one' });
  const node2 = await createNode(app, admin, { name: 'two' });
  const created = await createSubscription(app, admin, { nodeIds: [node1.id] });
  const id = created.json().subscription.id;
  const oldToken = created.json().token;
  const rotated = await app.inject({ method: 'POST', url: `/api/subscriptions/${id}/rotate`, headers: bearer(admin) });
  assert.equal(rotated.statusCode, 200);
  assert.notEqual(rotated.json().token, oldToken);
  const oldPublic = await app.inject({ method: 'GET', url: `/s/${oldToken}` });
  assert.equal(oldPublic.statusCode, 404);
  const newPublic = await app.inject({ method: 'GET', url: `/s/${rotated.json().token}` });
  assert.equal(newPublic.statusCode, 200);
  const updated = await app.inject({ method: 'PATCH', url: `/api/subscriptions/${id}`, headers: bearer(admin), payload: { nodeIds: [node2.id], name: '更新后', enabled: true } });
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(updated.json().subscription.nodes.map((node) => node.id), [node2.id]);
  const finalContent = await app.inject({ method: 'GET', url: `/s/${rotated.json().token}` });
  assert.equal(Buffer.from(finalContent.body, 'base64').toString('utf8'), node2.shareLink);
  const removed = await app.inject({ method: 'DELETE', url: `/api/subscriptions/${id}`, headers: bearer(admin) });
  assert.equal(removed.statusCode, 204);
  const afterDelete = await app.inject({ method: 'GET', url: `/s/${rotated.json().token}` });
  assert.equal(afterDelete.statusCode, 404);
});

test('订阅路径分享链接显示名同步 row.name：旧 fragment 被替换、改节点名后立即变化且参数保留', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const oldVless = 'vless://123e4567-e89b-12d3-a456-426614174000@186.244.214.24:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.cloudflare.com&fp=chrome&pbk=pubkey&sid=abcd&type=tcp#US-Reality-186.244.214.24';
  const vless = await createNode(app, admin, { name: 'USA', protocol: 'vless', server: '186.244.214.24', port: 443, config: { uuid: '123e4567-e89b-12d3-a456-426614174000', security: 'reality', type: 'tcp', flow: 'xtls-rprx-vision', sni: 'www.cloudflare.com' }, shareLink: oldVless });
  // 模拟数据库存量旧链接（fragment/ps 仍是旧名）
  app.db.prepare('UPDATE nodes SET share_link = ? WHERE id = ?').run(oldVless, vless.id);
  const created = await createSubscription(app, admin, { name: '显示名订阅', nodeIds: [vless.id] });
  assert.equal(created.statusCode, 201, created.body);
  const token = created.json().token;
  const fetchLinks = async () => { const res = await app.inject({ method: 'GET', url: `/s/${token}` }); assert.equal(res.statusCode, 200, res.body); return Buffer.from(res.body, 'base64').toString('utf8').split('\n').filter(Boolean); };
  let links = await fetchLinks();
  const vlessOut = links.find((item) => item.startsWith('vless://'));
  assert.ok(vlessOut); assert.equal(decodeURIComponent(vlessOut.slice(vlessOut.indexOf('#') + 1)), 'USA');
  assert.equal(vlessOut.split('#')[0], oldVless.split('#')[0], 'REALITY uuid/flow/sni/sid 等参数原样');

  // 后台改名后客户端下次拉订阅立即变化；即使数据库 share_link 仍是旧值，输出也以 row.name 强制覆盖
  let res = await app.inject({ method: 'PATCH', url: `/api/nodes/${vless.id}`, headers: bearer(admin), payload: { name: 'USA 新名称' } });
  assert.equal(res.statusCode, 200, res.body);
  app.db.prepare('UPDATE nodes SET share_link = ? WHERE id = ?').run(oldVless, vless.id);
  links = await fetchLinks(); const renamed = links.find((item) => item.startsWith('vless://'));
  assert.equal(decodeURIComponent(renamed.slice(renamed.indexOf('#') + 1)), 'USA 新名称');
  assert.equal(renamed.split('#')[0], oldVless.split('#')[0]);
  // 管理端节点详情/复制链接走 nodeItem，已在 nodes 测试覆盖；订阅公开输出以 row.name 强制覆盖已在上方断言
});
