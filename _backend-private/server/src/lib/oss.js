import { randomUUID } from 'node:crypto';
import OSS from 'ali-oss';

// 预签名上传 URL 10 分钟；读取签名 URL 1 小时（短时有效，不落日志）。
export const OSS_PUT_TTL_SECONDS = 10 * 60;
export const OSS_GET_TTL_SECONDS = 60 * 60;

export function normalizeOssPrefix(value) {
  let prefix = String(value ?? '').trim().replace(/^\/+/, '');
  if (!prefix) prefix = 'feedback/';
  if (!prefix.endsWith('/')) prefix += '/';
  return prefix;
}

export function normalizeOssEndpoint(value) {
  return String(value ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// objectKey 严格白名单（不匹配任意 key / 路径穿越）：
// ^feedback/[0-9]{6}/[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|[a-z0-9]{1,10})$
export function ossObjectKeyRegex(prefix = 'feedback/') {
  return new RegExp(`^${escapeRegex(normalizeOssPrefix(prefix))}[0-9]{6}/[a-f0-9-]{36}\\.(?:jpg|png|webp|mp4|mov|webm|[a-z0-9]{1,10})$`);
}

export function normalizeOssSettings(config = {}) {
  const source = config.oss && typeof config.oss === 'object' ? config.oss : {};
  return {
    accessKeyId: String(source.accessKeyId ?? config.ossAccessKeyId ?? '').trim(),
    accessKeySecret: String(source.accessKeySecret ?? config.ossAccessKeySecret ?? '').trim(),
    bucket: String(source.bucket ?? config.ossBucket ?? '').trim(),
    region: String(source.region ?? config.ossRegion ?? '').trim(),
    endpoint: normalizeOssEndpoint(source.endpoint ?? config.ossEndpoint ?? ''),
    prefix: normalizeOssPrefix(source.prefix ?? config.ossPrefix ?? 'feedback/'),
  };
}

export function isOssConfigured(config = {}) {
  const settings = normalizeOssSettings(config);
  return Boolean(settings.accessKeyId && settings.accessKeySecret && settings.bucket && (settings.endpoint || settings.region));
}

export function ossPublicOrigin(config = {}) {
  const settings = normalizeOssSettings(config);
  if (!settings.bucket) return '';
  const endpointHost = settings.endpoint || (settings.region ? `${settings.region}.aliyuncs.com` : '');
  if (!endpointHost) return '';
  return `https://${settings.bucket}.${endpointHost}`;
}

function assertHttpsUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:') throw new Error('OSS URL 必须使用 HTTPS');
  return parsed;
}

// 真实 OSS 存储封装（ali-oss）：生成对象 key、签发预签名 PUT / 短时签名 GET、HEAD 校验与删除。
// 注意：任何路径都不记录 accessKeySecret / signed URL。
export function createOssStorage(config = {}) {
  const settings = normalizeOssSettings(config);
  if (!settings.accessKeyId || !settings.accessKeySecret || !settings.bucket) throw new Error('OSS 未配置');
  const endpointHost = settings.endpoint || (settings.region ? `${settings.region}.aliyuncs.com` : '');
  if (!endpointHost) throw new Error('OSS 未配置 endpoint/region');
  const region = settings.region || endpointHost.split('.')[0];
  const prefix = settings.prefix;
  const client = new OSS({
    region, accessKeyId: settings.accessKeyId, accessKeySecret: settings.accessKeySecret, bucket: settings.bucket,
    endpoint: endpointHost, secure: true, timeout: 15000,
  });
  const pattern = ossObjectKeyRegex(prefix);

  return {
    prefix,
    isConfigured: true,
    publicOrigin: `https://${settings.bucket}.${endpointHost}`,
    isObjectKey(file) { return typeof file === 'string' && pattern.test(file); },
    buildObjectKey(ext, now = new Date()) {
      const yyyyMM = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const key = `${prefix}${yyyyMM}/${randomUUID()}.${ext}`;
      if (!pattern.test(key)) throw new Error('生成的 OSS objectKey 不符合白名单格式');
      return key;
    },
    signPut(objectKey, mime, expires = OSS_PUT_TTL_SECONDS) {
      const uploadUrl = client.signatureUrl(objectKey, { expires, method: 'PUT', 'Content-Type': mime });
      const parsed = assertHttpsUrl(uploadUrl);
      const expiresSeconds = Number(parsed.searchParams.get('Expires'));
      if (!Number.isFinite(expiresSeconds)) throw new Error('OSS 预签名 URL 缺少 Expires');
      return { uploadUrl, headers: { 'Content-Type': mime }, expiresAt: new Date(expiresSeconds * 1000).toISOString() };
    },
    signGet(objectKey, { disposition = '' } = {}) {
      const options = { expires: OSS_GET_TTL_SECONDS, method: 'GET' };
      // 普通文件下载强制 attachment，避免 OSS 直接以网页/脚本形式渲染
      if (disposition === 'attachment') options.response = { 'content-disposition': 'attachment' };
      const signed = client.signatureUrl(objectKey, options);
      assertHttpsUrl(signed);
      return signed;
    },
    async head(objectKey) {
      try {
        // 用 HeadObject（返回 Content-Type + Content-Length）；本服务上传的对象均未设置 Content-Encoding，
        // 不存在 SDK 提示的 gzip 导致 Content-Length 失真的情况（对象为原始上传字节或密文）。
        const result = await client.head(objectKey);
        const headers = result?.res?.headers || {};
        const status = Number(result?.status ?? result?.res?.statusCode ?? 0);
        const length = Number(headers['content-length'] ?? headers['Content-Length']);
        return {
          exists: status === 200,
          status,
          size: Number.isFinite(length) ? length : NaN,
          contentType: String(headers['content-type'] ?? headers['Content-Type'] ?? ''),
        };
      } catch (error) {
        const status = Number(error?.status ?? error?.statusCode ?? 0);
        if (status === 404 || error?.code === 'NoSuchKey' || error?.code === 'NoSuchObject') return { exists: false, status: 404, size: 0, contentType: '' };
        const wrapped = new Error('读取 OSS 对象元数据失败');
        wrapped.code = error?.code || 'OSS_HEAD_FAILED';
        throw wrapped;
      }
    },
    // 管理后台解密展示用：由服务端读取密文字节返回（同源，避免依赖 Bucket CORS）；不用于普通明文附件
    async getBuffer(objectKey) {
      // 用短时（60s）签名 GET + Node 内置 fetch 读取；不记录/不返回签名 URL。比 ali-oss client.get 的流式读取快且无长尾等待。
      const signed = client.signatureUrl(objectKey, { expires: 60, method: 'GET' });
      assertHttpsUrl(signed);
      const response = await fetch(signed);
      if (!response.ok) throw new Error('读取 OSS 对象内容失败');
      return Buffer.from(await response.arrayBuffer());
    },
    async deleteObject(objectKey) {
      await client.delete(objectKey);
      return true;
    },
  };
}
