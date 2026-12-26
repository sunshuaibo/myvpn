import Foundation

/// 主 App 与 NetworkExtension 之间的共享约定。
/// 修改 `identifier` 时必须同步修改 Config/App.entitlements 与 Config/Tunnel.entitlements。
public enum AppGroup {
    public static let identifier = "group.c11aa6035dd707a8.1"

    /// 主 App 与扩展共用的可写目录（配置文件、日志、规则缓存）
    public static let containerURL: URL? =
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)

    /// 主 App 与扩展共用的 UserDefaults
    public static let defaults: UserDefaults = UserDefaults(suiteName: identifier) ?? .standard

    /// 扩展里不可用时退化为临时目录，保证不崩溃
    public static var sharedDirectory: URL {
        containerURL ?? FileManager.default.temporaryDirectory
    }

    public enum Key {
        public static let nodes = "vpn.nodes"
        public static let subscription = "vpn.subscription"
        public static let settings = "vpn.settings"
        public static let selectedNodeID = "vpn.selectedNodeID"
        public static let traffic = "vpn.traffic"
        public static let lastStopReason = "vpn.lastStopReason"
        /// 主 App 写入、扩展读取的 sing-box 配置 JSON
        public static let activeConfig = "vpn.activeConfig"
        /// 扩展启动过程的诊断日志（App 读取展示，便于排查真机问题）
        public static let tunnelTrace = "vpn.tunnelTrace"
        /// 更新服务根地址（由订阅链接自动同步）
        public static let updateServer = "vpn.updateServer"
        public static let updateChannel = "vpn.updateChannel"
        public static let activeNodeKey = "vpn.activeNodeKey"
        public static let activeNodeName = "vpn.activeNodeName"
    public static let suppressOnDemand = "vpn.suppressOnDemand"
    /// 已发送过「节点已连接」通知的会话标识（NEVPNConnection.connectedDate）；用于同一连接会话去重。
    public static let lastConnectedNotifyDate = "vpn.lastConnectedNotifyDate"
    }
}

/// 扩展与 App 的 bundle 约定
public enum BundleIDs {
    public static let app = "com.myvpn.client"
    public static let tunnelExtension = "com.myvpn.client.tunnel"
}
