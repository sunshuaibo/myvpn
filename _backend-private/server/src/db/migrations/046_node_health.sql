-- 平台免费节点可用性探测：最近结果/连续失败/延迟/错误 + 健康自动停用标志（与 import auto_disabled 独立共存）
CREATE TABLE IF NOT EXISTS node_health_checks (
  node_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'unknown',
  checked_at TEXT,
  latency_ms INTEGER,
  fail_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
ALTER TABLE nodes ADD COLUMN health_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE nodes ADD COLUMN health_checked_at TEXT;
ALTER TABLE nodes ADD COLUMN health_fail_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE nodes ADD COLUMN health_last_error TEXT NOT NULL DEFAULT '';
ALTER TABLE nodes ADD COLUMN health_latency_ms INTEGER;
ALTER TABLE nodes ADD COLUMN auto_disabled_by_health INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_nodes_health_status ON nodes(health_status);
