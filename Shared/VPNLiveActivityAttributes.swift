import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// 灵动岛 / 锁屏实时活动只展示连接状态，不展示实时速率：
/// 后台被系统挂起时无法持续刷新速率，冻结的数字会误导用户；连接时长交给系统 `Text(timerInterval:)` 自动计时。
public enum VPNLiveActivityStatus: String, Codable, Hashable, Sendable {
    case connecting
    case connected
    case disconnected
}

public struct VPNLiveActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var nodeName: String
        public var status: VPNLiveActivityStatus
        /// 当前连接开始时间：仅 connected 时有值，Widget 用系统 timerInterval 自动计时（不依赖 App 更新）。
        public var connectedAt: Date?
        /// 断开时间：仅 disconnected 时有值，用于锁屏/展开态显示“断开于 HH:mm”。
        public var disconnectedAt: Date?

        public init(nodeName: String,
                    status: VPNLiveActivityStatus = .connecting,
                    connectedAt: Date? = nil,
                    disconnectedAt: Date? = nil) {
            self.nodeName = nodeName
            self.status = status
            self.connectedAt = connectedAt
            self.disconnectedAt = disconnectedAt
        }
    }

    public var nodeName: String

    public init(nodeName: String) {
        self.nodeName = nodeName
    }
}
#endif
