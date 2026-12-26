import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import multipart from '@fastify/multipart';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { closeDatabase, createDatabase } from './db/connection.js';
import { migrateDatabase } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { ossPublicOrigin } from './lib/oss.js';
import { setupAuth } from './plugins/auth.js';
import { setupRoles } from './plugins/roles.js';
import authRoutes from './modules/auth/routes.js';
import userRoutes from './modules/users/routes.js';
import nodeRoutes, { observedNodeRoutes, publicFreeNodesRoutes } from './modules/nodes/routes.js';
import { publicUsedNodeRoutes } from './modules/nodes/used-node.js';
import nodeImportAdminRoutes from './modules/nodes/import-routes.js';
import { startNodeImportScheduler } from './modules/nodes/import-service.js';
import nodeHealthAdminRoutes from './modules/nodes/health-routes.js';
import { startNodeHealthScheduler } from './modules/nodes/health.js';
import subscriptionRoutes, { publicSubscriptionRoutes } from './modules/subscriptions/routes.js';
import statsRoutes from './modules/stats/routes.js';
import auditRoutes from './modules/audit/routes.js';
import patchRoutes from './modules/patches/routes.js';
import crashRoutes, { publicCrashRoutes } from './modules/crashes/routes.js';
import analyticsRoutes, { publicTelemetryRoutes } from './modules/analytics/routes.js';
import announcementRoutes, { publicAnnouncementRoutes, publicAnnouncementReadRoutes, publicSystemNotificationRoutes } from './modules/announcements/routes.js';
import clientConfigRoutes, { publicClientConfigRoutes } from './modules/client-config/routes.js';
import { publicDeviceRoutes } from './modules/analytics/device.js';
import { publicTrafficRoutes } from './modules/analytics/traffic.js';
import deviceAdminRoutes from './modules/devices/routes.js';
import { publicAppDownloadRoutes } from './modules/app-download/routes.js';
import { publicFeedbackRoutes, feedbackAdminRoutes } from './modules/feedback/routes.js';

const webRoot = fileURLToPath(new URL('./web/', import.meta.url));

export async function buildApp(options = {}) {
  const config = loadConfig({ nodeEnv: 'test', logger: false, ...options.config });
  const app = Fastify({
    logger: config.logger ? { level: config.logLevel } : false,
    bodyLimit: config.bodyLimit,
    // Nginx runs on the same host and forwards real client IP in X-Forwarded-For.
    // Only trust the local proxy hop; do not trust arbitrary external X-Forwarded-For.
    trustProxy: options.trustProxy ?? ((address, hop) =>
      hop === 0 && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)),
  });
  const databasePath = options.databasePath ?? config.databasePath;
  const db = createDatabase(databasePath);
  migrateDatabase(db);
  await seedDatabase(db, config);
  app.decorate('db', db);
  app.decorate('config', config);
  // 测试/脚本可注入 OSS 存储替身；生产走 createOssStorage(config) 的真实 ali-oss 客户端（在 feedback 路由内创建）
  if (options.ossStorage) app.decorate('ossStorage', options.ossStorage);
  // 实际打开的 SQLite 文件（测试/演示会覆盖 options.databasePath，上传目录要跟着它走）
  app.decorate('databasePath', databasePath);
  app.addHook('onClose', async () => closeDatabase(db));

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  const httpsDeployment = config.publicBaseUrl.startsWith('https://');
  const ossOrigin = ossPublicOrigin(config);
  const imgSrc = ["'self'", 'data:', 'blob:', 'https://www.google.com', 'https://icons.duckduckgo.com'];
  if (ossOrigin) imgSrc.push(ossOrigin);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        // 管理后台要直接显示 OSS 短时签名 URL 的图片/视频；只放行配置的私有 Bucket 源
        // connect-src 放行私有 Bucket 源：管理后台浏览器要对预签名 PUT URL 发起直传 fetch（AK/SK 不下发，仅用短时签名 URL）
        imgSrc, mediaSrc: ["'self'", 'blob:', ...(ossOrigin ? [ossOrigin] : [])], connectSrc: ["'self'", ...(ossOrigin ? [ossOrigin] : [])], objectSrc: ["'none'"],
        baseUri: ["'self'"], frameAncestors: ["'none'"],
        // HTTP deployments must not upgrade relative assets to HTTPS; the
        // browser would block app.js/styles.css and the login form degrades to
        // a native GET that leaks credentials into the query string.
        'upgrade-insecure-requests': httpsDeployment ? [] : null,
      },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    // HSTS is meaningless over plain HTTP and can lock future subdomains into
    // an unreachable HTTPS state when the deployment is IP-only.
    strictTransportSecurity: httpsDeployment ? undefined : false,
  });
  await app.register(cors, {
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(rateLimit, {
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    allowList: [],
    addHeaders: { 'x-ratelimit-limit': true, 'x-ratelimit-remaining': true, 'x-ratelimit-reset': true, 'retry-after': true },
  });
  await app.register(multipart, {
    limits: { fileSize: config.patchMaxBytes, files: 1, fields: 30, parts: 31 },
  });
  await app.register(websocket);

  await setupAuth(app, config);
  setupRoles(app);

  await app.register(async (scope) => {
    scope.get('/api/health', async () => {
      db.prepare('SELECT 1 AS ok').get();
      return { status: 'ok', database: 'ok', timestamp: new Date().toISOString() };
    });
    await scope.register(authRoutes, { prefix: '/api/auth', config });
    await scope.register(userRoutes, { prefix: '/api/users' });
  await scope.register(nodeRoutes, { prefix: '/api/nodes' });
    await scope.register(observedNodeRoutes, { prefix: '/api/admin/nodes' });
    await scope.register(nodeImportAdminRoutes, { prefix: '/api/admin/node-import-sources' });
    await scope.register(nodeHealthAdminRoutes, { prefix: '/api/admin/nodes/health' });
    await scope.register(publicFreeNodesRoutes);
    await scope.register(subscriptionRoutes, { prefix: '/api/subscriptions' });
    await scope.register(statsRoutes, { prefix: '/api/stats' });
    await scope.register(auditRoutes, { prefix: '/api/audit' });
    await scope.register(patchRoutes, { prefix: '/api/patches', config });
    await scope.register(crashRoutes, { prefix: '/api/crashes' });
    await scope.register(publicCrashRoutes);
    await scope.register(analyticsRoutes, { prefix: '/api/analytics' });
  await scope.register(publicTelemetryRoutes);
  await scope.register(publicUsedNodeRoutes);
    await scope.register(announcementRoutes, { prefix: '/api/announcements' });
    await scope.register(publicAnnouncementRoutes);
    await scope.register(publicAnnouncementReadRoutes);
    await scope.register(publicSystemNotificationRoutes);
    await scope.register(publicDeviceRoutes);
    await scope.register(publicTrafficRoutes);
    await scope.register(deviceAdminRoutes, { prefix: '/api/admin/devices' });
    await scope.register(publicAppDownloadRoutes);
    await scope.register(publicFeedbackRoutes);
    await scope.register(feedbackAdminRoutes, { prefix: '/api/admin/feedback' });
    await scope.register(clientConfigRoutes, { prefix: '/api/admin/client-config' });
    await scope.register(publicClientConfigRoutes);
    await scope.register(publicSubscriptionRoutes);
    await scope.register(fastifyStatic, {
      root: webRoot, prefix: '/admin/', index: ['index.html'], maxAge: 0, redirect: true, preCompressed: true,
      setHeaders(response, filePath) {
        if (String(filePath || '').includes('echarts.min.js')) {
          response.header('Cache-Control', 'public, max-age=86400, immutable');
          return;
        }
        response.header('Cache-Control', 'no-store, no-cache, must-revalidate');
        response.header('Pragma', 'no-cache');
        response.header('Expires', '0');
      },
    });
    scope.get('/', async (request, reply) => reply.redirect(`${config.basePath}/admin/` || '/admin/'));
  }, { prefix: config.basePath });
  if (options.nodeImportScheduler !== false && options.config?.nodeImportScheduler !== false) {
    const stopImportScheduler = startNodeImportScheduler(app);
    app.addHook('onClose', async () => stopImportScheduler());
  }
  if (options.nodeHealthScheduler !== false && options.config?.nodeHealthScheduler !== false) {
    const stopHealthScheduler = startNodeHealthScheduler(app);
    app.addHook('onClose', async () => stopHealthScheduler());
  }
  return app;
}

export function resolveWebPath(...parts) {
  return path.join(webRoot, ...parts);
}
