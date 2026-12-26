import { getClientConfig } from '../client-config/routes.js';
import { getNodeHealthState, runNodeHealthChecks } from './health.js';

const healthItem = (row) => ({
  id: Number(row.id), name: row.name, protocol: row.protocol, server: row.server, port: Number(row.port),
  enabled: Boolean(row.enabled), isFree: Boolean(row.is_free), autoDisabled: Boolean(row.auto_disabled), autoDisabledByHealth: Boolean(row.auto_disabled_by_health),
  healthStatus: row.health_status || 'unknown', healthCheckedAt: row.health_checked_at || null, healthLatencyMs: row.health_latency_ms === null || row.health_latency_ms === undefined ? null : Number(row.health_latency_ms),
  healthFailCount: Number(row.health_fail_count || 0), healthLastError: row.health_last_error || '', importSourceId: row.import_source_id ?? null, importState: row.import_state ?? null,
});

export default async function nodeHealthAdminRoutes(app) {
  app.addHook('preHandler', app.authenticate);
  app.get('/', { preHandler: [app.adminOnly] }, async () => {
    const rows = app.db.prepare('SELECT * FROM nodes ORDER BY sort_order DESC, id ASC').all(); const items = rows.map(healthItem);
    const summary = { total: items.length, healthy: 0, unhealthy: 0, skipped: 0, unknown: 0, autoDisabled: 0, enabled: 0 };
    let lastRunAt = null;
    for (const item of items) {
      if (item.healthStatus === 'healthy') summary.healthy += 1; else if (item.healthStatus === 'unhealthy') summary.unhealthy += 1; else if (item.healthStatus === 'skipped') summary.skipped += 1; else summary.unknown += 1;
      if (item.autoDisabledByHealth) summary.autoDisabled += 1; if (item.enabled) summary.enabled += 1;
      if (item.healthCheckedAt && (!lastRunAt || item.healthCheckedAt > lastRunAt)) lastRunAt = item.healthCheckedAt;
    }
    const config = getClientConfig(app); const state = getNodeHealthState(app);
    return { items, summary, lastRunAt, running: state.running, config: { intervalMinutes: config.nodeHealthCheckIntervalMinutes, failThreshold: config.nodeHealthFailThreshold } };
  });
  app.post('/run', { preHandler: [app.adminOnly] }, async (request, reply) => {
    const result = await runNodeHealthChecks(app, { actor: request.user });
    if (result.running) return reply.code(409).send({ ok: false, running: true, error: result.error });
    return { ok: true, summary: result.summary };
  });
}
