import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// Updates an already-running Live Activity. Callable from the app or the tunnel extension.
enum VPNLiveActivityUpdater {
    static func update(nodeName: String, startedAt: Date, uploadRate: Double, downloadRate: Double) {
        guard #available(iOS 16.2, *) else { return }
        let state = VPNLiveActivityAttributes.ContentState(nodeName: nodeName, connected: true, startedAt: startedAt, uploadRate: uploadRate, downloadRate: downloadRate)
        for activity in Activity<VPNLiveActivityAttributes>.activities {
            Task {
                if #available(iOS 16.2, *) {
                    await activity.update(ActivityContent(state: state, staleDate: nil))
                } else {
                    await activity.update(using: state)
                }
            }
        }
    }

    static func endAll() {
        guard #available(iOS 16.2, *) else { return }
        for activity in Activity<VPNLiveActivityAttributes>.activities {
            Task {
                if #available(iOS 16.2, *) {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
            }
        }
    }
}
#endif
