import Foundation

/// 后台 client-config.speedTest 配置（不写死）：默认回退为 Cloudflare 公共测速端点。
/// 来源 `/api/announcements/active` 根对象 `speedTest`（DeviceHeartbeat.configure 写入 App Group）。
public struct SpeedTestConfig: Sendable {
    public let enabled: Bool
    public let downloadUrl: String
    public let uploadUrl: String
    public let durationSeconds: Int
    public let maxBytes: Int
    public let maxConcurrent: Int
    public let latencyTestUrl: String

    public static let downloadKey = "vpn.speedTest.downloadUrl"
    public static let uploadKey = "vpn.speedTest.uploadUrl"
    public static let durationKey = "vpn.speedTest.durationSeconds"
    public static let maxBytesKey = "vpn.speedTest.maxBytes"
    public static let maxConcurrentKey = "vpn.speedTest.maxConcurrent"
    public static let latencyKey = "vpn.speedTest.latencyTestUrl"
    public static let enabledKey = "vpn.speedTest.enabled"

    public static var current: SpeedTestConfig {
        let d = AppGroup.defaults
        return SpeedTestConfig(
            enabled: d.object(forKey: enabledKey) == nil ? true : d.bool(forKey: enabledKey),
            downloadUrl: d.string(forKey: downloadKey) ?? "https://speed.cloudflare.com/__down?bytes=104857600",
            uploadUrl: d.string(forKey: uploadKey) ?? "https://speed.cloudflare.com/__up",
            durationSeconds: min(max(d.object(forKey: durationKey) == nil ? 10 : d.integer(forKey: durationKey), 1), 60),
            maxBytes: min(max(d.object(forKey: maxBytesKey) == nil ? 100 * 1024 * 1024 : d.integer(forKey: maxBytesKey), 1024), 200 * 1024 * 1024),
            maxConcurrent: min(max(d.object(forKey: maxConcurrentKey) == nil ? 3 : d.integer(forKey: maxConcurrentKey), 1), 16),
            latencyTestUrl: d.string(forKey: latencyKey) ?? "https://speed.cloudflare.com/__down?bytes=0"
        )
    }

    public static func apply(root: [String: Any]) {
        guard let speed = root["speedTest"] as? [String: Any] else { return }
        let d = AppGroup.defaults
        if let enabled = speed["enabled"] as? Bool { d.set(enabled, forKey: enabledKey) }
        if let value = speed["downloadUrl"] as? String, !value.isEmpty { d.set(value, forKey: downloadKey) }
        if let value = speed["uploadUrl"] as? String, !value.isEmpty { d.set(value, forKey: uploadKey) }
        if let value = (speed["durationSeconds"] as? NSNumber)?.intValue { d.set(min(max(value, 1), 60), forKey: durationKey) }
        if let value = (speed["maxBytes"] as? NSNumber)?.intValue { d.set(min(max(value, 1024), 200 * 1024 * 1024), forKey: maxBytesKey) }
        if let value = (speed["maxConcurrent"] as? NSNumber)?.intValue { d.set(min(max(value, 1), 16), forKey: maxConcurrentKey) }
        if let value = speed["latencyTestUrl"] as? String, !value.isEmpty { d.set(value, forKey: latencyKey) }
    }
}
