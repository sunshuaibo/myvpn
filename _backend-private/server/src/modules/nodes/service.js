import { notFound } from '../../lib/errors.js';
import { applyShareLinkName, generateShareLink } from '../../lib/subscription.js';

export function nodeItem(row, { includeConfig = true } = {}) {
  let config = {};
  try { config = JSON.parse(row.config_json); } catch { config = {}; }
  const item = {
    id: Number(row.id), name: row.name, protocol: row.protocol, server: row.server,
    port: Number(row.port), shareLink: applyShareLinkName(row.share_link, row.name), enabled: Boolean(row.enabled),
    isFree: Boolean(row.is_free), sortOrder: Number(row.sort_order), remarks: row.remarks,
importSourceId: row.import_source_id ?? null, importState: row.import_state ?? null, autoDisabled: Boolean(row.auto_disabled), nameCustomized: Boolean(row.name_customized),
healthStatus: row.health_status || 'unknown', healthCheckedAt: row.health_checked_at || null, healthFailCount: Number(row.health_fail_count || 0),
healthLastError: row.health_last_error || '', healthLatencyMs: row.health_latency_ms === null || row.health_latency_ms === undefined ? null : Number(row.health_latency_ms),
autoDisabledByHealth: Boolean(row.auto_disabled_by_health),
createdAt: row.created_at, updatedAt: row.updated_at,
  };
  if (includeConfig) item.config = config;
  return item;
}

export function getNode(db, nodeId) {
  const row = db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId);
  if (!row) throw notFound('节点不存在');
  return row;
}

export function listNodes(db, { page, pageSize, offset, q, protocol, enabled }, { admin = true } = {}) {
  const where = [];
  const params = [];
  if (!admin) where.push('enabled = 1');
  else if (enabled !== undefined) { where.push('enabled = ?'); params.push(enabled ? 1 : 0); }
  if (q) { where.push('(name LIKE ? OR server LIKE ? OR remarks LIKE ?)'); params.push(...Array(3).fill(`%${q}%`)); }
  if (protocol) { where.push('protocol = ?'); params.push(protocol); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(db.prepare(`SELECT COUNT(*) AS count FROM nodes ${clause}`).get(...params).count);
  const rows = db.prepare(`SELECT * FROM nodes ${clause} ORDER BY sort_order DESC, id ASC LIMIT ? OFFSET ?`).all(...params, pageSize, offset);
  return {
    items: rows.map((row) => nodeItem(row, { includeConfig: admin })),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}

export function createNode(db, input) {
  const link = applyShareLinkName(input.shareLink ?? generateShareLink(input), input.name);
  const result = db.prepare(`INSERT INTO nodes
    (name, protocol, server, port, config_json, share_link, enabled, is_free, sort_order, remarks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    input.name, input.protocol, input.server, input.port, JSON.stringify(input.config), link,
    input.enabled ? 1 : 0, input.isFree ? 1 : 0, input.sortOrder, input.remarks,
  );
  return getNode(db, result.lastInsertRowid);
}

export function updateNode(db, nodeId, input) {
  const current = getNode(db, nodeId);
  const merged = {
    name: input.name ?? current.name, protocol: input.protocol ?? current.protocol,
    server: input.server ?? current.server, port: input.port ?? current.port,
    config: input.config ?? JSON.parse(current.config_json),
  };
  let link = current.share_link;
  if (input.shareLink !== undefined) link = input.shareLink ?? generateShareLink(merged);
  link = applyShareLinkName(link, merged.name);
  const enabled = input.enabled ?? Boolean(current.enabled);
  const isFree = input.isFree ?? Boolean(current.is_free);
  const sortOrder = input.sortOrder ?? Number(current.sort_order);
  const remarks = input.remarks ?? current.remarks;
  db.prepare(`UPDATE nodes SET name = ?, protocol = ?, server = ?, port = ?, config_json = ?,
    share_link = ?, enabled = ?, is_free = ?, sort_order = ?, remarks = ?, updated_at = ? WHERE id = ?`).run(
    merged.name, merged.protocol, merged.server, merged.port, JSON.stringify(merged.config), link,
    enabled ? 1 : 0, isFree ? 1 : 0, sortOrder, remarks, new Date().toISOString(), nodeId,
  );
  return getNode(db, nodeId);
}

export function deleteNode(db, nodeId) {
  const node = getNode(db, nodeId);
  db.prepare('DELETE FROM nodes WHERE id = ?').run(nodeId);
  return node;
}

export function listFreeNodes(db) {
  return db.prepare(`SELECT * FROM nodes
    WHERE is_free = 1 AND enabled = 1
    ORDER BY sort_order DESC, id ASC`).all();
}
