import { createHash } from 'node:crypto';
import { badRequest, notFound } from '../../lib/errors.js';
import { parseImportText } from './import-parser.js';

export const IMPORT_TIMEOUT_MS = 15000;
export const IMPORT_MAX_BODY_BYTES = 5 * 1024 * 1024;
const refreshingSources = new Set();
const stableStringify = (value) => { if (value === null || typeof value !== 'object') return JSON.stringify(value); if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`; return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`; };
const nowIso = (now) => (now instanceof Date ? now : new Date(now)).toISOString();

export function maskImportUrl(value) {
  try { const u = new URL(String(value)); return `${u.protocol}//${u.host}${u.pathname}${u.search ? '?***' : ''}`; } catch { return '（无效 URL）'; }
}
function redactImportError(error, url) {
  let text = String(error?.message || error || '抓取失败');
  const masked = maskImportUrl(url);
  text = text.split(String(url)).join(masked);
  try { const search = new URL(url).search; if (search && search.length > 1) text = text.split(search).join('?***'); } catch {}
  text = text.replace(/([?&](?:token|key|password|passwd|secret|auth|sign|signature)=)[^&\s]+/gi, '$1***');
  return text.slice(0, 500);
}
export function validateImportSourceInput(body, existing = null, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求格式无效');
  const has = (key) => body[key] !== undefined;
  const result = {};
  if (!partial || has('name')) { const name = String(body.name ?? '').trim(); if (!name || name.length > 120) throw badRequest('导入源名称必填且不超过 120 字符'); result.name = name; }
  if (!partial || has('url')) {
    const url = String(body.url ?? '').trim(); if (!url || url.length > 2048) throw badRequest('订阅 URL 必填且不超过 2048 字符');
    let parsed; try { parsed = new URL(url); } catch { throw badRequest('订阅 URL 格式无效'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw badRequest('订阅 URL 仅支持 http/https');
    result.url = url;
  }
  if (!partial || has('enabled')) result.enabled = has('enabled') ? body.enabled === true : true;
  if (!partial || has('defaultEnabled')) result.defaultEnabled = has('defaultEnabled') ? body.defaultEnabled === true : true;
  if (!partial || has('intervalHours')) {
    const raw = has('intervalHours') ? Number(body.intervalHours) : 6;
    if (!Number.isInteger(raw) || raw < 1 || raw > 720) throw badRequest('intervalHours 必须是 1-720 的整数');
    result.intervalHours = raw;
  }
  if (!partial || has('intervalHours') || has('name') || has('url') || has('enabled') || has('defaultEnabled')) return result;
  if (partial) throw badRequest('没有待更新的字段');
  return result;
}
export function sourceItem(row) {
  let counts = {}; try { counts = JSON.parse(row.last_counts_json || '{}') || {}; } catch { counts = {}; }
  return { id: Number(row.id), name: row.name, url: row.url, urlMasked: maskImportUrl(row.url), enabled: Boolean(row.enabled), intervalHours: Number(row.interval_hours), defaultEnabled: Boolean(row.default_enabled), lastFetchedAt: row.last_fetched_at || null, lastStatus: row.last_status || '', lastError: row.last_error || '', lastHash: row.last_hash || '', lastCounts: counts, lastCountsJson: row.last_counts_json || '{}', nextRunAt: row.next_run_at || null, consecutiveFailures: Number(row.consecutive_failures || 0), createdAt: row.created_at, updatedAt: row.updated_at };
}
export function getImportSource(db, id) { const row = db.prepare('SELECT * FROM node_import_sources WHERE id = ?').get(id); if (!row) throw notFound('导入源不存在'); return row; }
export function listImportSources(db) { return db.prepare('SELECT * FROM node_import_sources ORDER BY id ASC').all().map(sourceItem); }
export function createImportSource(db, input) { const now = nowIso(new Date()); const r = db.prepare(`INSERT INTO node_import_sources (name, url, enabled, interval_hours, default_enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(input.name, input.url, input.enabled ? 1 : 0, input.intervalHours, input.defaultEnabled ? 1 : 0, now, now); return getImportSource(db, Number(r.lastInsertRowid)); }
export function updateImportSource(db, id, input) {
  const current = getImportSource(db, id); const now = nowIso(new Date());
  const next = { name: input.name ?? current.name, url: input.url ?? current.url, enabled: input.enabled ?? Boolean(current.enabled), intervalHours: input.intervalHours ?? Number(current.interval_hours), defaultEnabled: input.defaultEnabled ?? Boolean(current.default_enabled) };
  const nextRunAt = next.enabled ? null : current.next_run_at;
  db.prepare(`UPDATE node_import_sources SET name = ?, url = ?, enabled = ?, interval_hours = ?, default_enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?`).run(next.name, next.url, next.enabled ? 1 : 0, next.intervalHours, next.defaultEnabled ? 1 : 0, nextRunAt, now, id);
  return getImportSource(db, id);
}
export function deleteImportSource(db, id) {
  getImportSource(db, id); const now = nowIso(new Date());
  db.prepare(`UPDATE nodes SET enabled = 0, is_free = 1, import_state = 'missing', auto_disabled = 1, import_missing_at = ?, updated_at = ? WHERE import_source_id = ?`).run(now, now, id);
  db.prepare('DELETE FROM node_import_sources WHERE id = ?').run(id);
}
export function importIdentity(item) { return createHash('sha256').update(`${item.protocol}|${item.server}|${item.port}|${item.fingerprint}`).digest('hex'); }
function parsedHash(items) { return createHash('sha256').update(items.map((item) => stableStringify({ identity: item.identity, name: item.name, protocol: item.protocol, server: item.server, port: item.port, config: item.config, shareLink: item.shareLink || null })).sort().join('\n')).digest('hex'); }
function nextBackoffIso(now, failures, intervalHours) { const intervalMinutes = Math.max(60, Number(intervalHours) * 60); const minutes = failures <= 1 ? 10 : failures === 2 ? 30 : intervalMinutes; return new Date(now.getTime() + Math.min(intervalMinutes, minutes) * 60000).toISOString(); }

async function fetchSourceText(url, fetchImpl) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), IMPORT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: controller.signal, headers: { 'User-Agent': 'MyVPN-NodeImport/1.0', Accept: 'text/plain, application/json, application/yaml, text/yaml, */*' } });
    if (response.url) { try { const finalUrl = new URL(response.url); if (!['http:', 'https:'].includes(finalUrl.protocol)) throw new Error('重定向目标不是 http/https'); } catch (e) { if (String(e.message).includes('重定向目标')) throw e; } }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const declared = Number(response.headers?.get?.('content-length')); if (Number.isFinite(declared) && declared > IMPORT_MAX_BODY_BYTES) throw new Error(`响应体超过 ${IMPORT_MAX_BODY_BYTES} 字节上限`);
    const buffer = Buffer.from(await response.arrayBuffer()); if (buffer.length > IMPORT_MAX_BODY_BYTES) throw new Error(`响应体超过 ${IMPORT_MAX_BODY_BYTES} 字节上限`);
    return { text: buffer.toString('utf8'), finalUrl: response.url || url };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('抓取超时（15 秒）');
    throw error;
  } finally { clearTimeout(timer); }
}

export async function refreshNodeImportSource(app, sourceId, { fetchImpl = globalThis.fetch, now = new Date(), silentLock = false } = {}) {
  const id = Number(sourceId); if (refreshingSources.has(id)) return { ok: false, running: true, error: '该导入源正在刷新，请稍后重试' };
  refreshingSources.add(id); const db = app.db; const startedAt = now instanceof Date ? now : new Date(now);
  let source;
  try {
    source = getImportSource(db, id); const previousStatus = source.last_status; const previousHash = source.last_hash;
    db.prepare("UPDATE node_import_sources SET last_status = 'running' WHERE id = ?").run(id);
    const fetched = await fetchSourceText(source.url, fetchImpl);
    const parsed = parseImportText(fetched.text);
    const byIdentity = new Map(); let skipped = 0;
    for (const item of parsed.items) { const identity = importIdentity(item); if (byIdentity.has(identity)) skipped += 1; byIdentity.set(identity, { ...item, identity }); }
    const items = [...byIdentity.values()]; const invalid = Number(parsed.invalid || 0); const doneAt = now instanceof Date ? now : new Date(now);
    const doneIso = doneAt.toISOString(); const nextRunAt = new Date(doneAt.getTime() + Number(source.interval_hours) * 3600 * 1000).toISOString();
    if (!items.length) throw new Error(`未解析到有效节点（invalid=${invalid}）`);
    const hash = parsedHash(items);
    // hash 未变且上次成功：只更新时间/状态/计数，不写任何节点
    if (previousStatus === 'ok' && previousHash === hash) {
      const counts = { new: 0, updated: 0, unchanged: items.length, disabled: 0, reEnabled: 0, invalid, skipped };
      db.prepare(`UPDATE node_import_sources SET last_fetched_at = ?, last_status = 'ok', last_error = '', last_hash = ?, last_counts_json = ?, next_run_at = ?, consecutive_failures = 0 WHERE id = ?`).run(doneIso, hash, JSON.stringify(counts), nextRunAt, id);
      return { ok: true, sourceId: id, skippedNodes: true, counts };
    }
    const counts = { new: 0, updated: 0, unchanged: 0, disabled: 0, reEnabled: 0, invalid, skipped };
    db.exec('BEGIN IMMEDIATE');
    try {
      const seen = new Set();
      for (const item of items) {
        const configJson = JSON.stringify(item.config); const link = item.shareLink || null;
        const existing = db.prepare('SELECT * FROM nodes WHERE import_source_id = ? AND import_identity = ?').get(id, item.identity);
        if (existing) {
          const nextName = existing.name_customized ? existing.name : item.name;
          const returning = existing.auto_disabled === 1 || existing.import_state === 'missing';
          // 健康检测自动停用的节点必须保持 disabled，直到下一次健康检测成功恢复；import 重现/更新不得覆盖健康停用状态
          const healthBlocked = Number(existing.auto_disabled_by_health || 0) === 1;
          const nextEnabled = healthBlocked ? 0 : (returning ? 1 : Number(existing.enabled));
          const paramsChanged = existing.protocol !== item.protocol || existing.server !== item.server || existing.port !== item.port || existing.config_json !== configJson || (existing.share_link || null) !== link;
          const nameChanged = nextName !== existing.name; const stateChanged = existing.import_state !== 'active' || existing.auto_disabled !== 0 || existing.import_missing_at !== null; const enableChanged = nextEnabled !== Number(existing.enabled);
          if (paramsChanged || nameChanged || stateChanged || enableChanged || Number(existing.is_free) !== 1) {
            db.prepare(`UPDATE nodes SET name = ?, config_json = ?, share_link = ?, enabled = ?, is_free = 1, import_state = 'active', auto_disabled = 0, import_missing_at = NULL, updated_at = ? WHERE id = ?`).run(nextName, configJson, link, nextEnabled, doneIso, existing.id);
            if (returning && nextEnabled === 1) counts.reEnabled += 1; else counts.updated += 1;
          } else counts.unchanged += 1;
          seen.add(Number(existing.id));
        } else {
          const r = db.prepare(`INSERT INTO nodes (name, protocol, server, port, config_json, share_link, enabled, is_free, sort_order, remarks, created_at, updated_at, import_source_id, import_identity, import_state, auto_disabled, name_customized) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?, 'active', 0, 0)`).run(item.name, item.protocol, item.server, item.port, configJson, link, source.default_enabled ? 1 : 0, `导入来源：${source.name}`, doneIso, doneIso, id, item.identity);
          seen.add(Number(r.lastInsertRowid)); counts.new += 1;
        }
      }
      for (const row of db.prepare('SELECT id, enabled, import_state, auto_disabled FROM nodes WHERE import_source_id = ?').all(id)) {
        if (seen.has(Number(row.id))) continue;
        if (row.import_state === 'missing' && Number(row.enabled) === 0) continue;
        if (Number(row.enabled) === 1) { db.prepare(`UPDATE nodes SET import_state = 'missing', enabled = 0, auto_disabled = 1, import_missing_at = ?, updated_at = ? WHERE id = ?`).run(doneIso, doneIso, row.id); counts.disabled += 1; }
        else if (row.auto_disabled === 1) db.prepare(`UPDATE nodes SET import_state = 'missing', import_missing_at = ?, updated_at = ? WHERE id = ?`).run(doneIso, doneIso, row.id);
        else db.prepare(`UPDATE nodes SET import_state = 'missing', import_missing_at = ?, updated_at = ? WHERE id = ?`).run(doneIso, doneIso, row.id); // 管理员手动停用：保持 auto_disabled=0，重现不自动启用
      }
      db.prepare(`UPDATE node_import_sources SET last_fetched_at = ?, last_status = 'ok', last_error = '', last_hash = ?, last_counts_json = ?, next_run_at = ?, consecutive_failures = 0 WHERE id = ?`).run(doneIso, hash, JSON.stringify(counts), nextRunAt, id);
      db.exec('COMMIT');
      return { ok: true, sourceId: id, counts, hash };
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  } catch (error) {
    const message = redactImportError(error, source?.url || '');
    try {
      const failedAt = now instanceof Date ? now : new Date(now); const failures = Number(getImportSource(db, id).consecutive_failures || 0) + 1;
      db.prepare(`UPDATE node_import_sources SET last_fetched_at = ?, last_status = 'error', last_error = ?, consecutive_failures = ?, next_run_at = ? WHERE id = ?`).run(failedAt.toISOString(), message, failures, nextBackoffIso(failedAt, failures, source?.interval_hours || 6), id);
    } catch {}
    return { ok: false, sourceId: id, error: message };
  } finally { refreshingSources.delete(id); }
}

export async function checkDueNodeImportSources(app, { now = new Date(), fetchImpl = globalThis.fetch } = {}) {
  const at = now instanceof Date ? now : new Date(now); const atIso = at.toISOString();
  const sources = app.db.prepare('SELECT id FROM node_import_sources WHERE enabled = 1').all();
  const results = [];
  for (const source of sources) {
    if (refreshingSources.has(Number(source.id))) continue;
    const row = getImportSource(app.db, source.id);
    if (row.next_run_at && row.next_run_at > atIso) continue;
    results.push(await refreshNodeImportSource(app, source.id, { now: at, fetchImpl }));
  }
  return results;
}

export async function testNodeImportSource(app, sourceId, { fetchImpl = globalThis.fetch } = {}) {
  const id = Number(sourceId); const source = getImportSource(app.db, id);
  try {
    const fetched = await fetchSourceText(source.url, fetchImpl); const parsed = parseImportText(fetched.text);
    const identities = new Set(); let invalid = Number(parsed.invalid || 0); let duplicates = 0;
    for (const item of parsed.items) { const identity = importIdentity(item); if (identities.has(identity)) duplicates += 1; else identities.add(identity); }
    return { ok: identities.size > 0, format: parsed.format, validCount: identities.size, invalidCount: invalid, duplicates, error: identities.size > 0 ? '' : `未解析到有效节点（invalid=${invalid}）` };
  } catch (error) { return { ok: false, format: '', validCount: 0, invalidCount: 0, duplicates: 0, error: redactImportError(error, source.url) }; }
}

export function startNodeImportScheduler(app) {
  let stopped = false;
  try { app.db.prepare("UPDATE node_import_sources SET last_status = '' WHERE last_status = 'running'").run(); } catch {}
  const tick = async () => { if (stopped) return; try { await checkDueNodeImportSources(app); } catch {} };
  const initial = setTimeout(tick, 1000); initial.unref?.();
  const interval = setInterval(tick, 60_000); interval.unref?.();
  return () => { stopped = true; clearTimeout(initial); clearInterval(interval); };
}
