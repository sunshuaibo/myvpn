import { normalizeUsedNode } from './used-node.js';
import { generateShareLink } from '../../lib/subscription.js';

export const IMPORT_FORMATS = ['links', 'singbox', 'clash'];
const compact = (obj) => { const out = {}; for (const [key, value] of Object.entries(obj)) { if (value !== undefined && value !== null && value !== '') out[key] = value; } return out; };
const list = (value) => Array.isArray(value) ? value.filter((x) => x !== undefined && x !== null && x !== '').map(String) : (typeof value === 'string' && value.trim() ? value.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
const truthy = (value) => value === true || value === 1 || value === '1' || value === 'true' || value === 'yes';

function finishNode(raw, shareLink) {
  try {
    const normalized = normalizeUsedNode({ ...raw, shareLink: shareLink || raw.shareLink || null });
    let link = normalized.shareLink;
    if (!link) { try { link = generateShareLink({ name: normalized.name, protocol: normalized.protocol, server: normalized.server, port: normalized.port, config: normalized.config }); } catch { link = null; } }
    return { ...normalized, shareLink: link };
  } catch { return null; }
}

function parseHostPort(hostport, defaultPort = null) {
  let host = ''; let port = defaultPort;
  const raw = String(hostport || '').trim();
  if (raw.startsWith('[')) { const close = raw.indexOf(']'); if (close > 1) { host = raw.slice(1, close); const rest = raw.slice(close + 1); if (rest.startsWith(':')) port = Number(rest.slice(1)); } }
  else { const idx = raw.lastIndexOf(':'); if (idx > 0 && raw.indexOf(':') === idx) { host = raw.slice(0, idx); port = Number(raw.slice(idx + 1)); } else if (idx > 0 && /^\d+$/.test(raw.slice(idx + 1)) && raw.slice(0, idx).split(':').length >= 2) { host = raw.slice(0, idx); port = Number(raw.slice(idx + 1)); } else host = raw; }
  return { server: host, port: Number(port) };
}

function parseVmessLink(link) {
  const body = link.slice('vmess://'.length).trim();
  let obj;
  try { obj = JSON.parse(Buffer.from(body.replace(/^.*?#/, ''), 'base64').toString('utf8')); } catch { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const protocol = 'vmess'; const server = String(obj.add || '').trim(); const port = Number(obj.port);
  const tls = truthy(obj.tls) || String(obj.tls || '').toLowerCase() === 'tls';
  const network = obj.net || 'tcp'; const fp = obj.fp || obj.fingerprint || '';
  return finishNode({ name: String(obj.ps || `${server}:${port}`), protocol, server, port, config: compact({ uuid: obj.id, alterId: Number(obj.aid || obj.alterId || 0), security: obj.scy || 'auto', network, type: obj.type || 'none', host: obj.host, path: obj.path, tls, sni: obj.sni, fp, fingerprint: fp, alpn: list(obj.alpn), insecure: truthy(obj.insecure) || truthy(obj.allowInsecure) }) }, link);
}

function parseShadowsocksLink(link) {
  const raw = link.slice('ss://'.length); const hashIndex = raw.indexOf('#'); const name = decodeURIComponent(hashIndex >= 0 ? raw.slice(hashIndex + 1) : ''); const main = (hashIndex >= 0 ? raw.slice(0, hashIndex) : raw).split('?')[0];
  let method = ''; let password = ''; let hostport = '';
  if (main.includes('@')) {
    const at = main.lastIndexOf('@'); let userinfo = main.slice(0, at); hostport = main.slice(at + 1);
    try { userinfo = decodeURIComponent(userinfo); } catch {}
    if (!userinfo.includes(':')) { try { userinfo = Buffer.from(userinfo.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch {} }
    const colon = userinfo.indexOf(':'); if (colon < 0) return null; method = userinfo.slice(0, colon); password = userinfo.slice(colon + 1);
  } else {
    try { const decoded = Buffer.from(main.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); const at = decoded.lastIndexOf('@'); if (at < 0) return null; hostport = decoded.slice(at + 1); const ui = decoded.slice(0, at); const colon = ui.indexOf(':'); if (colon < 0) return null; method = ui.slice(0, colon); password = ui.slice(colon + 1); } catch { return null; }
  }
  const { server, port } = parseHostPort(hostport);
  return finishNode({ name: name || `${server}:${port}`, protocol: 'shadowsocks', server, port, config: compact({ method, password }) }, link);
}

function parseUriLink(link) {
  const match = /^(vless|vmess|trojan|hysteria2|hy2|anytls|ss):\/\//i.exec(link); if (!match) return null;
  const scheme = match[1].toLowerCase();
  if (scheme === 'vmess') return parseVmessLink(link);
  if (scheme === 'ss') return parseShadowsocksLink(link);
  const protocol = scheme === 'hy2' ? 'hysteria2' : scheme;
  const rest = link.slice(match[0].length); const hashIndex = rest.indexOf('#'); const fragment = hashIndex >= 0 ? rest.slice(hashIndex + 1) : ''; const withoutHash = hashIndex >= 0 ? rest.slice(0, hashIndex) : rest;
  const qIndex = withoutHash.indexOf('?'); const queryText = qIndex >= 0 ? withoutHash.slice(qIndex + 1) : ''; const beforeQuery = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
  const at = beforeQuery.lastIndexOf('@'); if (at <= 0) return null; let credential = beforeQuery.slice(0, at); const hostport = beforeQuery.slice(at + 1);
  try { credential = decodeURIComponent(credential); } catch {}
  let url; try { url = new URL(`${protocol === 'hysteria2' ? 'https' : 'http'}://${hostport}`); } catch { return null; }
  const host = url.hostname.replace(/^\[|\]$/g, ''); let port = Number(url.port); if (!port) port = (protocol === 'vless' || protocol === 'trojan' || protocol === 'anytls' || protocol === 'hysteria2') ? 443 : 0;
  const params = new URLSearchParams(queryText); const get = (key, alt) => params.get(key) ?? (alt ? params.get(alt) : null) ?? '';
  const name = (() => { try { return decodeURIComponent(fragment); } catch { return fragment; } })() || `${host}:${port}`;
  const fp = get('fp', 'fingerprint'); const sni = get('sni') || get('peer') || get('host'); const insecure = truthy(get('insecure')) || truthy(get('allowInsecure')) || truthy(get('allowinsecure')); const alpn = list(get('alpn')); const network = get('type') || 'tcp';
  let config;
  if (protocol === 'vless') {
    const security = get('security') || 'none';
    config = compact({ uuid: credential, flow: get('flow'), encryption: get('encryption') || 'none', network, type: network, host: get('host'), path: get('path'), serviceName: get('serviceName'), security, tls: security === 'tls' || security === 'reality', sni, insecure, fp, fingerprint: fp, publicKey: get('pbk', 'publicKey'), shortId: get('sid', 'shortId'), alpn });
  } else if (protocol === 'trojan') {
    config = compact({ password: credential, security: get('security') || 'tls', tls: true, sni, insecure, fp, fingerprint: fp, network, type: network, host: get('host'), path: get('path'), serviceName: get('serviceName'), alpn });
  } else if (protocol === 'anytls') {
    config = compact({ password: credential, security: get('security') || 'tls', tls: true, sni, insecure, fp, fingerprint: fp, alpn });
  } else {
    config = compact({ password: credential, sni, insecure, obfs: get('obfs'), obfsPassword: get('obfs-password', 'obfsPassword'), alpn, pinSHA256: get('pinSHA256'), fp, fingerprint: fp });
  }
  return finishNode({ name, protocol, server: host, port, config }, link);
}

function decodeShareLinks(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '').trim(); if (!raw) return { lines: [], decoded: false };
  let candidate = raw;
  if (!raw.includes('://') && /^[A-Za-z0-9+/_\-\s=]+$/.test(raw)) {
    try { const decoded = Buffer.from(raw.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); if (decoded.includes('://')) { candidate = decoded.replace(/^\uFEFF/, ''); return { lines: candidate.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#')), decoded: true }; } } catch {}
  }
  return { lines: raw.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#')), decoded: false };
}

export function parseShareLinks(text) {
  const { lines, decoded } = decodeShareLinks(text); const items = []; let invalid = 0;
  for (const line of lines) { let node = null; try { node = parseUriLink(line); } catch {} if (node) items.push(node); else invalid += 1; }
  return { format: 'links', base64: decoded, items, invalid };
}

function singBoxConfig(protocol, outbound) {
  const tls = outbound.tls || {}; const reality = tls.reality || {}; const utls = tls.utls || {}; const transport = outbound.transport || {};
  const network = transport.type || 'tcp'; const fp = utls.fingerprint || tls.fingerprint || ''; const headers = transport.headers || {}; const host = headers.Host || headers.host || transport.host; const serviceName = transport.service_name || transport.serviceName;
  const common = compact({ sni: tls.server_name || tls.sni, insecure: Boolean(tls.insecure), alpn: list(tls.alpn), fp, fingerprint: fp, publicKey: reality.public_key || reality.publicKey, shortId: reality.short_id || reality.shortId, network, type: network, path: transport.path, host, serviceName });
  if (protocol === 'vless') return compact({ uuid: outbound.uuid, flow: outbound.flow, encryption: outbound.encryption || 'none', security: (reality.enabled || reality.public_key) ? 'reality' : (tls.enabled ? 'tls' : 'none'), tls: Boolean(tls.enabled || reality.enabled), ...common });
  if (protocol === 'vmess') return compact({ uuid: outbound.uuid, alterId: Number(outbound.alter_id ?? outbound.alterId ?? 0), security: outbound.security || 'auto', tls: Boolean(tls.enabled), ...common });
  if (protocol === 'trojan') return compact({ password: outbound.password, security: 'tls', tls: true, ...common });
  if (protocol === 'hysteria2') { const obfs = outbound.obfs || {}; return compact({ password: outbound.password ?? outbound.auth, sni: tls.server_name || tls.sni, insecure: Boolean(tls.insecure), alpn: list(tls.alpn), obfs: typeof obfs === 'string' ? obfs : obfs.type, obfsPassword: typeof obfs === 'object' ? obfs.password : undefined, fp, fingerprint: fp }); }
  if (protocol === 'shadowsocks') return compact({ method: outbound.method, password: outbound.password, plugin: outbound.plugin, pluginOpts: outbound.plugin_opts });
  if (protocol === 'anytls') return compact({ password: outbound.password, security: 'tls', tls: true, ...common });
  return {};
}

export function parseSingBox(text) {
  let data; try { data = JSON.parse(String(text || '').replace(/^\uFEFF/, '')); } catch { return { format: 'singbox', items: [], invalid: 0 }; }
  const outbounds = Array.isArray(data) ? data : (Array.isArray(data?.outbounds) ? data.outbounds : null); const items = []; let invalid = 0;
  if (!outbounds) return { format: 'singbox', items: [], invalid: 0 };
  for (const outbound of outbounds) {
    if (!outbound || typeof outbound !== 'object') continue; const protocol = String(outbound.type || '').toLowerCase();
    if (!['vless', 'vmess', 'trojan', 'hysteria2', 'shadowsocks', 'anytls'].includes(protocol)) continue; // selector/urltest/direct/block/dns 等跳过
    const server = String(outbound.server || ''); const port = Number(outbound.server_port ?? outbound.serverPort ?? outbound.port); const name = String(outbound.tag || outbound.name || `${protocol}-${server}:${port}`);
    const node = finishNode({ name, protocol, server, port, config: singBoxConfig(protocol, outbound) }); if (node) items.push(node); else invalid += 1;
  }
  return { format: 'singbox', items, invalid };
}

// ---------- Minimal YAML subset (Clash proxies) ----------
function stripYamlComment(line) { let quote = ''; for (let i = 0; i < line.length; i += 1) { const c = line[i]; if (quote) { if (c === quote && line[i - 1] !== '\\') quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i); } return line; }
function yamlSplitKey(text) { let quote = ''; let depth = 0; for (let i = 0; i < text.length; i += 1) { const c = text[i]; if (quote) { if (c === quote && text[i - 1] !== '\\') quote = ''; continue; } if (c === '"' || c === "'") { quote = c; continue; } if (c === '{' || c === '[') depth += 1; else if (c === '}' || c === ']') depth -= 1; else if (c === ':' && depth === 0 && (i === text.length - 1 || /\s/.test(text[i + 1]))) return { key: unquoteYaml(text.slice(0, i).trim()), rest: text.slice(i + 1).trim() }; } return null; }
function unquoteYaml(text) { const t = text.trim(); if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) { try { return t.startsWith('"') ? JSON.parse(t) : t.slice(1, -1).replace(/''/g, "'"); } catch { return t.slice(1, -1); } } return t; }
function parseFlow(text) { let i = 0; const skip = () => { while (i < text.length && /\s/.test(text[i])) i += 1; }; const quoted = () => { const q = text[i]; i += 1; let out = ''; while (i < text.length) { const c = text[i]; i += 1; if (c === q) break; if (c === '\\' && q === '"' && i < text.length) { const n = text[i]; i += 1; out += n === 'n' ? '\n' : n === 't' ? '\t' : n; } else if (c === "'" && q === "'" && text[i] === "'") { i += 1; out += "'"; } else out += c; } return out; }; const scalarUntil = (stops) => { let start = i; let depth = 0; let quote = ''; while (i < text.length) { const c = text[i]; if (quote) { if (c === quote && text[i - 1] !== '\\') quote = ''; i += 1; continue; } if (c === '"' || c === "'") { quote = c; i += 1; continue; } if (c === '{' || c === '[' || c === '(') depth += 1; else if (c === '}' || c === ']' || c === ')') { if (depth === 0 && stops.includes(c)) break; depth -= 1; } else if (c === ':' && depth === 0 && stops.includes(':')) { if (i + 1 >= text.length || /\s/.test(text[i + 1])) break; } else if (c === ',' && depth === 0 && stops.includes(',')) break; i += 1; } return text.slice(start, i).trim(); }; const value = () => { skip(); const c = text[i]; if (c === '{') { i += 1; const map = {}; while (i < text.length) { skip(); if (text[i] === '}') { i += 1; break; } if (text[i] === ',') { i += 1; continue; } let key; if (text[i] === '"' || text[i] === "'") key = quoted(); else { key = scalarUntil([':']); if (text[i] === ':') i += 1; } skip(); if (text[i] === ':') i += 1; map[key] = value(); skip(); if (text[i] === ',') i += 1; } return map; } if (c === '[') { i += 1; const arr = []; while (i < text.length) { skip(); if (text[i] === ']') { i += 1; break; } if (text[i] === ',') { i += 1; continue; } arr.push(value()); skip(); if (text[i] === ',') i += 1; } return arr; } if (c === '"' || c === "'") return quoted(); const raw = scalarUntil([',', '}', ']']); return yamlScalar(raw); }; return value(); }
function yamlScalar(text) { const s = text.trim(); if (s === '') return ''; if (s.startsWith('{') || s.startsWith('[')) { try { return parseFlow(s); } catch { return s; } } if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return unquoteYaml(s); if (s === 'true' || s === 'True') return true; if (s === 'false' || s === 'False') return false; if (s === 'null' || s === '~') return null; if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s); return s; }
function yamlLines(text) { const lines = []; for (const rawLine of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) { const cleaned = stripYamlComment(rawLine).replace(/\s+$/, ''); if (!cleaned.trim() || cleaned.trim() === '---') continue; const indent = cleaned.match(/^ */)[0].length; if (cleaned.slice(0, indent).includes('\t')) throw new Error('YAML 不支持 tab 缩进'); lines.push({ indent, content: cleaned.slice(indent) }); } return lines; }
function parseYamlBlock(lines, start, indent) {
  let idx = start;
  if (idx >= lines.length) return { value: null, idx };
  if (/^-(\s|$)/.test(lines[idx].content) && lines[idx].indent === indent) {
    const arr = [];
    while (idx < lines.length && lines[idx].indent === indent && /^-(\s|$)/.test(lines[idx].content)) {
      const rest = lines[idx].content.slice(1).trimStart(); let item;
      if (!rest) { idx += 1; if (idx < lines.length && lines[idx].indent > indent) { const res = parseYamlBlock(lines, idx, lines[idx].indent); item = res.value; idx = res.idx; } else item = null; }
      else if (yamlSplitKey(rest)) { const sub = [{ indent: indent + 2, content: rest }]; idx += 1; while (idx < lines.length && lines[idx].indent > indent) { sub.push(lines[idx]); idx += 1; } item = parseYamlBlock(sub, 0, indent + 2).value; }
      else { item = yamlScalar(rest); idx += 1; while (idx < lines.length && lines[idx].indent > indent) idx += 1; }
      arr.push(item);
    }
    return { value: arr, idx };
  }
  const map = {};
  while (idx < lines.length && lines[idx].indent === indent) {
    const split = yamlSplitKey(lines[idx].content); if (!split) { idx += 1; continue; }
    idx += 1;
    if (split.rest === '') { if (idx < lines.length && lines[idx].indent > indent) { const res = parseYamlBlock(lines, idx, lines[idx].indent); map[split.key] = res.value; idx = res.idx; } else map[split.key] = null; }
    else map[split.key] = yamlScalar(split.rest);
  }
  return { value: map, idx };
}
export function parseClashYaml(text) {
  let data; try { const lines = yamlLines(text); if (!lines.length) return { format: 'clash', items: [], invalid: 1 }; data = parseYamlBlock(lines, 0, lines[0].indent).value; } catch { return { format: 'clash', items: [], invalid: 1 }; }
  const proxies = Array.isArray(data?.proxies) ? data.proxies : []; const items = []; let invalid = 0;
  for (const p of proxies) {
    if (!p || typeof p !== 'object') { invalid += 1; continue; }
    const rawType = String(p.type || '').toLowerCase(); const protocol = ({ ss: 'shadowsocks', shadowsocks: 'shadowsocks', hy2: 'hysteria2', hysteria2: 'hysteria2', vless: 'vless', vmess: 'vmess', trojan: 'trojan', anytls: 'anytls' })[rawType];
    if (!protocol) { invalid += 1; continue; }
    const server = String(p.server || ''); const port = Number(p.port); const name = String(p.name || `${protocol}-${server}:${port}`);
    const sni = p.sni || p.servername || p.peer || ''; const insecure = truthy(p['skip-cert-verify']) || truthy(p.insecure) || truthy(p.allowInsecure) || truthy(p['allow-insecure']); const fp = p['client-fingerprint'] || p.fingerprint || p.fp || '';
    const alpn = list(p.alpn); const network = p.network || 'tcp'; const ws = p['ws-opts'] || {}; const wsHeaders = ws.headers || {}; const grpc = p['grpc-opts'] || {}; const reality = p['reality-opts'] || {}; const path = ws.path || p.path || ''; const host = wsHeaders.Host || wsHeaders.host || p.host || ''; const serviceName = grpc['grpc-service-name'] || grpc.serviceName || p.serviceName || ''; const publicKey = reality['public-key'] || reality.publicKey || p.publicKey || p.public_key || ''; const shortId = reality['short-id'] || reality.shortId || p.shortId || p.short_id || '';
    let config;
    if (protocol === 'vless') config = compact({ uuid: p.uuid, flow: p.flow, encryption: p.encryption || 'none', network, type: network, tls: truthy(p.tls) || Boolean(publicKey), security: publicKey ? 'reality' : (truthy(p.tls) ? 'tls' : 'none'), sni, insecure, fp, fingerprint: fp, publicKey, shortId, path, host, serviceName, alpn });
    else if (protocol === 'vmess') config = compact({ uuid: p.uuid, alterId: Number(p.alterId ?? p['alter-id'] ?? p.aid ?? 0) || 0, security: p.cipher || p.security || 'auto', network, type: network, tls: truthy(p.tls), sni, insecure, fp, fingerprint: fp, path, host, serviceName, alpn });
    else if (protocol === 'trojan') config = compact({ password: p.password, sni, insecure, fp, fingerprint: fp, network, type: network, path, host, serviceName, alpn, security: 'tls', tls: true });
    else if (protocol === 'hysteria2') config = compact({ password: p.password ?? p.auth, sni, insecure, obfs: typeof p.obfs === 'string' ? p.obfs : undefined, obfsPassword: p['obfs-password'] || p.obfsPassword, fp, fingerprint: fp, alpn });
    else if (protocol === 'shadowsocks') config = compact({ method: p.cipher || p.method, password: p.password, plugin: p.plugin, pluginOpts: p['plugin-opts'] || p.pluginOpts });
    else if (protocol === 'anytls') config = compact({ password: p.password, sni, insecure, fp, fingerprint: fp, alpn, tls: true });
    const node = finishNode({ name, protocol, server, port, config }); if (node) items.push(node); else invalid += 1;
  }
  return { format: 'clash', items, invalid };
}

export function parseImportText(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').trim(); if (!raw) return { format: 'links', items: [], invalid: 0 };
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try { const parsed = JSON.parse(raw); if (parsed && (Array.isArray(parsed) || Array.isArray(parsed.outbounds))) return parseSingBox(raw); } catch {}
  }
  if (/(^|\n)\s*proxies\s*:/.test(raw) || /(^|\n)\s*proxy-groups\s*:/.test(raw)) return parseClashYaml(raw);
  return parseShareLinks(raw);
}
