-- 会话生命周期：人工/自动结束、重新打开、结束后的保留策略
ALTER TABLE feedback_threads ADD COLUMN closed_at TEXT;
ALTER TABLE feedback_threads ADD COLUMN closed_by INTEGER;
ALTER TABLE feedback_threads ADD COLUMN close_reason TEXT;
ALTER TABLE feedback_threads ADD COLUMN status_before_closed TEXT;
CREATE INDEX IF NOT EXISTS idx_feedback_threads_closed ON feedback_threads(status, closed_at);
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_closed_retention_days', '7');
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_auto_close_days', '7');
