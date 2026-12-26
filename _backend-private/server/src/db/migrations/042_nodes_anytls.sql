-- migrate: foreign_keys_off
-- 平台节点协议白名单增加 AnyTLS（同时补齐此前校验白名单已有但表 CHECK 未包含的 vmess）
-- SQLite 不能直接修改 CHECK，重建 nodes 表；迁移运行器临时 foreign_keys=OFF + legacy_alter_table=ON，subscription_nodes 等子表引用与行保持不变。
ALTER TABLE nodes RENAME TO nodes_legacy_040;
CREATE TABLE nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('vless', 'vmess', 'anytls', 'hysteria2', 'trojan', 'shadowsocks')),
  server TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  config_json TEXT NOT NULL DEFAULT '{}',
  share_link TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  remarks TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  is_free INTEGER NOT NULL DEFAULT 0 CHECK (is_free IN (0, 1)),
  assigned_device_id TEXT NOT NULL DEFAULT ''
);
INSERT INTO nodes (id, name, protocol, server, port, config_json, share_link, enabled, sort_order, remarks, created_at, updated_at, is_free, assigned_device_id)
SELECT id, name, protocol, server, port, config_json, share_link, enabled, sort_order, remarks, created_at, updated_at, is_free, assigned_device_id FROM nodes_legacy_040;
DROP TABLE nodes_legacy_040;
CREATE INDEX idx_nodes_protocol ON nodes(protocol);
CREATE INDEX idx_nodes_enabled_order ON nodes(enabled, sort_order, id);
CREATE INDEX idx_nodes_free_order ON nodes(is_free, enabled, sort_order, id);
