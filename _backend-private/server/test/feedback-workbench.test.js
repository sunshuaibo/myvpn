import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { bearer, createTestContext, login } from './helpers.js';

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
