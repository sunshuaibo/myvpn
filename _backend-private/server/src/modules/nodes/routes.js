import { id } from '../../lib/validate.js';
import { applyShareLinkName, generateShareLink } from '../../lib/subscription.js';
import { recordAudit } from '../audit/service.js';
import { createNode, deleteNode, getNode, listFreeNodes, listNodes, nodeItem, updateNode } from './service.js';
import { validateCreateNode, validateNodeQuery, validateUpdateNode } from './validation.js';
import { getClientConfig } from '../client-config/routes.js';
import { vpnOnlineCutoffIso } from '../../lib/online-status.js';
import { createHash } from 'node:crypto';
import { ignoreObservedNode, listObservedNodes, restoreObservedNode } from './observed.js';

function registerObservedNodeRoutes(app) {
  app.get('/observed', { preHandler: [app.adminOnly] }, async (request) => listObservedNodes(app.db, request.query));
  app.post('/observed/ignore', { preHandler: [app.adminOnly] }, async (request) => {
    const result = ignoreObservedNode(app.db, request.body?.nodeKey, request.user);
    recordAudit(app.db, { actor: request.user, action: 'observed_node.ignore', targetType: 'observed_node', targetId: result.nodeKey, ip: request.ip, detail: { nodeKey: result.nodeKey } });
    return result;
  });
  app.post('/observed/restore', { preHandler: [app.adminOnly] }, async (request) => {
    const result = restoreObservedNode(app.db, request.body?.nodeKey);
    recordAudit(app.db, { actor: request.user, action: 'observed_node.restore', targetType: 'observed_node', targetId: result.nodeKey, ip: request.ip, detail: { nodeKey: result.nodeKey, restored: result.restored } });
    return result;
  });
}

// 供 /api/admin/nodes 别名挂载；/api/nodes 下也注册同一组候选 API
export async function observedNodeRoutes(app) {
  app.addHook('preHandler', app.authenticate);
  registerObservedNodeRoutes(app);
}

export default async function nodeRoutes(app) {
  app.addHook('preHandler', app.authenticate);
  registerObservedNodeRoutes(app);

  app.get('/', async (request) => {
    const list = listNodes(app.db, validateNodeQuery(request.query), { admin: request.user.role === 'admin' });
    const config = getClientConfig(app);
    const cutoff = vpnOnlineCutoffIso(config);
    const counts = new Map(app.db.prepare(`SELECT node_key, COUNT(*) AS count FROM client_devices
      WHERE last_vpn_at >= ? AND node_key IS NOT NULL GROUP BY node_key`).all(cutoff)
      .map((row) => [row.node_key, Number(row.count)]));
    list.items = list.items.map((node) => ({ ...node, onlineDevices: counts.get(`${node.server}:${node.port}`) || 0 }));
    return list;
  });
  app.get('/:id', { preHandler: [app.adminOnly] }, async (request) => ({ node: nodeItem(getNode(app.db, id(request.params.id))) }));

  app.post('/', { preHandler: [app.adminOnly] }, async (request, reply) => {
    const node = createNode(app.db, validateCreateNode(request.body));
    recordAudit(app.db, { actor: request.user, action: 'node.create', targetType: 'node', targetId: node.id, ip: request.ip, detail: { name: node.name, protocol: node.protocol } });
    reply.code(201).send({ node: nodeItem(node) });
  });

  app.patch('/:id', { preHandler: [app.adminOnly] }, async (request) => {
    const nodeId = id(request.params.id);
    const current = getNode(app.db, nodeId);
    const body = request.body ?? {};
    const hasNodeFields = ['name', 'protocol', 'server', 'port', 'config', 'shareLink', 'enabled', 'isFree', 'sortOrder', 'remarks'].some((key) => body[key] !== undefined);
    let node = hasNodeFields ? updateNode(app.db, nodeId, validateUpdateNode(body, current.protocol)) : current;
    if (!hasNodeFields && body.nameCustomized === undefined) validateUpdateNode(body, current.protocol);
    if (current.import_source_id !== null && current.import_source_id !== undefined) {
      // 管理员后台改名后保留自定义名（sync 不覆盖）；显式 nameCustomized=false 可清除标志重新跟随导入源
      if (body.name !== undefined && node.name !== current.name) app.db.prepare('UPDATE nodes SET name_customized = 1 WHERE id = ?').run(nodeId);
      if (body.nameCustomized === true) app.db.prepare('UPDATE nodes SET name_customized = 1 WHERE id = ?').run(nodeId);
      if (body.nameCustomized === false) {
        app.db.prepare('UPDATE nodes SET name_customized = 0 WHERE id = ?').run(nodeId);
        // 清除自定义名后强制下次刷新重新比对源（避免 hash 未变跳过导致名字不跟随）
        app.db.prepare("UPDATE node_import_sources SET last_hash = '', next_run_at = NULL WHERE id = ?").run(current.import_source_id);
      }
      node = getNode(app.db, nodeId);
    }
    // 管理员显式提交启用/停用即接管该节点：清除健康自动停用标志，后续健康检测不会擅自重新启用管理员手动停用的节点
    if (hasNodeFields && body.enabled !== undefined) {
      app.db.prepare('UPDATE nodes SET auto_disabled_by_health = 0 WHERE id = ?').run(nodeId);
      node = getNode(app.db, nodeId);
    }
    const nodeKey = `${node.server}:${node.port}`;
    if (body.enabled === false) {
      const reason = String(body.disableReason ?? '').trim().slice(0, 1000) || '节点已停用，请切换其他节点';
      const config = getClientConfig(app);
      const cutoff = vpnOnlineCutoffIso(config);
      const targets = app.db.prepare(`SELECT device_id FROM client_devices
        WHERE node_key = ? AND last_vpn_at IS NOT NULL AND last_vpn_at >= ?`).all(nodeKey, cutoff);
      for (const target of targets) {
        app.db.prepare(`INSERT INTO system_notifications (device_id, node_id, node_key, title, body)
          VALUES (?, ?, ?, ?, ?)`).run(target.device_id, nodeId, nodeKey, `节点已停用：${node.name}`, reason);
      }
    }
    recordAudit(app.db, { actor: request.user, action: 'node.update', targetType: 'node', targetId: nodeId, ip: request.ip, detail: body });
    return { node: nodeItem(node) };
  });

  app.delete('/:id', { preHandler: [app.adminOnly] }, async (request, reply) => {
    const nodeId = id(request.params.id);
    const node = deleteNode(app.db, nodeId);
    recordAudit(app.db, { actor: request.user, action: 'node.delete', targetType: 'node', targetId: nodeId, ip: request.ip, detail: { name: node.name } });
    reply.code(204).send();
  });
}

/// 公开免费节点：无需登录，返回与普通订阅相同的 Base64 分享链接。
function compareVersion(a, b) {
  const left = String(a || '').split('.').map((value) => Number(value) || 0);
  const right = String(b || '').split('.').map((value) => Number(value) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const x = left[index] || 0; const y = right[index] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function placeholderNode(requiredVersion) {
  const name = `请升级到最新版${requiredVersion ? ' v' + requiredVersion : ''}`;
  return `vless://00000000-0000-0000-0000-000000000000@127.0.0.1:1?encryption=none&security=none&type=tcp#${encodeURIComponent(name)}`;
}

export async function publicFreeNodesRoutes(app) {
  const sendFreeNodes = (request, reply, text) => {
    const version = createHash('sha256').update(String(text), 'utf8').digest('hex').slice(0, 16);
    const etag = `"free-nodes-${version}"`;
    reply.header('X-Free-Nodes-Version', version); reply.header('ETag', etag); reply.header('Cache-Control', 'no-cache');
    const inm = String(request.headers['if-none-match'] || '');
    if (inm && inm.split(',').map((x) => x.trim()).some((tag) => tag === etag || tag === `W/${etag}`)) return reply.code(304).send();
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    return reply.send(Buffer.from(String(text), 'utf8').toString('base64'));
  };
  app.get('/api/free-nodes', async (request, reply) => {
    const config = getClientConfig(app);
    const gate = config.freeNodesGate;
    if (gate?.enabled) {
      const platform = String(request.headers['x-app-platform'] || '').toLowerCase();
      const version = String(request.headers['x-app-version'] || '');
      const minimum = platform === 'android' ? gate.minAndroidVersion : platform === 'ios' ? gate.minIosVersion : '';
      if (!version || !minimum || compareVersion(version, minimum) < 0) {
        const shown = minimum || gate.minAndroidVersion || gate.minIosVersion || '';
        return sendFreeNodes(request, reply, placeholderNode(shown));
      }
    }
    const rows = listFreeNodes(app.db);
    const links = rows.map((row) => {
      if (row.share_link) return applyShareLinkName(row.share_link, row.name);
      let config = {};
      try { config = JSON.parse(row.config_json); } catch { config = {}; }
      return generateShareLink({
        name: row.name, protocol: row.protocol, server: row.server,
        port: Number(row.port), config,
      });
    }).filter(Boolean);
    return sendFreeNodes(request, reply, links.join('\n'));
  });
}
