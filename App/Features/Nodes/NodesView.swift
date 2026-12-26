import SwiftUI
import UIKit

@MainActor
struct NodesView: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager
    @Environment(\.locale) private var locale

    @State private var editingNode: ProxyNode?
    @State private var showEditor = false
    @State private var latencies: [UUID: LatencyTester.Outcome] = [:]
    @State private var throughput: [UUID: NodeThroughputState] = [:]
    @State private var isTesting = false
    @State private var latencyProgress: (done: Int, total: Int)?
    @State private var speedTask: Task<Void, Never>?
    @State private var toast: String?
    @State private var searchText = ""
    @State private var selectedProtocol: ProxyProtocol?

    private enum NodeThroughputState {
        case running
        case done(download: ThroughputOutcome, upload: ThroughputOutcome?)
    }

    private var filteredNodes: [ProxyNode] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        return store.nodes.filter { node in
            if let selectedProtocol, node.proto != selectedProtocol {
                return false
            }
            guard !query.isEmpty else { return true }
            return node.displayName.localizedCaseInsensitiveContains(query)
                || node.endpoint.localizedCaseInsensitiveContains(query)
                || node.proto.displayName.localizedCaseInsensitiveContains(query)
                || (node.sourceName?.localizedCaseInsensitiveContains(query) ?? false)
        }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.background.ignoresSafeArea()

                if store.nodes.isEmpty {
                    emptyState
                } else {
                    VStack(spacing: Theme.Spacing.sm) {
                        filterControls
                            .padding(.horizontal, Theme.Spacing.md)
                            .padding(.top, Theme.Spacing.xs)

                        if filteredNodes.isEmpty {
                            filteredEmptyState
                        } else {
                            nodeList
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                }
            }
            .navigationTitle(appLocalized("节点", locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: runLatencyTest) {
                        if isTesting {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "speedometer")
                        }
                    }
                    .disabled(store.nodes.isEmpty || isTesting || !SpeedTestConfig.current.enabled)
                    .accessibilityLabel("测试全部节点延迟")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if isUITestingBypass() || !AppGroup.defaults.bool(forKey: "vpn.uiHideAddNode") {
                            Button {
                                editingNode = nil
                                showEditor = true
                            } label: {
                                Label("手动添加", systemImage: "plus")
                            }
                        }
                        Button(action: importFromClipboard) {
                            Label("从剪贴板导入", systemImage: "doc.on.clipboard")
                        }
                        if !store.nodes.isEmpty {
                            Button(action: runLatencyTest) {
                                Label("测试全部延迟", systemImage: "timer")
                            }
                            .disabled(isTesting || !SpeedTestConfig.current.enabled)
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel("更多节点操作")
                }
            }
            .task {
                _ = await store.refreshFreeNodes()
            }
            .sheet(isPresented: $showEditor, onDismiss: { editingNode = nil }) {
                NodeEditorView(node: editingNode)
            }
            .overlay(alignment: .bottom) {
                if let toast {
                    AppToast(text: toast)
                        .padding(.bottom, Theme.Spacing.md)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .zIndex(1)
                }
            }
            .task(id: toast) {
                guard let currentToast = toast else { return }
                try? await Task.sleep(nanoseconds: 2_200_000_000)
                guard !Task.isCancelled, toast == currentToast else { return }
                withAnimation(.easeOut(duration: 0.18)) {
                    toast = nil
                }
            }
        }
        .tint(Theme.accent)
    }

    // MARK: - 筛选与搜索

    private var filterControls: some View {
        VStack(spacing: Theme.Spacing.sm) {
            AppSearchField(text: $searchText)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Theme.Spacing.xs) {
                    FilterChip(title: "全部", isSelected: selectedProtocol == nil) {
                        selectedProtocol = nil
                    }
                    ForEach(ProxyProtocol.allCases) { proto in
                        FilterChip(title: proto.displayName, isSelected: selectedProtocol == proto) {
                            selectedProtocol = proto
                        }
                    }
                }
                .padding(.vertical, 1)
            }

            HStack {
                Text("显示 \(filteredNodes.count) / \(store.nodes.count) 个节点")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textTertiary)
                Spacer()
                if isTesting {
                    Button("取消") { cancelSpeedTest() }
                        .buttonStyle(SecondaryButtonStyle())
                }
                Button(action: runLatencyTest) {
                    HStack(spacing: 6) {
                        if isTesting {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "speedometer")
                        }
                        if isTesting, let progress = latencyProgress {
                            Text("正在测速 \(progress.done)/\(progress.total)")
                        } else {
                            Text(isTesting ? "正在测速" : "批量测速")
                        }
                    }
                }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(isTesting || !SpeedTestConfig.current.enabled)
            }
        }
    }

    // MARK: - 节点列表

    private var nodeList: some View {
        List {
            ForEach(filteredNodes) { node in
                row(node)
                    .padding(.horizontal, Theme.Spacing.md)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        select(node)
                    }
                    .contextMenu {
                        Button {
                            select(node)
                        } label: {
                            Label("设为当前节点", systemImage: "checkmark.circle")
                        }
                        if !node.isFree {
                            Button {
                                editingNode = node
                                showEditor = true
                            } label: {
                                Label("编辑节点", systemImage: "pencil")
                            }
                            Divider()
                            Button(role: .destructive) {
                                store.delete(id: node.id)
                            } label: {
                                Label("删除节点", systemImage: "trash")
                            }
                        }
                    }
                    .listRowInsets(EdgeInsets(
                        top: 5,
                        leading: 0,
                        bottom: 5,
                        trailing: 0
                    ))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        if !node.isFree {
                            Button(role: .destructive) {
                                store.delete(id: node.id)
                            } label: {
                                Label("删除", systemImage: "trash")
                            }
                            Button {
                                editingNode = node
                                showEditor = true
                            } label: {
                                Label("编辑", systemImage: "pencil")
                            }
                            .tint(Theme.download)
                        }
                    }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
    }

    private func row(_ node: ProxyNode) -> some View {
        let isSelected = store.selectedNodeID == node.id
        let latency = latencyText(node.id)
        let protocolColor = color(for: node.proto)

        return HStack(spacing: Theme.Spacing.sm) {
            ZStack {
                Circle()
                    .fill(protocolColor.opacity(0.11))
                    .frame(width: 40, height: 40)
                Text(abbreviation(for: node.proto))
                    .font(.system(size: 11, weight: .bold, design: .rounded))
                    .foregroundStyle(protocolColor)
            }

            VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                Text(node.displayName)
                    .font(Theme.Typography.bodyStrong)
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(1)
                Text(node.endpoint)
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                HStack(spacing: 6) {
                    TagBadge(node.proto.displayName, color: protocolColor)
                    if node.isFree {
                        TagBadge("平台免费", color: Theme.accent)
                    } else if let sourceName = node.sourceName, !sourceName.isEmpty {
                        TagBadge(sourceName, color: Theme.textTertiary)
                    }
                }
                .padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(alignment: .trailing, spacing: Theme.Spacing.xs) {
                Text(LocalizedStringKey(latency.text))
                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                    .foregroundStyle(latency.color)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .frame(minWidth: 58)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(Capsule().fill(latency.color.opacity(0.09)))

                if isSelected {
                    Label("已选", systemImage: "checkmark.circle.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .labelStyle(.titleAndIcon)
                }
                if let state = throughput[node.id] {
                    throughputView(state)
                }
                Button {
                    runSingleSpeedTest(node)
                } label: {
                    Text("测速")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(Theme.accent.opacity(0.10), in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(isTesting || !SpeedTestConfig.current.enabled)
                .accessibilityLabel("测速 \(node.displayName)")
            }
        }
        .padding(Theme.Spacing.sm)
        .cardStyle(cornerRadius: Theme.Radius.medium)
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous)
                .strokeBorder(isSelected ? Theme.accent.opacity(0.42) : Color.clear, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityHint("轻点选择，左滑编辑或删除，长按查看更多操作")
    }

    // MARK: - 空态

    private var emptyState: some View {
        EmptyStateView(
            systemName: "server.rack",
            title: "还没有节点",
            message: "手动添加一个节点，或从剪贴板批量导入分享链接。"
        ) {
            VStack(spacing: Theme.Spacing.xs) {
                Button("手动添加节点") {
                    editingNode = nil
                    showEditor = true
                }
                .buttonStyle(PrimaryButtonStyle())

                Button("从剪贴板导入", action: importFromClipboard)
                    .buttonStyle(SecondaryButtonStyle(expands: true))
            }
            .frame(maxWidth: 280)
        }
        .padding(Theme.Spacing.lg)
    }

    private var filteredEmptyState: some View {
        EmptyStateView(
            systemName: "magnifyingglass",
            title: "没有匹配的节点",
            message: "试试其他关键词或协议，也可以清空当前筛选条件。"
        ) {
            Button("清空筛选") {
                searchText = ""
                selectedProtocol = nil
            }
            .buttonStyle(SecondaryButtonStyle())
        }
    }

    // MARK: - 展示辅助

    private func latencyText(_ id: UUID) -> (text: String, color: Color) {
        guard let outcome = latencies[id] else {
            return ("待测", Theme.textTertiary)
        }
        switch outcome {
        case .success(let milliseconds):
            let color: Color
            switch milliseconds {
            case ..<300: color = Theme.accent
            case ..<800: color = Theme.warning
            default: color = Theme.danger
            }
            return ("\(milliseconds) ms", color)
        case .timeout:
            return ("超时/不可达", Theme.danger)
        case .failed:
            return ("连接失败", Theme.danger)
        case .unsupported:
            return ("该协议暂不支持测速", Theme.textTertiary)
        }
    }

    private func color(for proto: ProxyProtocol) -> Color {
        switch proto {
        case .vless: return Theme.accent
        case .vmess: return Theme.accent
        case .hysteria2: return Theme.warning
        case .trojan: return Theme.download
        case .shadowsocks: return Theme.upload
        case .anytls: return Color(red: 0.62, green: 0.56, blue: 1.0)
        }
    }

    private func abbreviation(for proto: ProxyProtocol) -> String {
        switch proto {
        case .vless: return "VL"
        case .vmess: return "VM"
        case .hysteria2: return "H2"
        case .trojan: return "TR"
        case .shadowsocks: return "SS"
        case .anytls: return "AT"
        }
    }

    // MARK: - 行为

    private func select(_ node: ProxyNode) {
        // 已连接/连接中切换不同节点：自动重启隧道应用新节点；同一节点不重启；未连接只保存选择。
        Task { await tunnel.selectNode(node.id) }
    }

    private func runLatencyTest() {
        guard !isTesting, !store.nodes.isEmpty else { return }
        guard SpeedTestConfig.current.enabled else {
            toast = appText("后台已关闭测速")
            return
        }
        isTesting = true
        let nodes = filteredNodes.isEmpty ? store.nodes : filteredNodes
        latencyProgress = (0, nodes.count)
        speedTask?.cancel()
        speedTask = Task { @MainActor in
            let result = await LatencyTester.measureAll(nodes, timeout: 5) { done, total in
                latencyProgress = (done, total)
            }
            guard !Task.isCancelled else {
                clearSpeedTestState()
                return
            }
            latencies.merge(result) { _, new in new }
            // 真实吞吐量仅支持当前已连接节点（系统 VPN 隧道路由到该节点），其余节点给出明确说明而非假数据。
            let connectedID: UUID? = tunnel.phase == .connected ? store.selectedNodeID : nil
            if let connectedID, nodes.contains(where: { $0.id == connectedID }) {
                throughput[connectedID] = .running
                let config = SpeedTestConfig.current
                let download = await SpeedTestService.measureDownload(config: config)
                if Task.isCancelled { clearSpeedTestState(); return }
                let upload = await SpeedTestService.measureUpload(config: config)
                throughput[connectedID] = .done(download: download, upload: upload)
            }
            for node in nodes where node.id != connectedID {
                if latencies[node.id] != nil {
                    throughput[node.id] = .done(download: .unsupported(appText("仅支持当前已连接节点")), upload: nil)
                }
            }
            latencyProgress = nil
            isTesting = false
            speedTask = nil
        }
    }

    private func runSingleSpeedTest(_ node: ProxyNode) {
        guard !isTesting else { return }
        guard SpeedTestConfig.current.enabled else {
            toast = appText("后台已关闭测速")
            return
        }
        isTesting = true
        latencyProgress = nil
        throughput[node.id] = .running
        latencies[node.id] = nil
        speedTask?.cancel()
        speedTask = Task { @MainActor in
            let latency = await LatencyTester.measureNode(node, timeout: 5)
            guard !Task.isCancelled else { clearSpeedTestState(); return }
            latencies[node.id] = latency
            guard case .success = latency else {
                if case .unsupported = latency {
                    throughput[node.id] = .done(download: .unsupported(appText("该协议暂不支持测速")), upload: nil)
                } else {
                    throughput[node.id] = nil
                }
                isTesting = false
                speedTask = nil
                return
            }
            let connectedID: UUID? = tunnel.phase == .connected ? store.selectedNodeID : nil
            guard connectedID == node.id else {
                throughput[node.id] = .done(download: .unsupported(appText("仅支持当前已连接节点，请先连接后测速")), upload: nil)
                isTesting = false
                speedTask = nil
                return
            }
            let config = SpeedTestConfig.current
            let download = await SpeedTestService.measureDownload(config: config)
            if Task.isCancelled { clearSpeedTestState(); return }
            let upload = await SpeedTestService.measureUpload(config: config)
            throughput[node.id] = .done(download: download, upload: upload)
            isTesting = false
            speedTask = nil
        }
    }

    private func cancelSpeedTest() {
        speedTask?.cancel()
        clearSpeedTestState()
    }

    private func clearSpeedTestState() {
        let runningIDs = throughput.compactMap { id, state -> UUID? in
            if case .running = state { return id }
            return nil
        }
        for id in runningIDs { throughput[id] = nil }
        latencyProgress = nil
        isTesting = false
        speedTask = nil
    }

    @ViewBuilder private func throughputView(_ state: NodeThroughputState) -> some View {
        switch state {
        case .running:
            Text("测速中…")
                .font(.system(size: 9, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
        case .done(let download, let upload):
            Text(throughputLabel(download, upload))
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(throughputColor(download))
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
                .frame(maxWidth: 130, alignment: .trailing)
        }
    }

    private func throughputColor(_ outcome: ThroughputOutcome) -> Color {
        switch outcome {
        case .success: return Theme.accent
        case .timeout, .failed: return Theme.danger
        case .unsupported, .cancelled: return Theme.textTertiary
        }
    }

    private func throughputLabel(_ download: ThroughputOutcome, _ upload: ThroughputOutcome?) -> String {
        switch download {
        case .success(let value):
            var text = String(format: "↓ %.1f Mbps", value)
            if let upload {
                switch upload {
                case .success(let up): text += String(format: "  ↑ %.1f Mbps", up)
                case .timeout: text += appText(" ↑ 超时/不可达")
                case .failed: text += appText(" ↑ 连接失败")
                case .unsupported(let reason): text += " ↑ " + reason
                case .cancelled: break
                }
            }
            return text
        case .timeout: return appText("↓ 超时/不可达")
        case .failed: return appText("↓ 连接失败")
        case .unsupported(let reason): return reason
        case .cancelled: return appText("已取消")
        }
    }

    private func importFromClipboard() {
        guard let text = UIPasteboard.general.string, !text.isEmpty else {
            withAnimation { toast = "剪贴板是空的" }
            return
        }
        let parsed = LinkParser.parseMany(text)
        guard !parsed.nodes.isEmpty else {
            withAnimation { toast = "剪贴板里没有可识别的节点链接" }
            return
        }
        let added = store.add(parsed.nodes)
        if added > 0 {
            withAnimation { toast = "已导入 \(added) 个节点" }
            runLatencyTest()
        } else {
            withAnimation { toast = "这些节点已经存在" }
        }
    }
}
