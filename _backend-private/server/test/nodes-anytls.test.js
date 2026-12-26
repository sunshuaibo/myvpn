import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { migrateDatabase } from '../src/db/migrate.js';
import { generateShareLink } from '../src/lib/subscription.js';

test('迁移 042：nodes 重建增加 AnyTLS（及 vmess）时完整保留既有节点、订阅关系、外键与索引', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myvpn-anytls-migration-'));
  const db = new DatabaseSync(path.join(directory, 'db.sqlite'));
  t.after(async () => { try { db.close(); } catch {} try { await fs.rm(directory, { recursive: true, force: true }); } catch {} });
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`);
  const migrationsDir = fileURLToPath(new URL('../src/db/migrations/', import.meta.url));
  const files = (await fs.readdir(migrationsDir)).filter((name) => name.endsWith('.sql') && name < '042_').sort();
  for (const file of files) {
    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    db.exec('BEGIN IMMEDIATE'); try { db.exec(sql); db.prepare('INSERT INTO schema_migrations (id) VALUES (?)').run(file); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  db.prepare(`INSERT INTO users (email, password_hash) VALUES ('migration@example.com', 'hash')`).run();
  const userId = Number(db.prepare("SELECT id FROM users WHERE email = 'migration@example.com'").get().id);
  db.prepare(`INSERT INTO subscriptions (user_id, name, token_hash, token_prefix) VALUES (?, '迁移订阅', 'hash-1', 'pre')`).run(userId);
  const subscriptionId = Number(db.prepare('SELECT id FROM subscriptions LIMIT 1').get().id);
  db.prepare(`INSERT INTO nodes (name, protocol, server, port, config_json, share_link, enabled, sort_order, remarks, is_free, assigned_device_id) VALUES ('既有 USA', 'vless', '186.244.214.24', 443, '{"uuid":"123e4567-e89b-12d3-a456-426614174000"}', NULL, 1, 7, '旧节点保留', 1, 'android-assigned')`).run();
  const oldNode = db.prepare("SELECT * FROM nodes WHERE name = '既有 USA'").get();
  db.prepare('INSERT INTO subscription_nodes (subscription_id, node_id, position) VALUES (?, ?, 3)').run(subscriptionId, oldNode.id);

  migrateDatabase(db); // 仅待执行 042 及以后
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '042_nodes_anytls.sql'").get());
  const migrated = db.prepare('SELECT * FROM nodes WHERE id = ?').get(oldNode.id);
  for (const key of Object.keys(oldNode)) assert.deepEqual(migrated[key], oldNode[key], `重建前后节点列 ${key} 应一致`);
  assert.equal(migrated.import_source_id, null);
  assert.deepEqual(db.prepare('SELECT subscription_id, node_id, position FROM subscription_nodes').all().map((r) => ({ ...r })), [{ subscription_id: subscriptionId, node_id: oldNode.id, position: 3 }], '订阅-节点关系不应被 ON DELETE CASCADE 清掉');
  const childSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='subscription_nodes'").get().sql;
  assert.match(childSql, /REFERENCES nodes\(id\) ON DELETE CASCADE/, '子表外键应仍指向 nodes，而不是被 RENAME 改写的旧表名');
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name='nodes_legacy_040'").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='index' AND tbl_name='nodes' AND name IN ('idx_nodes_protocol','idx_nodes_enabled_order','idx_nodes_free_order')").get().count, 3);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all().map((r) => ({ ...r })), []);
  // AUTOINCREMENT 延续且 now 允许 anytls / vmess（此前 CHECK 不含 vmess）
  const inserted = db.prepare(`INSERT INTO nodes (name, protocol, server, port, config_json, enabled, is_free) VALUES ('新 AnyTLS', 'anytls', 'anytls.example.com', 443, '{"password":"pw"}', 0, 0)`).run();
  assert.ok(Number(inserted.lastInsertRowid) > Number(oldNode.id));
  assert.doesNotThrow(() => db.prepare(`INSERT INTO nodes (name, protocol, server, port, config_json) VALUES ('新 VMess', 'vmess', 'vmess.example.com', 443, '{"uuid":"123e4567-e89b-12d3-a456-426614174000"}')`).run());
  assert.throws(() => db.prepare(`INSERT INTO nodes (name, protocol, server, port, config_json) VALUES ('非法协议', 'wireguard', 'wg.example.com', 443, '{}')`).run(), /CHECK constraint|constraint failed/);
});

test('AnyTLS 节点分享链接生成：password/sni/insecure/fp/alpn 与名称替换', () => {
  const link = generateShareLink({ protocol: 'anytls', server: '2001:db8::1', port: 443, name: 'AnyTLS 节点', config: { password: 'p@ss word', sni: 'a.example.com', insecure: true, fingerprint: 'chrome', alpn: ['h2', 'http/1.1'] } });
  assert.ok(link.startsWith('anytls://p%40ss%20word@[2001:db8::1]:443?'), link);
  assert.match(link, /sni=a\.example\.com/); assert.match(link, /insecure=1/); assert.match(link, /fp=chrome/); assert.match(link, /alpn=h2%2Chttp%2F1\.1/);
  assert.equal(decodeURIComponent(link.split('#')[1]), 'AnyTLS 节点');
  assert.throws(() => generateShareLink({ protocol: 'anytls', server: 'a.example.com', port: 443, name: 'x', config: {} }), /password/);
});

test('迁移 043：旧默认 Cloudflare 100MB 值改为 50000000，自定义测速值保持不变', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'myvpn-speedtest-migration-'));
  const db = new DatabaseSync(path.join(directory, 'db.sqlite'));
  t.after(async () => { try { db.close(); } catch {} try { await fs.rm(directory, { recursive: true, force: true }); } catch {} });
  db.exec(`CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`);
  const migrationsDir = fileURLToPath(new URL('../src/db/migrations/', import.meta.url));
  const files = (await fs.readdir(migrationsDir)).filter((name) => name.endsWith('.sql') && name < '043_').sort();
  for (const file of files) {
    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    db.exec('BEGIN IMMEDIATE'); try { db.exec(sql); db.prepare('INSERT INTO schema_migrations (id) VALUES (?)').run(file); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const put = db.prepare('INSERT INTO client_config (key, value, updated_at) VALUES (?, ?, ?)');
  put.run('speedtest_download_url', 'https://speed.cloudflare.com/__down?bytes=104857600', '2026-01-01T00:00:00.000Z');
  put.run('speedtest_max_bytes', '104857600', '2026-01-01T00:00:00.000Z');
  put.run('speedtest_upload_url', 'https://custom.example.com/up', '2026-01-01T00:00:00.000Z');
  put.run('speedtest_duration_seconds', '25', '2026-01-01T00:00:00.000Z');
  migrateDatabase(db);
  const get = (key) => db.prepare('SELECT value FROM client_config WHERE key = ?').get(key).value;
  assert.equal(get('speedtest_download_url'), 'https://speed.cloudflare.com/__down?bytes=50000000');
  assert.equal(get('speedtest_max_bytes'), '50000000');
  assert.equal(get('speedtest_upload_url'), 'https://custom.example.com/up');
  assert.equal(get('speedtest_duration_seconds'), '25');
});
