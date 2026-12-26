import { badRequest } from '../../lib/errors.js';
import { recordAudit } from '../audit/service.js';
import { createImportSource, deleteImportSource, getImportSource, listImportSources, maskImportUrl, refreshNodeImportSource, sourceItem, testNodeImportSource, updateImportSource, validateImportSourceInput } from './import-service.js';

const sourceId = (value) => { const id = Number(value); if (!Number.isInteger(id) || id < 1) throw badRequest('导入源 ID 无效'); return id; };
const auditDetail = (row) => ({ name: row.name, url: maskImportUrl(row.url), enabled: Boolean(row.enabled), intervalHours: Number(row.interval_hours), defaultEnabled: Boolean(row.default_enabled) });

export default async function nodeImportAdminRoutes(app) {
  app.addHook('preHandler', app.authenticate);
  app.get('/', { preHandler: [app.adminOnly] }, async () => ({ items: listImportSources(app.db) }));

  app.post('/', { preHandler: [app.adminOnly] }, async (request, reply) => {
    const input = validateImportSourceInput(request.body); const row = createImportSource(app.db, input);
    recordAudit(app.db, { actor: request.user, action: 'node_import_source.create', targetType: 'node_import_source', targetId: row.id, ip: request.ip, detail: auditDetail(row) });
    reply.code(201).send({ source: sourceItem(row) });
  });

  app.patch('/:id', { preHandler: [app.adminOnly] }, async (request) => {
    const id = sourceId(request.params.id); getImportSource(app.db, id); const input = validateImportSourceInput(request.body, null, true); const row = updateImportSource(app.db, id, input);
    recordAudit(app.db, { actor: request.user, action: 'node_import_source.update', targetType: 'node_import_source', targetId: id, ip: request.ip, detail: auditDetail(row) });
    return { source: sourceItem(row) };
  });

  app.delete('/:id', { preHandler: [app.adminOnly] }, async (request, reply) => {
    const id = sourceId(request.params.id); const row = getImportSource(app.db, id); deleteImportSource(app.db, id);
    recordAudit(app.db, { actor: request.user, action: 'node_import_source.delete', targetType: 'node_import_source', targetId: id, ip: request.ip, detail: { name: row.name, url: maskImportUrl(row.url), importedNodesDisabled: true } });
    reply.code(204).send();
  });

  app.post('/:id/refresh', { preHandler: [app.adminOnly] }, async (request, reply) => {
    const id = sourceId(request.params.id); getImportSource(app.db, id);
    const result = await refreshNodeImportSource(app, id);
    if (result.running) return reply.code(409).send({ ok: false, error: result.error });
    const row = getImportSource(app.db, id);
    recordAudit(app.db, { actor: request.user, action: 'node_import_source.refresh', targetType: 'node_import_source', targetId: id, ip: request.ip, detail: { ok: result.ok, counts: result.counts || null, skippedNodes: Boolean(result.skippedNodes), error: result.ok ? '' : result.error } });
    return { ok: result.ok, result, source: sourceItem(row) };
  });

  app.post('/:id/test', { preHandler: [app.adminOnly] }, async (request) => {
    const id = sourceId(request.params.id); const result = await testNodeImportSource(app, id);
    recordAudit(app.db, { actor: request.user, action: 'node_import_source.test', targetType: 'node_import_source', targetId: id, ip: request.ip, detail: { ok: result.ok, format: result.format, validCount: result.validCount, invalidCount: result.invalidCount, error: result.ok ? '' : result.error } });
    return result;
  });
}
