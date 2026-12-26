-- 设备上次离线时间：显式下线即时写入；超时离线按最后心跳 + 有效超时估算并 lazy 落地
ALTER TABLE client_devices ADD COLUMN last_app_offline_at TEXT;
ALTER TABLE client_devices ADD COLUMN last_app_offline_source TEXT NOT NULL DEFAULT '';
ALTER TABLE client_devices ADD COLUMN last_vpn_offline_at TEXT;
ALTER TABLE client_devices ADD COLUMN last_vpn_offline_source TEXT NOT NULL DEFAULT '';
