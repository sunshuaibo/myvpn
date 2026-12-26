-- task-19: 用户端结束会话开关 + 客户端反馈本地缓存保留天数 + 服务端清理间隔可配
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_client_cache_days', '7');
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_user_close_enabled', '1');
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_cleanup_interval_hours', '6');
