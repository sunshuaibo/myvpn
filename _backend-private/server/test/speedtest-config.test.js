import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createTestContext, login } from './helpers.js';

const DEFAULTS = {
  enabled: true,
  downloadUrl: 'https://speed.cloudflare.com/__down?bytes=50000000',
  uploadUrl: 'https://speed.cloudflare.com/__up',
  durationSeconds: 10,
  maxBytes: 50000000,
  maxConcurrent: 3,
  latencyTestUrl: 'https://speed.cloudflare.com/__down?bytes=0',
};

test('speedTest 配置：公开默认值（Cloudflare 公共端点）、管理员可编辑嵌套/扁平字段、公开配置即时生效', async (t) => {
  const { app } = await createTestContext(t);
  const pub = await app.inject({ method: 'GET', url: '/api/client-config' }); assert.equal(pub.statusCode, 200, pub.body);
  assert.deepEqual(pub.json().speedTest, DEFAULTS);
  // 方案 2：不提供自建测速端点
  const selfHosted = await app.inject({ method: 'GET', url: '/api/speedtest/download?bytes=1024' });
  assert.equal(selfHosted.statusCode, 404);

  const admin = await login(app); const auth = bearer(admin);
  const adminGet = await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth }); assert.equal(adminGet.statusCode, 200); assert.deepEqual(adminGet.json().speedTest, DEFAULTS);

  // 嵌套整体更新
  const nested = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { speedTest: {
    enabled: false, downloadUrl: 'https://example.com/download?bytes=123', uploadUrl: 'https://example.com/upload',
    durationSeconds: 15, maxBytes: 50000000, maxConcurrent: 5, latencyTestUrl: 'https://www.gstatic.com/generate_204',
  } } });
  assert.equal(nested.statusCode, 200, nested.body);
  assert.deepEqual(nested.json().speedTest, {
    enabled: false, downloadUrl: 'https://example.com/download?bytes=123', uploadUrl: 'https://example.com/upload',
    durationSeconds: 15, maxBytes: 50000000, maxConcurrent: 5, latencyTestUrl: 'https://www.gstatic.com/generate_204',
  });
  const pubAfter = await app.inject({ method: 'GET', url: '/api/client-config' }); assert.equal(pubAfter.statusCode, 200);
  assert.deepEqual(pubAfter.json().speedTest, nested.json().speedTest, '公开配置应即时返回后台修改后的值');

  // 扁平字段部分更新（后台表单路径）：空 URL 回退默认值；未提供的字段保持不变
  const flat = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: {
    speedTestEnabled: true, speedTestDownloadUrl: 'http://speedtest.local/down', speedTestLatencyTestUrl: '', speedTestDurationSeconds: 7, speedTestMaxBytes: 1024, speedTestMaxConcurrent: 1,
  } });
  assert.equal(flat.statusCode, 200, flat.body);
  assert.deepEqual(flat.json().speedTest, {
    enabled: true, downloadUrl: 'http://speedtest.local/down', uploadUrl: 'https://example.com/upload',
    durationSeconds: 7, maxBytes: 1024, maxConcurrent: 1, latencyTestUrl: DEFAULTS.latencyTestUrl,
  });
  // 置空 downloadUrl / uploadUrl 也回退默认 Cloudflare URL
  const reset = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { speedTest: { downloadUrl: '', uploadUrl: '' } } });
  assert.equal(reset.statusCode, 200, reset.body);
  assert.equal(reset.json().speedTest.downloadUrl, DEFAULTS.downloadUrl); assert.equal(reset.json().speedTest.uploadUrl, DEFAULTS.uploadUrl);
  assert.equal(reset.json().speedTest.durationSeconds, 7, '未提交字段保持之前值');
});

test('speedTest 配置校验：非法 URL/范围/类型被拒绝且不产生部分更新；鉴权生效', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app); const auth = bearer(admin);
  const before = (await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth })).json().speedTest;
  for (const payload of [
    { speedTest: { durationSeconds: 0 } }, { speedTest: { durationSeconds: 61 } }, { speedTest: { durationSeconds: 'abc' } },
    { speedTest: { maxBytes: 1023 } }, { speedTest: { maxBytes: 209715201 } }, { speedTest: { maxBytes: 50000001 } }, { speedTest: { maxBytes: 'abc' } },
    { speedTest: { maxConcurrent: 0 } }, { speedTest: { maxConcurrent: 17 } },
    { speedTest: { downloadUrl: 'ftp://example.com/file' } }, { speedTest: { uploadUrl: 'not a url' } },
    { speedTest: { latencyTestUrl: 'javascript:alert(1)' } }, { speedTest: { downloadUrl: 'https://speed.cloudflare.com/__down?bytes=104857600' } }, { speedTest: { downloadUrl: 'https://speed.cloudflare.com/__down?bytes=100000000' } }, { speedTest: [] }, { speedTest: 'bad' }, { speedTest: {} },
  ]) {
    const res = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload }); assert.equal(res.statusCode, 400, JSON.stringify(payload));
  }
  // 一个字段合法、一个字段非法：整次拒绝且不部分更新
  const mixed = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { speedTest: { durationSeconds: 20, maxBytes: 999 } } }); assert.equal(mixed.statusCode, 400);
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/admin/client-config', headers: auth })).json().speedTest, before);
  const anonPut = await app.inject({ method: 'PUT', url: '/api/admin/client-config', payload: { speedTest: { durationSeconds: 20 } } }); assert.equal(anonPut.statusCode, 401);
});
