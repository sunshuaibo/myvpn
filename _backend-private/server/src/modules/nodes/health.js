import net from 'node:net';
import { getClientConfig } from '../client-config/routes.js';
import { recordAudit } from '../audit/service.js';

export const HEALTH_TIMEOUT_MS = 5000;
export const HEALTH_CONCURRENCY = 4;
const HEALTH_STATES = new WeakMap();
export function getNodeHealthState(app) {
  let state = HEALTH_STATES.get(app); if (!state) { state = { running: false, lastRunAt: null }; HEALTH_STATES.set(app, state); } return state;
}
export function resetNodeHealthState(app) { const state = getNodeHealthState(app); state.running = false; state.lastRunAt = null; }

function cleanError(text) {
  return String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/([?&](?:token|key|password|passwd|secret|auth|sign|signature)=)[^&\s]+/gi, '$1***').replace(/(https?:\/\/)[^/\s@]+@/gi, '$1***@').replace(/\b(password|passwd|secret|token)\s*[:=]\s*[^\s,;]+/gi, '$1=***').replace(/\s+/g, ' ').trim().slice(0, 240);
}
export function formatHealthError(probe = {}) {
  const code = String(probe.errorCode || probe.code || 'EFAIL').toUpperCase();
  if (code === 'ENOTFOUND') return 'DNS 解析失败（ENOTFOUND）';
  if (code === 'EAI_AGAIN') return 'DNS 暂时不可用（EAI_AGAIN）';
  if (code === 'ETIMEDOUT') return `连接超时（ETIMEDOUT，${HEALTH_TIMEOUT_MS / 1000}秒）`;
  if (code === 'ECONNREFUSED') return '连接被拒绝（ECONNREFUSED）';
  if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH') return `网络不可达（${code}）`;
  return cleanError(`连接失败（${code}）${probe.detail ? `：${probe.detail}` : ''}`) || `连接失败（${code}）`;
}

export function probeTcpNode(node, { timeoutMs = HEALTH_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let settled = false; let socket;
    const finish = (result) => { if (settled) return; settled = true; clearTimeout(timer); try { socket?.removeAllListeners(); socket?.destroy(); } catch {} resolve(result); };
    const start = process.hrtime.bigint();
    const timer = setTimeout(() => finish({ ok: false, errorCode: 'ETIMEDOUT' }), timeoutMs);
    try { socket = net.createConnection({ host: node.server, port: Number(node.port) }); } catch (error) { return finish({ ok: false, errorCode: error.code || 'ECONNECT', detail: error.message }); }
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ ok: true, latencyMs: Math.max(0, Math.round(Number(process.hrtime.bigint() - start) / 1e6)) }));
    socket.once('timeout', () => finish({ ok: false, errorCode: 'ETIMEDOUT' }));
    socket.once('error', (error) => finish({ ok: false, errorCode: error.code || 'ECONNECT', detail: error.message }));
  });
}

export async function probeNodeHealth(node, { probeImpl = probeTcpNode, timeoutMs = HEALTH_TIMEOUT_MS } = {}) {
  if (String(node.protocol) === 'hysteria2') return { status: 'skipped', latencyMs: null, error: 'udp-unverified' };
  let result;
  try { result = await probeImpl(node, { timeoutMs }); } catch (error) { result = { ok: false, errorCode: error.code || 'ECONNECT', detail: error.message }; }
  if (result?.ok === true) return { status: 'healthy', latencyMs: result.latencyMs === undefined || result.latencyMs === null ? null : Math.max(0, Math.round(Number(result.latencyMs))), error: '' };
  return { status: 'unhealthy', latencyMs: null, error: formatHealthError(result) };
}

function upsertHealthCheck(db, nodeId, status, checkedAt, latencyMs, failCount, lastError) {
  db.prepare(`INSERT INTO node_health_checks (node_id, status, checked_at, latency_ms, fail_count, last_error, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(node_id) DO UPDATE SET status = excluded.status, checked_at = excluded.checked_at, latency_ms = excluded.latency_ms, fail_count = excluded.fail_count, last_error = excluded.last_error, updated_at = excluded.updated_at`).run(nodeId, status, checkedAt, latencyMs, failCount, lastError, checkedAt);
}

function applyHealthResult(app, initialNode, probe, { checkedAt, threshold, actor }) {
  const db = app.db; const current = db.prepare('SELECT * FROM nodes WHERE id = ?').get(initialNode.id);
  if (!current) return null;
  const auditActor = actor || { id: null, email: 'system:node-health' };
  if (probe.status === 'skipped') {
    const error = cleanError(probe.error || 'udp-unverified');
    db.prepare(`UPDATE nodes SET health_status = 'skipped', health_checked_at = ?, health_fail_count = 0, health_last_error = ?, health_latency_ms = NULL, updated_at = ? WHERE id = ?`).run(checkedAt, error, checkedAt, current.id);
    upsertHealthCheck(db, current.id, 'skipped', checkedAt, null, 0, error);
    return { nodeId: current.id, name: current.name, protocol: current.protocol, status: 'skipped', disabled: false, restored: false };
  }
  if (probe.status === 'healthy') {
    let enabled = Number(current.enabled); let autoDisabledByHealth = Number(current.auto_disabled_by_health || 0); let restored = false;
    if (autoDisabledByHealth === 1) {
      // 只有不是 import missing/import 自动停用/管理员手动停用（enabled 已为 0 且 import 正常）的健康停用才自动恢复
      const importBlocks = current.import_state === 'missing' || Number(current.auto_disabled || 0) === 1;
      if (!importBlocks && enabled === 0) { enabled = 1; restored = true; }
      autoDisabledByHealth = 0; // 健康已验证；若仍被 import missing 阻挡，由 import 重现逻辑按自身规则恢复
    }
    const latency = probe.latencyMs ?? null;
    db.prepare(`UPDATE nodes SET health_status = 'healthy', health_checked_at = ?, health_fail_count = 0, health_last_error = '', health_latency_ms = ?, enabled = ?, auto_disabled_by_health = ?, updated_at = ? WHERE id = ?`).run(checkedAt, latency, enabled, autoDisabledByHealth, checkedAt, current.id);
    upsertHealthCheck(db, current.id, 'healthy', checkedAt, latency, 0, '');
    if (restored) recordAudit(db, { actor: auditActor, action: 'node_health_check.auto_restore', targetType: 'node', targetId: current.id, detail: { nodeId: current.id, name: current.name, protocol: current.protocol, server: current.server, port: Number(current.port), latencyMs: latency } });
    return { nodeId: current.id, name: current.name, protocol: current.protocol, status: 'healthy', disabled: false, restored };
  }
  const failCount = Number(current.health_fail_count || 0) + 1; const error = cleanError(probe.error || '连接失败'); let disabled = false; let autoDisabledByHealth = Number(current.auto_disabled_by_health || 0); let enabled = Number(current.enabled);
  if (Number(current.is_free) === 1 && enabled === 1 && autoDisabledByHealth !== 1 && failCount >= threshold) {
    enabled = 0; autoDisabledByHealth = 1; disabled = true;
  }
  db.prepare(`UPDATE nodes SET health_status = 'unhealthy', health_checked_at = ?, health_fail_count = ?, health_last_error = ?, health_latency_ms = NULL, enabled = ?, auto_disabled_by_health = ?, updated_at = ? WHERE id = ?`).run(checkedAt, failCount, error, enabled, autoDisabledByHealth, checkedAt, current.id);
  upsertHealthCheck(db, current.id, 'unhealthy', checkedAt, null, failCount, error);
  if (disabled) recordAudit(db, { actor: auditActor, action: 'node_health_check.auto_disable', targetType: 'node', targetId: current.id, detail: { nodeId: current.id, name: current.name, protocol: current.protocol, server: current.server, port: Number(current.port), failCount, threshold, reason: error } });
  return { nodeId: current.id, name: current.name, protocol: current.protocol, status: 'unhealthy', disabled, restored: false };
}

export async function runNodeHealthChecks(app, { now = new Date(), probeImpl = probeTcpNode, concurrency = HEALTH_CONCURRENCY, actor = null, threshold: thresholdOverride = null } = {}) {
  const state = getNodeHealthState(app); if (state.running) return { running: true, error: '可用性检测正在进行中' };
  state.running = true; const at = now instanceof Date ? now : new Date(now); const checkedAt = at.toISOString();
  try {
    const config = getClientConfig(app); const threshold = thresholdOverride ?? Number(config.nodeHealthFailThreshold || 3);
    // 仅平台免费节点：启用中的免费节点 + 之前被健康检测自动停用的免费节点；管理员手动停用（enabled=0 且 auto_disabled_by_health=0）不测；非免费不测。
    const nodes = app.db.prepare(`SELECT * FROM nodes WHERE is_free = 1 AND (enabled = 1 OR auto_disabled_by_health = 1) ORDER BY id ASC`).all();
    const results = []; let cursor = 0;
    const worker = async () => {
      while (cursor < nodes.length) {
        const node = nodes[cursor]; cursor += 1;
        const probe = await probeNodeHealth(node, { probeImpl, timeoutMs: HEALTH_TIMEOUT_MS });
        const result = applyHealthResult(app, node, probe, { checkedAt, threshold, actor }); if (result) results.push(result);
      }
    };
    if (nodes.length) await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), HEALTH_CONCURRENCY, nodes.length) }, () => worker()));
    const summary = { total: results.length, healthy: 0, unhealthy: 0, skipped: 0, disabled: 0, restored: 0, threshold, checkedAt };
    for (const result of results) { if (result.status === 'healthy') summary.healthy += 1; else if (result.status === 'unhealthy') summary.unhealthy += 1; else if (result.status === 'skipped') summary.skipped += 1; if (result.disabled) summary.disabled += 1; if (result.restored) summary.restored += 1; }
    recordAudit(app.db, { actor: actor || { id: null, email: 'system:node-health' }, action: 'node_health_check.run', targetType: 'node_health', targetId: null, detail: summary });
    return { running: false, summary };
  } finally { state.running = false; }
}

export async function checkNodeHealthSchedule(app, { now = new Date(), probeImpl = probeTcpNode } = {}) {
  const config = getClientConfig(app); const intervalMinutes = Number(config.nodeHealthCheckIntervalMinutes ?? 30); const state = getNodeHealthState(app);
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return { ran: false, reason: 'disabled' };
  if (state.running) return { ran: false, reason: 'running' };
  const at = now instanceof Date ? now : new Date(now);
  if (state.lastRunAt !== null && at.getTime() - state.lastRunAt < intervalMinutes * 60 * 1000) return { ran: false, reason: 'not-due' };
  const result = await runNodeHealthChecks(app, { now: at, probeImpl });
  if (result.running) return { ran: false, reason: 'running' };
  state.lastRunAt = at.getTime();
  return { ran: true, summary: result.summary };
}

export function startNodeHealthScheduler(app, { initialDelayMs = 1500, tickMs = 30000, probeImpl = probeTcpNode } = {}) {
  let stopped = false; const tick = async () => { if (stopped) return; try { await checkNodeHealthSchedule(app, { probeImpl }); } catch {} };
  const initial = setTimeout(tick, initialDelayMs); initial.unref?.(); const timer = setInterval(tick, tickMs); timer.unref?.();
  return () => { stopped = true; clearTimeout(initial); clearInterval(timer); };
}
