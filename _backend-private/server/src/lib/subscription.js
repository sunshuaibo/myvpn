import { badRequest } from './errors.js';

function fragment(name) {
  return encodeURIComponent(name);
}

function query(entries) {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const result = params.toString();
  return result ? `?${result}` : '';
}

// 对外输出分享链接时，强制把显示名（fragment / vmess.ps）替换为后台当前节点名称；其余协议参数原样保留。
// row.name 为空（或纯空白）才保留原链接里的名字；无法解析的 vmess 链接原样返回，避免破坏参数。
export function applyShareLinkName(link, name) {
  if (typeof link !== 'string') return link;
  const displayName = String(name ?? '').trim();
  if (!displayName) return link;
  const raw = link.trim();
  if (!raw) return link;
  const schemeMatch = raw.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : '';
  if (scheme === 'vmess') {
    const body = raw.slice(schemeMatch[0].length);
    const hashIndex = body.indexOf('#');
    const payload = (hashIndex >= 0 ? body.slice(0, hashIndex) : body).trim();
    try {
      const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      const obj = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return link;
      obj.ps = displayName;
      return `vmess://${Buffer.from(JSON.stringify(obj), 'utf8').toString('base64')}`;
    } catch { return link; }
  }
if (['vless', 'hysteria2', 'trojan', 'ss', 'anytls'].includes(scheme)) {
    const hashIndex = raw.indexOf('#');
    const base = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
    return `${base}#${fragment(displayName)}`;
  }
  return link;
}

export function generateShareLink(node) {
  const { protocol, server, port, name } = node;
  const config = node.config ?? {};
  const host = server.includes(':') && !server.startsWith('[') ? `[${server}]` : server;
  if (protocol === 'vless') {
    if (!config.uuid) throw badRequest('生成 VLESS 链接需要 config.uuid', { field: 'config.uuid' });
    return `vless://${encodeURIComponent(config.uuid)}@${host}:${port}${query([
      ['encryption', config.encryption ?? 'none'], ['security', config.security], ['type', config.type],
      ['flow', config.flow], ['host', config.host], ['path', config.path], ['sni', config.sni],
      ['fp', config.fp], ['serviceName', config.serviceName],
    ])}#${fragment(name)}`;
  }
  if (protocol === 'hysteria2') {
    const credential = config.password ?? config.auth;
    if (!credential) throw badRequest('生成 Hysteria2 链接需要 config.password', { field: 'config.password' });
    return `hysteria2://${encodeURIComponent(credential)}@${host}:${port}${query([
      ['sni', config.sni], ['insecure', config.insecure], ['obfs', config.obfs],
      ['obfs-password', config.obfsPassword], ['pinSHA256', config.pinSHA256],
    ])}#${fragment(name)}`;
  }
  if (protocol === 'trojan') {
    if (!config.password) throw badRequest('生成 Trojan 链接需要 config.password', { field: 'config.password' });
    return `trojan://${encodeURIComponent(config.password)}@${host}:${port}${query([
      ['security', config.security], ['sni', config.sni], ['type', config.type],
      ['host', config.host], ['path', config.path], ['allowInsecure', config.allowInsecure],
    ])}#${fragment(name)}`;
  }
  if (protocol === 'anytls') {
    if (!config.password) throw badRequest('生成 AnyTLS 链接需要 config.password', { field: 'config.password' });
    const insecureRaw = config.insecure ?? config.allowInsecure;
    const insecure = insecureRaw === true || insecureRaw === 1 || insecureRaw === '1' || insecureRaw === 'true' ? '1' : undefined;
    const alpn = Array.isArray(config.alpn) ? config.alpn.join(',') : config.alpn;
    return `anytls://${encodeURIComponent(config.password)}@${host}:${port}${query([
      ['security', config.security ?? 'tls'], ['sni', config.sni ?? config.peer], ['insecure', insecure],
      ['fp', config.fp ?? config.fingerprint], ['alpn', alpn],
    ])}#${fragment(name)}`;
  }
  if (protocol === 'shadowsocks') {
    if (!config.method || !config.password) {
      throw badRequest('生成 Shadowsocks 链接需要 config.method 和 config.password', { field: 'config' });
    }
    const userInfo = Buffer.from(`${config.method}:${config.password}`).toString('base64url');
    return `ss://${userInfo}@${host}:${port}#${fragment(name)}`;
  }
  if (protocol === 'vmess') {
    if (!config.uuid) throw badRequest('生成 VMess 链接需要 config.uuid', { field: 'config.uuid' });
    const payload = {
      v: '2', ps: name, add: server, port: String(port), id: config.uuid,
      aid: String(config.alterId ?? 0), scy: config.security ?? 'auto',
      net: config.network ?? config.type ?? 'tcp',
      type: 'none', host: config.host ?? '', path: config.path ?? '',
      tls: config.tls ? 'tls' : '', sni: config.sni ?? '',
      fp: config.fp ?? '',
    };
    return `vmess://${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
  }
  throw badRequest('不支持的协议', { field: 'protocol' });
}

export function encodeSubscription(links) {
  return Buffer.from(links.join('\n'), 'utf8').toString('base64');
}
