-- 管理后台「用户使用过的节点」候选忽略表：只影响候选列表，不影响已入库节点/客户端心跳数据
CREATE TABLE IF NOT EXISTS observed_node_ignores (
  node_key TEXT PRIMARY KEY,
  ignored_at TEXT NOT NULL,
  ignored_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_observed_node_ignores_time ON observed_node_ignores(ignored_at);
