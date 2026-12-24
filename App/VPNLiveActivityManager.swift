import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// Keeps one Live Activity in sync with the VPN state. Available on iOS 16.1+.
@MainActor
enum VPNLiveActivityManager {
    private static let startedAtKey = "vpn.liveActivityStartedAt"
    private static var lastPhase: TunnelManager.Phase?
    private static var lastUpdate = Date.distantPast

    static func stop() {
        guard #available(iOS 16.1, *) else { return }
        lastPhase = nil
        lastUpdate = .distantPast
        AppGroup.defaults.removeObject(forKey: startedAtKey)
        Task { @MainActor in
            for activity in Activity<VPNLiveActivityAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    static func sync(phase: TunnelManager.Phase, nodeName: String?, uploadRate: Double = 0, downloadRate: Double = 0) {
        guard #available(iOS 16.1, *) else { return }
        let now = Date()
        if phase == lastPhase && now.timeIntervalSince(lastUpdate) < 1.5 { return }
        lastPhase = phase
        lastUpdate = now
        let activities = Activity<VPNLiveActivityAttributes>.activities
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
            let state = VPNLiveActivityAttributes.ContentState(nodeName: name, connected: connected, startedAt: startedAt, uploadRate: uploadRate, downloadRate: downloadRate)

            Task { @MainActor in
                if let activity = activities.first {
                    if #available(iOS 16.2, *) {
                        await activity.update(ActivityContent(state: state, staleDate: nil))
                    } else {
                        await activity.update(using: state)
                    }
                    for extra in activities.dropFirst() {
                        await extra.end(nil, dismissalPolicy: .immediate)
                    }
                } else {
                    do {
                        if #available(iOS 16.2, *) {
                            _ = try Activity.request(
                                attributes: VPNLiveActivityAttributes(nodeName: name),
                                content: ActivityContent(state: state, staleDate: nil),
                                pushType: nil
                            )
                        } else {
                            _ = try Activity.request(
                                attributes: VPNLiveActivityAttributes(nodeName: name),
                                contentState: state,
                                pushType: nil
                            )
                        }
                    } catch {
                        // Live Activities may be disabled by the user or unavailable on this device.
                    }
                }
            }
        case .disconnected, .disconnecting, .notConfigured:
            AppGroup.defaults.removeObject(forKey: startedAtKey)
            Task { @MainActor in
                for activity in activities {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
            }
        }
    }
}
#endif
