import test from 'node:test';
import assert from 'node:assert/strict';
import { bearer, createTestContext, login } from './helpers.js';

const baseConfig = {
  uuid: '11111111-1111-4111-8111-111111111111', flow: 'xtls-rprx-vision', encryption: 'none', network: 'tcp',
  security: 'reality', tls: true, sni: 'www.example.com', fingerprint: 'chrome', fp: 'chrome',
  publicKey: 'example-public-key', shortId: 'abcd', type: 'tcp', path: '/ws', host: 'cdn.example.com',
};
function payload(overrides = {}) {
  return {
    deviceId: 'used-node-device-0001',
    node: { name: 'Reported VLESS', protocol: 'vless', server: 'Reported.Example.COM', port: 443, config: { ...baseConfig }, shareLink: 'vless://11111111-1111-4111-8111-111111111111@reported.example.com:443?type=tcp#Reported', ...overrides.node },
    ...overrides,
  };
}

test('used-node 上报：完整配置入库、凭据指纹去重 upsert、同设备重复更新/多设备累计、IPv6、隐私开关', async (t) => {
  const { app } = await createTestContext(t);
  const post = (body) => app.inject({ method: 'POST', url: '/api/telemetry/used-node', payload: body });
  const pub = await app.inject({ method: 'GET', url: '/api/client-config' }); assert.equal(pub.statusCode, 200);
  assert.equal(pub.json().usedNodeReportEnabled, true); assert.equal(pub.json().privacy.usedNodeReportEnabled, true);
  // 首次上报（server 大小写规范化，全部 config 字段完整存储）
  const first = await post(payload()); assert.equal(first.statusCode, 201, first.body); const firstJson = first.json();
  assert.equal(firstJson.ok, true); assert.equal(firstJson.duplicate, false); assert.equal(firstJson.reportCount, 1); assert.equal(firstJson.deviceCount, 1);
  assert.equal(firstJson.protocol, 'vless'); assert.equal(firstJson.nodeKey, 'reported.example.com:443'); assert.ok(Number.isInteger(firstJson.id));
  let rows = app.db.prepare('SELECT * FROM observed_node_configs').all(); assert.equal(rows.length, 1); const row = rows[0];
  assert.equal(row.id, firstJson.id); assert.equal(row.server, 'reported.example.com'); assert.equal(row.port, 443); assert.equal(row.protocol, 'vless');
  assert.equal(row.node_key, 'reported.example.com:443'); assert.equal(row.node_name, 'Reported VLESS'); assert.deepEqual(JSON.parse(row.config_json), baseConfig);
  assert.equal(row.share_link, 'vless://11111111-1111-4111-8111-111111111111@reported.example.com:443?type=tcp#Reported');
  assert.equal(row.last_device_id, 'used-node-device-0001'); assert.equal(row.first_device_id, 'used-node-device-0001'); assert.equal(row.report_count, 1);
  assert.match(row.credential_fingerprint, /^[0-9a-f]{64}$/); assert.ok(!row.credential_fingerprint.includes(baseConfig.uuid));
  assert.ok(row.first_seen_at && row.last_seen_at); assert.deepEqual(JSON.parse(row.device_ids_json), ['used-node-device-0001']);
  const firstSeenAt = row.first_seen_at; const firstFingerprint = row.credential_fingerprint;
  // 同设备重复上报：非凭据字段/名称更新，不新增行，不增加设备数；仅更新 last_seen_at/report_count
  const updatedConfig = { ...baseConfig, path: '/new-path', network: 'ws', nameExtra: 'all-fields-preserved' };
  const repeat = await post({ deviceId: 'used-node-device-0001', node: { name: 'Reported VLESS v2', protocol: 'vless', server: 'reported.example.com', port: 443, config: updatedConfig, shareLink: '' } });
  assert.equal(repeat.statusCode, 200, repeat.body); const repeatJson = repeat.json(); assert.equal(repeatJson.duplicate, true); assert.equal(repeatJson.id, firstJson.id); assert.equal(repeatJson.reportCount, 2); assert.equal(repeatJson.deviceCount, 1);
  rows = app.db.prepare('SELECT * FROM observed_node_configs').all(); assert.equal(rows.length, 1);
  assert.equal(rows[0].first_seen_at, firstSeenAt, 'first_seen_at 保持不变'); assert.ok(rows[0].last_seen_at >= firstSeenAt); assert.equal(rows[0].credential_fingerprint, firstFingerprint, '非凭据字段变化不改变凭据指纹');
  assert.equal(rows[0].node_name, 'Reported VLESS v2'); assert.deepEqual(JSON.parse(rows[0].config_json), updatedConfig); assert.equal(rows[0].share_link, row.share_link, '空 shareLink 不覆盖已有非空值');
  // 第二台设备同配置：仍一行，设备数2、report_count3、last_device_id 更新、first_device_id 保留
  const secondDevice = await post({ deviceId: 'used-node-device-0002', node: { ...payload().node, name: 'Reported VLESS from device2', config: { ...baseConfig, path: '/device2' } } });
  assert.equal(secondDevice.statusCode, 200, secondDevice.body); const secondJson = secondDevice.json(); assert.equal(secondJson.id, firstJson.id); assert.equal(secondJson.reportCount, 3); assert.equal(secondJson.deviceCount, 2);
  rows = app.db.prepare('SELECT * FROM observed_node_configs').all(); assert.equal(rows.length, 1); assert.equal(rows[0].last_device_id, 'used-node-device-0002'); assert.equal(rows[0].first_device_id, 'used-node-device-0001'); assert.deepEqual(JSON.parse(rows[0].device_ids_json), ['used-node-device-0001', 'used-node-device-0002']);
  // 同 server/port/protocol 但不同凭据（uuid）→ 不同候选行
  const otherCredential = await post({ deviceId: 'used-node-device-0001', node: { name: 'Reported VLESS Other UUID', protocol: 'vless', server: 'reported.example.com', port: 443, config: { ...baseConfig, uuid: '22222222-2222-4222-8222-222222222222' } } });
  assert.equal(otherCredential.statusCode, 201, otherCredential.body); assert.notEqual(otherCredential.json().id, firstJson.id);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM observed_node_configs').get().count, 2);
  // IPv6 地址（无方括号输入也可）规范化
  const v6 = await post({ deviceId: 'used-node-device-0001', node: { name: 'IPv6 Trojan', protocol: 'trojan', server: '2001:DB8::1', port: 8443, config: { password: 'secret-password', sni: 'v6.example.com' } } });
  assert.equal(v6.statusCode, 201, v6.body); assert.equal(v6.json().nodeKey, '[2001:db8::1]:8443');
  const v6row = app.db.prepare('SELECT * FROM observed_node_configs WHERE id = ?').get(v6.json().id); assert.equal(v6row.server, '2001:db8::1'); assert.equal(v6row.port, 8443); assert.equal(v6row.protocol, 'trojan');
  // 其它协议凭据校验通过：vmess(uuid)、hysteria2(password/auth)、shadowsocks(method+password)
  const vmess = await post({ deviceId: 'used-node-device-0001', node: { name: 'VMess node', protocol: 'vmess', server: 'vmess.example.com', port: 443, config: { uuid: '33333333-3333-4333-8333-333333333333', alterId: 0, network: 'ws', path: '/vm' } } });
  assert.equal(vmess.statusCode, 201, vmess.body);
  const hy2 = await post({ deviceId: 'used-node-device-0001', node: { name: 'HY2 node', protocol: 'hysteria2', server: 'hy2.example.com', port: 443, config: { auth: 'hy2-auth-password', obfs: 'salamander', obfsPassword: 'obfs-secret' } } });
  assert.equal(hy2.statusCode, 201, hy2.body);
  const ss = await post({ deviceId: 'used-node-device-0001', node: { name: 'SS node', protocol: 'shadowsocks', server: 'ss.example.com', port: 8388, config: { method: 'aes-256-gcm', password: 'ss-password' } } });
  assert.equal(ss.statusCode, 201, ss.body);
  const anytlsConfig = { password: 'anytls-password-123', sni: 'anytls.example.com', insecure: true, alpn: ['h2', 'http/1.1'], fingerprint: 'chrome', fp: 'chrome', tls: true, minIdleSession: 12 };
  const anytls = await post({ deviceId: 'used-node-device-0001', node: { name: 'AnyTLS node', protocol: 'anytls', server: 'anytls.example.com', port: 443, config: anytlsConfig, shareLink: 'anytls://anytls-password-123@anytls.example.com:443?sni=anytls.example.com#AnyTLS' } });
  assert.equal(anytls.statusCode, 201, anytls.body); assert.equal(anytls.json().protocol, 'anytls'); assert.equal(anytls.json().nodeKey, 'anytls.example.com:443');
  const anytlsRow = app.db.prepare('SELECT * FROM observed_node_configs WHERE id = ?').get(anytls.json().id); assert.deepEqual(JSON.parse(anytlsRow.config_json), anytlsConfig); assert.equal(anytlsRow.share_link, 'anytls://anytls-password-123@anytls.example.com:443?sni=anytls.example.com#AnyTLS');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM observed_node_configs').get().count, 7);
  // 隐私/上报开关：后台关闭 → 公开配置 false → 上报 202 ignored 不入库（含畸形 body）；恢复后重新接收
  const admin = await login(app); const auth = bearer(admin);
  const disabled = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { usedNodeReportEnabled: false } }); assert.equal(disabled.statusCode, 200, disabled.body);
  assert.equal(disabled.json().usedNodeReportEnabled, false); assert.equal(disabled.json().privacy.usedNodeReportEnabled, false);
  const pubOff = await app.inject({ method: 'GET', url: '/api/client-config' }); assert.equal(pubOff.json().usedNodeReportEnabled, false); assert.equal(pubOff.json().privacy.usedNodeReportEnabled, false);
  const beforeCount = app.db.prepare('SELECT COUNT(*) AS count FROM observed_node_configs').get().count;
  const ignored = await post({ deviceId: 'used-node-device-0009', node: { name: 'Blocked by privacy', protocol: 'trojan', server: 'blocked.example.com', port: 443, config: { password: 'secret' } } });
  assert.equal(ignored.statusCode, 202); assert.equal(ignored.json().ignored, true);
  const ignoredMalformed = await post({ deviceId: 'bad', node: null }); assert.equal(ignoredMalformed.statusCode, 202); assert.equal(ignoredMalformed.json().ignored, true);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM observed_node_configs').get().count, beforeCount);
  const enabled = await app.inject({ method: 'PUT', url: '/api/admin/client-config', headers: auth, payload: { usedNodeReportEnabled: true } }); assert.equal(enabled.statusCode, 200); assert.equal(enabled.json().usedNodeReportEnabled, true);
  const afterEnable = await post({ deviceId: 'used-node-device-0009', node: { name: 'Enabled again', protocol: 'trojan', server: 'blocked.example.com', port: 443, config: { password: 'secret' } } }); assert.equal(afterEnable.statusCode, 201, afterEnable.body);
});

test('used-node 上报字段校验：deviceId/必填/协议白名单/长度/各协议凭据，非法请求不落库', async (t) => {
  const { app } = await createTestContext(t);
  const post = (body) => app.inject({ method: 'POST', url: '/api/telemetry/used-node', payload: body });
  const badPayloads = [
    { deviceId: 'bad id', node: payload().node }, { deviceId: 'short', node: payload().node }, { deviceId: '', node: payload().node },
    { deviceId: 'used-node-device-0001' }, { deviceId: 'used-node-device-0001', node: [] }, { deviceId: 'used-node-device-0001', node: { ...payload().node, name: '' } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, name: 'x'.repeat(121) } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, protocol: 'http' } }, { deviceId: 'used-node-device-0001', node: { ...payload().node, protocol: 'socks5' } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, protocol: 'wireguard' } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, server: '' } }, { deviceId: 'used-node-device-0001', node: { ...payload().node, server: 'bad server' } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, server: 'a'.repeat(254) + ':443' } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, port: 0 } }, { deviceId: 'used-node-device-0001', node: { ...payload().node, port: 65536 } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, port: '443' } }, { deviceId: 'used-node-device-0001', node: { ...payload().node, port: 443.5 } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, config: null } }, { deviceId: 'used-node-device-0001', node: { ...payload().node, config: [] } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, config: { ...baseConfig, huge: 'x'.repeat(33000) } } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, config: { flow: 'xtls-rprx-vision' } } }, // vless 缺 uuid
    { deviceId: 'used-node-device-0001', node: { name: 'vmess', protocol: 'vmess', server: 'v.example.com', port: 443, config: { alterId: 0 } } },
    { deviceId: 'used-node-device-0001', node: { name: 'trojan', protocol: 'trojan', server: 't.example.com', port: 443, config: { sni: 't.example.com' } } },
    { deviceId: 'used-node-device-0001', node: { name: 'hy2', protocol: 'hysteria2', server: 'h.example.com', port: 443, config: { sni: 'h.example.com' } } },
    { deviceId: 'used-node-device-0001', node: { name: 'anytls', protocol: 'anytls', server: 'a.example.com', port: 443, config: { sni: 'a.example.com', insecure: true, alpn: ['h2'] } } },
    { deviceId: 'used-node-device-0001', node: { name: 'ss', protocol: 'shadowsocks', server: 's.example.com', port: 443, config: { password: 'pw' } } },
    { deviceId: 'used-node-device-0001', node: { name: 'ss', protocol: 'shadowsocks', server: 's.example.com', port: 443, config: { method: 'aes-256-gcm' } } },
    { deviceId: 'used-node-device-0001', node: { ...payload().node, shareLink: 123 } }, { deviceId: 'used-node-device-0001', node: { ...payload().node, shareLink: 'vless://' + 'x'.repeat(8200) } },
  ];
  for (const body of badPayloads) { const res = await post(body); assert.equal(res.statusCode, 400, `expected 400 for ${JSON.stringify(body).slice(0, 160)} => ${res.statusCode} ${res.body}`); }
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM observed_node_configs').get().count, 0, '非法请求不应产生任何行');
});

test('observed 候选合并完整配置：configAvailable/protocol/config/shareLink、心跳聚合合并、忽略/恢复、收录后 inLibrary 且不自动下发', async (t) => {
  const { app } = await createTestContext(t);
  const postUsed = (body) => app.inject({ method: 'POST', url: '/api/telemetry/used-node', payload: body });
  const admin = await login(app); const auth = bearer(admin);
  const configA = { ...baseConfig, path: '/reported', customField: 'keep-me' };
  const shareA = 'vless://11111111-1111-4111-8111-111111111111@reported-merge.example.com:443?type=tcp#ReportedMerge';
  const a1 = await postUsed({ deviceId: 'used-node-device-0101', node: { name: 'Reported Merge A', protocol: 'vless', server: 'reported-merge.example.com', port: 443, config: configA, shareLink: shareA } }); assert.equal(a1.statusCode, 201, a1.body);
  // B：仅完整配置上报（无心跳日记录）；C：仅有心跳记录无配置
  const configB = { password: 'trojan-password-123', sni: 'trojan-merge.example.com', type: 'tcp', security: 'tls' };
  const b1 = await postUsed({ deviceId: 'used-node-device-0102', node: { name: 'Reported Trojan B', protocol: 'trojan', server: 'trojan-merge.example.com', port: 8443, config: configB, shareLink: 'trojan://trojan-password-123@trojan-merge.example.com:8443#B' } }); assert.equal(b1.statusCode, 201, b1.body);
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  app.db.prepare(`INSERT INTO client_device_node_daily (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes) VALUES (?,?,?,?,?,?,?,?,?,?)`).run('heartbeat-device-0101', today, 'reported-merge.example.com:443', '心跳里的旧名称', 'android', '1.0.56', 1, 321, 1234, 5678);
  app.db.prepare(`INSERT INTO client_device_node_daily (device_id, day, node_key, node_name, platform, app_version, vpn_active, session_seconds, upload_bytes, download_bytes) VALUES (?,?,?,?,?,?,?,?,?,?)`).run('heartbeat-device-0103', today, 'heartbeat-only.example.com:443', '仅心跳节点 C', 'ios', '1.0.46', 1, 77, 10, 20);
  const res = await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth }); assert.equal(res.statusCode, 200, res.body); const data = res.json();
  const byKey = new Map(data.items.map((item) => [item.nodeKey, item]));
  const itemA = byKey.get('reported-merge.example.com:443'); assert.ok(itemA, 'A 应出现（配置+心跳合并）');
  assert.equal(itemA.configAvailable, true); assert.equal(itemA.protocol, 'vless'); assert.deepEqual(itemA.config, configA); assert.equal(itemA.shareLink, shareA);
  assert.equal(itemA.nodeName, 'Reported Merge A', '有完整配置时采用最新配置里的 nodeName'); assert.equal(itemA.configReportCount, 1); assert.equal(itemA.configDeviceCount, 1); assert.equal(itemA.configVariantCount, 1);
  assert.equal(itemA.deviceCount, 2, '心跳设备 + 配置上报设备合并去重计数'); assert.equal(itemA.usageCount, 1); assert.equal(itemA.daysUsed, 1); assert.equal(itemA.totalSessionSeconds, 321); assert.equal(itemA.totalUpload, 1234); assert.equal(itemA.totalDownload, 5678);
  assert.equal(itemA.firstUsedDay, today); assert.equal(itemA.lastUsedDay, today); assert.equal(itemA.ignored, false); assert.equal(itemA.inLibrary, false);
  const itemB = byKey.get('trojan-merge.example.com:8443'); assert.ok(itemB, 'B 仅配置上报也应出现在候选');
  assert.equal(itemB.configAvailable, true); assert.equal(itemB.protocol, 'trojan'); assert.deepEqual(itemB.config, configB); assert.equal(itemB.nodeName, 'Reported Trojan B'); assert.equal(itemB.shareLink, 'trojan://trojan-password-123@trojan-merge.example.com:8443#B');
  assert.equal(itemB.deviceCount, 1); assert.equal(itemB.usageCount, 0); assert.equal(itemB.daysUsed, 0); assert.equal(itemB.configReportCount, 1); assert.equal(itemB.configDeviceCount, 1); assert.equal(itemB.configFirstSeenAt !== null, true); assert.equal(itemB.configLastSeenAt !== null, true);
  const itemC = byKey.get('heartbeat-only.example.com:443'); assert.ok(itemC); assert.equal(itemC.configAvailable, false); assert.equal(itemC.protocol, null); assert.equal(itemC.config, null); assert.equal(itemC.shareLink, null); assert.equal(itemC.configReportCount, 0); assert.equal(itemC.configVariantCount, 0); assert.equal(itemC.nodeName, '仅心跳节点 C');
  // 同一 nodeKey 另一份不同凭据配置：configVariantCount=2，采用最近上报的一份（最新）
  const a2 = await postUsed({ deviceId: 'used-node-device-0102', node: { name: 'Reported Merge A Newer Credential', protocol: 'vless', server: 'reported-merge.example.com', port: 443, config: { ...configA, uuid: '44444444-4444-4444-8444-444444444444' }, shareLink: null } }); assert.equal(a2.statusCode, 201, a2.body);
  const data2 = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth })).json(); const itemA2 = data2.items.find((item) => item.nodeKey === 'reported-merge.example.com:443');
  assert.equal(itemA2.configVariantCount, 2); assert.equal(itemA2.config.uuid, '44444444-4444-4444-8444-444444444444'); assert.equal(itemA2.nodeName, 'Reported Merge A Newer Credential'); assert.equal(itemA2.configDeviceCount, 2, '两份配置上报设备并集：0101+0102'); assert.equal(itemA2.shareLink, null);
  // 忽略/恢复配置候选 B
  const ignored = await app.inject({ method: 'POST', url: '/api/nodes/observed/ignore', headers: auth, payload: { nodeKey: 'trojan-merge.example.com:8443' } }); assert.equal(ignored.statusCode, 200);
  const hidden = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth })).json(); assert.ok(!hidden.items.some((item) => item.nodeKey === 'trojan-merge.example.com:8443'));
  const shown = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30&includeIgnored=true', headers: auth })).json(); const bIgnored = shown.items.find((item) => item.nodeKey === 'trojan-merge.example.com:8443'); assert.equal(bIgnored.ignored, true); assert.equal(bIgnored.configAvailable, true); assert.deepEqual(bIgnored.config, configB);
  const restored = await app.inject({ method: 'POST', url: '/api/nodes/observed/restore', headers: auth, payload: { nodeKey: 'trojan-merge.example.com:8443' } }); assert.equal(restored.statusCode, 200);
  // 管理员用候选完整配置创建平台节点（模拟表单预填保存）：协议/server/port/全部 config/shareLink 均保留；默认停用不免费，不自动下发
  const created = await app.inject({ method: 'POST', url: '/api/nodes', headers: auth, payload: { name: itemB.nodeName, protocol: itemB.protocol, server: itemB.server, port: itemB.port, config: itemB.config, shareLink: itemB.shareLink, enabled: false, isFree: false } });
  assert.equal(created.statusCode, 201, created.body); const node = created.json().node;
  assert.equal(node.protocol, 'trojan'); assert.equal(node.server, 'trojan-merge.example.com'); assert.equal(node.port, 8443); assert.deepEqual(node.config, configB); assert.equal(node.enabled, false); assert.equal(node.isFree, false);
  assert.ok(node.shareLink.includes('trojan-merge.example.com:8443'));
  const afterCollect = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth })).json(); const bCollected = afterCollect.items.find((item) => item.nodeKey === 'trojan-merge.example.com:8443');
  assert.equal(bCollected.inLibrary, true); assert.equal(bCollected.libraryNodeId, node.id); assert.equal(bCollected.configAvailable, true);
  const free = await app.inject({ method: 'GET', url: '/api/free-nodes' }); const freeText = Buffer.from(free.body, 'base64').toString('utf8'); assert.ok(!freeText.includes('trojan-merge.example.com'), '停用且非免费的收录节点不应自动下发');
  const deleted = await app.inject({ method: 'DELETE', url: `/api/nodes/${node.id}`, headers: auth }); assert.equal(deleted.statusCode, 204);
  const afterDelete = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth })).json(); const bAfter = afterDelete.items.find((item) => item.nodeKey === 'trojan-merge.example.com:8443');
  assert.equal(bAfter.inLibrary, false); assert.equal(bAfter.configAvailable, true); assert.deepEqual(bAfter.config, configB);
  // AnyTLS：完整配置上报 → 候选 configAvailable/protocol/config/shareLink → 管理员直接用上报配置创建平台节点并生成 anytls:// 分享链接
  const configD = { password: 'anytls-secret-pw', sni: 'anytls-merge.example.com', insecure: true, alpn: ['h2', 'http/1.1'], fingerprint: 'chrome', tls: true };
  const shareD = 'anytls://anytls-secret-pw@anytls-merge.example.com:443?sni=anytls-merge.example.com&insecure=1#AnyTLS_Reported';
  const d1 = await postUsed({ deviceId: 'used-node-device-0104', node: { name: 'Reported AnyTLS D', protocol: 'anytls', server: 'anytls-merge.example.com', port: 443, config: configD, shareLink: shareD } }); assert.equal(d1.statusCode, 201, d1.body);
  const observedD = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth })).json().items.find((item) => item.nodeKey === 'anytls-merge.example.com:443');
  assert.ok(observedD); assert.equal(observedD.configAvailable, true); assert.equal(observedD.protocol, 'anytls'); assert.deepEqual(observedD.config, configD); assert.equal(observedD.shareLink, shareD); assert.equal(observedD.nodeName, 'Reported AnyTLS D'); assert.equal(observedD.inLibrary, false);
  const createdAnyTLS = await app.inject({ method: 'POST', url: '/api/nodes', headers: auth, payload: { name: observedD.nodeName, protocol: observedD.protocol, server: observedD.server, port: observedD.port, config: observedD.config, shareLink: null, enabled: false, isFree: false } });
  assert.equal(createdAnyTLS.statusCode, 201, createdAnyTLS.body); const anytlsNode = createdAnyTLS.json().node;
  assert.equal(anytlsNode.protocol, 'anytls'); assert.equal(anytlsNode.server, 'anytls-merge.example.com'); assert.equal(anytlsNode.port, 443); assert.deepEqual(anytlsNode.config, configD); assert.equal(anytlsNode.enabled, false); assert.equal(anytlsNode.isFree, false);
  assert.ok(anytlsNode.shareLink.startsWith('anytls://anytls-secret-pw@anytls-merge.example.com:443?'), anytlsNode.shareLink); assert.ok(anytlsNode.shareLink.includes('sni=anytls-merge.example.com')); assert.ok(anytlsNode.shareLink.includes('insecure=1')); assert.ok(anytlsNode.shareLink.includes('fp=chrome')); assert.ok(anytlsNode.shareLink.includes('alpn=h2%2Chttp%2F1.1')); assert.ok(decodeURIComponent(anytlsNode.shareLink.split('#')[1]) === 'Reported AnyTLS D');
  const freeAfterAnyTLS = await app.inject({ method: 'GET', url: '/api/free-nodes' }); assert.ok(!Buffer.from(freeAfterAnyTLS.body, 'base64').toString('utf8').includes('anytls-merge.example.com'));
  const afterD = (await app.inject({ method: 'GET', url: '/api/nodes/observed?days=30', headers: auth })).json().items.find((item) => item.nodeKey === 'anytls-merge.example.com:443'); assert.equal(afterD.inLibrary, true); assert.equal(afterD.libraryNodeId, anytlsNode.id);
});
