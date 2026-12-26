-- 平台免费节点订阅导入源 + 导入节点归属/身份/状态（手建节点这些列为 NULL/0，永不被同步管理）
CREATE TABLE IF NOT EXISTS node_import_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  interval_hours INTEGER NOT NULL DEFAULT 6 CHECK (interval_hours BETWEEN 1 AND 720),
  default_enabled INTEGER NOT NULL DEFAULT 1 CHECK (default_enabled IN (0, 1)),
  last_fetched_at TEXT,
  last_status TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  last_hash TEXT NOT NULL DEFAULT '',
  last_counts_json TEXT NOT NULL DEFAULT '{}',
  next_run_at TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE nodes ADD COLUMN import_source_id INTEGER;
ALTER TABLE nodes ADD COLUMN import_identity TEXT;
ALTER TABLE nodes ADD COLUMN import_state TEXT;
ALTER TABLE nodes ADD COLUMN import_missing_at TEXT;
ALTER TABLE nodes ADD COLUMN auto_disabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE nodes ADD COLUMN name_customized INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_nodes_import_source ON nodes(import_source_id);
CREATE INDEX IF NOT EXISTS idx_nodes_import_identity ON nodes(import_source_id, import_identity);
CREATE INDEX IF NOT EXISTS idx_nodes_import_state ON nodes(import_source_id, import_state);
