-- 客户端独立实时流量上报：reportId 幂等去重（保留7天）
CREATE TABLE IF NOT EXISTS traffic_reports (
  report_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  upload_bytes INTEGER NOT NULL DEFAULT 0,
  download_bytes INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_traffic_reports_received_at ON traffic_reports(received_at);
