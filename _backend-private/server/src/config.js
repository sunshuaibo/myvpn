import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

function integer(value, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  const production = (overrides.nodeEnv ?? env.NODE_ENV) === 'production';
  const configuredJwtSecret = overrides.jwtSecret ?? env.JWT_SECRET;
  const jwtSecret = configuredJwtSecret ?? 'development-only-change-this-secret-now';
  if (production && (!configuredJwtSecret || jwtSecret.length < 32 || jwtSecret === 'development-only-change-this-secret-now')) {
    throw new Error('JWT_SECRET must be explicitly set to at least 32 characters in production');
  }

  const corsText = overrides.corsOrigins ?? env.CORS_ORIGINS ?? 'http://localhost:7789,http://127.0.0.1:7789';
  const corsOrigins = Array.isArray(corsText)
    ? corsText
    : String(corsText).split(',').map((item) => item.trim()).filter(Boolean);

  const rawBasePath = overrides.basePath ?? env.BASE_PATH ?? '';
  const cleanBasePath = String(rawBasePath).replace(/^\/+|\/+$/g, '');
  const basePath = cleanBasePath ? `/${cleanBasePath}` : '';
  if (basePath !== '' && !/^\/[a-zA-Z0-9/_-]+$/.test(basePath)) throw new Error('BASE_PATH contains invalid characters');
  const publicBaseUrl = String(overrides.publicBaseUrl ?? env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
  const ossOverrides = overrides.oss && typeof overrides.oss === 'object' ? overrides.oss : {};

  return {
    nodeEnv: overrides.nodeEnv ?? env.NODE_ENV ?? 'development',
    host: overrides.host ?? env.HOST ?? '127.0.0.1',
    port: integer(overrides.port ?? env.PORT, 7789, { max: 65535 }),
    basePath: basePath === '/' ? '' : basePath,
    publicBaseUrl,
    databasePath: path.resolve(rootDir, overrides.databasePath ?? env.DATABASE_PATH ?? './data/app.sqlite'),
    jwtSecret,
    jwtExpiresIn: overrides.jwtExpiresIn ?? env.JWT_EXPIRES_IN ?? '15m',
    refreshTokenDays: integer(overrides.refreshTokenDays ?? env.REFRESH_TOKEN_DAYS, 30, { max: 365 }),
    adminEmail: overrides.adminEmail ?? env.ADMIN_EMAIL ?? 'admin@example.com',
    adminPassword: overrides.adminPassword ?? env.ADMIN_PASSWORD ?? 'ChangeMe123!',
    corsOrigins,
    rateLimitMax: integer(overrides.rateLimitMax ?? env.RATE_LIMIT_MAX, 120, { max: 100000 }),
    loginRateLimitMax: integer(overrides.loginRateLimitMax ?? env.LOGIN_RATE_LIMIT_MAX, 5, { max: 1000 }),
    bodyLimit: integer(overrides.bodyLimit ?? env.BODY_LIMIT, 1_048_576, { max: 10_485_760 }),
    patchStorageDir: path.resolve(rootDir, overrides.patchStorageDir ?? env.PATCH_STORAGE_DIR ?? './data/patches'),
    patchMaxBytes: integer(overrides.patchMaxBytes ?? env.PATCH_MAX_BYTES, 30 * 1024 * 1024, { max: 100 * 1024 * 1024 }),
    patchMaxUncompressedBytes: integer(overrides.patchMaxUncompressedBytes ?? env.PATCH_MAX_UNCOMPRESSED_BYTES, 100 * 1024 * 1024, { max: 1024 * 1024 * 1024 }),
    // 阿里云 OSS（仅服务端使用；accessKeySecret 不得写日志/进 git）
    oss: {
      accessKeyId: String(ossOverrides.accessKeyId ?? overrides.ossAccessKeyId ?? env.OSS_ACCESS_KEY_ID ?? '').trim(),
      accessKeySecret: String(ossOverrides.accessKeySecret ?? overrides.ossAccessKeySecret ?? env.OSS_ACCESS_KEY_SECRET ?? '').trim(),
      bucket: String(ossOverrides.bucket ?? overrides.ossBucket ?? env.OSS_BUCKET ?? '').trim(),
      region: String(ossOverrides.region ?? overrides.ossRegion ?? env.OSS_REGION ?? '').trim(),
      endpoint: String(ossOverrides.endpoint ?? overrides.ossEndpoint ?? env.OSS_ENDPOINT ?? '').trim(),
      prefix: String(ossOverrides.prefix ?? overrides.ossPrefix ?? env.OSS_PREFIX ?? 'feedback/').trim() || 'feedback/',
    },
    logLevel: overrides.logLevel ?? env.LOG_LEVEL ?? 'info',
    logger: overrides.logger ?? env.NODE_ENV !== 'test',
  };
}
