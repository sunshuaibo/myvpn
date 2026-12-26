-- Cloudflare 公共测速端点 bytes>50000000 实测返回 403：仅将此前默认值 104857600/100000000 迁移为 50000000，不覆盖管理员自定义的其他值
UPDATE client_config
SET value = 'https://speed.cloudflare.com/__down?bytes=50000000', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE key = 'speedtest_download_url' AND value = 'https://speed.cloudflare.com/__down?bytes=104857600';

UPDATE client_config
SET value = '50000000', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE key = 'speedtest_max_bytes' AND value IN ('104857600', '100000000');
