import Foundation

/// 反馈模块的客户端配置，来源：后台 `GET /api/client-config` / `GET /api/announcements/active` 的 `feedback` 对象
/// （由 `DeviceHeartbeat.configure(from:)` 在每次拉取配置时写入 App Group；不写死）。
public enum FeedbackClientConfig {
    public static let cacheDaysKey = "vpn.feedbackClientCacheDays"
    public static let userCloseEnabledKey = "vpn.feedbackUserCloseEnabled"

    /// `feedback.feedbackClientCacheDays`：本地反馈缓存保留天数。默认 7；0 = 永久保留；1...3650 天。
    public static var clientCacheDays: Int {
        guard AppGroup.defaults.object(forKey: cacheDaysKey) != nil else { return 7 }
        return min(max(AppGroup.defaults.integer(forKey: cacheDaysKey), 0), 3650)
    }

    /// `feedback.userCloseEnabled`：是否显示用户端「结束会话」按钮。默认 true；false 时隐藏且不调用 close。
    public static var userCloseEnabled: Bool {
        guard AppGroup.defaults.object(forKey: userCloseEnabledKey) != nil else { return true }
        return AppGroup.defaults.bool(forKey: userCloseEnabledKey)
    }

    /// 把 client-config 根对象里的 feedback 配置写入 App Group；字段缺失/旧服务端时回退默认值 7 / true。
    public static func apply(root: [String: Any]) {
        let feedback = root["feedback"] as? [String: Any] ?? [:]
        let rawDays = feedback["feedbackClientCacheDays"] ?? feedback["clientCacheDays"]
        let days = (rawDays as? NSNumber)?.intValue ?? 7
        AppGroup.defaults.set(min(max(days, 0), 3650), forKey: cacheDaysKey)
        let closeEnabled = (feedback["userCloseEnabled"] as? Bool) ?? true
        AppGroup.defaults.set(closeEnabled, forKey: userCloseEnabledKey)
    }
}
