import { badRequest } from '../../lib/errors.js';

// 候选节点聚合只读心跳日汇总；不读取/不依赖客户端凭证（心跳里没有凭证）

export function beijingToday(now = Date.now()) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
export function shiftDay(day, offset) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
}

// 解析 nodeKey（host:port，兼容 IPv6 [::1]:443 与不带方括号的 ::1:443）；返回规范化 key，供聚合/匹配/忽略统一使用
export function parseNodeKey(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { raw: '', nodeKey: '', server: '', port: null, parseable: false };
  let host = ''; let portText = '';
  if (raw.startsWith('[')) {
    const close = raw.indexOf(']');
    if (close > 1 && raw[close + 1] === ':') { host = raw.slice(1, close); portText = raw.slice(close + 2); }
    else host = raw;
  } else {
    const first = raw.indexOf(':'); const last = raw.lastIndexOf(':');
    if (first > 0 && first === last) { host = raw.slice(0, last); portText = raw.slice(last + 1); }
    else if (first > 0 && last > first) {
      const tail = raw.slice(last + 1);
      if (/^\d{1,5}$/.test(tail)) { host = raw.slice(0, last); portText = tail; }
      else host = raw;
    } else host = raw;
  }
  host = host.trim().replace(/^\[|\]$/g, ''); const server = host.toLowerCase();
  const port = Number(portText); const portValid = /^\d{1,5}$/.test(portText) && Number.isInteger(port) && port >= 1 && port <= 65535;
  const badChars = /[\s/\\@?#]/.test(server);
  const ipv6 = server.includes(':');
  const hostValid = !!server && !badChars && (!ipv6 || (/^[0-9a-f:.%]+$/.test(server) && !server.startsWith(':') && !server.endsWith(':') && !server.includes(':::')));
  if (hostValid && portValid) {
    const nodeKey = ipv6 ? `[${server}]:${port}` : `${server}:${port}`;
    return { raw, nodeKey, server, port, parseable: true };
  }
  return { raw, nodeKey: raw.toLowerCase(), server: server || raw.toLowerCase(), port: portValid ? port : null, parseable: false };
}

export function canonicalNodeKey(server, port) {
  const host = String(server ?? '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  const p = Number(port);
  if (!host || !Number.isInteger(p) || p < 1 || p > 65535) return '';
  const candidate = host.includes(':') ? `[${host}]:${p}` : `${host}:${p}`;
  const parsed = parseNodeKey(candidate);
  return parsed.parseable ? parsed.nodeKey : '';
}

export function normalizeObservedKey(value) {
  const raw = String(value ?? '').trim();
  if (!raw) throw badRequest('nodeKey 不能为空');
  if (raw.length > 512) throw badRequest('nodeKey 过长');
  return parseNodeKey(raw).nodeKey;
}

export function listObservedNodes(db, query = {}) {
  const rawDays = query?.days === undefined || query?.days === '' ? 30 : Number(query.days);
  if (!Number.isInteger(rawDays) || rawDays < 1 || rawDays > 365) throw badRequest('days 仅支持 1-365 的整数');
  const includeIgnored = query?.includeIgnored === true || ['1', 'true', 'yes'].includes(String(query?.includeIgnored ?? '').toLowerCase());
  const today = beijingToday(); const from = shiftDay(today, -(rawDays - 1));
  const rows = db.prepare(`SELECT day, device_id, node_key, node_name, platform, session_seconds, upload_bytes, download_bytes
    FROM client_device_node_daily WHERE day >= ? AND day <= ? ORDER BY day ASC, device_id ASC, node_key ASC`).all(from, today);
  // 平台节点库按 server+port 规范化匹配（已有节点不做任何修改）
  const libraryMap = new Map();
  for (const row of db.prepare('SELECT id, name, protocol, server, port, enabled, is_free FROM nodes ORDER BY id ASC').all()) {
    const key = canonicalNodeKey(row.server, row.port);
    if (key && !libraryMap.has(key)) libraryMap.set(key, row);
  }
  const ignoredKeys = new Set(db.prepare('SELECT node_key FROM observed_node_ignores').all().map((row) => row.node_key));
  const groups = new Map();
  for (const row of rows) {
    const rawKey = String(row.node_key || '').trim(); if (!rawKey) continue;
    const parsed = parseNodeKey(rawKey); const key = parsed.nodeKey;
    let item = groups.get(key);
    if (!item) {
      item = { nodeKey: key, server: parsed.server, port: parsed.port, parseable: parsed.parseable, deviceIds: new Set(), days: new Set(), usageCount: 0,
        totalSessionSeconds: 0, totalUpload: 0, totalDownload: 0, firstUsedDay: row.day, lastUsedDay: row.day, nameStats: new Map(), platforms: new Set() };
      groups.set(key, item);
    }
    item.deviceIds.add(String(row.device_id));
    item.days.add(String(row.day));
    item.usageCount += 1;
    item.totalSessionSeconds += Math.max(0, Number(row.session_seconds) || 0);
    item.totalUpload += Math.max(0, Number(row.upload_bytes) || 0);
    item.totalDownload += Math.max(0, Number(row.download_bytes) || 0);
    if (row.day < item.firstUsedDay) item.firstUsedDay = row.day;
    if (row.day > item.lastUsedDay) item.lastUsedDay = row.day;
    const name = String(row.node_name || '').trim();
    if (name) {
      const stat = item.nameStats.get(name) || { name, count: 0, lastDay: row.day };
      stat.count += 1; if (row.day > stat.lastDay) stat.lastDay = row.day; item.nameStats.set(name, stat);
    }
    if (row.platform) item.platforms.add(String(row.platform));
  }
  const all = [...groups.values()].map((item) => {
    // nodeName 取出现次数最多者；相同次数取最近出现的名称
    const nameEntry = [...item.nameStats.values()].sort((a, b) => b.count - a.count || b.lastDay.localeCompare(a.lastDay) || a.name.localeCompare(b.name, 'zh-CN'))[0];
    const library = libraryMap.get(item.nodeKey);
    const ignored = ignoredKeys.has(item.nodeKey);
    return {
      nodeKey: item.nodeKey, server: item.server, port: item.port, parseable: item.parseable,
      nodeName: nameEntry?.name || '',
      deviceCount: item.deviceIds.size, usageCount: item.usageCount, daysUsed: item.days.size,
      totalSessionSeconds: item.totalSessionSeconds, totalUpload: item.totalUpload, totalDownload: item.totalDownload,
      firstUsedDay: item.firstUsedDay, lastUsedDay: item.lastUsedDay,
      firstUsedAt: item.firstUsedDay, lastUsedAt: item.lastUsedDay,
      platforms: [...item.platforms].sort(),
      ignored, inLibrary: Boolean(library),
      libraryNodeId: library ? Number(library.id) : null,
      libraryNodeName: library ? library.name : null,
      libraryNodeProtocol: library ? library.protocol : null,
      libraryNodeEnabled: library ? Boolean(library.enabled) : null,
      libraryNodeIsFree: library ? Boolean(library.is_free) : null,
    };
  });
  all.sort((a, b) => {
    const rank = (x) => (x.ignored ? 2 : x.inLibrary ? 1 : 0);
    return rank(a) - rank(b) || b.lastUsedDay.localeCompare(a.lastUsedDay) || b.totalSessionSeconds - a.totalSessionSeconds || b.deviceCount - a.deviceCount || a.nodeKey.localeCompare(b.nodeKey);
  });
  const summary = {
    totalNodes: all.length,
    pending: all.filter((item) => !item.ignored && !item.inLibrary).length,
    inLibrary: all.filter((item) => !item.ignored && item.inLibrary).length,
    ignored: all.filter((item) => item.ignored).length,
  };
  return { days: rawDays, from, to: today, includeIgnored, items: includeIgnored ? all : all.filter((item) => !item.ignored), summary };
}

export function ignoreObservedNode(db, rawKey, actor) {
  const nodeKey = normalizeObservedKey(rawKey); const now = new Date().toISOString();
  db.prepare(`INSERT INTO observed_node_ignores (node_key, ignored_at, ignored_by) VALUES (?, ?, ?)
    ON CONFLICT(node_key) DO UPDATE SET ignored_at = excluded.ignored_at, ignored_by = excluded.ignored_by`)
    .run(nodeKey, now, String(actor?.email || actor?.id || ''));
  return { ok: true, nodeKey, ignored: true, ignoredAt: now };
}

export function restoreObservedNode(db, rawKey) {
  const nodeKey = normalizeObservedKey(rawKey);
  const result = db.prepare('DELETE FROM observed_node_ignores WHERE node_key = ?').run(nodeKey);
  return { ok: true, nodeKey, ignored: false, restored: Number(result.changes) > 0 };
}
