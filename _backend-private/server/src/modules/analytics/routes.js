import { badRequest } from '../../lib/errors.js';
import { getClientConfig } from '../client-config/routes.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function cleanDay(value) {
  const day = String(value ?? '').trim();
  if (!DAY.test(day)) throw badRequest('day 必须是 YYYY-MM-DD');
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw badRequest('day 不是有效日期');
  }
  return day;
}

function hostName(value) {
  let raw = String(value ?? '').trim().toLowerCase();
  if (raw.startsWith('ip:')) {
    const ip = raw.slice(3).split('/')[0].replace(/^\[|\]$/g, '').slice(0, 253);
    if (!ip) throw badRequest('IP 无效');
    return `ip:${ip}`;
  }
  raw = raw.replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/\.$/, '');
  if (!raw || raw.length > 253) throw badRequest('host 无效');
  if (!/^[a-z0-9._-]+$/.test(raw)) throw badRequest('host 格式无效');
  return raw;
}

function nonNegative(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) throw badRequest('流量/次数不能为负数');
  return Math.min(Math.floor(number), 9_000_000_000_000_000);
}

const faviconCache = new Map();

export async function publicTelemetryRoutes(app) {
  app.get('/api/analytics/favicon', async (request, reply) => {
    const host = String(request.query?.host || '').trim().toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || host.length > 253) return reply.code(404).send();
    const cached = faviconCache.get(host);
    if (cached && cached.expires > Date.now()) {
      reply.header('Cache-Control', 'public, max-age=86400');
      return reply.type(cached.type).send(cached.body);
    }
    try {
      const response = await fetch(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) return reply.code(404).send();
      const type = response.headers.get('content-type') || '';
      const body = Buffer.from(await response.arrayBuffer());
      if (!body.length || !type.startsWith('image/')) return reply.code(404).send();
      faviconCache.set(host, { body, type, expires: Date.now() + 24 * 60 * 60 * 1000 });
      reply.header('Cache-Control', 'public, max-age=86400');
      return reply.type(type).send(body);
    } catch { return reply.code(404).send(); }
  });

  app.post('/api/telemetry/domains', async (request, reply) => {
    if (getClientConfig(app).privacy?.domainStatsEnabled === false) return reply.code(202).send({ ok: true, ignored: true });
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求格式无效');
    const day = cleanDay(body.day);
    const items = body.items;
    if (!Array.isArray(items) || !items.length || items.length > 500) throw badRequest('items 数量须为 1-500');
    // 可选 deviceId：新客户端携带后同时写入设备维度明细；旧客户端不传则只写全局表（兼容）。
    let deviceId = null;
    if (body.deviceId !== undefined && body.deviceId !== null && String(body.deviceId).trim() !== '') {
      deviceId = String(body.deviceId).trim();
      if (!/^[A-Za-z0-9._-]{8,128}$/.test(deviceId)) throw badRequest('deviceId 无效');
    }
    const batchId = typeof body.batchId === 'string' ? body.batchId.trim().slice(0, 120) : '';
    if (batchId) {
      const exists = app.db.prepare('SELECT 1 FROM telemetry_batches WHERE batch_id = ?').get(batchId);
      if (exists) return reply.code(200).send({ ok: true, duplicate: true });
    }

    const rows = items.map((item) => {
      if (!item || typeof item !== 'object') throw badRequest('items 项格式无效');
      return {
        host: hostName(item.host),
        upload: nonNegative(item.upload),
        download: nonNegative(item.download),
        requests: nonNegative(item.requests),
      };
    });

    const insert = app.db.prepare(`INSERT INTO telemetry_batches (batch_id) VALUES (?)`);
    const upsert = app.db.prepare(`
      INSERT INTO domain_usage_daily (day, host, upload_bytes, download_bytes, requests, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, host) DO UPDATE SET
        upload_bytes = upload_bytes + excluded.upload_bytes,
        download_bytes = download_bytes + excluded.download_bytes,
        requests = requests + excluded.requests,
        updated_at = excluded.updated_at
    `);
    const upsertDevice = app.db.prepare(`
      INSERT INTO device_domain_usage_daily (day, device_id, host, upload_bytes, download_bytes, requests, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, device_id, host) DO UPDATE SET
        upload_bytes = upload_bytes + excluded.upload_bytes,
        download_bytes = download_bytes + excluded.download_bytes,
        requests = requests + excluded.requests,
        updated_at = excluded.updated_at
    `);
    app.db.exec('BEGIN IMMEDIATE');
    try {
      if (batchId) insert.run(batchId);
      const now = new Date().toISOString();
      for (const row of rows) {
        // 全局表始终写入一次（保持现有排行不变）；设备表仅额外记录，不要再次累加进全局，避免重复计数
        upsert.run(day, row.host, row.upload, row.download, row.requests, now);
        if (deviceId) upsertDevice.run(day, deviceId, row.host, row.upload, row.download, row.requests, now);
      }
      app.db.exec('COMMIT');
    } catch (error) {
      app.db.exec('ROLLBACK');
      throw error;
    }
    reply.code(201).send({ ok: true, accepted: rows.length });
  });
}

const NOISE_HOSTS = new Set([
  'gspe1-ssl.ls.apple.com',
  'test-gateway.instagram.com',
  'edge-mqtt.facebook.com',
]);
const MULTI_SUFFIX = new Set(['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'co.uk', 'co.jp', 'com.hk', 'com.tw', 'com.au']);

function baseDomain(host) {
  if (host.startsWith('ip:')) return host;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  return MULTI_SUFFIX.has(lastTwo) ? parts.slice(-3).join('.') : lastTwo;
}

function queryDay(value) {
  return value === undefined || value === '' ? null : cleanDay(value);
}

const text = (value, max) => String(value ?? '').trim().slice(0, max);
const CATEGORY_CODE_RE = /^[a-z][a-z0-9_-]{1,31}$/;
const CATEGORY_COLOR_RE = /^#[0-9a-f]{6}$/i;
const RULE_MATCH_TYPES = new Set(['suffix', 'exact']);

function cleanRulePattern(value) {
  let raw = String(value ?? '').trim().toLowerCase();
  raw = raw.replace(/^\*\./, '').replace(/\.$/, '');
  if (!raw) throw badRequest('域名或 IP 模式不能为空');
  if (raw.startsWith('ip:')) {
    const ip = raw.slice(3);
    if (!ip || ip.length > 64 || !/^[0-9a-f:.]+$/.test(ip)) throw badRequest('IP 模式格式无效');
    return `ip:${ip}`;
  }
  if (/^\d+(\.\d+){3}$/.test(raw)) {
    const valid = raw.split('.').every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
    if (!valid) throw badRequest('IPv4 地址格式无效');
    return `ip:${raw}`;
  }
  if (raw.length > 253 || raw.startsWith('.') || raw.includes('..') || !/^[a-z0-9._-]+$/.test(raw)) {
    throw badRequest('域名模式格式无效（请输入域名后缀；IP 请输入 ip:x.x.x.x 或 IPv4）');
  }
  return raw;
}

function cleanRuleMatchType(value) {
  const type = String(value ?? '').trim().toLowerCase();
  if (!RULE_MATCH_TYPES.has(type)) throw badRequest('匹配方式仅支持 suffix（后缀）或 exact（精确）');
  return type;
}

function cleanCategoryColor(value, fallback = '#94a3b8') {
  if (value === undefined || value === null || value === '') return fallback;
  const color = String(value).trim();
  if (!CATEGORY_COLOR_RE.test(color)) throw badRequest('分类颜色需为 #RRGGBB 格式');
  return color.toLowerCase();
}

function cleanCategorySortOrder(value, fallback = 100) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) throw badRequest('分类排序需为数字');
  return Math.min(Math.max(Math.round(number), 0), 999);
}

function domainCategoryItem(row) {
  return {
    code: row.code,
    name: row.name,
    color: row.color,
    sortOrder: Number(row.sort_order),
    builtin: Number(row.builtin) === 1,
    ruleCount: row.rule_count === undefined ? undefined : Number(row.rule_count),
  };
}

function listDomainCategories(db) {
  return db.prepare(`SELECT c.code, c.name, c.color, c.sort_order, c.builtin,
      (SELECT COUNT(*) FROM domain_classification_rules r WHERE r.category = c.code) AS rule_count
    FROM domain_categories c ORDER BY c.sort_order ASC, c.code ASC`).all().map(domainCategoryItem);
}

function domainRuleRow(db, id) {
  return db.prepare(`SELECT r.*, c.name AS category_name, c.color AS category_color
    FROM domain_classification_rules r LEFT JOIN domain_categories c ON c.code = r.category WHERE r.id = ?`).get(id);
}

function domainRuleItem(row) {
  return {
    id: Number(row.id),
    pattern: row.pattern,
    matchType: row.match_type,
    category: row.category,
    categoryName: row.category_name || row.category,
    categoryColor: row.category_color || '#94a3b8',
    label: row.label || '',
    enabled: Number(row.enabled) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// 运行时全部读取数据库：分类/规则均为后台可维护数据，不在代码中写死域名归属。
export function classificationSnapshot(db) {
  const categories = listDomainCategories(db).map(({ code, name, color, sortOrder, builtin }) => ({ code, name, color, sortOrder, builtin }));
  const categoryMap = new Map(categories.map((category) => [category.code, category]));
  const rules = db.prepare('SELECT id, pattern, match_type AS matchType, category, label, enabled FROM domain_classification_rules WHERE enabled = 1').all();
  // 最长后缀优先；模式长度相同时精确匹配优先，再按规则 id 稳定排序
  rules.sort((a, b) => b.pattern.length - a.pattern.length
    || (a.matchType === b.matchType ? a.id - b.id : (a.matchType === 'exact' ? -1 : 1)));
  return { categories, categoryMap, rules, ruleById: new Map(rules.map((rule) => [rule.id, rule])) };
}

export function classifyHost(host, snapshot) {
  const normalized = String(host || '').toLowerCase();
  let matched = null;
  for (const rule of snapshot.rules) {
    const pattern = rule.pattern;
    const hit = rule.matchType === 'exact' ? normalized === pattern : (normalized === pattern || normalized.endsWith(`.${pattern}`));
    if (hit) { matched = rule; break; }
  }
  const fallback = snapshot.categoryMap.get('unknown') || { code: 'unknown', name: '未分类', color: '#94a3b8' };
  const category = (matched && snapshot.categoryMap.get(matched.category)) || fallback;
  const label = matched ? String(matched.label || '').trim() : '';
  return {
    category: category.code,
    categoryName: category.name,
    categoryLabel: label,
    categoryDisplayName: label ? `${category.name} · ${label}` : category.name,
    categoryColor: category.color,
    categoryRuleId: matched ? Number(matched.id) : null,
  };
}

// 合并子域名用于排行；但若某子域名命中比其主域名「更具体」的规则（如 stun.cloudflare.com），则独立成行以保留分类。
function groupingHost(rawHost, snapshot) {
  if (rawHost.startsWith('ip:')) return rawHost;
  const base = baseDomain(rawHost);
  if (base === rawHost) return rawHost;
  const rawRuleId = classifyHost(rawHost, snapshot).categoryRuleId;
  const baseRuleId = classifyHost(base, snapshot).categoryRuleId;
  const rawLength = rawRuleId ? String(snapshot.ruleById.get(rawRuleId)?.pattern || '').length : 0;
  const baseLength = baseRuleId ? String(snapshot.ruleById.get(baseRuleId)?.pattern || '').length : 0;
  return rawLength > baseLength ? rawHost : base;
}

export default async function analyticsRoutes(app) {
  app.get('/domains', { preHandler: [app.authenticate, app.adminOnly] }, async (request) => {
    const from = queryDay(request.query?.from);
    const to = queryDay(request.query?.to);
    if (from && to && from > to) throw badRequest('from 不能晚于 to');
    const limit = Math.min(Math.max(Number(request.query?.limit) || 30, 1), 200);
    const where = [];
    const params = [];
    if (from) { where.push('day >= ?'); params.push(from); }
    if (to) { where.push('day <= ?'); params.push(to); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = app.db.prepare(`
      SELECT host,
             SUM(requests) AS requests,
             SUM(upload_bytes) AS upload,
             SUM(download_bytes) AS download
      FROM domain_usage_daily ${clause}
      GROUP BY host
    `).all(...params);
    const snapshot = classificationSnapshot(app.db);
    const merged = new Map();
    for (const row of rows) {
      if (NOISE_HOSTS.has(row.host)) continue;
      const rawHost = row.host === 'ip' ? 'ip:legacy' : row.host;
      const host = groupingHost(rawHost, snapshot);
      const item = merged.get(host) || { host, requests: 0, upload: 0, download: 0 };
      item.requests += Number(row.requests);
      item.upload += Number(row.upload);
      item.download += Number(row.download);
      merged.set(host, item);
    }
    const classified = [...merged.values()].map((item) => ({ ...item, ...classifyHost(item.host, snapshot) }));
    // 各分类汇总（基于未按 category 过滤的全量数据，用于筛选 chips 计数与占比）
    const categorySummary = snapshot.categories.map((category) => ({
      category: category.code, name: category.name, color: category.color, sortOrder: category.sortOrder,
      domainCount: 0, requests: 0, upload: 0, download: 0,
    }));
    const summaryByCode = new Map(categorySummary.map((item) => [item.category, item]));
    for (const item of classified) {
      let entry = summaryByCode.get(item.category);
      if (!entry) {
        entry = { category: item.category, name: item.categoryName, color: item.categoryColor, sortOrder: 100, domainCount: 0, requests: 0, upload: 0, download: 0 };
        categorySummary.push(entry); summaryByCode.set(item.category, entry);
      }
      entry.domainCount += 1; entry.requests += item.requests; entry.upload += item.upload; entry.download += item.download;
    }
    const allTotal = { requests: 0, upload: 0, download: 0 };
    for (const item of classified) { allTotal.requests += item.requests; allTotal.upload += item.upload; allTotal.download += item.download; }
    const rawCategory = String(request.query?.category ?? '').trim().toLowerCase();
    const categoryFilter = rawCategory && rawCategory !== 'all' ? rawCategory : null;
    const filtered = categoryFilter ? classified.filter((item) => item.category === categoryFilter) : classified;
    const total = { requests: 0, upload: 0, download: 0 };
    for (const item of filtered) { total.requests += item.requests; total.upload += item.upload; total.download += item.download; }
    const items = [...filtered].sort((a, b) => b.requests - a.requests || b.download - a.download).slice(0, limit);
    return { from, to, total, allTotal, category: categoryFilter, categorySummary, items };
  });

  const adminOnly = { preHandler: [app.authenticate, app.adminOnly] };

  app.get('/domain-categories', adminOnly, async () => ({ items: listDomainCategories(app.db) }));

  app.post('/domain-categories', adminOnly, async (request, reply) => {
    const body = request.body || {};
    const code = String(body.code ?? '').trim().toLowerCase();
    if (!CATEGORY_CODE_RE.test(code) || code === 'all') throw badRequest('分类代码需为 2-32 位、以字母开头的字母/数字/下划线/连字符，且不能为 all');
    if (app.db.prepare('SELECT 1 FROM domain_categories WHERE code = ?').get(code)) throw badRequest('分类代码已存在');
    const name = text(body.name, 40);
    if (!name) throw badRequest('分类名称不能为空');
    const color = cleanCategoryColor(body.color);
    const sortOrder = cleanCategorySortOrder(body.sortOrder, 100);
    const now = new Date().toISOString();
    app.db.prepare('INSERT INTO domain_categories (code, name, color, sort_order, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .run(code, name, color, sortOrder, now, now);
    reply.code(201).send({ category: listDomainCategories(app.db).find((item) => item.code === code) });
  });

  app.patch('/domain-categories/:code', adminOnly, async (request) => {
    const code = String(request.params.code ?? '').trim().toLowerCase();
    const current = app.db.prepare('SELECT * FROM domain_categories WHERE code = ?').get(code);
    if (!current) throw badRequest('分类不存在');
    const body = request.body || {};
    const updates = []; const params = [];
    if (body.name !== undefined) {
      const name = text(body.name, 40);
      if (!name) throw badRequest('分类名称不能为空');
      updates.push('name = ?'); params.push(name);
    }
    if (body.color !== undefined) { updates.push('color = ?'); params.push(cleanCategoryColor(body.color)); }
    if (body.sortOrder !== undefined) { updates.push('sort_order = ?'); params.push(cleanCategorySortOrder(body.sortOrder, Number(current.sort_order))); }
    if (!updates.length) throw badRequest('没有可更新的字段');
    updates.push('updated_at = ?'); params.push(new Date().toISOString()); params.push(code);
    app.db.prepare(`UPDATE domain_categories SET ${updates.join(', ')} WHERE code = ?`).run(...params);
    return { category: listDomainCategories(app.db).find((item) => item.code === code) };
  });

  app.delete('/domain-categories/:code', adminOnly, async (request) => {
    const code = String(request.params.code ?? '').trim().toLowerCase();
    const current = app.db.prepare('SELECT * FROM domain_categories WHERE code = ?').get(code);
    if (!current) throw badRequest('分类不存在');
    if (Number(current.builtin) === 1 || code === 'unknown') throw badRequest('内置分类不能删除');
    const used = app.db.prepare('SELECT 1 FROM domain_classification_rules WHERE category = ? LIMIT 1').get(code);
    if (used) throw badRequest('该分类仍被规则使用，请先修改或删除相关规则');
    app.db.prepare('DELETE FROM domain_categories WHERE code = ?').run(code);
    return { ok: true };
  });

  app.get('/domain-rules', adminOnly, async () => {
    const items = app.db.prepare(`SELECT r.*, c.name AS category_name, c.color AS category_color
      FROM domain_classification_rules r LEFT JOIN domain_categories c ON c.code = r.category ORDER BY r.id ASC`).all().map(domainRuleItem);
    return { items, total: items.length };
  });

  app.post('/domain-rules', adminOnly, async (request, reply) => {
    const body = request.body || {};
    const pattern = cleanRulePattern(body.pattern);
    const matchType = body.matchType === undefined ? 'suffix' : cleanRuleMatchType(body.matchType);
    if (pattern.startsWith('ip:') && matchType !== 'exact') throw badRequest('IP 规则仅支持精确匹配');
    const category = String(body.category ?? '').trim().toLowerCase();
    if (!app.db.prepare('SELECT 1 FROM domain_categories WHERE code = ?').get(category)) throw badRequest('分类不存在');
    const label = text(body.label, 40);
    const enabled = body.enabled === false ? 0 : 1;
    if (app.db.prepare('SELECT 1 FROM domain_classification_rules WHERE pattern = ? AND match_type = ?').get(pattern, matchType)) {
      throw badRequest('该域名模式与匹配方式的规则已存在');
    }
    const now = new Date().toISOString();
    const info = app.db.prepare('INSERT INTO domain_classification_rules (pattern, match_type, category, label, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(pattern, matchType, category, label, enabled, now, now);
    reply.code(201).send({ rule: domainRuleItem(domainRuleRow(app.db, Number(info.lastInsertRowid))) });
  });

  app.patch('/domain-rules/:id', adminOnly, async (request) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw badRequest('规则 ID 无效');
    const current = domainRuleRow(app.db, id);
    if (!current) throw badRequest('规则不存在');
    const body = request.body || {};
    let pattern = current.pattern;
    let matchType = current.match_type;
    let category = current.category;
    let label = current.label || '';
    let enabled = Number(current.enabled) === 1 ? 1 : 0;
    if (body.pattern !== undefined) pattern = cleanRulePattern(body.pattern);
    if (body.matchType !== undefined) matchType = cleanRuleMatchType(body.matchType);
    if (pattern.startsWith('ip:') && matchType !== 'exact') throw badRequest('IP 规则仅支持精确匹配');
    if (body.category !== undefined) {
      category = String(body.category ?? '').trim().toLowerCase();
      if (!app.db.prepare('SELECT 1 FROM domain_categories WHERE code = ?').get(category)) throw badRequest('分类不存在');
    }
    if (body.label !== undefined) label = text(body.label, 40);
    if (body.enabled !== undefined) enabled = body.enabled ? 1 : 0;
    const conflict = app.db.prepare('SELECT id FROM domain_classification_rules WHERE pattern = ? AND match_type = ? AND id <> ?').get(pattern, matchType, id);
    if (conflict) throw badRequest('该域名模式与匹配方式的规则已存在');
    app.db.prepare('UPDATE domain_classification_rules SET pattern = ?, match_type = ?, category = ?, label = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(pattern, matchType, category, label, enabled, new Date().toISOString(), id);
    return { rule: domainRuleItem(domainRuleRow(app.db, id)) };
  });

  app.delete('/domain-rules/:id', adminOnly, async (request) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw badRequest('规则 ID 无效');
    if (!app.db.prepare('SELECT 1 FROM domain_classification_rules WHERE id = ?').get(id)) throw badRequest('规则不存在');
    app.db.prepare('DELETE FROM domain_classification_rules WHERE id = ?').run(id);
    return { ok: true, id };
  });

  app.get('/days', adminOnly, async (request) => {
    const limit = Math.min(Math.max(Number(request.query?.limit) || 30, 1), 200);
    const rows = app.db.prepare(`
      SELECT day,
             SUM(requests) AS requests,
             SUM(upload_bytes) AS upload,
             SUM(download_bytes) AS download
      FROM domain_usage_daily
      GROUP BY day ORDER BY day DESC LIMIT ?
    `).all(limit);
    return { items: rows.map((row) => ({
      day: row.day,
      requests: Number(row.requests),
      upload: Number(row.upload),
      download: Number(row.download),
    })) };
  });
}
