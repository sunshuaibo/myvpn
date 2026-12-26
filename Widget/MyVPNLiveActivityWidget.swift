import SwiftUI
import WidgetKit
import ActivityKit

/// 灵动岛与锁屏实时活动：只展示连接状态（已连接 / 正在连接 / 未连接）与节点名。
/// 连接时长使用系统 Text(timerInterval:) 自动计时，无需 App 后台持续刷新；不再展示会冻结的实时速率。
@main
struct MyVPNLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VPNLiveActivityAttributes.self) { context in
            LockScreenLiveView(state: context.state)
                .activityBackgroundTint(Color(red: 0.04, green: 0.07, blue: 0.06))
                .activitySystemActionForegroundColor(context.state.status.tint)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: context.state.status.symbolName)
                        .foregroundStyle(context.state.status.tint)
                        .font(.title3)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.state.status.title)
                        .font(.caption.bold())
                        .foregroundStyle(context.state.status.tint)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 3) {
                        Text(context.state.nodeName)
                            .font(.headline)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        StatusLine(state: context.state)
                    }
                }
            } compactLeading: {
                Image(systemName: context.state.status.symbolName)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(context.state.status.tint)
            } compactTrailing: {
                Text(context.state.status.title)
                    .font(.caption2.bold())
                    .foregroundStyle(context.state.status.tint)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            } minimal: {
                Image(systemName: context.state.status.symbolName)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(context.state.status.tint)
            }
        }
    }
}

private struct StatusLine: View {
    let state: VPNLiveActivityAttributes.ContentState

    var body: some View {
        switch state.status {
        case .connected:
            HStack(spacing: 6) {
                Text("已连接")
                    .foregroundStyle(state.status.tint)
                if let start = state.connectedAt {
                    // 系统自动计时：即使 App 被挂起，时长仍每秒前进。
                    Text(timerInterval: start...Date.distantFuture, pauseTime: nil, countsDown: false, showsHours: true)
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
            }
            .font(.caption.monospacedDigit())
        case .connecting:
            Text("正在连接")
                .font(.caption)
                .foregroundStyle(state.status.tint)
        case .disconnected:
            HStack(spacing: 4) {
                Text("未连接")
                    .foregroundStyle(state.status.tint)
                if let end = state.disconnectedAt {
                    Text("· 断开于")
                        .foregroundStyle(.secondary)
                    Text(end, style: .time)
                        .foregroundStyle(.secondary)
                }
            }
            .font(.caption.monospacedDigit())
        }
    }
}

private struct LockScreenLiveView: View {
    let state: VPNLiveActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: state.status.symbolName)
                .font(.title2)
                .foregroundStyle(state.status.tint)
            VStack(alignment: .leading, spacing: 3) {
                Text(state.nodeName)
                    .font(.headline)
                    .lineLimit(1)
                    .truncationMode(.middle)
                StatusLine(state: state)
            }
            Spacer(minLength: 8)
            Text(state.status.title)
                .font(.caption.bold())
                .foregroundStyle(state.status.tint)
        }
        .padding(16)
    }
}

private extension VPNLiveActivityStatus {
    var title: String {
        switch self {
        case .connected: return "已连接"
        case .connecting: return "正在连接"
        case .disconnected: return "未连接"
        }
    }

    var symbolName: String {
        switch self {
        case .connected: return "shield.lefthalf.filled"
        case .connecting: return "arrow.triangle.2.circlepath"
        case .disconnected: return "shield.slash"
        }
    }

    var tint: Color {
        switch self {
        case .connected: return Color(red: 0.231, green: 0.89, blue: 0.643)
        case .connecting: return Color(red: 0.941, green: 0.706, blue: 0.361)
        case .disconnected: return Color(red: 0.535, green: 0.584, blue: 0.557)
        }
    }
}
