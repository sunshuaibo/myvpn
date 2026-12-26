-- 按设备维度保存每日域名访问明细（客户端上报可选 deviceId；旧客户端仅写全局 domain_usage_daily）
CREATE TABLE IF NOT EXISTS device_domain_usage_daily (
  day TEXT NOT NULL,
  device_id TEXT NOT NULL,
  host TEXT NOT NULL,
  upload_bytes INTEGER NOT NULL DEFAULT 0,
  download_bytes INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (day, device_id, host)
);
CREATE INDEX IF NOT EXISTS idx_device_domain_usage_device_day ON device_domain_usage_daily(device_id, day);
