import { badRequest } from '../../lib/errors.js';
import { boolean, enumValue, integer, objectBody, pageParams, text } from '../../lib/validate.js';

const PROTOCOLS = ['vless', 'vmess', 'anytls', 'hysteria2', 'trojan', 'shadowsocks'];
const SCHEMES = { vless: 'vless://', vmess: 'vmess://', anytls: 'anytls://', hysteria2: 'hysteria2://', trojan: 'trojan://', shadowsocks: 'ss://' };

function config(value, optional = false) {
  if (value === undefined && optional) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest('config 必须是有效的 JSON 对象', { field: 'config' });
  }
  if (JSON.stringify(value).length > 32_768) throw badRequest('config 不能超过 32KB', { field: 'config' });
  return value;
}

function shareLink(value, protocol, optional = false) {
  if (value === undefined && optional) return undefined;
  if (value === null || value === '') return null;
  const link = text(value, 'shareLink', { min: 5, max: 8192 });
  if (!link.startsWith(SCHEMES[protocol])) throw badRequest(`shareLink 必须使用 ${SCHEMES[protocol]} 前缀`, { field: 'shareLink' });
  return link;
}

export function validateNodeQuery(query) {
  const result = {
    ...pageParams(query),
    q: text(query.q, 'q', { max: 200, optional: true }),
    protocol: query.protocol ? enumValue(query.protocol, 'protocol', PROTOCOLS) : undefined,
  };
  if (query.enabled !== undefined && query.enabled !== '') {
    if (!['true', 'false'].includes(query.enabled)) throw badRequest('enabled 筛选须为 true 或 false');
    result.enabled = query.enabled === 'true';
  }
  return result;
}

export function validateCreateNode(body) {
  objectBody(body);
  const protocol = enumValue(body.protocol, 'protocol', PROTOCOLS);
  return {
    name: text(body.name, 'name', { max: 120 }), protocol,
    server: text(body.server, 'server', { max: 253 }),
    port: integer(body.port, 'port', { min: 1, max: 65535 }),
    config: body.config === undefined ? {} : config(body.config),
    shareLink: body.shareLink === undefined ? null : shareLink(body.shareLink, protocol),
    enabled: body.enabled === undefined ? true : boolean(body.enabled, 'enabled'),
    isFree: body.isFree === undefined ? false : boolean(body.isFree, 'isFree'),
    sortOrder: body.sortOrder === undefined ? 0 : integer(body.sortOrder, 'sortOrder', { min: -1_000_000, max: 1_000_000 }),
    remarks: body.remarks === undefined ? '' : text(body.remarks, 'remarks', { min: 0, max: 2000 }),
  };
}

export function validateUpdateNode(body, currentProtocol) {
  objectBody(body);
  const protocol = body.protocol === undefined ? currentProtocol : enumValue(body.protocol, 'protocol', PROTOCOLS);
  if (['name', 'protocol', 'server', 'port', 'config', 'shareLink', 'enabled', 'isFree', 'sortOrder', 'remarks'].every((key) => body[key] === undefined)) {
    throw badRequest('至少提供一个待更新字段');
  }
  return {
    name: text(body.name, 'name', { max: 120, optional: true }), protocol: body.protocol,
    server: text(body.server, 'server', { max: 253, optional: true }),
    port: integer(body.port, 'port', { min: 1, max: 65535, optional: true }),
    config: config(body.config, true), shareLink: shareLink(body.shareLink, protocol, true),
    enabled: boolean(body.enabled, 'enabled', { optional: true }),
    isFree: boolean(body.isFree, 'isFree', { optional: true }),
    sortOrder: integer(body.sortOrder, 'sortOrder', { min: -1_000_000, max: 1_000_000, optional: true }),
    remarks: text(body.remarks, 'remarks', { min: 0, max: 2000, optional: true }),
  };
}
