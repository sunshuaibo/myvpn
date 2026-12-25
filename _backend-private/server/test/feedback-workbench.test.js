import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, randomBytes, generateKeyPairSync, publicEncrypt, privateDecrypt, createCipheriv, createDecipheriv, constants as cryptoConstants } from 'node:crypto';
import { bearer, createTestContext, login, register } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=', 'base64');

function imageMultipart(fields, { filename = 'shot.png', contentType = 'image/png', buffer = PNG } = {}) {
  const boundary = `----myvpnfb${Math.random().toString(16).slice(2)}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`));
  parts.push(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

async function firstTypeId(app) {
  const response = await app.inject({ method: 'GET', url: '/api/feedback/types' });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().items[0].id;
}

test('反馈会话列表返回附件统计；后台打开会话后未读归零', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const categoryId = await firstTypeId(app);
  const created = await app.inject({
    method: 'POST', url: '/api/feedback/threads',
    payload: { deviceId: 'device-feedback-0001', categoryId, description: 'US-Reality 连不上', platform: 'ios', appVersion: '1.0.38', deviceModel: 'iPhone18,4', nodeName: 'US-Reality', lastError: '握手超时' },
  });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().thread.id;

  let list = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: bearer(admin) });
  assert.equal(list.statusCode, 200, list.body);
  let item = list.json().items.find((row) => row.id === id);
  assert.equal(item.deviceModel, 'iPhone Air');
  assert.equal(item.unreadAdmin, 1);
  assert.equal(item.lastMessage, 'US-Reality 连不上');
  assert.equal(item.lastMessageType, '');
  assert.equal(item.imageCount, 0);
  assert.equal(item.attachmentCount, 0);
  assert.equal(item.status, 'open');

  const opened = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${id}`, headers: bearer(admin) });
  assert.equal(opened.statusCode, 200, opened.body);
  assert.equal(opened.json().thread.unreadAdmin, 0, '打开会话后返回的未读数应已是 0');
  assert.equal(opened.json().messages.length, 1);

  list = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: bearer(admin) });
  item = list.json().items.find((row) => row.id === id);
  assert.equal(item.unreadAdmin, 0);

  const replied = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${id}/messages`, headers: bearer(admin), payload: { body: '已收到，正在排查。' } });
  assert.equal(replied.statusCode, 201, replied.body);
  assert.equal(replied.json().message.sender, 'admin');
  list = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: bearer(admin) });
  item = list.json().items.find((row) => row.id === id);
  assert.equal(item.status, 'pending');
  assert.equal(item.lastMessageSender, 'admin');
  assert.equal(item.lastMessage, '已收到，正在排查。');
});

test('反馈图片保存带扩展名、按正确 MIME 返回，并兼容历史无点号文件名', async (t) => {
  const { app, directory } = await createTestContext(t);
  const admin = await login(app);
  const categoryId = await firstTypeId(app);
  const form = imageMultipart({ deviceId: 'device-feedback-0002', categoryId, description: '截图给你看', platform: 'ios', appVersion: '1.0.38', deviceModel: 'iPhone18,4' });
  const created = await app.inject({ method: 'POST', url: '/api/feedback/threads', headers: form.headers, payload: form.payload });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().thread.id;

  const detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${id}`, headers: bearer(admin) });
  assert.equal(detail.statusCode, 200, detail.body);
  const message = detail.json().messages[0];
  assert.equal(message.attachmentType, 'image');
  assert.equal(message.attachmentName, 'shot.png');
  assert.match(message.attachmentUrl, /^\/api\/feedback\/attachments\/[a-f0-9-]+\.png$/);

  const image = await app.inject({ method: 'GET', url: message.attachmentUrl });
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.deepEqual(image.rawPayload, PNG);

  const list = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: bearer(admin) });
  const item = list.json().items.find((row) => row.id === id);
  assert.equal(item.imageCount, 1);
  assert.equal(item.attachmentCount, 1);
  assert.equal(item.lastMessageType, 'image');

  // 旧版本把图片存成了「uuid + png」（没有点号）；历史附件必须仍然可以打开
  const stored = path.basename(message.attachmentUrl);
  const legacyName = `${randomUUID()}png`;
  await fs.copyFile(path.join(directory, 'feedback', stored), path.join(directory, 'feedback', legacyName));
  const legacy = await app.inject({ method: 'GET', url: `/api/feedback/attachments/${legacyName}` });
  assert.equal(legacy.statusCode, 200);
  assert.equal(legacy.headers['content-type'], 'image/png');
  assert.deepEqual(legacy.rawPayload, PNG);

  const bad = await app.inject({ method: 'GET', url: '/api/feedback/attachments/not-a-real-file.png' });
  assert.equal(bad.statusCode, 404);
});

// ===== 问题反馈端到端加密（E2EE）回归 =====

function makeAdminKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = publicKey.export({ format: 'jwk' });
  return { publicKey, privateKey, publicJwk, publicKeyText: JSON.stringify(publicJwk) };
}

function sealEnvelope(pair, aesKey) {
  const ciphertext = publicEncrypt({ key: pair.publicKey, padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
  return { ephemeralKey: 'rsa-oaep-256', nonce: randomBytes(12).toString('base64'), ciphertext: ciphertext.toString('base64') };
}

function openEnvelope(pair, envelope) {
  return privateDecrypt({ key: pair.privateKey, padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(envelope.ciphertext, 'base64'));
}

// 与 iOS CryptoKit / Android AES/GCM/NoPadding 一致：ciphertext || 16 字节 tag，12 字节 nonce，标准 Base64
function encryptAes(key, plaintext) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]).toString('base64'), nonce: nonce.toString('base64') };
}

function decryptAes(key, message) {
  const all = Buffer.from(message.ciphertext, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(message.nonce, 'base64'));
  decipher.setAuthTag(all.subarray(all.length - 16));
  return Buffer.concat([decipher.update(all.subarray(0, all.length - 16)), decipher.final()]).toString('utf8');
}

async function registerAdminKey(app, session, pair, label = '测试管理员密钥') {
  const response = await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', headers: bearer(session), payload: { label, publicKey: pair.publicKeyText } });
  assert.ok(response.statusCode === 200 || response.statusCode === 201, response.body);
  return response.json().id;
}

async function createE2eeThread(app, { deviceId, categoryId, aes, recipients, plaintext = '端到端加密首条消息' }) {
  const content = encryptAes(aes, plaintext);
  const response = await app.inject({
    method: 'POST', url: '/api/feedback/threads/e2ee',
    payload: {
      deviceId, categoryId, platform: 'ios', appVersion: '1.0.40', deviceModel: 'iPhone18,4', nodeName: 'US-Reality', contact: 'e2ee@example.com', ...content,
      envelopes: recipients.map(({ id, pair }) => ({ adminKeyId: id, ...sealEnvelope(pair, aes) })),
    },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().thread;
}

const expectStatus = (response, status, pattern) => {
  assert.equal(response.statusCode, status, response.body);
  if (pattern) assert.match(response.json().error.message, pattern);
};

test('管理员 E2EE 密钥：公钥 JWK 严格校验、幂等、吊销，以及多管理员只下发有效公钥', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);

  let publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  assert.equal(publicKeys.statusCode, 200, publicKeys.body);
  assert.deepEqual(publicKeys.json().items, []);
  expectStatus(await app.inject({ method: 'GET', url: '/api/admin/feedback/e2ee/keys' }), 401);
  expectStatus(await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', payload: { publicKey: 'x' } }), 401);

  const first = makeAdminKeyPair();
  const second = makeAdminKeyPair();
  const weak = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' });
  const privateJwk = first.privateKey.export({ format: 'jwk' });
  assert.ok(privateJwk.d, '测试夹具应包含私钥参数');
  const invalidKeys = [
    ['', /公钥不能为空/],
    ['not-a-jwk', /JWK/],
    [JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' }), /RSA JWK/],
    [JSON.stringify(privateJwk), /不能包含私钥参数/],
    [JSON.stringify(weak), /不能低于 2048 位/],
    [JSON.stringify({ ...second.publicJwk, alg: 'RSA-OAEP' }), /仅支持 RSA-OAEP-256/],
    [JSON.stringify({ ...second.publicJwk, key_ops: ['decrypt'] }), /encrypt/],
    [JSON.stringify({ ...second.publicJwk, e: 'Aw' }), /公钥指数无效/],
    [JSON.stringify({ ...second.publicJwk, e: 'AQABAA' }), /公钥指数无效/],
    [JSON.stringify({ ...second.publicJwk, n: 'AAAA' }), /格式无效|不能低于 2048 位/],
  ];
  for (const [publicKey, pattern] of invalidKeys) {
    const response = await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', headers: auth, payload: { publicKey } });
    expectStatus(response, 400, pattern);
  }
  publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  assert.deepEqual(publicKeys.json().items, [], '非法公钥不得入库');

  const createdFirst = await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', headers: auth, payload: { label: '客服电脑 A', publicKey: first.publicKeyText } });
  assert.equal(createdFirst.statusCode, 201, createdFirst.body);
  const firstId = createdFirst.json().id;
  assert.ok(Number.isInteger(firstId) && firstId > 0);
  // 同一管理员重复上传同一把公钥：幂等返回已有 id，不产生重复记录
  const duplicate = await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', headers: auth, payload: { label: '重复上传', publicKey: first.publicKeyText } });
  assert.equal(duplicate.statusCode, 200, duplicate.body);
  assert.equal(duplicate.json().existing, true);
  assert.equal(duplicate.json().id, firstId);
  const createdSecond = await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', headers: auth, payload: { label: '客服电脑 B', publicKey: second.publicKeyText } });
  assert.equal(createdSecond.statusCode, 201, createdSecond.body);
  const secondId = createdSecond.json().id;
  assert.notEqual(secondId, firstId);

  publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  let items = publicKeys.json().items;
  assert.deepEqual(items.map((item) => item.id), [firstId, secondId]);
  assert.equal(items[0].label, '客服电脑 A');
  const stored = JSON.parse(items[0].publicKey);
  assert.equal(stored.kty, 'RSA');
  assert.equal(stored.alg, 'RSA-OAEP-256');
  assert.equal(stored.n, first.publicJwk.n);
  assert.equal(stored.e, first.publicJwk.e);
  assert.equal(stored.d, undefined, '下发给客户端的只能是公钥');
  assert.deepEqual(stored.key_ops, ['encrypt']);
  assert.equal(JSON.stringify(items).includes('"d"'), false);
  // 下发的公钥可以直接用于 RSA-OAEP-256 加密，服务器保存的 canonical JWK 可被客户端解析
  const sealed = publicEncrypt({ key: (await import('node:crypto')).createPublicKey({ key: stored, format: 'jwk' }), padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, randomBytes(32));
  assert.equal(sealed.length, 256);

  let own = await app.inject({ method: 'GET', url: '/api/admin/feedback/e2ee/keys', headers: auth });
  assert.equal(own.statusCode, 200, own.body);
  assert.deepEqual(own.json().items.map((item) => [item.id, item.active]), [[secondId, true], [firstId, true]]);

  // 第二位管理员：只能看到/吊销自己的密钥
  await register(app, 'second-admin@example.com', 'Password123!');
  app.db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run('second-admin@example.com');
  const admin2 = await login(app, 'second-admin@example.com', 'Password123!');
  const third = makeAdminKeyPair();
  const thirdId = await registerAdminKey(app, admin2, third, '二号管理员的电脑');
  publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  assert.deepEqual(publicKeys.json().items.map((item) => item.id), [firstId, secondId, thirdId]);
  own = await app.inject({ method: 'GET', url: '/api/admin/feedback/e2ee/keys', headers: bearer(admin2) });
  assert.deepEqual(own.json().items.map((item) => item.id), [thirdId]);
  expectStatus(await app.inject({ method: 'DELETE', url: `/api/admin/feedback/e2ee/keys/${firstId}`, headers: bearer(admin2) }), 400, /密钥不存在/);
  expectStatus(await app.inject({ method: 'DELETE', url: '/api/admin/feedback/e2ee/keys/abc', headers: auth }), 400, /密钥 ID 无效/);
  expectStatus(await app.inject({ method: 'DELETE', url: '/api/admin/feedback/e2ee/keys/99999', headers: auth }), 400, /密钥不存在/);

  // 停用二号管理员账号后，其公钥不再下发给客户端（不能给收不到私钥的人加密）；恢复后重新出现
  app.db.prepare("UPDATE users SET status = 'disabled' WHERE email = ?").run('second-admin@example.com');
  publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  assert.deepEqual(publicKeys.json().items.map((item) => item.id), [firstId, secondId]);
  app.db.prepare("UPDATE users SET status = 'active' WHERE email = ?").run('second-admin@example.com');
  publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  assert.deepEqual(publicKeys.json().items.map((item) => item.id), [firstId, secondId, thirdId]);

  // 吊销第一把：幂等，公开接口立即不再下发，管理端列表保留历史记录且 active=false
  const revoked = await app.inject({ method: 'DELETE', url: `/api/admin/feedback/e2ee/keys/${firstId}`, headers: auth });
  assert.equal(revoked.statusCode, 200, revoked.body);
  assert.equal(revoked.json().ok, true);
  assert.ok(revoked.json().revokedAt);
  const revokedAgain = await app.inject({ method: 'DELETE', url: `/api/admin/feedback/e2ee/keys/${firstId}`, headers: auth });
  assert.equal(revokedAgain.statusCode, 200, revokedAgain.body);
  assert.equal(revokedAgain.json().revokedAt, revoked.json().revokedAt);
  publicKeys = await app.inject({ method: 'GET', url: '/api/feedback/e2ee/keys' });
  assert.deepEqual(publicKeys.json().items.map((item) => item.id), [secondId, thirdId]);
  assert.equal(publicKeys.json().items.some((item) => JSON.parse(item.publicKey).n === first.publicJwk.n), false);
  own = await app.inject({ method: 'GET', url: '/api/admin/feedback/e2ee/keys', headers: auth });
  const retired = own.json().items.find((item) => item.id === firstId);
  assert.equal(retired.active, false);
  assert.equal(retired.revokedAt, revoked.json().revokedAt);
  assert.equal(own.json().items.find((item) => item.id === secondId).active, true);
  // 吊销后同一个公钥可以重新登记为新的密钥记录（新 id）
  const reRegistered = await app.inject({ method: 'POST', url: '/api/admin/feedback/e2ee/keys', headers: auth, payload: { label: '重新登记', publicKey: first.publicKeyText } });
  assert.equal(reRegistered.statusCode, 201, reRegistered.body);
  assert.notEqual(reRegistered.json().id, firstId);
});

test('POST /api/feedback/threads/e2ee：信封与密文严格校验，合法创建只落密文且所有启用公钥都有信封', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const categoryId = await firstTypeId(app);
  const first = makeAdminKeyPair();
  const firstId = await registerAdminKey(app, admin, first);
  const aes = randomBytes(32);
  const deviceId = 'device-e2ee-0001';
  const message = encryptAes(aes, '端到端加密首条消息：连不上节点');
  const envelope = { adminKeyId: firstId, ...sealEnvelope(first, aes) };
  const valid = { deviceId, categoryId, platform: 'ios', appVersion: '1.0.40', deviceModel: 'iPhone18,4', nodeName: 'US-Reality', lastError: '握手超时', contact: 'e2ee@example.com', ...message, envelopes: [envelope] };
  const reject = async (patch, pattern) => {
    const response = await app.inject({ method: 'POST', url: '/api/feedback/threads/e2ee', payload: { ...valid, ...patch } });
    expectStatus(response, 400, pattern);
  };
  await reject({ envelopes: undefined }, /必须提供管理员密钥信封/);
  await reject({ envelopes: [] }, /必须提供管理员密钥信封/);
  await reject({ envelopes: Array.from({ length: 101 }, () => envelope) }, /必须提供管理员密钥信封/);
  await reject({ envelopes: [{ adminKeyId: 99999, ...sealEnvelope(first, aes) }] }, /管理员密钥不可用/);
  await reject({ envelopes: [envelope, { ...envelope, ciphertext: sealEnvelope(first, aes).ciphertext }] }, /信封重复/);
  await reject({ envelopes: [{ ...envelope, ephemeralKey: 'rsa-oaep' }] }, /信封算法无效/);
  await reject({ envelopes: [{ ...envelope, ephemeralKey: 'rsa-pkcs1' }] }, /信封算法无效/);
  await reject({ envelopes: [{ ...envelope, nonce: randomBytes(11).toString('base64') }] }, /信封 nonce 必须为 12 字节/);
  await reject({ envelopes: [{ ...envelope, nonce: 'not base64!!' }] }, /信封 nonce必须是标准 Base64|信封 nonce必须/);
  await reject({ envelopes: [{ ...envelope, ciphertext: randomBytes(255).toString('base64') }] }, /密文长度与管理员公钥不匹配/);
  await reject({ envelopes: [{ ...envelope, ciphertext: randomBytes(384).toString('base64') }] }, /密文长度与管理员公钥不匹配/);
  await reject({ envelopes: [{ ...envelope, ciphertext: '' }] }, /信封密文必须/);
  await reject({ envelopes: [{ ...envelope, adminKeyId: 'abc' }] }, /adminKeyId 无效/);
  await reject({ envelopes: [{ ...envelope, adminKeyId: true }] }, /adminKeyId 无效/);
  await reject({ envelopes: [{ ...envelope, adminKeyId: 1.5 }] }, /adminKeyId 无效/);
  await reject({ ciphertext: 'not base64!!' }, /必须是标准 Base64/);
  await reject({ ciphertext: undefined }, /缺少密文或 nonce/);
  await reject({ nonce: 'ab-cdefghijklmn' }, /必须是标准 Base64/);
  await reject({ nonce: randomBytes(8).toString('base64') }, /nonce 必须为 12 字节/);
  await reject({ ciphertext: randomBytes(16).toString('base64') }, /密文长度无效/);
  await reject({ ciphertext: randomBytes(13000).toString('base64') }, /密文过长|格式无效/);
  await reject({ deviceId: 'bad id' }, /deviceId 无效/);
  await reject({ categoryId: 99999 }, /请选择问题类型/);

  // 所有失败请求都不得留下半截线程/消息/信封
  let mine = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${deviceId}` });
  assert.equal(mine.statusCode, 200, mine.body);
  assert.equal(mine.json().items.length, 0);
  const counts = app.db.prepare('SELECT (SELECT COUNT(*) FROM feedback_threads) AS threads, (SELECT COUNT(*) FROM feedback_messages) AS messages, (SELECT COUNT(*) FROM feedback_e2ee_envelopes) AS envelopes').get();
  assert.deepEqual({ ...counts }, { threads: 0, messages: 0, envelopes: 0 });

  const created = await app.inject({ method: 'POST', url: '/api/feedback/threads/e2ee', payload: valid });
  assert.equal(created.statusCode, 201, created.body);
  const thread = created.json().thread;
  assert.equal(thread.encryptionMode, 'e2ee');
  assert.equal(thread.description, '');
  assert.equal(thread.lastMessage, '');
  assert.equal(thread.lastMessageSender, 'user');
  assert.equal(thread.nodeName, 'US-Reality');
  assert.ok(thread.lastMessageAt, '列表需要 lastMessageAt 才能把 e2ee 会话显示为 [加密消息]');

  const detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${thread.id}`, headers: bearer(admin) });
  assert.equal(detail.statusCode, 200, detail.body);
  const data = detail.json();
  assert.equal(data.thread.encryptionMode, 'e2ee');
  assert.equal(data.messages.length, 1);
  const stored = data.messages[0];
  assert.equal(stored.sender, 'user');
  assert.equal(stored.body, '');
  assert.equal(stored.encryptionMode, 'e2ee');
  assert.equal(stored.ciphertext, message.ciphertext);
  assert.equal(stored.nonce, message.nonce);
  assert.equal(data.envelopes.length, 1);
  assert.equal(data.envelopes[0].adminKeyId, firstId);
  assert.equal(data.envelopes[0].ephemeralKey, 'rsa-oaep-256');
  const unwrapped = openEnvelope(first, data.envelopes[0]);
  assert.deepEqual(unwrapped, aes);
  assert.equal(decryptAes(unwrapped, stored), '端到端加密首条消息：连不上节点');

  const rawRow = app.db.prepare('SELECT body, description FROM feedback_messages m JOIN feedback_threads t ON t.id = m.thread_id WHERE m.id = ?').get(stored.id);
  assert.equal(rawRow.body, '');
  assert.equal(rawRow.description, '');
  mine = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${deviceId}` });
  assert.equal(mine.json().items[0].encryptionMode, 'e2ee');
  assert.equal(mine.json().items[0].lastMessage, '');
  assert.equal(JSON.stringify(mine.json()).includes('连不上节点'), false, '会话列表不得泄露明文');
  assert.equal(JSON.stringify(created.json()).includes('连不上节点'), false, '创建响应不得泄露明文');

  // 第二位管理员登记公钥后：缺少任一启用密钥的信封都要拒绝；补齐后两个信封都能解开线程密钥
  const second = makeAdminKeyPair();
  const secondId = await registerAdminKey(app, admin, second);
  const onlyFirst = await app.inject({ method: 'POST', url: '/api/feedback/threads/e2ee', payload: { ...valid, deviceId: 'device-e2ee-0002', envelopes: [{ adminKeyId: firstId, ...sealEnvelope(first, aes) }] } });
  expectStatus(onlyFirst, 400, /缺少 1 把启用密钥的信封/);
  mine = await app.inject({ method: 'GET', url: '/api/feedback/threads?deviceId=device-e2ee-0002' });
  assert.equal(mine.json().items.length, 0);
  const both = [
    { adminKeyId: firstId, ...sealEnvelope(first, aes) },
    { adminKeyId: secondId, ...sealEnvelope(second, aes) },
  ];
  const createdBoth = await app.inject({ method: 'POST', url: '/api/feedback/threads/e2ee', payload: { ...valid, deviceId: 'device-e2ee-0002', envelopes: both } });
  assert.equal(createdBoth.statusCode, 201, createdBoth.body);
  const detailBoth = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${createdBoth.json().thread.id}`, headers: bearer(admin) });
  assert.deepEqual(detailBoth.json().envelopes.map((item) => item.adminKeyId), [firstId, secondId]);
  assert.deepEqual(openEnvelope(first, detailBoth.json().envelopes[0]), aes);
  assert.deepEqual(openEnvelope(second, detailBoth.json().envelopes[1]), aes);
});

test('E2EE 消息收发：用户与管理员都只落密文，密文可互解，明文注入被拒绝', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const categoryId = await firstTypeId(app);
  const pair = makeAdminKeyPair();
  const keyId = await registerAdminKey(app, admin, pair);
  const aes = randomBytes(32);
  const deviceId = 'device-e2ee-chat-0001';
  const thread = await createE2eeThread(app, { deviceId, categoryId, aes, recipients: [{ id: keyId, pair }], plaintext: '第一条加密反馈' });
  const firstDetail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${thread.id}`, headers: bearer(admin) });
  const threadKey = openEnvelope(pair, firstDetail.json().envelopes[0]);

  // 用户第二条加密消息
  const userMsg = encryptAes(aes, '第二条加密消息：切换 Wi-Fi 仍然超时');
  let response = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId, ...userMsg } });
  assert.equal(response.statusCode, 201, response.body);
  let stored = response.json().message;
  assert.equal(stored.sender, 'user');
  assert.equal(stored.encryptionMode, 'e2ee');
  assert.equal(stored.body, '');
  assert.equal(stored.ciphertext, userMsg.ciphertext);
  assert.equal(stored.nonce, userMsg.nonce);

  // 用户侧非法密文 / 明文混入 / 加密会话附件
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId, ciphertext: userMsg.ciphertext, nonce: randomBytes(8).toString('base64') } }), 400, /nonce 必须为 12 字节/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId, ciphertext: 'abc', nonce: userMsg.nonce } }), 400, /Base64|密文/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId, body: '明文混入' } }), 400, /不接受明文消息|缺少密文/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId, body: '明文混入', ...userMsg } }), 400, /不接受明文消息/);
  const withFile = imageMultipart({ deviceId, ciphertext: userMsg.ciphertext, nonce: userMsg.nonce });
  // v2：E2EE 附件改为加密直传（attachmentKey + attachmentNonce），旧的 multipart 明文上传仍被拒绝
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, headers: withFile.headers, payload: withFile.payload }), 400, /端到端加密模式下请使用加密附件直传/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/messages`, payload: { deviceId: 'someone-else-0001', ...userMsg } }), 400, /反馈会话不存在/);

  // 管理员加密回复：明文 body / 坏密文一律拒绝
  const replyText = '管理员加密回复：已定位到节点问题，请更新订阅后重试';
  const adminMsg = encryptAes(threadKey, replyText);
  const adminUrl = `/api/admin/feedback/threads/${thread.id}/messages`;
  expectStatus(await app.inject({ method: 'POST', url: adminUrl, headers: bearer(admin), payload: { body: replyText } }), 400, /不接受明文回复|缺少密文/);
  expectStatus(await app.inject({ method: 'POST', url: adminUrl, headers: bearer(admin), payload: { body: replyText, ...adminMsg } }), 400, /不接受明文回复/);
  expectStatus(await app.inject({ method: 'POST', url: adminUrl, headers: bearer(admin), payload: { ciphertext: adminMsg.ciphertext, nonce: randomBytes(8).toString('base64') } }), 400, /nonce 必须为 12 字节/);
  expectStatus(await app.inject({ method: 'POST', url: adminUrl, headers: bearer(admin), payload: { ciphertext: adminMsg.ciphertext + '!', nonce: adminMsg.nonce } }), 400, /Base64/);
  expectStatus(await app.inject({ method: 'POST', url: adminUrl, payload: adminMsg }), 401);
  response = await app.inject({ method: 'POST', url: adminUrl, headers: bearer(admin), payload: adminMsg });
  assert.equal(response.statusCode, 201, response.body);
  const replyStored = response.json().message;
  assert.equal(replyStored.sender, 'admin');
  assert.equal(replyStored.body, '');
  assert.equal(replyStored.encryptionMode, 'e2ee');
  assert.equal(replyStored.ciphertext, adminMsg.ciphertext);
  assert.equal(replyStored.userReadAt, null);

  // 用户端拉取后可用自己的线程密钥解开管理员回复
  const userView = await app.inject({ method: 'GET', url: `/api/feedback/threads/${thread.id}?deviceId=${deviceId}` });
  assert.equal(userView.statusCode, 200, userView.body);
  const userMessages = userView.json().messages;
  assert.equal(userMessages.length, 3);
  assert.deepEqual(userMessages.map((item) => item.sender), ['user', 'user', 'admin']);
  assert.ok(userMessages.every((item) => item.encryptionMode === 'e2ee' && item.body === '' && item.ciphertext && item.nonce));
  const adminReply = userMessages.find((item) => item.sender === 'admin');
  assert.equal(decryptAes(threadKey, adminReply), replyText, '管理员用线程密钥加密的回复，用户侧应能解开');
  assert.equal(decryptAes(threadKey, userMessages[1]), '第二条加密消息：切换 Wi-Fi 仍然超时');
  assert.equal(userView.json().thread.encryptionMode, 'e2ee');

  // 管理端详情 / 列表都不返回明文，只返回密文；预览为 [加密消息] 的前置条件成立
  const adminView = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${thread.id}`, headers: bearer(admin) });
  assert.equal(adminView.statusCode, 200, adminView.body);
  assert.equal(adminView.json().messages.length, 3);
  assert.ok(adminView.json().messages.every((item) => item.body === '' && item.encryptionMode === 'e2ee'));
  assert.equal(decryptAes(threadKey, adminView.json().messages[2]), replyText);
  const list = await app.inject({ method: 'GET', url: '/api/admin/feedback/threads', headers: bearer(admin) });
  const item = list.json().items.find((row) => row.id === thread.id);
  assert.equal(item.encryptionMode, 'e2ee');
  assert.equal(item.lastMessage, '');
  assert.equal(item.lastMessageSender, 'admin');
  assert.ok(item.lastMessageAt);
  assert.equal(JSON.stringify(list.json()).includes('管理员加密回复'), false);
  assert.equal(JSON.stringify(adminView.json()).includes('管理员加密回复'), false);

  // 数据库里所有消息 body 均为空串，整张表不含任何明文片段
  const rows = app.db.prepare('SELECT sender, body, ciphertext, nonce, encryption_mode FROM feedback_messages WHERE thread_id = ? ORDER BY id').all(thread.id);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => row.body === '' && row.encryption_mode === 'e2ee' && row.ciphertext && row.nonce));
  const dump = JSON.stringify(app.db.prepare('SELECT body, description, last_error, node_name FROM feedback_messages m JOIN feedback_threads t ON t.id = m.thread_id').all());
  for (const secret of ['第一条加密反馈', '第二条加密消息', '管理员加密回复']) assert.equal(dump.includes(secret), false);
});

test('明文会话不得被误标 e2ee：升级被拒绝，明文/密文不得跨模式混发，历史保持明文', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  const categoryId = await firstTypeId(app);
  const pair = makeAdminKeyPair();
  const keyId = await registerAdminKey(app, admin, pair);
  const aes = randomBytes(32);
  const deviceId = 'device-plain-0001';

  // 带密文字段走明文创建接口：必须报错，而不是静默把 description 存成明文
  const wrongRoute = await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId: 'device-plain-0002', categoryId, description: '客户端以为加密了', ...encryptAes(aes, '客户端以为加密了'), envelopes: [{ adminKeyId: keyId, ...sealEnvelope(pair, aes) }] } });
  expectStatus(wrongRoute, 400, /仅创建明文反馈/);
  let list = await app.inject({ method: 'GET', url: '/api/feedback/threads?deviceId=device-plain-0002' });
  assert.equal(list.json().items.length, 0);

  const created = await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId, categoryId, description: '普通明文反馈', platform: 'android', appVersion: '1.0.40' } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().thread.id;
  assert.equal(created.json().thread.encryptionMode, 'server');
  assert.equal(created.json().thread.lastMessage, '普通明文反馈');

  // 明文会话里发送带密文的用户消息 / 管理员回复：拒绝且不产生记录
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${id}/messages`, payload: { deviceId, ...encryptAes(aes, '用户密文') } }), 400, /未启用端到端加密/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${id}/messages`, headers: auth, payload: encryptAes(aes, '管理员密文') }), 400, /未启用端到端加密/);
  let detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${id}`, headers: auth });
  assert.equal(detail.json().messages.length, 1);

  // 明文收发照常工作，消息仍标记为 server
  let response = await app.inject({ method: 'POST', url: `/api/feedback/threads/${id}/messages`, payload: { deviceId, body: '第二条明文' } });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().message.encryptionMode, 'server');
  assert.equal(response.json().message.ciphertext, '');
  response = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${id}/messages`, headers: auth, payload: { body: '管理员明文回复' } });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().message.encryptionMode, 'server');
  assert.equal(response.json().message.body, '管理员明文回复');

  // 即使带着合法信封请求升级，也必须拒绝：明文历史无法追溯加密，encryption_mode / 信封 / 消息均不得变化
  const upgrade = await app.inject({ method: 'POST', url: `/api/feedback/threads/${id}/e2ee`, payload: { deviceId, envelopes: [{ adminKeyId: keyId, ...sealEnvelope(pair, aes) }] } });
  expectStatus(upgrade, 400, /明文会话不能升级为端到端加密/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/feedback/threads/${id}/e2ee`, payload: { deviceId: 'some-other-device-01', envelopes: [{ adminKeyId: keyId, ...sealEnvelope(pair, aes) }] } }), 400, /反馈会话不存在/);

  list = await app.inject({ method: 'GET', url: `/api/feedback/threads?deviceId=${deviceId}` });
  assert.equal(list.json().items[0].encryptionMode, 'server');
  assert.equal(list.json().items[0].lastMessage, '管理员明文回复');
  detail = await app.inject({ method: 'GET', url: `/api/admin/feedback/threads/${id}`, headers: auth });
  assert.equal(detail.json().thread.encryptionMode, 'server');
  assert.deepEqual(detail.json().envelopes, []);
  assert.equal(detail.json().messages.length, 3);
  assert.deepEqual(detail.json().messages.map((item) => item.encryptionMode), ['server', 'server', 'server']);
  assert.deepEqual(detail.json().messages.map((item) => item.body), ['普通明文反馈', '第二条明文', '管理员明文回复']);
  const info = await app.inject({ method: 'GET', url: `/api/feedback/threads/${id}/e2ee?deviceId=${deviceId}` });
  assert.equal(info.statusCode, 200, info.body);
  assert.equal(info.json().encryptionMode, 'server');
  assert.deepEqual(info.json().envelopes, []);
  const threadRow = app.db.prepare('SELECT encryption_mode FROM feedback_threads WHERE id = ?').get(id);
  assert.equal(threadRow.encryption_mode, 'server');
  const envelopeCount = app.db.prepare('SELECT COUNT(*) AS count FROM feedback_e2ee_envelopes WHERE thread_id = ?').get(id).count;
  assert.equal(Number(envelopeCount), 0);
  // 管理员回复接口也不能把明文会话的消息翻成加密模式
  const msgModes = app.db.prepare('SELECT DISTINCT encryption_mode FROM feedback_messages WHERE thread_id = ?').all(id);
  assert.deepEqual(msgModes.map((row) => row.encryption_mode), ['server']);
});

test('多管理员密钥轮换：已加密会话可为新公钥补发信封、已有信封不可覆盖、明文会话拒绝补发', async (t) => {
  const { app } = await createTestContext(t);
  const admin = await login(app);
  const auth = bearer(admin);
  const categoryId = await firstTypeId(app);
  const first = makeAdminKeyPair();
  const second = makeAdminKeyPair();
  const third = makeAdminKeyPair();
  const firstId = await registerAdminKey(app, admin, first, '第一把');
  const aes = randomBytes(32);
  const deviceId = 'device-e2ee-rotate-0001';
  const thread = await createE2eeThread(app, { deviceId, categoryId, aes, recipients: [{ id: firstId, pair: first }] });
  const detailUrl = `/api/admin/feedback/threads/${thread.id}`;
  let detail = await app.inject({ method: 'GET', url: detailUrl, headers: auth });
  const originalCiphertext = detail.json().envelopes[0].ciphertext;
  assert.equal(detail.json().envelopes.length, 1);

  // 管理员登记了第二把公钥（轮换）；设备端在已加密会话上为它补发信封 → added=1，重复提交无副作用
  const secondId = await registerAdminKey(app, admin, second, '第二把');
  const deviceBackfill = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/e2ee`, payload: { deviceId, envelopes: [{ adminKeyId: secondId, ...sealEnvelope(second, aes) }] } });
  assert.equal(deviceBackfill.statusCode, 200, deviceBackfill.body);
  assert.equal(deviceBackfill.json().encryptionMode, 'e2ee');
  assert.equal(deviceBackfill.json().added, 1);
  const repeated = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/e2ee`, payload: { deviceId, envelopes: [{ adminKeyId: secondId, ...sealEnvelope(second, aes) }] } });
  assert.equal(repeated.statusCode, 200, repeated.body);
  assert.equal(repeated.json().added, 0);

  // 第三把公钥：由已持有线程密钥的管理员后台补发（只提交缺失的那一把即可）
  const thirdId = await registerAdminKey(app, admin, third, '第三把');
  const adminBackfill = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/e2ee/envelopes`, headers: auth, payload: { envelopes: [{ adminKeyId: thirdId, ...sealEnvelope(third, aes) }] } });
  assert.equal(adminBackfill.statusCode, 200, adminBackfill.body);
  assert.equal(adminBackfill.json().added, 1);
  detail = await app.inject({ method: 'GET', url: detailUrl, headers: auth });
  assert.deepEqual(detail.json().envelopes.map((item) => item.adminKeyId), [firstId, secondId, thirdId]);
  assert.deepEqual(openEnvelope(first, detail.json().envelopes[0]), aes);
  assert.deepEqual(openEnvelope(second, detail.json().envelopes[1]), aes);
  assert.deepEqual(openEnvelope(third, detail.json().envelopes[2]), aes);

  // 已有信封不可被覆盖：用长度合法但内容错误的密文尝试覆盖第一把 → added=0，原信封保持不变
  const forged = { adminKeyId: firstId, ephemeralKey: 'rsa-oaep-256', nonce: randomBytes(12).toString('base64'), ciphertext: randomBytes(256).toString('base64') };
  const overwrite = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/e2ee/envelopes`, headers: auth, payload: { envelopes: [forged] } });
  assert.equal(overwrite.statusCode, 200, overwrite.body);
  assert.equal(overwrite.json().added, 0);
  const deviceOverwrite = await app.inject({ method: 'POST', url: `/api/feedback/threads/${thread.id}/e2ee`, payload: { deviceId, envelopes: [{ ...forged, adminKeyId: secondId }] } });
  assert.equal(deviceOverwrite.statusCode, 200, deviceOverwrite.body);
  assert.equal(deviceOverwrite.json().added, 0);
  detail = await app.inject({ method: 'GET', url: detailUrl, headers: auth });
  assert.equal(detail.json().envelopes.find((item) => item.adminKeyId === firstId).ciphertext, originalCiphertext);
  assert.deepEqual(openEnvelope(first, detail.json().envelopes[0]), aes);
  assert.deepEqual(openEnvelope(second, detail.json().envelopes[1]), aes);

  // 非法信封 / 未授权 / 普通用户 / 明文会话 / 不存在的会话
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/e2ee/envelopes`, headers: auth, payload: { envelopes: [] } }), 400, /必须提供管理员密钥信封/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/e2ee/envelopes`, headers: auth, payload: { envelopes: [{ adminKeyId: 99999, ...sealEnvelope(first, aes) }] } }), 400, /管理员密钥不可用/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/e2ee/envelopes`, payload: { envelopes: [{ adminKeyId: thirdId, ...sealEnvelope(third, aes) }] } }), 401);
  await register(app, 'plain-user@example.com', 'Password123!');
  const plainUser = await login(app, 'plain-user@example.com', 'Password123!');
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/e2ee/envelopes`, headers: bearer(plainUser), payload: { envelopes: [{ adminKeyId: thirdId, ...sealEnvelope(third, aes) }] } }), 403);
  expectStatus(await app.inject({ method: 'POST', url: '/api/admin/feedback/threads/99999/e2ee/envelopes', headers: auth, payload: { envelopes: [{ adminKeyId: thirdId, ...sealEnvelope(third, aes) }] } }), 400, /反馈会话不存在/);

  const plain = await app.inject({ method: 'POST', url: '/api/feedback/threads', payload: { deviceId: 'device-plain-rotate-01', categoryId, description: '明文会话' } });
  const plainId = plain.json().thread.id;
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${plainId}/e2ee/envelopes`, headers: auth, payload: { envelopes: [{ adminKeyId: thirdId, ...sealEnvelope(third, aes) }] } }), 400, /尚未启用端到端加密/);
  expectStatus(await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${plainId}/e2ee/envelopes`, headers: auth, payload: { envelopes: [{ adminKeyId: thirdId, ciphertext: randomBytes(10).toString('base64'), nonce: randomBytes(12).toString('base64'), ephemeralKey: 'rsa-oaep-256' }] } }), 400, /尚未启用端到端加密/);
  const plainRow = app.db.prepare('SELECT encryption_mode FROM feedback_threads WHERE id = ?').get(plainId);
  assert.equal(plainRow.encryption_mode, 'server');

  // 补发信封后管理员加密回复仍使用同一线程密钥，可被任一把私钥解出的线程密钥验证
  const reply = encryptAes(aes, '轮换后的管理员回复');
  const sent = await app.inject({ method: 'POST', url: `/api/admin/feedback/threads/${thread.id}/messages`, headers: auth, payload: reply });
  assert.equal(sent.statusCode, 201, sent.body);
  assert.equal(decryptAes(openEnvelope(third, detail.json().envelopes[2]), sent.json().message), '轮换后的管理员回复');
});
