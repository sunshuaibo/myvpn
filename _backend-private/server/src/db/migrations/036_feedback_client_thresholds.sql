-- 客户端反馈 E2EE 临时明文保留 TTL 与内存缓存上限（后台可配，默认=客户端现值）
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_e2ee_temp_view_ttl_seconds', '120');
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_e2ee_temp_background_ttl_seconds', '180');
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_attachment_mem_cache_mb', '24');
INSERT OR IGNORE INTO client_config (key, value) VALUES ('feedback_image_mem_cache_mb', '12');
