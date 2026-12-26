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
    @State private var throughputNotes: [UUID: String] = [:]
    @State private var showSpeedDiagnostics = false
    @State private var isTesting = false
    @State private var latencyProgress: (done: Int, total: Int)?
    @State private var speedTask: Task<Void, Never>?
    @State private var toast: String?
    @State private var searchText = ""
    @State private var selectedProtocol: ProxyProtocol?
    @State private var selectedSource: NodeSource = .all
    @State private var sortByLatency = false
    @State private var showUntestedLabel = false

    private enum NodeSource: String, CaseIterable, Identifiable {
        case all
        case platform
        case subscription
        case manual

        var id: String { rawValue }
        var title: String {
            switch self {
            case .all: return "全部"
            case .platform: return "平台节点"
            case .subscription: return "我的订阅"
            case .manual: return "手动"
            }
        }
    }

    private enum NodeThroughputState {
        case running
        case done(download: ThroughputOutcome, upload: ThroughputOutcome?)
    }

    // MARK: - 来源 / 协议 / 搜索 三级过滤

    private func isPlatform(_ node: ProxyNode) -> Bool {
        node.isFree || node.sourceName == "平台免费"
    }

    private func isSubscription(_ node: ProxyNode) -> Bool {
        !isPlatform(node) && node.sourceName == "订阅"
    }

    private func isManual(_ node: ProxyNode) -> Bool {
        !isPlatform(node) && !isSubscription(node)
    }

    private func matchesSource(_ node: ProxyNode, _ source: NodeSource) -> Bool {
        switch source {
        case .all: return true
        case .platform: return isPlatform(node)
        case .subscription: return isSubscription(node)
        case .manual: return isManual(node)
        }
    }

    private func count(for source: NodeSource) -> Int {
        store.nodes.filter { matchesSource($0, source) }.count
    }

    private var sourceNodes: [ProxyNode] {
        store.nodes.filter { matchesSource($0, selectedSource) }
    }

    private var filteredNodes: [ProxyNode] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidates = sourceNodes.filter { node in
            if let selectedProtocol, node.proto != selectedProtocol { return false }
            guard !query.isEmpty else { return true }
            return node.displayName.localizedCaseInsensitiveContains(query)
                || node.endpoint.localizedCaseInsensitiveContains(query)
                || node.proto.displayName.localizedCaseInsensitiveContains(query)
                || (node.sourceName?.localizedCaseInsensitiveContains(query) ?? false)
        }
        guard sortByLatency else { return candidates }
        // 批测完成后按延迟升序；超时/失败/未测排最后；同延迟保持原始顺序（显式稳定排序）。
        return candidates.enumerated().sorted { lhs, rhs in
            let l = latencySortKey(lhs.element.id)
            let r = latencySortKey(rhs.element.id)
            if l.rank != r.rank { return l.rank < r.rank }
            if l.value != r.value { return l.value < r.value }
            return lhs.offset < rhs.offset
        }.map { $0.element }
    }

    private func latencySortKey(_ id: UUID) -> (rank: Int, value: Int) {
        switch latencies[id] {
        case .success(let milliseconds): return (0, milliseconds)
        case .timeout, .failed, .unsupported: return (1, 0)
        case nil: return (2, 0)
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

                        if sourceNodes.isEmpty {
                            sourceEmptyState
                        } else if filteredNodes.isEmpty {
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
                    .disabled(filteredNodes.isEmpty || isTesting || !SpeedTestConfig.current.enabled)
                    .accessibilityLabel("批量测速当前可见节点")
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
                                Label("批量测速", systemImage: "timer")
                            }
                            .disabled(filteredNodes.isEmpty || isTesting || !SpeedTestConfig.current.enabled)
                        }
                        Divider()
                        Button {
                            showSpeedDiagnostics = true
                        } label: {
                            Label("测速诊断", systemImage: "stethoscope")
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
            .onChange(of: count(for: .manual)) { newValue in
                if selectedSource == .manual && newValue == 0 {
                    withAnimation(.easeInOut(duration: 0.16)) { selectedSource = .all }
                }
            }
            .onChange(of: store.nodes.map(\.id)) { _ in
                // 节点列表刷新/订阅更新：恢复原顺序并清空一次性延迟/吞吐结果。
                cancelSpeedTest()
                latencies.removeAll()
                throughput.removeAll()
                throughputNotes.removeAll()
                sortByLatency = false
                showUntestedLabel = false
            }
            .onDisappear {
                // 离开节点页：取消未完成测试并清空本次停留的结果/排序。
                cancelSpeedTest()
                latencies.removeAll()
                throughput.removeAll()
                throughputNotes.removeAll()
                sortByLatency = false
                showUntestedLabel = false
            }
            .sheet(isPresented: $showEditor, onDismiss: { editingNode = nil }) {
                NodeEditorView(node: editingNode)
            }
            .sheet(isPresented: $showSpeedDiagnostics) {
                SpeedTestDiagnosticsSheet()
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
                withAnimation(.easeOut(duration: 0.18)) { toast = nil }
            }
        }
        .tint(Theme.accent)
    }

    // MARK: - 筛选与搜索

    private var availableSources: [NodeSource] {
        NodeSource.allCases.filter { $0 != .manual || count(for: .manual) > 0 }
    }

    private var filterControls: some View {
        VStack(spacing: 10) {
            sourceBar
            if !sourceNodes.isEmpty {
                AppSearchField(text: $searchText)
                    .onChange(of: searchText) { _ in sortByLatency = false }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Theme.Spacing.xs) {
                        FilterChip(title: "全部", isSelected: selectedProtocol == nil) {
                            selectedProtocol = nil
                            sortByLatency = false
                        }
                        ForEach(ProxyProtocol.allCases) { proto in
                            FilterChip(title: proto.displayName, isSelected: selectedProtocol == proto) {
                                selectedProtocol = proto
                                sortByLatency = false
                            }
                        }
                    }
                    .padding(.vertical, 1)
                }

                HStack(spacing: 8) {
                    Text("显示 \(filteredNodes.count) / \(sourceNodes.count) 个节点")
                        .font(.system(size: 12, weight: .regular))
                        .foregroundStyle(Color.white.opacity(0.50))
                    Spacer()
                    if isTesting {
                        Button("取消测速") { cancelSpeedTest() }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                        if isTesting, let progress = latencyProgress {
                            Text("测速中 \(progress.done) / \(progress.total)")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Theme.textSecondary)
                    } else {
                        Button(action: runLatencyTest) {
                            HStack(spacing: 6) {
                                if isTesting {
                                    ProgressView().controlSize(.small)
                                } else {
                                    Image(systemName: "speedometer")
                                }
                                Text(isTesting ? "正在测速" : "批量测速")
                            }
                        }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(filteredNodes.isEmpty || isTesting || !SpeedTestConfig.current.enabled)
                        .opacity(filteredNodes.isEmpty || !SpeedTestConfig.current.enabled ? 0.38 : 1)
                    }
                }
            }
        }
    }

    private var sourceBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                ForEach(availableSources) { source in
                    sourcePill(source)
                }
            }
            .padding(6)
        }
        .frame(height: 58)
        .background(
            ZStack {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(LinearGradient(colors: [Color(red: 34 / 255, green: 40 / 255, blue: 46 / 255).opacity(0.88), Color(red: 18 / 255, green: 22 / 255, blue: 28 / 255).opacity(0.94)], startPoint: .top, endPoint: .bottom))
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(.ultraThinMaterial)
                    .opacity(0.25)
            }
        )
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(Color.white.opacity(0.085), lineWidth: 1)
        )
        .shadow(color: Color.black.opacity(0.30), radius: 13, x: 0, y: 12)
    }

    private func sourcePill(_ source: NodeSource) -> some View {
        let isSelected = selectedSource == source
        let ink = Color(red: 4 / 255, green: 32 / 255, blue: 23 / 255)
        return Button {
            guard selectedSource != source else { return }
            withAnimation(.easeInOut(duration: 0.16)) {
                selectedSource = source
                sortByLatency = false
            }
        } label: {
            HStack(spacing: 5) {
                Text(source.title)
                    .font(.system(size: 13, weight: isSelected ? .bold : .semibold))
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                Text("\(count(for: source))")
                    .font(.system(size: 11, weight: .heavy, design: .rounded))
                    .padding(.horizontal, 5)
                    .frame(minWidth: 19, minHeight: 19)
                    .background(Capsule().fill(isSelected ? ink.opacity(0.16) : Color.white.opacity(0.075)))
                    .foregroundStyle(isSelected ? ink : Color.white.opacity(0.60))
            }
            .padding(.horizontal, 10)
            .frame(height: 44)
            .foregroundStyle(isSelected ? ink : Color.white.opacity(0.64))
            .background {
                RoundedRectangle(cornerRadius: 15, style: .continuous)
                    .fill(isSelected
                          ? AnyShapeStyle(LinearGradient(colors: [Color(red: 103 / 255, green: 234 / 255, blue: 190 / 255), Color(red: 76 / 255, green: 209 / 255, blue: 160 / 255), Color(red: 51 / 255, green: 201 / 255, blue: 150 / 255)], startPoint: .topLeading, endPoint: .bottomTrailing))
                          : AnyShapeStyle(Color.clear))
            }
            .overlay(
                RoundedRectangle(cornerRadius: 15, style: .continuous)
                    .strokeBorder(isSelected ? Color.white.opacity(0.24) : Color.clear, lineWidth: 1)
            )
            .shadow(color: isSelected ? Color(red: 76 / 255, green: 209 / 255, blue: 160 / 255).opacity(0.28) : .clear, radius: 7, x: 0, y: 5)
        }
        .buttonStyle(SourcePillButtonStyle())
        .accessibilityLabel("\(source.title)，\(count(for: source)) 个节点，\(isSelected ? "已选中" : "未选中")")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    // MARK: - 节点列表

    private var nodeList: some View {
        List {
            ForEach(filteredNodes) { node in
                row(node)
                    .padding(.horizontal, Theme.Spacing.md)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture { select(node) }
                    .contextMenu {
                        Button {
                            select(node)
                        } label: {
                            Label("设为当前节点", systemImage: "checkmark.circle")
                        }
                        .disabled(store.selectedNodeID == node.id)
                        Button {
                            runSingleTest(node, withLatency: true, withThroughput: false)
                        } label: {
                            Label("Ping（延迟）", systemImage: "timer")
                        }
                        Button {
                            runSingleTest(node, withLatency: false, withThroughput: true)
                        } label: {
                            Label("吞吐量测试（下载/上行 Mbps）", systemImage: "speedometer")
                        }
                        Button {
                            copyShareLink(node)
                        } label: {
                            Label("复制分享链接", systemImage: "doc.on.doc")
                        }
                        if !isPlatform(node) {
                            Divider()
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
                    .listRowInsets(EdgeInsets(top: 5, leading: 0, bottom: 5, trailing: 0))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                        if !isPlatform(node) {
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
        .id("\(selectedSource.rawValue)-\(sortByLatency)")
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
    }

    private func sourceTag(_ node: ProxyNode) -> (text: String, color: Color) {
        if isPlatform(node) { return ("平台免费", Color(red: 76 / 255, green: 209 / 255, blue: 160 / 255)) }
        if isSubscription(node) { return ("订阅", Color(red: 143 / 255, green: 198 / 255, blue: 1.0)) }
        return ("手动添加", Color.white.opacity(0.62))
    }

    private func row(_ node: ProxyNode) -> some View {
        let isSelected = store.selectedNodeID == node.id
        let latency = latencyText(node.id)
        let protocolColor = color(for: node.proto)
        let source = sourceTag(node)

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
                    TagBadge(source.text, color: source.color)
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

                if let state = throughput[node.id] {
                    throughputView(state, note: throughputNotes[node.id])
                }

                if isSelected {
                    Label("已选", systemImage: "checkmark.circle.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .labelStyle(.titleAndIcon)
                }

                Button {
                    // 行内「测速」只测延迟（Ping）；吞吐量测试在长按菜单中单独进行。
                    runSingleTest(node, withLatency: true, withThroughput: false)
                } label: {
                    Text("测速")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(Theme.accent.opacity(0.10), in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(isTesting || !SpeedTestConfig.current.enabled)
                .accessibilityLabel("Ping \(node.displayName)")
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
        .accessibilityHint("轻点选择，左滑编辑或删除，长按可 Ping 或做吞吐量测试")
    }

    // MARK: - 空态

    private var emptyState: some View {
        EmptyStateView(
            systemName: "server.rack",
            title: "还没有节点",
            message: "从订阅链接一键导入，或手动添加节点。"
        ) {
            VStack(spacing: Theme.Spacing.xs) {
                Button("手动添加节点") {
                    editingNode = nil
                    showEditor = true
                }
                .buttonStyle(PrimaryButtonStyle())

                Button("去订阅页导入") {
                    NotificationCenter.default.post(name: .openSubscriptionsTab, object: nil)
                }
                .buttonStyle(SecondaryButtonStyle(expands: true))
            }
            .frame(maxWidth: 280)
        }
        .padding(Theme.Spacing.lg)
    }

    @ViewBuilder private var sourceEmptyState: some View {
        switch selectedSource {
        case .subscription:
            VStack(spacing: Theme.Spacing.sm) {
                EmptyStateView(
                    systemName: "link",
                    title: "还没有导入订阅",
                    message: "在「订阅」页粘贴订阅链接，导入成功后节点会自动出现在这里。"
                ) {
                    Button("去订阅页") {
                        NotificationCenter.default.post(name: .openSubscriptionsTab, object: nil)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }
                Label("订阅地址仅保存在此设备", systemImage: "lock.fill")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.textTertiary)
            }
            .padding(.top, 50)
            .padding(.horizontal, Theme.Spacing.lg)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)

        case .platform:
            EmptyStateView(
                systemName: "icloud.slash",
                title: "暂时没有可用的平台节点",
                message: "平台免费节点未下发或获取失败，请检查网络后重试。"
            ) {
                Button("重新加载") {
                    Task { _ = await store.refreshFreeNodes() }
                }
                .buttonStyle(PrimaryButtonStyle())
            }
            .padding(.top, 50)
            .padding(.horizontal, Theme.Spacing.lg)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)

        default:
            EmptyStateView(
                systemName: "server.rack",
                title: "还没有节点",
                message: "从订阅链接一键导入，或手动添加节点。"
            ) {
                Button("手动添加节点") {
                    editingNode = nil
                    showEditor = true
                }
                .buttonStyle(PrimaryButtonStyle())
            }
            .padding(Theme.Spacing.lg)
        }
    }

    private var filteredEmptyState: some View {
        EmptyStateView(
            systemName: "magnifyingglass",
            title: "没有匹配的节点",
            message: "换个关键词，或清空筛选重试。"
        ) {
            Button("清空筛选") {
                searchText = ""
                selectedProtocol = nil
                sortByLatency = false
            }
            .buttonStyle(SecondaryButtonStyle())
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(.top, 45)
    }

    // MARK: - 展示辅助

    private func latencyText(_ id: UUID) -> (text: String, color: Color) {
        guard let outcome = latencies[id] else {
            return (showUntestedLabel ? "未测" : "待测", Theme.textTertiary)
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
        case .timeout: return ("超时/不可达", Theme.danger)
        case .failed: return ("连接失败", Theme.danger)
        case .unsupported: return ("该协议暂不支持测速", Theme.textTertiary)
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
        Task { await tunnel.selectNode(node.id) }
    }

    private func copyShareLink(_ node: ProxyNode) {
        guard let link = node.rawLink?.trimmingCharacters(in: .whitespacesAndNewlines), !link.isEmpty else {
            withAnimation { toast = appText("该节点没有原始分享链接") }
            return
        }
        UIPasteboard.general.string = link
        withAnimation { toast = appText("已复制分享链接") }
    }

    /// 单个节点：Ping / 吞吐量 / 完整单测共用；真实流量经临时 libbox 核心的本地 mixed 入站路由到目标节点。
    private func runSingleTest(_ node: ProxyNode, withLatency: Bool, withThroughput: Bool) {
        guard !isTesting else {
            toast = appText("测速进行中，请先取消或等待完成")
            return
        }
        guard SpeedTestConfig.current.enabled else {
            toast = appText("后台已关闭测速")
            return
        }
        isTesting = true
        latencyProgress = nil
        speedTask?.cancel()
        if withLatency { latencies[node.id] = nil }
        if withThroughput {
            throughput[node.id] = .running
            throughputNotes[node.id] = nil
            AppGroup.defaults.set("", forKey: "vpn.speedTestCore.lastTestNote")
        }
        speedTask = Task { @MainActor in
            let core = LibboxSpeedTestCore.shared
            if withLatency {
                let latency = await LatencyTester.measureNode(node, timeout: 5)
                guard !Task.isCancelled else { return }
                latencies[node.id] = latency
                if withThroughput {
                    switch latency {
                    case .success: break
                    case .unsupported:
                        throughput[node.id] = .done(download: .unsupported(appText("该协议暂不支持测速")), upload: nil)
                        isTesting = false; speedTask = nil; return
                    case .timeout:
                        throughput[node.id] = .done(download: .timeout, upload: nil)
                        isTesting = false; speedTask = nil; return
                    case .failed:
                        throughput[node.id] = .done(download: .failed, upload: nil)
                        isTesting = false; speedTask = nil; return
                    }
                }
            }
            guard withThroughput else {
                guard !Task.isCancelled else { return }
                isTesting = false; speedTask = nil; return
            }
            guard node.isValid else {
                throughput[node.id] = .done(download: .unsupported(appText("节点配置不完整，无法测速")), upload: nil)
                isTesting = false; speedTask = nil; return
            }
            do {
                let endpoints = try await core.start(nodes: [node])
                guard !Task.isCancelled else { return }
                let tag = LibboxSpeedTestCore.tag(index: 0, node: node)
                try await core.select(tag: tag)
                let config = SpeedTestConfig.current
                let download = await SpeedTestService.measureDownload(config: config, proxyPort: endpoints.inboundPort)
                guard !Task.isCancelled else { return }
                let upload = await SpeedTestService.measureUpload(config: config, proxyPort: endpoints.inboundPort)
                guard !Task.isCancelled else { return }
                throughput[node.id] = .done(download: download, upload: upload)
            } catch {
                guard !Task.isCancelled else { return }
                core.recordStartFailure(error)
                if tunnel.phase == .connected, store.selectedNodeID == node.id {
                    // 兜底降级：临时测速核心不可用时，当前已连接节点改走系统 VPN（URLSession 直连）测真实吞吐量。
                    let config = SpeedTestConfig.current
                    let download = await SpeedTestService.measureDownload(config: config)
                    guard !Task.isCancelled else { return }
                    let upload = await SpeedTestService.measureUpload(config: config)
                    guard !Task.isCancelled else { return }
                    throughput[node.id] = .done(download: download, upload: upload)
                    let note = appText("测速核心不可用，已改为测当前已连接节点：") + error.localizedDescription
                    throughputNotes[node.id] = note
                    let detail = AppGroup.defaults.string(forKey: "vpn.speedTestCore.lastTestNote") ?? ""
                    AppGroup.defaults.set(note + (detail.isEmpty ? "" : "\n" + detail), forKey: "vpn.speedTestCore.lastTestNote")
                } else {
                    let reason = appText("无法启动测速核心：") + error.localizedDescription
                    throughput[node.id] = .done(download: .unsupported(reason), upload: nil)
                    let note = appText("该节点未处于当前已连接状态，无法回退；请查看「测速诊断」。")
                    throughputNotes[node.id] = note
                    let detail = AppGroup.defaults.string(forKey: "vpn.speedTestCore.lastTestNote") ?? ""
                    AppGroup.defaults.set(reason + "\n" + note + (detail.isEmpty ? "" : "\n" + detail), forKey: "vpn.speedTestCore.lastTestNote")
                }
            }
            guard !Task.isCancelled else { return }
            core.stop()
            isTesting = false
            speedTask = nil
        }
    }

    /// 批量测速 = 只测延迟（Ping）：对当前最终可见列表快照（来源 ∩ 协议 ∩ 搜索），
    /// 由上到下严格逐个串行；每完成一个立即回填；全部完成后按延迟升序稳定排序（失败/未测最后）。
    /// 排序只改变显示顺序，不修改存储/订阅顺序，不改变选中节点；批量不测吞吐量。
    private func runLatencyTest() {
        guard !isTesting else { return }
        guard SpeedTestConfig.current.enabled else {
            toast = appText("后台已关闭测速")
            return
        }
        let snapshot = filteredNodes
        guard !snapshot.isEmpty else { return }
        isTesting = true
        sortByLatency = false
        showUntestedLabel = false
        for node in snapshot { latencies[node.id] = nil }
        latencyProgress = (0, snapshot.count)
        speedTask?.cancel()
        speedTask = Task { @MainActor in
            for (index, node) in snapshot.enumerated() {
                if Task.isCancelled { break }
                let latency = await LatencyTester.measureNode(node, timeout: 5)
                guard !Task.isCancelled else { break }
                latencies[node.id] = latency
                latencyProgress = (index + 1, snapshot.count)
            }
            if Task.isCancelled {
                return
            }
            latencyProgress = nil
            isTesting = false
            speedTask = nil
            // 全部节点逐个测完后，按延迟升序稳定排序；超时/失败排最后。
            withAnimation(.easeInOut(duration: 0.2)) { sortByLatency = true }
        }
    }

    private func cancelSpeedTest() {
        speedTask?.cancel()
        LibboxSpeedTestCore.shared.stop()
        if isTesting { showUntestedLabel = true }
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

    @ViewBuilder private func throughputView(_ state: NodeThroughputState, note: String?) -> some View {
        switch state {
        case .running:
            Text("测速中…")
                .font(.system(size: 9, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
        case .done(let download, let upload):
            VStack(alignment: .trailing, spacing: 2) {
                Text(throughputLabel(download, upload))
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(throughputColor(download))
                if let note, !note.isEmpty {
                    Text(note)
                        .font(.system(size: 8, weight: .regular))
                        .foregroundStyle(Theme.textTertiary)
                }
            }
            .multilineTextAlignment(.trailing)
            .lineLimit(nil)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: 168, alignment: .trailing)
            .onTapGesture { showSpeedDiagnostics = true }
        }
    }

    private func throughputColor(_ outcome: ThroughputOutcome) -> Color {
        switch outcome {
        case .success: return Theme.accent
        case .timeout, .failed, .httpError, .networkError: return Theme.danger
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
                case .httpError(let code): text += " ↑ HTTP \(code)"
                case .networkError(let detail): text += " ↑ " + detail
                case .unsupported(let reason): text += " ↑ " + reason
                case .cancelled: break
                }
            }
            return text
        case .timeout: return appText("↓ 超时/不可达")
        case .failed: return appText("↓ 连接失败")
        case .httpError(let code): return "HTTP \(code)"
        case .networkError(let detail): return appText("↓ 连接失败：") + detail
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
        } else {
            withAnimation { toast = "这些节点已经存在" }
        }
    }
}

private struct SourcePillButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(configuration.isPressed ? 0.88 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// 测速诊断：完整展示临时 libbox 核心最后一次启动记录（socket 路径长度/端口/就绪状态/错误）与最近一次测速失败摘要。
private struct SpeedTestDiagnosticsSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var lastStart: String = ""
    @State private var lastTest: String = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("临时测速核心最近启动记录")
                        .font(.headline)
                    Text(lastStart.isEmpty ? "暂无启动记录（尚未执行吞吐量测试，或设备未写入诊断）" : lastStart)
                        .font(.system(size: 12, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text("最近一次测速失败/降级摘要")
                        .font(.headline)
                    Text(lastTest.isEmpty ? "暂无失败记录" : lastTest)
                        .font(.system(size: 12, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text("完整错误可在行内直接阅读；点击行内吞吐结果也可打开本页。")
                        .font(.footnote)
                        .foregroundStyle(Theme.textTertiary)
                }
                .padding()
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("测速诊断")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("关闭") { dismiss() }
                }
            }
            .onAppear {
                lastStart = AppGroup.defaults.string(forKey: "vpn.speedTestCore.lastStart") ?? ""
                lastTest = AppGroup.defaults.string(forKey: "vpn.speedTestCore.lastTestNote") ?? ""
            }
        }
    }
}
