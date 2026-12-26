import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestContext } from './helpers.js';
import { clearAppDownloadCache } from '../src/modules/app-download/routes.js';

async function withDownloadDir(t, manifest = null) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myvpn-appdl-test-'));
  if (manifest) await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest), 'utf8');
  const previous = process.env.MYVPN_DOWNLOAD_DIR;
  process.env.MYVPN_DOWNLOAD_DIR = directory;
  clearAppDownloadCache();
  t.after(async () => {
    if (previous === undefined) delete process.env.MYVPN_DOWNLOAD_DIR; else process.env.MYVPN_DOWNLOAD_DIR = previous;
    clearAppDownloadCache();
    await fs.rm(directory, { recursive: true, force: true });
  });
  return directory;
}

function mockGitHubFetch(t, releases) {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return { ok: true, status: 200, json: async () => releases };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return calls;
}

test('GitHub source: 按平台扫描最近 releases（跳过 draft/prerelease），Android-only Latest 不影响 iOS .ipa；5 分钟缓存', async (t) => {
  const { app } = await createTestContext(t);
  await withDownloadDir(t); // 空本地目录，强制走 GitHub 来源
  const releases = [
    { tag_name: 'v1.0.50-android', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-1.0.50-android-arm64.apk', size: 123456, digest: 'sha256:apk50sha', browser_download_url: 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.50-android/MyVPN-1.0.50-android-arm64.apk' },
    ] },
    { tag_name: 'v9.9.9-ios-draft', draft: true, prerelease: false, assets: [
      { name: 'MyVPN-9.9.9.ipa', size: 999, digest: 'sha256:draft', browser_download_url: 'https://example.invalid/draft.ipa' },
    ] },
    { tag_name: 'v9.9.8-ios-pre', draft: false, prerelease: true, assets: [
      { name: 'MyVPN-9.9.8.ipa', size: 888, digest: 'sha256:pre', browser_download_url: 'https://example.invalid/pre.ipa' },
    ] },
    { tag_name: 'v1.0.49', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-1.0.49.ipa', size: 234567, digest: 'sha256:ipa49sha', browser_download_url: 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.49/MyVPN-1.0.49.ipa' },
      { name: 'MyVPN-1.0.49-android-arm64.apk', size: 111111, digest: 'sha256:apk49', browser_download_url: 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.49/MyVPN-1.0.49-android-arm64.apk' },
    ] },
    { tag_name: 'v1.0.48', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-1.0.48.ipa', size: 1, digest: 'sha256:old', browser_download_url: 'https://example.invalid/old.ipa' },
    ] },
  ];
  const calls = mockGitHubFetch(t, releases);

  // iOS：最新 release（v1.0.50-android）没有 .ipa → 向前找到 v1.0.49；draft/prerelease 被跳过
  let res = await app.inject({ method: 'GET', url: '/api/app/latest/ios' });
  assert.equal(res.statusCode, 200, res.body);
  let body = res.json();
  assert.equal(body.platform, 'ios'); assert.equal(body.source, 'github');
  assert.equal(body.version, '1.0.49', 'iOS 版本来自实际含 .ipa 的 release tag_name 去 v');
  assert.equal(body.assetName, 'MyVPN-1.0.49.ipa');
  assert.equal(body.size, 234567); assert.equal(body.sha256, 'ipa49sha');
  assert.equal(body.downloadPath, '/api/app/download/ios');

  // Android：取第一个含 .apk 的正式 release（v1.0.50-android），版本从资产名解析
  res = await app.inject({ method: 'GET', url: '/api/app/latest/android' });
  assert.equal(res.statusCode, 200, res.body);
  body = res.json();
  assert.equal(body.platform, 'android'); assert.equal(body.source, 'github');
  assert.equal(body.version, '1.0.50', 'Android 版本从 MyVPN-x.y.z-android 资产名解析');
  assert.equal(body.assetName, 'MyVPN-1.0.50-android-arm64.apk');
  assert.equal(body.size, 123456); assert.equal(body.sha256, 'apk50sha');

  // download 按平台各自命中对应 release 的 browser_download_url
  res = await app.inject({ method: 'GET', url: '/api/app/download/ios' });
  assert.equal(res.statusCode, 302); assert.equal(res.headers.location, 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.49/MyVPN-1.0.49.ipa');
  res = await app.inject({ method: 'GET', url: '/api/app/download/android' });
  assert.equal(res.statusCode, 302); assert.equal(res.headers.location, 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.50-android/MyVPN-1.0.50-android-arm64.apk');

  // 5 分钟缓存：上述四次请求只访问 GitHub releases 列表一次
  assert.equal(calls.length, 1, '同一缓存周期内只应请求一次 GitHub');
  assert.equal(calls[0].url, 'https://api.github.com/repos/sunshuaibo/myvpn/releases?per_page=30');
  assert.match(calls[0].options.headers.Accept, /vnd\.github\+json/);
});

test('GitHub source: 没有任何含该平台资产的正式 release 时返回空版本/空资产（不再把别平台 tag 当版本），download 返回 404', async (t) => {
  const { app } = await createTestContext(t);
  await withDownloadDir(t);
  const calls = mockGitHubFetch(t, [
    { tag_name: 'v1.0.50-android', draft: false, prerelease: false, assets: [{ name: 'MyVPN-1.0.50-android-arm64.apk', size: 10, browser_download_url: 'https://example.invalid/a.apk' }] },
  ]);
  let res = await app.inject({ method: 'GET', url: '/api/app/latest/ios' });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.platform, 'ios'); assert.equal(body.source, 'github');
  assert.equal(body.version, ''); assert.equal(body.assetName, ''); assert.equal(body.size, 0); assert.equal(body.sha256, '');
  res = await app.inject({ method: 'GET', url: '/api/app/download/ios' });
  assert.equal(res.statusCode, 404);
  assert.equal(calls.length, 1);
});

test('localEntry 优先：本地 manifest 存在时 latest/download 都走本地文件，不请求 GitHub', async (t) => {
  const { app } = await createTestContext(t);
  const bytes = Buffer.from('local-apk-binary-content');
  const directory = await withDownloadDir(t, {
    android: { version: '9.9.9-local', file: 'local-android.apk', sha256: 'localsha256' },
  });
  await fs.writeFile(path.join(directory, 'local-android.apk'), bytes);
  let fetchCalled = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled += 1; throw new Error('GitHub should not be called when local entry exists'); };
  t.after(() => { globalThis.fetch = originalFetch; });

  let res = await app.inject({ method: 'GET', url: '/api/app/latest/android' });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.source, 'local'); assert.equal(body.version, '9.9.9-local'); assert.equal(body.assetName, 'local-android.apk'); assert.equal(body.size, bytes.length); assert.equal(body.sha256, 'localsha256');
  res = await app.inject({ method: 'GET', url: '/api/app/download/android' });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /application\/vnd\.android\.package-archive/);
  assert.match(res.headers['content-disposition'], /local-android\.apk/);
  assert.equal(res.rawPayload.equals(bytes), true);
  assert.equal(fetchCalled, 0, 'localEntry 优先，不得请求 GitHub');
  // iOS 无本地条目时仍可走 GitHub（这里 fetch 会抛错 → 500，但证明 local 只对被配置平台优先）
  res = await app.inject({ method: 'GET', url: '/api/app/latest/ios' });
  assert.equal(res.statusCode, 500);
  assert.equal(fetchCalled, 1);
  // 非法平台 404
  res = await app.inject({ method: 'GET', url: '/api/app/latest/windows' });
  assert.equal(res.statusCode, 404);
});

test('版本解析健壮性：iOS tag 带 -ios 后缀仍返回纯版本号；Android 仍从 MyVPN-x.y.z-android 资产名取版本', async (t) => {
  const { app } = await createTestContext(t);
  await withDownloadDir(t);
  const calls = mockGitHubFetch(t, [
    { tag_name: 'v1.0.44-ios', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-1.0.44-unsigned.ipa', size: 27875104, digest: 'sha256:ios1044sha', browser_download_url: 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.44-ios/MyVPN-1.0.44-unsigned.ipa' },
    ] },
    { tag_name: 'v1.0.51-android', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-1.0.51-android-arm64.apk', size: 41000000, digest: 'sha256:apk1051sha', browser_download_url: 'https://github.com/sunshuaibo/myvpn/releases/download/v1.0.51-android/MyVPN-1.0.51-android-arm64.apk' },
    ] },
  ]);
  let res = await app.inject({ method: 'GET', url: '/api/app/latest/ios' });
  assert.equal(res.statusCode, 200, res.body);
  let body = res.json();
  assert.equal(body.version, '1.0.44', '不能把 -ios 后缀混入版本号');
  assert.equal(body.assetName, 'MyVPN-1.0.44-unsigned.ipa'); assert.equal(body.size, 27875104); assert.equal(body.sha256, 'ios1044sha');
  res = await app.inject({ method: 'GET', url: '/api/app/latest/android' });
  assert.equal(res.statusCode, 200, res.body);
  body = res.json();
  assert.equal(body.version, '1.0.51');
  assert.equal(body.assetName, 'MyVPN-1.0.51-android-arm64.apk');
  assert.equal(calls.length, 1);
});

test('版本解析回退：iOS 资产名不含版本时从 tag 去 v 并剥离 -ios/-android 后缀，只保留纯版本号', async (t) => {
  const { app } = await createTestContext(t);
  await withDownloadDir(t);
  mockGitHubFetch(t, [
    { tag_name: 'v1.0.44-ios', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-iOS.ipa', size: 100, browser_download_url: 'https://example.invalid/ios.ipa' },
    ] },
    { tag_name: 'v1.0.51-android', draft: false, prerelease: false, assets: [
      { name: 'MyVPN-android.apk', size: 200, browser_download_url: 'https://example.invalid/android.apk' },
    ] },
  ]);
  let res = await app.inject({ method: 'GET', url: '/api/app/latest/ios' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().version, '1.0.44');
  res = await app.inject({ method: 'GET', url: '/api/app/latest/android' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().version, '1.0.51');
});
