import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// Keeps one Live Activity in sync with the VPN state and realtime traffic. Available on iOS 16.1+.
@MainActor
enum VPNLiveActivityManager {
    private static let startedAtKey = "vpn.liveActivityStartedAt"
    private static var lastPhase: TunnelManager.Phase?
    private static var lastState: VPNLiveActivityAttributes.ContentState?
    private static var pendingUpdate: Task<Void, Never>?

    static func stop() {
        guard #available(iOS 16.2, *) else { return }
        pendingUpdate?.cancel()
        pendingUpdate = nil
        lastPhase = nil
        lastState = nil
        AppGroup.defaults.removeObject(forKey: startedAtKey)
        Task { @MainActor in
            for activity in Activity<VPNLiveActivityAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    /// 流量/状态每次实际变化都推送（不再用 1.5s 节流丢弃每秒采样）；短 120ms 防抖合并同一帧的 up/down 两次触发，
    /// 并用单一 pendingUpdate 串行化 ActivityKit 更新，避免旧状态后到覆盖新状态。
    static func sync(phase: TunnelManager.Phase, nodeName: String?, uploadRate: Double = 0, downloadRate: Double = 0) {
        guard #available(iOS 16.2, *) else { return }
        switch phase {
        case .connected, .connecting, .reconnecting:
            let connected = phase == .connected
            let name = (nodeName?.isEmpty == false ? nodeName! : AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeName)) ?? "MyVPN"
            let startedAt: Date = {
                if let value = AppGroup.defaults.object(forKey: startedAtKey) as? Date { return value }
                let value = Date()
                AppGroup.defaults.set(value, forKey: startedAtKey)
                return value
            }()
            let state = VPNLiveActivityAttributes.ContentState(
                nodeName: name,
                connected: connected,
                startedAt: startedAt,
                uploadRate: connected ? uploadRate : 0,
                downloadRate: connected ? downloadRate : 0
            )
            let existing = Activity<VPNLiveActivityAttributes>.activities
            if lastPhase == phase, let lastState, lastState == state, !existing.isEmpty { return }
            lastPhase = phase
            lastState = state
            pendingUpdate?.cancel()
            pendingUpdate = Task { @MainActor in
                // 合并同一次轮询里 upRate/downRate 两个 @Published 触发的两次 sync。
                try? await Task.sleep(nanoseconds: 120_000_000)
                guard !Task.isCancelled else { return }
                if #available(iOS 16.2, *) {
                    await push(state: state, name: name, phase: phase)
                }
            }
        case .disconnected, .disconnecting, .notConfigured:
            pendingUpdate?.cancel()
            pendingUpdate = nil
            lastPhase = phase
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
    }

    @available(iOS 16.2, *)
    private static func push(state: VPNLiveActivityAttributes.ContentState, name: String, phase: TunnelManager.Phase) async {
        // 防抖期间状态可能已变化（例如已断开）：以最新 lastPhase/lastState 为准。
        guard lastPhase == phase, lastState == state else { return }
        let activities = Activity<VPNLiveActivityAttributes>.activities
        if let activity = activities.first {
            await activity.update(ActivityContent(state: state, staleDate: Date().addingTimeInterval(120)))
            for extra in activities.dropFirst() {
                await extra.end(nil, dismissalPolicy: .immediate)
            }
        } else if phase != .disconnected && phase != .disconnecting && phase != .notConfigured {
            do {
                _ = try Activity.request(
                    attributes: VPNLiveActivityAttributes(nodeName: name),
                    content: ActivityContent(state: state, staleDate: Date().addingTimeInterval(120)),
                    pushType: nil
                )
            } catch {
                // Live Activities may be disabled by the user or unavailable on this device.
            }
        }
    }
}
#endif
