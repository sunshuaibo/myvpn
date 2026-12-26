import { forbidden, notFound } from '../../lib/errors.js';
import { createToken, hashToken, tokenPrefix } from '../../lib/random-token.js';
import { applyShareLinkName } from '../../lib/subscription.js';

export function getSubscription(db, subscriptionId) {
  const row = db.prepare(`SELECT s.*, u.email AS user_email FROM subscriptions s
    JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(subscriptionId);
  if (!row) throw notFound('订阅不存在');
  return row;
}

export function assertSubscriptionAccess(subscription, user) {
  if (user.role !== 'admin' && Number(subscription.user_id) !== user.id) throw forbidden('不能访问其他用户的订阅');
}

export function subscriptionItem(db, row) {
  const nodes = db.prepare(`SELECT n.id, n.name, n.protocol, n.server, n.port, n.enabled, n.sort_order
    FROM subscription_nodes sn JOIN nodes n ON n.id = sn.node_id
    WHERE sn.subscription_id = ? ORDER BY sn.position ASC, n.sort_order DESC, n.id ASC`).all(row.id).map((node) => ({
    id: Number(node.id), name: node.name, protocol: node.protocol, server: node.server,
    port: Number(node.port), enabled: Boolean(node.enabled), sortOrder: Number(node.sort_order),
  }));
  return {
    id: Number(row.id), userId: Number(row.user_id), userEmail: row.user_email,
    name: row.name, tokenPrefix: row.token_prefix, enabled: Boolean(row.enabled),
    expiresAt: row.expires_at, lastUsedAt: row.last_used_at, createdAt: row.created_at,
    updatedAt: row.updated_at, nodes,
  };
}

function ensureNodes(db, nodeIds, { admin }) {
  if (!nodeIds.length) return;
  const placeholders = nodeIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, enabled FROM nodes WHERE id IN (${placeholders})`).all(...nodeIds);
  if (rows.length !== nodeIds.length) throw notFound('一个或多个节点不存在');
  if (!admin && rows.some((row) => !row.enabled)) throw forbidden('普通用户只能分配已启用节点');
}

function replaceNodes(db, subscriptionId, nodeIds) {
  db.prepare('DELETE FROM subscription_nodes WHERE subscription_id = ?').run(subscriptionId);
  const insert = db.prepare('INSERT INTO subscription_nodes (subscription_id, node_id, position) VALUES (?, ?, ?)');
  nodeIds.forEach((nodeId, position) => insert.run(subscriptionId, nodeId, position));
}

export function listSubscriptions(db, input, actor) {
  const where = [];
  const params = [];
  if (actor.role !== 'admin') { where.push('s.user_id = ?'); params.push(actor.id); }
  else if (input.userId !== undefined) { where.push('s.user_id = ?'); params.push(input.userId); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = Number(db.prepare(`SELECT COUNT(*) AS count FROM subscriptions s ${clause}`).get(...params).count);
  const rows = db.prepare(`SELECT s.*, u.email AS user_email FROM subscriptions s JOIN users u ON u.id = s.user_id
    ${clause} ORDER BY s.id DESC LIMIT ? OFFSET ?`).all(...params, input.pageSize, input.offset);
  return {
    items: rows.map((row) => subscriptionItem(db, row)),
    pagination: { page: input.page, pageSize: input.pageSize, total, totalPages: Math.ceil(total / input.pageSize) },
  };
}

export function createSubscription(db, input, actor) {
  const userId = actor.role === 'admin' ? (input.userId ?? actor.id) : actor.id;
  if (actor.role !== 'admin' && input.userId !== undefined && input.userId !== actor.id) throw forbidden('不能为其他用户创建订阅');
  if (!db.prepare('SELECT id FROM users WHERE id = ?').get(userId)) throw notFound('订阅所属用户不存在');
  ensureNodes(db, input.nodeIds, { admin: actor.role === 'admin' });
  const token = createToken();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = db.prepare(`INSERT INTO subscriptions
      (user_id, name, token_hash, token_prefix, enabled, expires_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
      userId, input.name, hashToken(token), tokenPrefix(token), input.enabled ? 1 : 0, input.expiresAt,
    );
    replaceNodes(db, result.lastInsertRowid, input.nodeIds);
    db.exec('COMMIT');
    return { subscription: subscriptionItem(db, getSubscription(db, result.lastInsertRowid)), token };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function updateSubscription(db, subscriptionId, input, actor) {
  const current = getSubscription(db, subscriptionId);
  assertSubscriptionAccess(current, actor);
  if (input.nodeIds !== undefined) ensureNodes(db, input.nodeIds, { admin: actor.role === 'admin' });
  const name = input.name ?? current.name;
  const enabled = input.enabled ?? Boolean(current.enabled);
  const expiresAt = input.expiresAt === undefined ? current.expires_at : input.expiresAt;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`UPDATE subscriptions SET name = ?, enabled = ?, expires_at = ?, updated_at = ? WHERE id = ?`).run(
      name, enabled ? 1 : 0, expiresAt, new Date().toISOString(), subscriptionId,
    );
    if (input.nodeIds !== undefined) replaceNodes(db, subscriptionId, input.nodeIds);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return getSubscription(db, subscriptionId);
}

export function rotateSubscriptionToken(db, subscriptionId, actor) {
  const current = getSubscription(db, subscriptionId);
  assertSubscriptionAccess(current, actor);
  const token = createToken();
  db.prepare('UPDATE subscriptions SET token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?').run(
    hashToken(token), tokenPrefix(token), new Date().toISOString(), subscriptionId,
  );
  return { subscription: subscriptionItem(db, getSubscription(db, subscriptionId)), token };
}

export function deleteSubscription(db, subscriptionId, actor) {
  const subscription = getSubscription(db, subscriptionId);
  assertSubscriptionAccess(subscription, actor);
  db.prepare('DELETE FROM subscriptions WHERE id = ?').run(subscriptionId);
  return subscription;
}

export function renderPublicSubscription(db, token) {
  const subscription = db.prepare(`SELECT s.*, u.status AS user_status FROM subscriptions s
    JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(hashToken(token));
  if (!subscription || !subscription.enabled || subscription.user_status !== 'active'
    || (subscription.expires_at && Date.parse(subscription.expires_at) <= Date.now())) {
    throw notFound('订阅不存在、已禁用或已过期');
  }
  const rows = db.prepare(`SELECT n.* FROM subscription_nodes sn JOIN nodes n ON n.id = sn.node_id
    WHERE sn.subscription_id = ? AND n.enabled = 1 ORDER BY sn.position ASC, n.sort_order DESC, n.id ASC`).all(subscription.id);
  if (!rows.length || rows.some((row) => !row.share_link)) throw notFound('订阅不存在或没有可用节点');
  const usedAt = new Date().toISOString();
  db.prepare('UPDATE subscriptions SET last_used_at = ? WHERE id = ?').run(usedAt, subscription.id);
  const usage = db.prepare(`SELECT COALESCE(SUM(upload), 0) AS upload, COALESCE(SUM(download), 0) AS download
    FROM daily_usage WHERE user_id = ?`).get(subscription.user_id);
  return {
    links: rows.map((row) => applyShareLinkName(row.share_link, row.name)), name: subscription.name, lastUsedAt: usedAt,
    userInfo: {
      upload: Number(usage.upload), download: Number(usage.download), total: 0,
      expire: subscription.expires_at ? Math.floor(Date.parse(subscription.expires_at) / 1000) : undefined,
    },
  };
}
