-- OSS 直传签发记录：把预签名 objectKey 绑定到申请设备/用途/大小/类型/有效期；提交附件时核销（used_at）。
CREATE TABLE IF NOT EXISTS feedback_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  object_key TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('thread', 'message')),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
  mime TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_uploads_device ON feedback_uploads(device_id, created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_uploads_expires ON feedback_uploads(expires_at);
