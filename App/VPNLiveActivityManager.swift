import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// 灵动岛 / 锁屏实时活动：只同步连接状态（已连接 / 正在连接 / 未连接）与节点名。
/// 连接时长由系统 `Text(timerInterval:)` 自动计时，不再向 ActivityKit 推送实时速率，避免 App 被挂起后显示冻结的 KB/s。
@MainActor
enum VPNLiveActivityManager {
    private static let startedAtKey = "vpn.liveActivityStartedAt"
    private static var lastState: VPNLiveActivityAttributes.ContentState?
    private static var pendingUpdate: Task<Void, Never>?
    private static var endTask: Task<Void, Never>?

    static func stop() {
        guard #available(iOS 16.2, *) else { return }
        pendingUpdate?.cancel()
        pendingUpdate = nil
        endTask?.cancel()
        endTask = nil
        lastState = nil
        AppGroup.defaults.removeObject(forKey: startedAtKey)
        let activities = Activity<VPNLiveActivityAttributes>.activities
        guard !activities.isEmpty else { return }
        Task { @MainActor in
            for activity in activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    /// phase → 连接状态；nodeName 缺省回退 App Group 当前节点名。App 前台/后台挂起期间 Widget 只依赖最后状态与系统自动计时。
    static func sync(phase: TunnelManager.Phase, nodeName: String?) {
        guard #available(iOS 16.2, *) else { return }
        let storedName = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeName) ?? ""
        let rawName = (nodeName?.isEmpty == false ? nodeName! : storedName)
        let name = rawName.isEmpty ? "MyVPN" : rawName
        let status: VPNLiveActivityStatus
        var connectedAt: Date?
        var disconnectedAt: Date?
        switch phase {
        case .connected:
            status = .connected
            if let started = AppGroup.defaults.object(forKey: startedAtKey) as? Date {
                connectedAt = started
            } else {
                let now = Date()
                AppGroup.defaults.set(now, forKey: startedAtKey)
                connectedAt = now
            }
        case .connecting, .reconnecting:
            status = .connecting
            AppGroup.defaults.removeObject(forKey: startedAtKey)
        case .disconnected, .disconnecting, .notConfigured:
            status = .disconnected
            AppGroup.defaults.removeObject(forKey: startedAtKey)
            let hasActivity = !Activity<VPNLiveActivityAttributes>.activities.isEmpty
            // 没有正在展示的活动时，不必为“未连接”新建一个实时活动。
            if !hasActivity {
                pendingUpdate?.cancel()
                pendingUpdate = nil
                endTask?.cancel()
                endTask = nil
                lastState = nil
                return
            }
            // 已经是未连接展示态：不重复刷新断开时间。
            if lastState?.status == .disconnected { return }
            disconnectedAt = Date()
        }
        let state = VPNLiveActivityAttributes.ContentState(
            nodeName: name,
            status: status,
            connectedAt: connectedAt,
            disconnectedAt: disconnectedAt
        )
        let existing = Activity<VPNLiveActivityAttributes>.activities
        if lastState == state, !existing.isEmpty { return }
        lastState = state
        pendingUpdate?.cancel()
        endTask?.cancel()
        pendingUpdate = Task { @MainActor in
            // 合并同一帧内 phase 多次变化，只把最新状态交给 ActivityKit。
            try? await Task.sleep(nanoseconds: 80_000_000)
            guard !Task.isCancelled else { return }
            if #available(iOS 16.2, *) {
                await push(state: state, name: name, status: status)
            }
        }
    }

    @available(iOS 16.2, *)
    private static func push(state: VPNLiveActivityAttributes.ContentState, name: String, status: VPNLiveActivityStatus) async {
        guard lastState == state else { return }
        let activities = Activity<VPNLiveActivityAttributes>.activities
        if let activity = activities.first {
            await activity.update(ActivityContent(state: state, staleDate: nil))
            for extra in activities.dropFirst() {
                await extra.end(nil, dismissalPolicy: .immediate)
            }
            if status == .disconnected { scheduleEndAfterDisconnectedState() }
        } else if status != .disconnected {
            do {
                _ = try Activity.request(
                    attributes: VPNLiveActivityAttributes(nodeName: name),
                    content: ActivityContent(state: state, staleDate: nil),
                    pushType: nil
                )
            } catch {
                // Live Activities may be disabled by the user or unavailable on this device.
            }
        }
    }

    @available(iOS 16.2, *)
    private static func scheduleEndAfterDisconnectedState() {
        endTask?.cancel()
        endTask = Task { @MainActor in
            // 先让 Widget 展示几秒灰色“未连接”，随后结束实时活动；
            // 即使此刻 App 被系统挂起，留在屏幕上的也只会是“未连接”，不会是冻结的速率或假“已连接”。
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard !Task.isCancelled else { return }
            guard lastState?.status == .disconnected else { return }
            for activity in Activity<VPNLiveActivityAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            lastState = nil
        }
    }
}
#endif
