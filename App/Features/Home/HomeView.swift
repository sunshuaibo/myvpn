import SwiftUI

@MainActor
struct HomeView: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager
    @Environment(\.locale) private var locale

    @State private var showNodePicker = false
    @State private var isTraceExpanded = false
    @AppStorage("app.language") private var appLanguage = "system"

    private var usesEnglish: Bool {
        switch appLanguage {
        case "en": return true
        case "zh-Hans": return false
        default: return Locale.current.language.languageCode?.identifier == "en"
        }
    }

    /// 正在自动拉取平台免费节点（App 启动/回前台后台刷新且当前无节点；或首页点连接触发的自动拉取）。
    private var isPreparingNodes: Bool {
        tunnel.isPreparingFreeNodes || (store.freeNodesLoading && store.selectedNode == nil)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Theme.Spacing.md) {
                    brandHeader
                        .padding(.top, Theme.Spacing.xs)

                    ConnectButton(phase: tunnel.phase, isPreparing: isPreparingNodes) {
                        Task { await tunnel.toggle() }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Theme.Spacing.xxs)

                    if isPreparingNodes {
                        HStack(spacing: Theme.Spacing.xs) {
                            ProgressView().controlSize(.small).tint(Theme.accent)
                            Text("正在获取免费节点…")
                                .font(Theme.Typography.footnote)
                                .foregroundStyle(Theme.textSecondary)
                        }
                        .padding(.horizontal, Theme.Spacing.md).padding(.vertical, 8)
                        .background(Theme.surfaceRaised.opacity(0.72), in: Capsule())
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel("正在获取免费节点")
                    }

                    nodeCard

                    if store.settings.showTrafficStats && !AppGroup.defaults.bool(forKey: "vpn.uiHideHomeStats") {
                        trafficCard
                    }

                    if let hint = tunnel.stopReasonHint {
                        InlineNotice(
                            text: hint,
                            icon: "exclamationmark.triangle.fill",
                            tint: Theme.warning
                        ) {
                            tunnel.clearStopHint()
                        }
                    }

                    if let switching = tunnel.switchingNodeName {
                        InlineNotice(
                            text: "正在切换到 \(switching)…",
                            icon: "arrow.triangle.2.circlepath",
                            tint: Theme.accent
                        )
                    }
                    if tunnel.applyingSettings {
                        InlineNotice(
                            text: "正在应用设置…",
                            icon: "gearshape.2",
                            tint: Theme.accent
                        )
                    }

                    if let error = tunnel.lastError {
                        InlineNotice(
                            text: error,
                            icon: "xmark.octagon.fill",
                            tint: Theme.danger
                        ) {
                            tunnel.clearError()
                            store.clearFreeNodesError()
                        }
                    } else if store.selectedNode == nil, let freeError = store.freeNodesError, !isPreparingNodes {
                        // 启动/回前台自动拉取失败且当前没有任何节点：给出可读原因，点连接会自动重试。
                        InlineNotice(
                            text: freeError,
                            icon: "exclamationmark.triangle.fill",
                            tint: Theme.warning
                        ) {
                            store.clearFreeNodesError()
                        }
                    }

                    if !tunnel.tunnelTrace.isEmpty
                        || tunnel.lastError != nil
                        || !tunnel.extensionPresent
                        || !tunnel.appGroupAvailable {
                        traceCard
                    }
                }
                .padding(.horizontal, Theme.Spacing.lg)
                .padding(.bottom, Theme.Spacing.xxl)
            }
            .appScreenBackground()
            .toolbar(.hidden, for: .navigationBar)
            .sheet(isPresented: $showNodePicker) {
                NodePickerSheet()
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
        .tint(Theme.accent)
    }

    // MARK: - 品牌与状态

    private var brandHeader: some View {
        HStack(spacing: Theme.Spacing.sm) {
            IconTile(systemName: "shield.lefthalf.filled", size: 40)

            VStack(alignment: .leading, spacing: 2) {
                Text("MyVPN")
                    .font(Theme.Typography.brand)
                    .foregroundStyle(Theme.textPrimary)
                Text("私有连接，本地管理")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textTertiary)
            }

            Spacer(minLength: Theme.Spacing.xs)

            Button {
                appLanguage = usesEnglish ? "zh-Hans" : "en"
            } label: {
                HStack(spacing: 3) {
                    Image(systemName: "globe")
                        .font(.system(size: 12, weight: .semibold))
                    Text(usesEnglish ? "中" : "EN")
                        .font(.system(size: 10, weight: .bold))
                }
                .foregroundStyle(Theme.textSecondary)
                .frame(height: 28)
                .padding(.horizontal, 8)
                .glassButtonBackground(
                    Capsule(),
                    fallback: Theme.surfaceRaised.opacity(0.72)
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel("切换语言")

            StatusPill(title: tunnel.phase.title, color: statusColor)
        }
    }

    private var statusColor: Color {
        switch tunnel.phase {
        case .connected:
            return Theme.accent
        case .connecting, .reconnecting:
            return Theme.warning
        case .disconnecting, .disconnected, .notConfigured:
            return Theme.idle
        }
    }

    // MARK: - 当前节点

    private var nodeCard: some View {
        Button {
            showNodePicker = true
        } label: {
            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                HStack {
                    Text("当前节点")
                        .font(Theme.Typography.captionStrong)
                        .foregroundStyle(Theme.textSecondary)
                    Spacer()
                    TagBadge(
                        "\(store.settings.routingMode.displayName)模式",
                        color: Theme.textSecondary,
                        systemImage: "arrow.triangle.branch"
                    )
                }

                HStack(spacing: Theme.Spacing.sm) {
                    IconTile(
                        systemName: "server.rack",
                        tint: store.selectedNode == nil ? Theme.idle : Theme.accent,
                        size: 44
                    )

                    VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                        if let selected = store.selectedNode {
                            Text(selected.displayName)
                                .font(Theme.Typography.bodyStrong)
                                .foregroundStyle(Theme.textPrimary)
                                .lineLimit(1)
                            Text("\(selected.proto.displayName) · \(selected.endpoint)")
                                .font(Theme.Typography.footnote)
                                .foregroundStyle(Theme.textSecondary)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        } else {
                            Text("尚未选择节点")
                                .font(Theme.Typography.bodyStrong)
                                .foregroundStyle(Theme.textPrimary)
                                .lineLimit(1)
                            Text("轻点选择或添加节点")
                                .font(Theme.Typography.footnote)
                                .foregroundStyle(Theme.textSecondary)
                                .lineLimit(1)
                        }
                    }

                    Spacer(minLength: Theme.Spacing.xs)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.textTertiary)
                }
            }
            .padding(Theme.Spacing.md)
            .cardStyle()
            .contentShape(RoundedRectangle(cornerRadius: Theme.Radius.large, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityHint("打开节点选择面板")
    }

    // MARK: - 流量

    private var trafficCard: some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.md) {
            HStack {
                Label("实时流量", systemImage: "chart.xyaxis.line")
                    .font(Theme.Typography.captionStrong)
                    .foregroundStyle(Theme.textSecondary)
                Spacer()
                TagBadge("最近 60 秒", color: Theme.textTertiary)
            }

            HStack(spacing: 0) {
                rateBlock(
                    title: "下行",
                    icon: "arrow.down",
                    value: TrafficStats.formatRate(tunnel.downRate),
                    color: Theme.download
                )
                Rectangle()
                    .fill(Theme.divider)
                    .frame(width: 1, height: 42)
                rateBlock(
                    title: "上行",
                    icon: "arrow.up",
                    value: TrafficStats.formatRate(tunnel.upRate),
                    color: Theme.upload
                )
            }

            SpeedChartView(samples: tunnel.samples)

            VStack(spacing: Theme.Spacing.xs) {
                KeyValueRow(title: "累计接收", value: tunnel.totalReceivedText)
                KeyValueRow(title: "累计发送", value: tunnel.totalSentText)
            }
        }
        .padding(Theme.Spacing.md)
        .cardStyle()
    }

    private func rateBlock(title: String, icon: String, value: String, color: Color) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: Theme.Spacing.xxs) {
                Image(systemName: icon)
                    .font(.system(size: 10, weight: .bold))
                Text(title)
                    .font(Theme.Typography.footnote)
            }
            .foregroundStyle(color)
            Text(value)
                .font(Theme.Typography.metric)
                .foregroundStyle(Theme.textPrimary)
                .minimumScaleFactor(0.75)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - 提示与诊断

    /// 默认只显示摘要，按需展开最后 8 行，避免诊断日志撑长首页。
    private var traceCard: some View {
        VStack(spacing: 0) {
            HStack(spacing: Theme.Spacing.xs) {
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        isTraceExpanded.toggle()
                    }
                } label: {
                    HStack(spacing: Theme.Spacing.xs) {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 11, weight: .bold))
                            .rotationEffect(.degrees(isTraceExpanded ? 90 : 0))
                        Text("诊断日志")
                            .font(Theme.Typography.captionStrong)
                        Text("\(tunnel.tunnelTrace.count) 条")
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.textTertiary)
                    }
                    .foregroundStyle(Theme.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Button {
                    tunnel.reloadTrace()
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.textTertiary)
                        .frame(width: 30, height: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("刷新诊断日志")
            }
            .padding(.horizontal, Theme.Spacing.md)
            .padding(.vertical, Theme.Spacing.sm)

            if isTraceExpanded {
                Rectangle()
                    .fill(Theme.divider)
                    .frame(height: 1)

                VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                    KeyValueRow(title: "隧道扩展", value: tunnel.extensionPresent ? "已安装" : "缺失")
                    KeyValueRow(title: "App Group", value: tunnel.appGroupAvailable ? "可用" : "不可用")

                    if tunnel.tunnelTrace.isEmpty {
                        Text("暂无扩展日志，可轻点刷新按钮重新读取。")
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.textTertiary)
                    } else {
                        ForEach(Array(tunnel.tunnelTrace.suffix(8).enumerated()), id: \.offset) { entry in
                            Text(entry.element)
                                .font(Theme.Typography.mono)
                                .foregroundStyle(Theme.textSecondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                        }
                    }
                }
                .padding(Theme.Spacing.md)
                .transition(.opacity)
            }
        }
        .cardStyle(cornerRadius: Theme.Radius.medium)
    }
}

/// 首页当前节点卡片的快速切换面板。
@MainActor
private struct NodePickerSheet: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale

    var body: some View {
        NavigationStack {
            Group {
                if store.nodes.isEmpty {
                    EmptyStateView(
                        systemName: "server.rack",
                        title: "还没有可用节点",
                        message: "请先在「节点」页手动添加，或从剪贴板导入分享链接。"
                    ) {
                        Button("知道了") { dismiss() }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                } else {
                    ScrollView {
                        VStack(spacing: Theme.Spacing.xs) {
                            ForEach(store.nodes) { node in
                                Button {
                                    Task { await tunnel.selectNode(node.id) }
                                    dismiss()
                                } label: {
                                    HStack(spacing: Theme.Spacing.sm) {
                                        IconTile(
                                            systemName: "server.rack",
                                            tint: store.selectedNodeID == node.id ? Theme.accent : Theme.idle,
                                            size: 38
                                        )
                                        VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                                            Text(node.displayName)
                                                .font(Theme.Typography.bodyStrong)
                                                .foregroundStyle(Theme.textPrimary)
                                                .lineLimit(1)
                                            Text("\(node.proto.displayName) · \(node.endpoint)")
                                                .font(Theme.Typography.footnote)
                                                .foregroundStyle(Theme.textSecondary)
                                                .lineLimit(1)
                                                .truncationMode(.middle)
                                        }
                                        Spacer(minLength: Theme.Spacing.xs)
                                        if store.selectedNodeID == node.id {
                                            Image(systemName: "checkmark.circle.fill")
                                                .foregroundStyle(Theme.accent)
                                        }
                                    }
                                    .padding(Theme.Spacing.sm)
                                    .cardStyle(cornerRadius: Theme.Radius.medium)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(Theme.Spacing.md)
                    }
                }
            }
            .appScreenBackground()
            .navigationTitle(appLocalized("选择节点", locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                }
            }
        }
        .tint(Theme.accent)
    }
}
