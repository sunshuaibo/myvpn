import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createTestContext, login } from './helpers.js';

test('域名流量公开上报，按天聚合，仅管理员可看排行', async (t) => {
  const { app } = await createTestContext(t);
  const body = {
    day: '2026-12-22',
    batchId: 'batch-1',
    items: [
      { host: 'www.YouTube.com', upload: 100, download: 1000, requests: 2 },
      { host: 'github.com', upload: 50, download: 500, requests: 5 },
    ],
  };
  const first = await app.inject({ method: 'POST', url: '/api/telemetry/domains', payload: body });
  assert.equal(first.statusCode, 201, first.body);
  const ipBody = { day: '2026-12-22', batchId: 'batch-ip', items: [{ host: 'ip:104.26.12.205', upload: 1, download: 2, requests: 1 }] };
  const ipResult = await app.inject({ method: 'POST', url: '/api/telemetry/domains', payload: ipBody });
  assert.equal(ipResult.statusCode, 201, ipResult.body);
  const duplicate = await app.inject({ method: 'POST', url: '/api/telemetry/domains', payload: body });
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.json().duplicate, true);

  const anonymous = await app.inject({ method: 'GET', url: '/api/analytics/domains' });
  assert.equal(anonymous.statusCode, 401);

  const admin = await login(app);
  const result = await app.inject({ method: 'GET', url: '/api/analytics/domains?from=2026-12-22&to=2026-12-22', headers: bearer(admin) });
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().total.requests, 8);
  assert.ok(result.json().items.some((item) => item.host === 'ip:104.26.12.205'));
  assert.equal(result.json().items[0].host, 'github.com');
  assert.equal(result.json().items[1].host, 'youtube.com');
});

test('拒绝非法日期和空数据', async (t) => {
  const { app } = await createTestContext(t);
  for (const payload of [
    { day: '2026-13-40', items: [{ host: 'a.com', requests: 1 }] },
    { day: '2026-12-22', items: [] },
    { day: '2026-12-22', items: [{ host: 'a.com', requests: -1 }] },
  ]) {
    const response = await app.inject({ method: 'POST', url: '/api/telemetry/domains', payload });
    assert.equal(response.statusCode, 400);
  }
});

test('域名分类：默认种子规则（STUN/抖音/网站/系统/未分类）、/domains item 带分类、categorySummary 与 category 过滤', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  const day = '2026-12-23';
  const posted = await app.inject({ method: 'POST', url: '/api/telemetry/domains', payload: {
    day, batchId: 'class-default-1', items: [
      { host: 'ip:162.159.207.0', requests: 50, upload: 100, download: 200 },
      { host: 'stun.cloudflare.com', requests: 20, upload: 10, download: 20 },
      { host: 'sf26-sign.douyinstatic.com', requests: 30, upload: 30, download: 300 },
      { host: 'www.google.com', requests: 10, upload: 10, download: 100 },
      { host: 'unknown-example.org', requests: 5, upload: 1, download: 2 },
      { host: 'gs-loc-cn.apple.com', requests: 7, upload: 7, download: 70 },
      { host: 'szextshort.weixin.qq.com', requests: 8, upload: 8, download: 80 },
      { host: 'jpush.cn', requests: 6, upload: 1, download: 2 },
    ],
  } });
  assert.equal(posted.statusCode, 201, posted.body);
  const res = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${day}&to=${day}`, headers: auth });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  const byHost = new Map(body.items.map((item) => [item.host, item]));
  // 生产按 IP 上报的 Cloudflare STUN 必须归「通话 STUN」
  const ip = byHost.get('ip:162.159.207.0');
  assert.equal(ip.category, 'stun'); assert.equal(ip.categoryName, '通话 STUN'); assert.equal(ip.categoryDisplayName, '通话 STUN');
  assert.equal(ip.categoryLabel, ''); assert.equal(ip.categoryColor, '#22d3ee'); assert.ok(ip.categoryRuleId);
  // stun.cloudflare.com 命中比主域名更具体的规则 → 保留原始主机名并归 STUN
  const stunDomain = byHost.get('stun.cloudflare.com');
  assert.ok(stunDomain, 'stun.cloudflare.com 应单独成行保留分类'); assert.equal(stunDomain.category, 'stun'); assert.equal(stunDomain.categoryDisplayName, '通话 STUN');
  // 抖音/字节 App 内域名
  const douyin = byHost.get('douyinstatic.com');
  assert.equal(douyin.category, 'app'); assert.equal(douyin.categoryLabel, '抖音/字节'); assert.equal(douyin.categoryDisplayName, '软件 · 抖音/字节'); assert.equal(douyin.categoryColor, '#f472b6');
  // 综合网站 & 未分类 & 系统服务
  assert.equal(byHost.get('google.com').category, 'web'); assert.equal(byHost.get('google.com').categoryDisplayName, '网站 · Google');
  assert.equal(byHost.get('apple.com').category, 'web'); assert.equal(byHost.get('apple.com').categoryDisplayName, '网站 · Apple');
  assert.equal(byHost.get('qq.com').category, 'web'); assert.equal(byHost.get('qq.com').categoryDisplayName, '网站 · 腾讯/综合');
  assert.equal(byHost.get('unknown-example.org').category, 'unknown'); assert.equal(byHost.get('unknown-example.org').categoryDisplayName, '未分类');
  assert.equal(byHost.get('jpush.cn').category, 'system'); assert.equal(byHost.get('jpush.cn').categoryDisplayName, '系统服务 · 推送服务');
  assert.equal(body.total.requests, 136); assert.equal(body.allTotal.requests, 136); assert.equal(body.category, null);
  // 分类汇总（全量、不受 category 过滤影响）
  const summary = new Map(body.categorySummary.map((item) => [item.category, item]));
  assert.deepEqual(summary.get('stun'), { category: 'stun', name: '通话 STUN', color: '#22d3ee', sortOrder: 40, domainCount: 2, requests: 70, upload: 110, download: 220 });
  assert.equal(summary.get('app').domainCount, 1); assert.equal(summary.get('app').requests, 30);
  assert.equal(summary.get('web').domainCount, 3); assert.equal(summary.get('web').requests, 25);
  assert.equal(summary.get('system').domainCount, 1); assert.equal(summary.get('unknown').domainCount, 1);
  assert.deepEqual(body.categorySummary.map((item) => item.category), ['web', 'app', 'system', 'stun', 'unknown']);

  // category 过滤
  const stunOnly = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${day}&to=${day}&category=stun`, headers: auth });
  assert.equal(stunOnly.statusCode, 200, stunOnly.body);
  const sb = stunOnly.json();
  assert.equal(sb.category, 'stun'); assert.equal(sb.items.length, 2); assert.ok(sb.items.every((item) => item.category === 'stun'));
  assert.deepEqual(sb.items.map((item) => item.host).sort(), ['ip:162.159.207.0', 'stun.cloudflare.com']);
  assert.equal(sb.total.requests, 70); assert.equal(sb.allTotal.requests, 136);
  const summaryAfterFilter = new Map(sb.categorySummary.map((item) => [item.category, item]));
  assert.equal(summaryAfterFilter.get('stun').domainCount, 2); assert.equal(summaryAfterFilter.get('web').domainCount, 3, 'chips 汇总计数保持全量');
  const webOnly = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${day}&to=${day}&category=web`, headers: auth });
  assert.deepEqual(webOnly.json().items.map((item) => item.host).sort(), ['apple.com', 'google.com', 'qq.com']);
  assert.equal(webOnly.json().total.requests, 25);
  const unknownOnly = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${day}&to=${day}&category=unknown`, headers: auth });
  assert.deepEqual(unknownOnly.json().items.map((item) => item.host), ['unknown-example.org']);
  const allFilter = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${day}&to=${day}&category=all`, headers: auth });
  assert.equal(allFilter.json().category, null); assert.equal(allFilter.json().items.length, 8);
});

test('域名分类后台可维护：分类/规则增删改查、最长后缀与精确优先、禁用回退、分类过滤动态生效、未登录拒绝', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  // 未登录 / 非管理员不可访问维护接口
  for (const path of ['/api/analytics/domain-rules', '/api/analytics/domain-categories']) {
    const anonymous = await app.inject({ method: 'GET', url: path });
    assert.equal(anonymous.statusCode, 401, path);
  }
  // 默认种子分类/规则存在
  let res = await app.inject({ method: 'GET', url: '/api/analytics/domain-categories', headers: auth });
  assert.equal(res.statusCode, 200, res.body);
  let categories = res.json().items;
  assert.deepEqual(categories.map((c) => c.code), ['web', 'app', 'system', 'stun', 'unknown']);
  assert.ok(categories.every((c) => c.builtin === true));
  res = await app.inject({ method: 'GET', url: '/api/analytics/domain-rules', headers: auth });
  assert.equal(res.statusCode, 200, res.body);
  const seededRules = res.json().items;
  assert.ok(seededRules.length >= 50);
  assert.ok(seededRules.some((r) => r.pattern === 'ip:162.159.207.0' && r.matchType === 'exact' && r.category === 'stun'));
  assert.ok(seededRules.some((r) => r.pattern === 'stun.cloudflare.com' && r.matchType === 'suffix' && r.category === 'stun'));
  assert.ok(seededRules.some((r) => r.pattern === 'douyinstatic.com' && r.category === 'app' && r.label === '抖音/字节'));

  // 新增自定义分类
  res = await app.inject({ method: 'POST', url: '/api/analytics/domain-categories', headers: auth, payload: { code: 'ai', name: 'AI 服务', color: '#a78bfa' } });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(res.json().category.code, 'ai'); assert.equal(res.json().category.builtin, false); assert.equal(res.json().category.color, '#a78bfa');
  for (const [payload, pattern] of [
    [{ code: 'ai', name: '重复', color: '#ffffff' }, /分类代码已存在/],
    [{ code: '1bad', name: '数字开头非法', color: '#ffffff' }, /分类代码/],
    [{ code: 'badcat', name: '坏颜色', color: 'red' }, /分类颜色/],
    [{ code: 'emptyname', name: ' ', color: '#ffffff' }, /分类名称不能为空/],
  ]) {
    res = await app.inject({ method: 'POST', url: '/api/analytics/domain-categories', headers: auth, payload });
    assert.equal(res.statusCode, 400, res.body); assert.match(res.json().error.message, pattern);
  }
  res = await app.inject({ method: 'DELETE', url: '/api/analytics/domain-categories/web', headers: auth });
  assert.equal(res.statusCode, 400, res.body); assert.match(res.json().error.message, /内置分类不能删除/);

  // 规则校验
  for (const [payload, pattern] of [
    [{ pattern: '', matchType: 'suffix', category: 'app' }, /不能为空/],
    [{ pattern: 'freshapp.test', matchType: 'wildcard', category: 'app' }, /匹配方式/],
    [{ pattern: 'freshapp.test', matchType: 'suffix', category: 'nope' }, /分类不存在/],
    [{ pattern: 'ip:162.159.207.9', matchType: 'suffix', category: 'stun' }, /IP 规则仅支持精确匹配/],
  ]) {
    res = await app.inject({ method: 'POST', url: '/api/analytics/domain-rules', headers: auth, payload });
    assert.equal(res.statusCode, 400, res.body); assert.match(res.json().error.message, pattern);
  }
  // 新增规则：suffix freshapp.test → web；更长后缀 app.freshapp.test → ai；精确 special.app.freshapp.test → system
  res = await app.inject({ method: 'POST', url: '/api/analytics/domain-rules', headers: auth, payload: { pattern: 'freshapp.test', matchType: 'suffix', category: 'web', label: '测试网站' } });
  assert.equal(res.statusCode, 201, res.body); const ruleWeb = res.json().rule;
  assert.equal(ruleWeb.categoryName, '网站');
  res = await app.inject({ method: 'POST', url: '/api/analytics/domain-rules', headers: auth, payload: { pattern: 'freshapp.test', matchType: 'suffix', category: 'app' } });
  assert.equal(res.statusCode, 400, res.body); assert.match(res.json().error.message, /已存在/);
  res = await app.inject({ method: 'POST', url: '/api/analytics/domain-rules', headers: auth, payload: { pattern: 'app.freshapp.test', matchType: 'suffix', category: 'ai', label: '测试App' } });
  assert.equal(res.statusCode, 201, res.body); const ruleApp = res.json().rule;
  assert.equal(ruleApp.category, 'ai'); assert.equal(ruleApp.categoryName, 'AI 服务'); assert.equal(ruleApp.enabled, true);
  res = await app.inject({ method: 'POST', url: '/api/analytics/domain-rules', headers: auth, payload: { pattern: 'special.app.freshapp.test', matchType: 'exact', category: 'system', label: '特殊精确' } });
  assert.equal(res.statusCode, 201, res.body); const ruleExact = res.json().rule;

  const day = '2026-12-24';
  res = await app.inject({ method: 'POST', url: '/api/telemetry/domains', payload: { day, batchId: 'class-crud-1', items: [
    { host: 'api.app.freshapp.test', requests: 10, upload: 10, download: 100 },
    { host: 'special.app.freshapp.test', requests: 5, upload: 5, download: 50 },
    { host: 'www.freshapp.test', requests: 3, upload: 3, download: 30 },
    { host: 'unclassified.test', requests: 2, upload: 2, download: 20 },
  ] } });
  assert.equal(res.statusCode, 201, res.body);
  const listDomains = async (query = '') => { const r = await app.inject({ method: 'GET', url: `/api/analytics/domains?from=${day}&to=${day}${query}`, headers: auth }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  let body = await listDomains();
  let byHost = new Map(body.items.map((item) => [item.host, item]));
  // 最长后缀优先：api.app.freshapp.test 命中 app.freshapp.test(ai)，而非 freshapp.test(web)
  assert.equal(byHost.get('api.app.freshapp.test').category, 'ai'); assert.equal(byHost.get('api.app.freshapp.test').categoryDisplayName, 'AI 服务 · 测试App');
  // 精确匹配优先：special.app.freshapp.test 命中 exact(system)，而非更长? 精确模式也最长
  assert.equal(byHost.get('special.app.freshapp.test').category, 'system'); assert.equal(byHost.get('special.app.freshapp.test').categoryDisplayName, '系统服务 · 特殊精确');
  assert.equal(byHost.get('freshapp.test').category, 'web'); assert.equal(byHost.get('freshapp.test').requests, 3); assert.equal(byHost.get('freshapp.test').categoryDisplayName, '网站 · 测试网站');
  assert.equal(byHost.get('unclassified.test').category, 'unknown');
  // 分类过滤 category=ai
  body = await listDomains('&category=ai');
  assert.equal(body.items.length, 1); assert.equal(body.items[0].host, 'api.app.freshapp.test'); assert.equal(body.total.requests, 10); assert.equal(body.allTotal.requests, 20);
  assert.equal(body.categorySummary.find((c) => c.category === 'ai').domainCount, 1);

  // 改分类名称/颜色 → 已分类结果动态跟随
  res = await app.inject({ method: 'PATCH', url: '/api/analytics/domain-categories/ai', headers: auth, payload: { name: 'AI 服务 Pro', color: '#22c55e' } });
  assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().category.name, 'AI 服务 Pro'); assert.equal(res.json().category.color, '#22c55e');
  body = await listDomains();
  byHost = new Map(body.items.map((item) => [item.host, item]));
  assert.equal(byHost.get('api.app.freshapp.test').categoryName, 'AI 服务 Pro'); assert.equal(byHost.get('api.app.freshapp.test').categoryColor, '#22c55e'); assert.equal(byHost.get('api.app.freshapp.test').categoryDisplayName, 'AI 服务 Pro · 测试App');

  // 改规则分类/标签
  res = await app.inject({ method: 'PATCH', url: `/api/analytics/domain-rules/${ruleApp.id}`, headers: auth, payload: { category: 'system', label: '改分类' } });
  assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().rule.category, 'system'); assert.equal(res.json().rule.label, '改分类');
  body = await listDomains(); byHost = new Map(body.items.map((item) => [item.host, item]));
  assert.equal(byHost.get('api.app.freshapp.test').category, 'system'); assert.equal(byHost.get('api.app.freshapp.test').categoryDisplayName, '系统服务 · 改分类');

  // 禁用规则 → 不再命中 app.freshapp.test，回退匹配 freshapp.test（web），合并展示逻辑同步变化
  res = await app.inject({ method: 'PATCH', url: `/api/analytics/domain-rules/${ruleApp.id}`, headers: auth, payload: { enabled: false } });
  assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().rule.enabled, false);
  body = await listDomains(); byHost = new Map(body.items.map((item) => [item.host, item]));
  assert.equal(byHost.has('api.app.freshapp.test'), false, '禁用更长后缀规则后回退合并至 freshapp.test');
  assert.equal(byHost.get('freshapp.test').category, 'web'); assert.equal(byHost.get('freshapp.test').requests, 13);
  // 被规则引用的自定义分类不可删除；解除引用后可删
  res = await app.inject({ method: 'PATCH', url: `/api/analytics/domain-rules/${ruleApp.id}`, headers: auth, payload: { category: 'ai' } });
  assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().rule.category, 'ai');
  res = await app.inject({ method: 'DELETE', url: '/api/analytics/domain-categories/ai', headers: auth });
  assert.equal(res.statusCode, 400, res.body); assert.match(res.json().error.message, /仍被规则使用/);
  res = await app.inject({ method: 'PATCH', url: `/api/analytics/domain-rules/${ruleApp.id}`, headers: auth, payload: { category: 'web', label: '', enabled: true } });
  assert.equal(res.statusCode, 200, res.body);
  res = await app.inject({ method: 'DELETE', url: '/api/analytics/domain-categories/ai', headers: auth });
  assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().ok, true);
  res = await app.inject({ method: 'GET', url: '/api/analytics/domain-categories', headers: auth });
  assert.equal(res.json().items.some((c) => c.code === 'ai'), false);
  // 删除规则
  res = await app.inject({ method: 'DELETE', url: `/api/analytics/domain-rules/${ruleExact.id}`, headers: auth });
  assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().ok, true);
  res = await app.inject({ method: 'PATCH', url: `/api/analytics/domain-rules/${ruleExact.id}`, headers: auth, payload: { enabled: true } });
  assert.equal(res.statusCode, 400, res.body); assert.match(res.json().error.message, /规则不存在/);
  res = await app.inject({ method: 'DELETE', url: `/api/analytics/domain-rules/${ruleWeb.id}`, headers: auth });
  assert.equal(res.statusCode, 200, res.body);
  res = await app.inject({ method: 'DELETE', url: `/api/analytics/domain-rules/${ruleApp.id}`, headers: auth });
  assert.equal(res.statusCode, 200, res.body);
});
