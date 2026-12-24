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
                            Text(context.state.startedAt, style: .timer)
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            } compactLeading: {
                Image(systemName: "shield.lefthalf.filled")
                    .foregroundStyle(context.state.connected ? .green : .orange)
            } compactTrailing: {
                if context.state.connected {
                    Text(context.state.startedAt, style: .timer)
                        .font(.caption2.monospacedDigit())
                        .frame(maxWidth: 42)
                } else {
                    ProgressView().controlSize(.mini)
                }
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
                    Text(state.startedAt, style: .timer)
                        .font(.caption.monospacedDigit())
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
