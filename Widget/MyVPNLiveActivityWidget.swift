import SwiftUI
import WidgetKit
import ActivityKit

@main
struct MyVPNLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VPNLiveActivityAttributes.self) { context in
            LockScreenLiveView(state: context.state)
                .activityBackgroundTint(Color(red: 0.04, green: 0.07, blue: 0.06))
                .activitySystemActionForegroundColor(.green)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: "shield.lefthalf.filled")
                        .foregroundStyle(context.state.connected ? .green : .orange)
                        .font(.title2)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.state.connected ? "已连接" : "连接中")
                        .font(.caption.bold())
                        .foregroundStyle(context.state.connected ? .green : .orange)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 2) {
                        Text(context.state.nodeName)
                            .font(.headline)
                            .lineLimit(1)
                        if context.state.connected {
                            HStack(spacing: 8) {
                                Text(context.state.startedAt, style: .timer)
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }
                            HStack(spacing: 10) {
                                Text("↑ \(rateText(context.state.uploadRate))")
                                Text("↓ \(rateText(context.state.downloadRate))")
                            }
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.green)
                        }
                    }
                }
            } compactLeading: {
                Text("↑\(context.state.connected ? rateText(context.state.uploadRate) : "--")")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(context.state.connected ? .green : .orange)
            } compactTrailing: {
                Text("↓\(context.state.connected ? rateText(context.state.downloadRate) : "--")")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(context.state.connected ? .green : .orange)
            } minimal: {
                Image(systemName: "shield.lefthalf.filled")
                    .foregroundStyle(context.state.connected ? .green : .orange)
            }
        }
    }
}

private struct LockScreenLiveView: View {
    let state: VPNLiveActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: "shield.lefthalf.filled")
                .font(.title2)
                .foregroundStyle(state.connected ? .green : .orange)
            VStack(alignment: .leading, spacing: 3) {
                Text(state.nodeName)
                    .font(.headline)
                    .lineLimit(1)
                if state.connected {
                    HStack(spacing: 8) {
                        Text(state.startedAt, style: .timer)
                        Text("↑ \(rateText(state.uploadRate))")
                        Text("↓ \(rateText(state.downloadRate))")
                    }
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                } else {
                    Text("正在连接")
                        .font(.caption)
                        .foregroundStyle(.orange)
                }
            }
            Spacer()
            Text(state.connected ? "已连接" : "连接中")
                .font(.caption.bold())
                .foregroundStyle(state.connected ? .green : .orange)
        }
        .padding(16)
    }
}


private func rateText(_ bytesPerSecond: Double) -> String {
    let value = max(0, bytesPerSecond)
    if value >= 1_048_576 { return String(format: "%.2f MB/s", value / 1_048_576) }
    if value >= 1024 { return String(format: "%.1f KB/s", value / 1024) }
    return String(format: "%.0f B/s", value)
}
