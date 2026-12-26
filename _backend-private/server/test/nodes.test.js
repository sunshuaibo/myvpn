import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createNode, createTestContext, login, register } from './helpers.js';
import { applyShareLinkName } from '../src/lib/subscription.js';

test('四种协议根据标准字段生成合法分享链接', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const vless = await createNode(app, admin);
  assert.match(vless.shareLink, /^vless:\/\/123e4567-e89b-12d3-a456-426614174000@hk\.example\.com:443\?/);
  const hysteria = await createNode(app, admin, { name: 'Hysteria', protocol: 'hysteria2', config: { password: 'p@ss', sni: 'example.com', insecure: true } });
  assert.match(hysteria.shareLink, /^hysteria2:\/\/p%40ss@hk\.example\.com:443\?/);
  const trojan = await createNode(app, admin, { name: 'Trojan', protocol: 'trojan', config: { password: 'secret', sni: 'example.com' } });
  assert.match(trojan.shareLink, /^trojan:\/\/secret@hk\.example\.com:443\?/);
  const ss = await createNode(app, admin, { name: 'SS', protocol: 'shadowsocks', config: { method: 'aes-256-gcm', password: 'secret' } });
  assert.match(ss.shareLink, /^ss:\/\/[A-Za-z0-9_-]+@hk\.example\.com:443#SS$/);
  const manual = 'ss://manual@example.com:8388#manual';
  const custom = await createNode(app, admin, { name: 'Manual', protocol: 'shadowsocks', config: {}, shareLink: manual });
  assert.equal(custom.shareLink, 'ss://manual@example.com:8388#Manual', '自定义分享链接也应以后台节点名称为显示名');
});

test('节点拒绝无效协议、端口、配置、分享链接与缺失标准字段', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const base = { name: 'bad', protocol: 'vless', server: 'example.com', port: 443, config: { uuid: 'id' } };
  const cases = [
    [{ ...base, protocol: 'http' }, 'protocol'],
    [{ ...base, port: 0 }, 'port'],
    [{ ...base, port: 65536 }, 'port'],
    [{ ...base, config: 'not-json-object' }, 'config'],
    [{ ...base, config: [] }, 'config'],
    [{ ...base, config: {} }, 'uuid'],
    [{ ...base, shareLink: 'https://example.com' }, 'shareLink'],
  ];
  for (const [payload] of cases) {
    const response = await app.inject({ method: 'POST', url: '/api/nodes', headers: bearer(admin), payload });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().error.code, 'VALIDATION_ERROR');
  }
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM nodes').get().count, 0);
});

test('节点 CRUD、启停、排序及协议搜索筛选', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const first = await createNode(app, admin, { name: '日本东京', sortOrder: 1 });
  const second = await createNode(app, admin, { name: '美国 SS', protocol: 'shadowsocks', server: 'us.example.com', config: { method: 'chacha20-ietf-poly1305', password: 'x' }, sortOrder: 20 });
  const updated = await app.inject({ method: 'PATCH', url: `/api/nodes/${first.id}`, headers: bearer(admin), payload: { name: '日本大阪', enabled: false, sortOrder: 30, remarks: '维护' } });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().node.enabled, false);
  assert.equal(updated.json().node.sortOrder, 30);
  const filtered = await app.inject({ method: 'GET', url: '/api/nodes?protocol=shadowsocks&q=us&enabled=true', headers: bearer(admin) });
  assert.equal(filtered.json().pagination.total, 1);
  assert.equal(filtered.json().items[0].id, second.id);
  const sorted = await app.inject({ method: 'GET', url: '/api/nodes', headers: bearer(admin) });
  assert.equal(sorted.json().items[0].id, first.id);
  const toggled = await app.inject({ method: 'PATCH', url: `/api/nodes/${first.id}`, headers: bearer(admin), payload: { enabled: true } });
  assert.equal(toggled.json().node.enabled, true);
  const removed = await app.inject({ method: 'DELETE', url: `/api/nodes/${second.id}`, headers: bearer(admin) });
  assert.equal(removed.statusCode, 204);
  const missing = await app.inject({ method: 'GET', url: `/api/nodes/${second.id}`, headers: bearer(admin) });
  assert.equal(missing.statusCode, 404);
});

test('普通用户仅看到启用节点且不会得到协议配置', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  await createNode(app, admin, { name: 'enabled', enabled: true });
  await createNode(app, admin, { name: 'disabled', enabled: false });
  const user = await register(app);
  const response = await app.inject({ method: 'GET', url: '/api/nodes', headers: bearer(user) });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().items.length, 1);
  assert.equal(response.json().items[0].name, 'enabled');
  assert.equal('config' in response.json().items[0], false);
});

test('分享链接显示名规则：vless/hysteria2/trojan/ss 只替换 fragment 且参数原样，vmess 改 ps，空名称保留原链接名', () => {
  const cases = [
    ['vless://uuid@186.244.214.24:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.example.com&fp=chrome&pbk=abc&sid=1234&type=tcp#US-Reality-186.244.214.24', 'vless://uuid@186.244.214.24:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.example.com&fp=chrome&pbk=abc&sid=1234&type=tcp', 'USA'],
    ['hysteria2://p%40ss@1.2.3.4:443?sni=example.com&insecure=1#Old', 'hysteria2://p%40ss@1.2.3.4:443?sni=example.com&insecure=1', '美国 节点 #1'],
    ['trojan://secret@1.2.3.4:443?sni=x&type=tcp#Old', 'trojan://secret@1.2.3.4:443?sni=x&type=tcp', 'USA'],
    ['ss://YWVzLTI1Ni1nY206cGFzcw@1.2.3.4:8388#Old', 'ss://YWVzLTI1Ni1nY206cGFzcw@1.2.3.4:8388', 'USA'],
  ];
  for (const [input, base, name] of cases) {
    const out = applyShareLinkName(input, name);
    assert.equal(out, `${base}#${encodeURIComponent(name)}`, `${name}：只换 fragment，协议/认证/查询参数完全不变`);
    assert.equal(decodeURIComponent(out.split('#').slice(1).join('#')), name);
  }
  assert.equal(applyShareLinkName('vless://id@host:443?security=tls', 'USA'), 'vless://id@host:443?security=tls#USA', '原链接无 fragment 时追加');

  const payload = { v: '2', ps: 'OldName', add: '1.2.3.4', port: '443', id: 'uuid', aid: '0', scy: 'auto', net: 'ws', type: 'none', host: 'h', path: '/p', tls: 'tls', sni: 's', fp: 'chrome', customField: '其它字段保留' };
  const oldVmess = `vmess://${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
  const renamed = applyShareLinkName(oldVmess, 'USA 美国');
  assert.match(renamed, /^vmess:\/\//);
  assert.deepEqual(JSON.parse(Buffer.from(renamed.slice(8), 'base64').toString('utf8')), { ...payload, ps: 'USA 美国' });

  // row.name 为空/纯空白保留原链接名；非本机制协议原样返回
  assert.equal(applyShareLinkName(oldVmess, ''), oldVmess);
  assert.equal(applyShareLinkName(oldVmess, '   '), oldVmess);
  assert.equal(applyShareLinkName(cases[0][0], ''), cases[0][0]);
  assert.equal(applyShareLinkName('https://example.com/#x', 'USA'), 'https://example.com/#x');
});

test('免费节点输出同步节点名称：vless 保留 REALITY 参数只换 #fragment，改名立即生效；无 share_link 用 generateShareLink 且使用 name', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const headers = { 'x-app-platform': 'android', 'x-app-version': '999.0.0' };
  const oldVless = 'vless://123e4567-e89b-12d3-a456-426614174000@186.244.214.24:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.cloudflare.com&fp=chrome&pbk=pubkey&sid=abcd&type=tcp#US-Reality-186.244.214.24';
  const vless = await createNode(app, admin, { name: 'USA', protocol: 'vless', server: '186.244.214.24', port: 443, isFree: true, remarks: '美国 REALITY 节点', config: { uuid: '123e4567-e89b-12d3-a456-426614174000', security: 'reality', type: 'tcp', flow: 'xtls-rprx-vision', sni: 'www.cloudflare.com' }, shareLink: oldVless });
  // 模拟线上历史数据：节点名已是 USA，但数据库 share_link 的 fragment 仍是旧名字
  app.db.prepare('UPDATE nodes SET share_link = ? WHERE id = ?').run(oldVless, vless.id);
  const freeLinks = async () => { const res = await app.inject({ method: 'GET', url: '/api/free-nodes', headers }); assert.equal(res.statusCode, 200, res.body); return Buffer.from(res.body, 'base64').toString('utf8').split('\n').filter(Boolean); };
  let links = await freeLinks();
  let line = links.find((item) => item.includes('186.244.214.24:443'));
  assert.ok(line); assert.equal(decodeURIComponent(line.slice(line.indexOf('#') + 1)), 'USA');
  assert.equal(line.split('#')[0], oldVless.split('#')[0], 'uuid/flow/security/sni/fp/pbk/sid/type 等参数原样保留');
  // 管理端节点输出（复制分享链接）同样以 name 为准
  let res = await app.inject({ method: 'GET', url: `/api/nodes/${vless.id}`, headers: bearer(admin) });
  assert.equal(decodeURIComponent(res.json().node.shareLink.split('#')[1]), 'USA');
  assert.equal(res.json().node.shareLink.split('#')[0], oldVless.split('#')[0]);
  // 后台改名后，客户端下次拉取 free-nodes 立即变化且参数不变
  res = await app.inject({ method: 'PATCH', url: `/api/nodes/${vless.id}`, headers: bearer(admin), payload: { name: 'USA 美国 REALITY' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(decodeURIComponent(res.json().node.shareLink.split('#')[1]), 'USA 美国 REALITY');
  assert.equal(res.json().node.shareLink.split('#')[0], oldVless.split('#')[0]);
  links = await freeLinks(); line = links.find((item) => item.includes('186.244.214.24:443'));
  assert.equal(decodeURIComponent(line.slice(line.indexOf('#') + 1)), 'USA 美国 REALITY');
  assert.equal(line.split('#')[0], oldVless.split('#')[0]);

  // 无 share_link：走 generateShareLink，使用当前 row.name
  const fallback = await createNode(app, admin, { name: '自动生成节点 USA', protocol: 'vless', server: 'auto.example.com', port: 443, isFree: true });
  app.db.prepare("UPDATE nodes SET share_link = '' WHERE id = ?").run(fallback.id);
  links = await freeLinks(); line = links.find((item) => item.includes('auto.example.com:443'));
  assert.ok(line); assert.equal(decodeURIComponent(line.slice(line.indexOf('#') + 1)), '自动生成节点 USA');
});
