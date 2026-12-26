-- task-19 follow-up: 明文 OSS 附件保留用户原始展示文件名（E2EE 附件不持久化明文 filename，仍为空）
ALTER TABLE feedback_uploads ADD COLUMN filename TEXT NOT NULL DEFAULT '';
