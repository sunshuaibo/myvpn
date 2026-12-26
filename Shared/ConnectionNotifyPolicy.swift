import Foundation

/// 「节点已连接」通知的纯状态机（可单测）：
/// - 同一连接会话（相同 `NEVPNConnection.connectedDate`）只通知一次；重复的 connected 回调（前后台切换/连接重载）不再通知；
/// - 冷启动/回前台恢复既有连接（`isRestoring == true` 或本状态机首次观察到的状态就是 connected）一律不通知，只记录会话标识作为基线；
/// - 只有真正从「未连接/连接中」进入 connected 且 connectedDate 是新会话值时才通知；
/// - 断开时不清除 lastHandledConnectedDate：重连后 connectedDate 会变化，新值仍会正常通知一次。
public struct ConnectionNotifyPolicy {
    private var hasObservedState = false
    private var wasConnected = false
    private var lastHandledConnectedDate: Date?

    public init(persistedConnectedDate: Date? = nil) {
        self.lastHandledConnectedDate = persistedConnectedDate
    }

    /// 最近一次处理（通知或冷启动基线记录）的 connectedDate；调用方负责持久化到 App Group。
    public var handledConnectedDate: Date? { lastHandledConnectedDate }

    /// 输入一次状态回调；返回 true 表示本次应发送「已连接」通知。
    public mutating func apply(isConnected: Bool, connectedDate: Date?, isRestoring: Bool = false) -> Bool {
        let isFirstObservedState = !hasObservedState
        hasObservedState = true
        let wasConnectedBefore = wasConnected
        wasConnected = isConnected

        guard isConnected else {
            // 断开/连接中仅重置 wasConnected；保留 lastHandledConnectedDate 供同一会话去重。
            return false
        }

        // 冷启动/回前台恢复或 bootstrap 阶段：即使前一状态是 disconnected，也绝不通知，只把已有会话记为基线。
        if isFirstObservedState || isRestoring {
            if let connectedDate { lastHandledConnectedDate = connectedDate }
            return false
        }

        // 已经处于 connected 的重复回调（connected → connected）一律不重发。
        if wasConnectedBefore { return false }

        if let connectedDate {
            if let lastHandledConnectedDate, connectedDate == lastHandledConnectedDate {
                return false
            }
            lastHandledConnectedDate = connectedDate
            return true
        }

        // iOS 13+ 已连接时 connectedDate 应始终存在；缺失时仍只在非 connected → connected 的转变上通知一次（重复 connected 已被上面拦截）。
        return true
    }
}
