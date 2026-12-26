import Foundation
#if canImport(ActivityKit)
import ActivityKit

/// 隧道扩展在 stopTunnel 时立即结束正在展示的实时活动；扩展不再推送速率/更新内容。
/// 状态（已连接/正在连接/未连接）由主 App 的 VPNLiveActivityManager 同步，连接时长由系统 timerInterval 自动计时。
enum VPNLiveActivityUpdater {
    static func endAll() {
        guard #available(iOS 16.2, *) else { return }
        for activity in Activity<VPNLiveActivityAttributes>.activities {
            Task {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }
}
#endif
