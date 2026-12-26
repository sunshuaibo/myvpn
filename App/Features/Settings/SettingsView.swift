import SwiftUI
import UIKit

@MainActor
struct SettingsView: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager
    @Environment(\.locale) private var locale

    @State private var showExport = false
    @State private var showImport = false
    @State private var exportText = ""
    @State private var importText = ""
    @State private var importMessage: String?
    @State private var dohDraft = ""
    @State private var localDNSDraft = ""
    @State private var dnsCommitTask: Task<Void, Never>?
    @FocusState private var focusedDNSField: DNSField?
    @State private var showClearDataAlert = false
    @State private var isClearing = false
    @AppStorage("app.language") private var appLanguage = "system"
    @AppStorage("vpn.liveActivityEnabled") private var liveActivityEnabled = true

    private enum DNSField: Hashable {
        case doh
        case localDNS
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
            Form {
                routingSection
                Section {
                    NavigationLink { FeedbackView() } label: {
                        Label("问题反馈", systemImage: "bubble.left.and.bubble.right")
                    }
                } header: {
                    sectionHeader("帮助与支持", systemImage: "lifepreserver")
                }
                dnsSection
                autoConnectSection
                languageSection
                dataSection
                liveActivitySection
                if !AppGroup.defaults.bool(forKey: "vpn.uiHideUpdateButton") {
                    UpdateCenterView().id("update-center")
                }
                clearDataSection
                aboutSection
            }
            .scrollContentBackground(.hidden)
            .appScreenBackground()
            .keyboardDismissable()
            .navigationTitle(appLocalized("设置", locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                dohDraft = store.settings.advanced.dohURL
                localDNSDraft = store.settings.advanced.localDNS
            }
            .onChange(of: focusedDNSField) { newValue in
                if newValue == nil { scheduleDNSCommit() }
            }
            .sheet(isPresented: $showExport) {
                textSheet(title: "导出配置", text: exportText, actionTitle: "复制") {
                    UIPasteboard.general.string = exportText
                    showExport = false
                }
            }
            .sheet(isPresented: $showImport) {
                importSheet
            }
            .onReceive(NotificationCenter.default.publisher(for: .triggerUpdateCheck)) { _ in
                DispatchQueue.main.async {
                    withAnimation { proxy.scrollTo("update-center", anchor: .top) }
                }
            }
            }
        }
        .tint(Theme.accent)
    }

    private var liveActivitySection: some View {
        Section {
            Toggle("显示灵动岛与锁屏实时活动", isOn: $liveActivityEnabled)
                .tint(Theme.accent)
        } header: {
            sectionHeader("灵动岛", systemImage: "waveform.path.ecg")
        } footer: {
            Text("关闭后立即结束当前实时活动；重新打开时如果正在连接会自动恢复。")
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.textSecondary)
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    // MARK: - 分流

    private var routingSection: some View {
        Section {
            ForEach(RoutingMode.allCases) { mode in
            Button {
                store.updateSettings { $0.routingMode = mode }
                // 已连接时切换分流模式：自动重启隧道应用新规则（无需手动重连）。
                Task { await tunnel.applyTunnelSettingsChange() }
            } label: {
                    HStack(spacing: Theme.Spacing.sm) {
                        IconTile(
                            systemName: icon(for: mode),
                            tint: store.settings.routingMode == mode ? Theme.accent : Theme.idle,
                            size: 36
                        )
                        VStack(alignment: .leading, spacing: 3) {
                            Text(LocalizedStringKey(mode.displayName))
                                .font(Theme.Typography.bodyStrong)
                                .foregroundStyle(Theme.textPrimary)
                            Text(LocalizedStringKey(mode.detail))
                                .font(Theme.Typography.footnote)
                                .foregroundStyle(Theme.textSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: Theme.Spacing.xs)
                        if store.settings.routingMode == mode {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 18, weight: .semibold))
                                .foregroundStyle(Theme.accent)
                        }
                    }
                    .padding(.vertical, Theme.Spacing.xxs)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        } header: {
            sectionHeader("分流模式", systemImage: "arrow.triangle.branch")
        } footer: {
            Text("修改后会同步到已保存的 VPN 配置。")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    // MARK: - DNS 与网络

    private var dnsSection: some View {
        Section {
            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                Text("DoH 地址")
                    .font(Theme.Typography.captionStrong)
                    .foregroundStyle(Theme.textPrimary)
                TextField("https://1.1.1.1/dns-query", text: $dohDraft)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .font(Theme.Typography.caption)
                    .foregroundStyle(Theme.textPrimary)
                    .appInputStyle()
                    .focused($focusedDNSField, equals: .doh)
                    .onSubmit { commitDNS() }
            }
            .padding(.vertical, Theme.Spacing.xxs)

            VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
                Text("国内 DNS")
                    .font(Theme.Typography.captionStrong)
                    .foregroundStyle(Theme.textPrimary)
                TextField("223.5.5.5", text: $localDNSDraft)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.numbersAndPunctuation)
                    .font(Theme.Typography.caption)
                    .foregroundStyle(Theme.textPrimary)
                    .appInputStyle()
                    .focused($focusedDNSField, equals: .localDNS)
                    .onSubmit { commitDNS() }
            }
            .padding(.vertical, Theme.Spacing.xxs)

            Button("保存 DNS 设置") {
                scheduleDNSCommit()
            }
            .buttonStyle(SecondaryButtonStyle())

            settingToggle(
                title: "启用 IPv6",
                detail: "同时配置 IPv6 隧道地址与 DNS 策略",
                isOn: Binding(
                    get: { store.settings.advanced.enableIPv6 },
                    set: { value in
                        store.updateSettings { $0.advanced.enableIPv6 = value }
                        Task { await tunnel.applyTunnelSettingsChange() }
                    }
                )
            )

            settingToggle(
                title: "局域网与私有网段直连",
                detail: "避免本地设备与私有地址进入代理",
                isOn: Binding(
                    get: { store.settings.advanced.bypassPrivateNetwork },
                    set: { value in
                        store.updateSettings { $0.advanced.bypassPrivateNetwork = value }
                        Task { await tunnel.applyTunnelSettingsChange() }
                    }
                )
            )
        } header: {
            sectionHeader("域名解析与网络", systemImage: "network")
        } footer: {
            Text("全局/规则模式下域名默认走 DoH；开启「局域网与私有网段直连」只改变目标 IP 路由，不改变 DNS 走向。文本输入在失焦/回车/保存后约 0.9 秒应用；已连接时自动重启隧道使新设置生效。")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    // MARK: - 自动连接

    private var autoConnectSection: some View {
        Section {
            settingToggle(
                title: "启动时自动连接",
                detail: "允许系统按需规则恢复 VPN",
                isOn: Binding(
                    get: { store.settings.autoConnectOnLaunch },
                    set: { value in
                        store.updateSettings { $0.autoConnectOnLaunch = value }
                        Task { await tunnel.syncPreferences() }
                    }
                )
            )
            settingToggle(
                title: "仅 Wi-Fi 下自动连接",
                detail: "蜂窝网络下不触发自动连接",
                isOn: Binding(
                    get: { store.settings.autoConnectWifiOnly },
                    set: { value in
                        store.updateSettings { $0.autoConnectWifiOnly = value }
                        Task { await tunnel.syncPreferences() }
                    }
                )
            )
        } header: {
            sectionHeader("自动连接", systemImage: "bolt.horizontal.circle")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    // MARK: - 数据

    private var languageSection: some View {
        Section {
            Picker("语言", selection: $appLanguage) {
                Text("跟随系统").tag("system")
                Text("简体中文").tag("zh-Hans")
                Text("English").tag("en")
            }
        } header: {
            sectionHeader("语言", systemImage: "globe")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    private var dataSection: some View {
        Section {
            settingToggle(
                title: "显示流量统计",
                detail: "在首页展示实时曲线与累计流量",
                isOn: Binding(
                    get: { store.settings.showTrafficStats },
                    set: { value in
                        store.updateSettings { $0.showTrafficStats = value }
                    }
                )
            )

            Button(action: doExport) {
                actionLabel("导出配置", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(.plain)

            Button {
                importText = ""
                importMessage = nil
                showImport = true
            } label: {
                actionLabel("导入配置", systemImage: "square.and.arrow.down")
            }
            .buttonStyle(.plain)
        } header: {
            sectionHeader("数据与显示", systemImage: "externaldrive")
        } footer: {
            Text("导出的 JSON 包含全部节点与设置，请妥善保管其中的凭据。")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    // MARK: - 关于

    private var clearDataSection: some View {
        Section {
            Button {
                showClearDataAlert = true
            } label: {
                HStack(spacing: Theme.Spacing.sm) {
                    Image(systemName: "trash")
                        .font(.system(size: 15, weight: .medium))
                        .frame(width: 24)
                    Text(isClearing ? "正在清除…" : "清除本地数据")
                        .font(Theme.Typography.body)
                    Spacer()
                }
                .foregroundStyle(Theme.danger)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(isClearing)
        } header: {
            sectionHeader("本地数据", systemImage: "trash")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
        .alert("清除本地数据？", isPresented: $showClearDataAlert) {
            Button("取消", role: .cancel) {}
            Button("清除", role: .destructive) {
                isClearing = true
                Task { @MainActor in
                    await tunnel.removeVPNConfiguration()
                    store.clearAllData()
                    isClearing = false
                }
            }
        } message: {
            Text("将删除订阅、节点、设置、诊断日志和系统 VPN 配置，且无法恢复。")
        }
    }

    private var aboutSection: some View {
        Section {
            KeyValueRow(title: "版本", value: Bundle.main.appVersion)
            KeyValueRow(title: "节点数量", value: appNodeCount(store.nodes.count, locale: locale))
        } header: {
            sectionHeader("关于", systemImage: "info.circle")
        } footer: {
            Text("所有节点配置仅保存在本机 App Group 中。应用不包含统计、埋点、广告或崩溃上报 SDK。")
        }
        .listRowBackground(Theme.surface)
        .listRowSeparatorTint(Theme.divider)
    }

    // MARK: - 分区组件

    private func sectionHeader(_ title: String, systemImage: String) -> some View {
        Label(LocalizedStringKey(title), systemImage: systemImage)
            .font(Theme.Typography.captionStrong)
            .foregroundStyle(Theme.textSecondary)
    }

    private func settingToggle(title: String, detail: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 3) {
                Text(LocalizedStringKey(title))
                    .font(Theme.Typography.body)
                    .foregroundStyle(Theme.textPrimary)
                Text(LocalizedStringKey(detail))
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textSecondary)
            }
        }
        .tint(Theme.accent)
        .padding(.vertical, 2)
    }

    private func actionLabel(_ title: String, systemImage: String) -> some View {
        HStack(spacing: Theme.Spacing.sm) {
            Image(systemName: systemImage)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Theme.accent)
                .frame(width: 24)
            Text(LocalizedStringKey(title))
                .font(Theme.Typography.body)
                .foregroundStyle(Theme.textPrimary)
            Spacer()
            Image(systemName: "chevron.right")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.textTertiary)
        }
        .padding(.vertical, Theme.Spacing.xxs)
        .contentShape(Rectangle())
    }

    private func icon(for mode: RoutingMode) -> String {
        switch mode {
        case .global: return "globe"
        case .rule: return "list.bullet.rectangle"
        case .direct: return "arrow.left.and.right"
        }
    }

    // MARK: - 导入导出面板

    private func textSheet(
        title: String,
        text: String,
        actionTitle: String,
        action: @escaping () -> Void
    ) -> some View {
        NavigationStack {
            ScrollView {
                Text(text)
                    .font(Theme.Typography.mono)
                    .foregroundStyle(Theme.textSecondary)
                    .textSelection(.enabled)
                    .padding(Theme.Spacing.md)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .cardStyle(cornerRadius: Theme.Radius.medium)
                    .padding(Theme.Spacing.md)
            }
            .appScreenBackground()
            .navigationTitle(appLocalized(title, locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { showExport = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(actionTitle, action: action)
                }
            }
        }
        .tint(Theme.accent)
    }

    private var importSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Theme.Spacing.md) {
                    TextEditor(text: $importText)
                        .font(Theme.Typography.mono)
                        .foregroundStyle(Theme.textPrimary)
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 240)
                        .appInputStyle()

                    HStack(spacing: Theme.Spacing.xs) {
                        Button {
                            if let text = UIPasteboard.general.string {
                                importText = text
                            }
                        } label: {
                            Label("粘贴", systemImage: "doc.on.clipboard")
                        }
                        .buttonStyle(SecondaryButtonStyle())

                        Button(action: performImport) {
                            Label("导入", systemImage: "square.and.arrow.down")
                        }
                        .buttonStyle(PrimaryButtonStyle())
                    }

                    if let importMessage {
                        InlineNotice(
                            text: importMessage,
                            icon: importMessage.contains("成功") ? "checkmark.circle.fill" : "exclamationmark.circle.fill",
                            tint: importMessage.contains("成功") ? Theme.accent : Theme.danger
                        )
                    }
                }
                .padding(Theme.Spacing.md)
            }
            .appScreenBackground()
            .navigationTitle(appLocalized("导入配置", locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { showImport = false }
                }
            }
        }
        .tint(Theme.accent)
    }

    // MARK: - 行为

    private func commitDNS() {
        dnsCommitTask?.cancel()
        dnsCommitTask = nil
        let doh = dohDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        let local = localDNSDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        var changed = false
        store.updateSettings { settings in
            if !doh.isEmpty, settings.advanced.dohURL != doh { settings.advanced.dohURL = doh; changed = true }
            if !local.isEmpty, settings.advanced.localDNS != local { settings.advanced.localDNS = local; changed = true }
        }
        dohDraft = store.settings.advanced.dohURL
        localDNSDraft = store.settings.advanced.localDNS
        guard changed else { return }
        Task { await tunnel.applyTunnelSettingsChange() }
    }

    /// 文本输入防抖：失焦 / 保存按钮触发约 0.9 秒后提交一次；不逐字符重启。
    private func scheduleDNSCommit() {
        dnsCommitTask?.cancel()
        dnsCommitTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 900_000_000)
            guard !Task.isCancelled else { return }
            commitDNS()
        }
    }

    private func doExport() {
        do {
            exportText = try store.exportJSON()
            showExport = true
        } catch {
            exportText = "导出失败：\(error.localizedDescription)"
            showExport = true
        }
    }

    private func performImport() {
        let text = importText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            importMessage = "请先粘贴配置内容"
            return
        }
        do {
            try store.importJSON(text)
            importMessage = "导入成功，当前共 \(store.nodes.count) 个节点"
            Task { await tunnel.syncPreferences() }
        } catch {
            importMessage = error.localizedDescription
        }
    }
}

extension Bundle {
    var appVersion: String {
        let version = infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(version) (\(build))"
    }
}
