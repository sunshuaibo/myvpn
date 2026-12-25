-- v2 E2EE 加密附件：消息记录附件 nonce 与加密标记；旧数据默认空/0。
ALTER TABLE feedback_messages ADD COLUMN attachment_nonce TEXT NOT NULL DEFAULT '';
ALTER TABLE feedback_messages ADD COLUMN attachment_encrypted INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_feedback_messages_attachment_path ON feedback_messages(attachment_path);
