import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const PLATFORM_RE = /^(android|ios)$/;
const GITHUB_CACHE_TTL_MS = 5 * 60 * 1000;
const downloadDir = () => process.env.MYVPN_DOWNLOAD_DIR || '/opt/myvpn/data/downloads';
// 缓存最近 releases 列表（5 分钟）；/releases/latest 可能只是 Android-only release，不能按它判断 iOS 版本
let githubCache = { at: 0, releases: null };

export function clearAppDownloadCache() {
  githubCache = { at: 0, releases: null };
}

function localManifest() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(downloadDir(), 'manifest.json'), 'utf8'));
    return manifest && typeof manifest === 'object' ? manifest : {};
  } catch {
    return {};
  }
}

function localEntry(platform) {
  const manifest = localManifest();
  const item = manifest[platform];
  if (!item || typeof item !== 'object') return null;
  const relative = String(item.file || '');
  if (!relative || relative.includes('..')) return null;
  const directory = path.resolve(downloadDir());
  const file = path.resolve(directory, relative);
  if (!file.startsWith(directory + path.sep) || !fs.existsSync(file)) return null;
  const stat = fs.statSync(file);
  return { ...item, file, size: stat.size, assetName: path.basename(file) };
}

async function recentGitHubReleases() {
  if (Array.isArray(githubCache.releases) && Date.now() - githubCache.at < GITHUB_CACHE_TTL_MS) return githubCache.releases;
  const response = await fetch('https://api.github.com/repos/sunshuaibo/myvpn/releases?per_page=30', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MyVPN-Backend' },
  });
  if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
  const data = await response.json();
  const releases = Array.isArray(data) ? data : [];
  githubCache = { at: Date.now(), releases };
  return releases;
}

function githubAsset(release, platform) {
  const suffix = platform === 'android' ? '.apk' : '.ipa';
  return (release?.assets || []).find((asset) => String(asset.name || '').toLowerCase().endsWith(suffix));
}

// 按平台扫描最近 releases：跳过 draft / prerelease，取第一个真的含该平台资产的 release。
// 这样即使 /releases/latest 是 Android-only release，iOS 仍能向前找到带 .ipa 的 release。
async function latestGitHubReleaseFor(platform) {
  const releases = await recentGitHubReleases();
  for (const release of releases) {
    if (!release || release.draft || release.prerelease) continue;
    const asset = githubAsset(release, platform);
    if (asset) return { release, asset };
  }
  return null;
}

function githubVersion(release, platform, asset = githubAsset(release, platform)) {
  if (asset) {
    // 优先从资产名解析纯版本号：Android 示例 MyVPN-1.0.51-android-arm64.apk；iOS 示例 MyVPN-1.0.44-unsigned.ipa
    const assetMatch = platform === 'android'
      ? String(asset.name || '').match(/MyVPN-(\d+(?:\.\d+)+)-android/i)
      : String(asset.name || '').match(/MyVPN-(\d+(?:\.\d+)+)(?:[-_.]|$)/i);
    if (assetMatch) return assetMatch[1];
  }
  // 回退 tag：去 v 前缀，并剥离 -ios / -android 等后缀，只取纯数字版本
  const tag = String(release.tag_name || '').replace(/^v/i, '');
  const tagMatch = tag.match(/^(\d+(?:\.\d+)+)/);
  return tagMatch ? tagMatch[1] : tag;
}

export async function publicAppDownloadRoutes(app) {
  app.get('/api/app/latest/:platform', async (request, reply) => {
    const platform = String(request.params.platform);
    if (!PLATFORM_RE.test(platform)) return reply.code(404).send();
    const local = localEntry(platform);
    if (local) {
      return {
        platform,
        version: local.version || '',
        downloadPath: `/api/app/download/${platform}`,
        assetName: local.assetName,
        size: local.size,
        sha256: local.sha256 || '',
        source: 'local',
      };
    }
    const match = await latestGitHubReleaseFor(platform);
    if (!match) {
      // 没有任何含该平台资产的正式 release：返回空版本/空资产，而不是把别的平台 tag 当成本平台版本
      return {
        platform,
        version: '',
        downloadPath: `/api/app/download/${platform}`,
        assetName: '',
        size: 0,
        sha256: '',
        source: 'github',
      };
    }
    const { release, asset } = match;
    return {
      platform,
      version: githubVersion(release, platform, asset),
      downloadPath: `/api/app/download/${platform}`,
      assetName: asset?.name || '',
      size: Number(asset?.size || 0),
      sha256: String(asset?.digest || '').replace(/^sha256:/, ''),
      source: 'github',
    };
  });

  app.get('/api/app/download/:platform', async (request, reply) => {
    const platform = String(request.params.platform);
    if (!PLATFORM_RE.test(platform)) return reply.code(404).send();
    const local = localEntry(platform);
    if (local) {
      reply.header('Content-Type', platform === 'android' ? 'application/vnd.android.package-archive' : 'application/octet-stream');
      reply.header('Content-Disposition', `attachment; filename="${local.assetName.replace(/"/g, '')}"`);
      reply.header('Content-Length', String(local.size));
      return reply.send(fs.createReadStream(local.file));
    }
    const match = await latestGitHubReleaseFor(platform);
    if (!match) return reply.code(404).send();
    const { asset } = match;
    // Direct GitHub download; local manifest can be restored later to serve local files.
    return reply.code(302).header('Location', asset.browser_download_url).send();
  });
}
