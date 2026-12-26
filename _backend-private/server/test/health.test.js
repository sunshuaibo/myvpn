import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from './helpers.js';

test('health 返回真实数据库状态，安全头与 CORS 白名单生效', async (t) => {
  const { app } = await createTestContext(t, { corsOrigins: ['https://admin.example.com'] });
  const response = await app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://admin.example.com' } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().status, 'ok');
  assert.equal(response.json().database, 'ok');
  assert.ok(response.json().timestamp);
  assert.equal(response.headers['access-control-allow-origin'], 'https://admin.example.com');
  assert.ok(response.headers['content-security-policy']);
  const rejected = await app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example.com' } });
  assert.equal(rejected.statusCode, 200);
  assert.equal(rejected.headers['access-control-allow-origin'], undefined);
});

test('管理后台、静态资源和 BASE_PATH 子路径可直接访问', async (t) => {
  const { app } = await createTestContext(t, { basePath: '/vpn', publicBaseUrl: 'https://example.com/vpn' });
  const health = await app.inject({ method: 'GET', url: '/vpn/api/health' });
  assert.equal(health.statusCode, 200);
  // HTTPS 部署才允许 upgrade-insecure-requests，避免 HTTP 下资源被强制升级后断开。
  assert.match(health.headers['content-security-policy'], /upgrade-insecure-requests/);
  const admin = await app.inject({ method: 'GET', url: '/vpn/admin/' });
  assert.equal(admin.statusCode, 200);
  assert.match(admin.body, /MYVPN/);
  assert.match(admin.body, /href="styles\.css\?v=[0-9a-f]{8}"/, 'CSS 引用带内容 hash 缓存破坏参数');
  assert.match(admin.body, /href="feedback-workbench\.css\?v=[0-9a-f]{8}"/);
  assert.match(admin.body, /src="app\.js\?v=[0-9a-f]{8}"/, 'app.js 引用带内容 hash 缓存破坏参数');
  assert.match(admin.body, /data-testid="admin-build"/, '页面展示可见构建版本');
  const script = await app.inject({ method: 'GET', url: '/vpn/admin/app.js' });
  assert.equal(script.statusCode, 200);
  assert.match(script.headers['content-type'], /javascript/);
  const root = await app.inject({ method: 'GET', url: '/vpn/' });
  assert.ok([301, 302].includes(root.statusCode));
  assert.equal(root.headers.location, '/vpn/admin/');
  const oldApi = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(oldApi.statusCode, 404);

  const httpContext = await createTestContext(t, { basePath: '/vpn', publicBaseUrl: 'http://203.0.113.10/vpn' });
  const httpHealth = await httpContext.app.inject({ method: 'GET', url: '/vpn/api/health' });
  assert.equal(httpHealth.statusCode, 200);
  assert.doesNotMatch(httpHealth.headers['content-security-policy'], /upgrade-insecure-requests/);
  assert.equal(httpHealth.headers['strict-transport-security'], undefined);
});
