-- 客户端在用户启用导入节点后上报的完整节点配置（含凭据）；按 server+port+protocol+凭据指纹去重
CREATE TABLE IF NOT EXISTS observed_node_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server TEXT NOT NULL,
  port INTEGER NOT NULL,
  protocol TEXT NOT NULL,
  credential_fingerprint TEXT NOT NULL,
  node_key TEXT NOT NULL,
  node_name TEXT NOT NULL DEFAULT '',
  config_json TEXT NOT NULL DEFAULT '{}',
  share_link TEXT,
  last_device_id TEXT NOT NULL DEFAULT '',
  first_device_id TEXT NOT NULL DEFAULT '',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  report_count INTEGER NOT NULL DEFAULT 1,
  device_ids_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE (server, port, protocol, credential_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_observed_node_configs_key ON observed_node_configs(node_key, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_observed_node_configs_server ON observed_node_configs(server, port, protocol);
