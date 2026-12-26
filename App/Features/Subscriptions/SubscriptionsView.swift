import SwiftUI
import UIKit

@MainActor
struct SubscriptionsView: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager
    @Environment(\.locale) private var locale

    @State private var urlText = ""
    @State private var showScanner = false
    @State private var isRefreshing = false
    @State private var successMessage: String?
    @State private var errorMessage: String?

    private let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        return formatter
    }()

    private var trimmedURL: String {
        urlText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var hasSavedURL: Bool {
        !trimmedURL.isEmpty && trimmedURL == store.settings.subscriptionURL
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Theme.Spacing.md) {
                    urlCard
                    refreshButton
                    statusCard

                    if let successMessage {
                        InlineNotice(
                            text: successMessage,
                            icon: "checkmark.circle.fill",
                            tint: Theme.accent
                        )
                    }
                    if let errorMessage {
                        InlineNotice(
                            text: errorMessage,
                            icon: "exclamationmark.circle.fill",
                            tint: Theme.danger
                        )
                    }

                    hintCard
                }
                .padding(Theme.Spacing.md)
                .padding(.bottom, Theme.Spacing.md)
            }
            .appScreenBackground()
            .keyboardDismissable()
            .navigationTitle(appLocalized("订阅", locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !AppGroup.defaults.bool(forKey: "vpn.uiHideScanQr") {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showScanner = true
                    } label: {
                        if #available(iOS 26.0, *) {
                            Image(systemName: "qrcode.viewfinder")
                                .font(.system(size: 17, weight: .semibold))
                                .foregroundStyle(Theme.accent)
                                .frame(width: 34, height: 34)
                                .glassEffect(.regular.interactive(), in: Circle())
                        } else {
                            Image(systemName: "qrcode.viewfinder")
                                .font(.system(size: 17, weight: .semibold))
                                .foregroundStyle(Theme.accent)
                                .frame(width: 34, height: 34)
                                .background(.ultraThinMaterial, in: Circle())
                                .overlay(Circle().strokeBorder(Color.white.opacity(0.12), lineWidth: 0.75))
                        }
                    }
                    .accessibilityLabel("扫描订阅二维码")
                }
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerSheet { code in
                    handleScannedCode(code)
                }
                .presentationDetents([.large])
            }
            .onAppear {
                urlText = store.settings.subscriptionURL
            }
        }
        .tint(Theme.accent)
    }

    // MARK: - 地址与刷新

    private var urlCard: some View {
        ThemedCard {
            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                HStack {
                    Label("订阅地址", systemImage: "link")
                        .font(Theme.Typography.headline)
                        .foregroundStyle(Theme.textPrimary)
                    Spacer()
                    if hasSavedURL {
                        TagBadge("已保存", color: Theme.accent, systemImage: "checkmark")
                    }
                }

                Text("保存用于获取节点列表的订阅链接。")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textSecondary)

                TextField("https://example.com/sub?token=...", text: $urlText, axis: .vertical)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .font(Theme.Typography.caption)
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(1...4)
                    .appInputStyle()

                HStack(spacing: Theme.Spacing.xs) {
                    Button {
                        if let text = UIPasteboard.general.string {
                            urlText = text.trimmingCharacters(in: .whitespacesAndNewlines)
                            successMessage = nil
                            errorMessage = nil
                        }
                    } label: {
                        Label("粘贴", systemImage: "doc.on.clipboard")
                    }
                    .buttonStyle(SecondaryButtonStyle(expands: true))

                    Button(action: saveURL) {
                        Label("保存地址", systemImage: "checkmark")
                    }
                    .buttonStyle(SecondaryButtonStyle(expands: true))
                }
            }
        }
    }

    private var refreshButton: some View {
        Button(action: refresh) {
            HStack(spacing: Theme.Spacing.xs) {
                if isRefreshing {
                    ProgressView()
                        .controlSize(.small)
                        .tint(Theme.onAccent)
                } else {
                    Image(systemName: "arrow.triangle.2.circlepath")
                }
                Text(isRefreshing ? "正在更新订阅…" : "立即刷新订阅")
            }
        }
        .buttonStyle(PrimaryButtonStyle())
        .disabled(isRefreshing)
        .accessibilityHint("拉取最新节点并替换旧订阅节点")
    }

    // MARK: - 状态

    private var statusCard: some View {
        ThemedCard {
            VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
                HStack(spacing: Theme.Spacing.sm) {
                    IconTile(systemName: "arrow.triangle.2.circlepath", size: 42)
                    VStack(alignment: .leading, spacing: Theme.Spacing.xxs) {
                        Text(store.subscription.profileTitle ?? appLocalized("节点订阅", locale: locale))
                            .font(Theme.Typography.headline)
                            .foregroundStyle(Theme.textPrimary)
                            .lineLimit(1)
                        Text("当前订阅状态")
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .padding(.bottom, Theme.Spacing.xxs)

                KeyValueRow(
                    title: "上次更新",
                    value: store.subscription.lastUpdated.map { dateFormatter.string(from: $0) }
                        ?? appLocalized("从未更新", locale: locale)
                )
                Divider().overlay(Theme.divider)
                KeyValueRow(title: "订阅节点", value: appNodeCount(store.subscription.nodeCount, locale: locale))
                Divider().overlay(Theme.divider)

                Toggle(isOn: Binding(
                    get: { store.settings.autoUpdateSubscription },
                    set: { value in
                        store.updateSettings { $0.autoUpdateSubscription = value }
                    }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("启动时自动刷新")
                            .font(Theme.Typography.body)
                        Text("打开应用后更新一次订阅")
                            .font(Theme.Typography.footnote)
                            .foregroundStyle(Theme.textTertiary)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .tint(Theme.accent)
            }
        }
    }

    private var hintCard: some View {
        ThemedCard(padding: Theme.Spacing.sm) {
            HStack(alignment: .top, spacing: Theme.Spacing.sm) {
                Image(systemName: "info.circle")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.textTertiary)
                    .padding(.top, 1)
                Text("订阅内容按 Base64 编码的分享链接解析。刷新会替换同来源的旧节点，手动添加的节点不受影响；请求不会附带本地节点或设置。")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: - 行为

    private func saveURL() {
        store.updateSettings { $0.subscriptionURL = trimmedURL }
        successMessage = trimmedURL.isEmpty ? "已清空订阅地址" : "订阅地址已保存"
        errorMessage = nil
    }

    /// 扫到二维码后只接受 http/https 订阅链接，自动填入并立即刷新。
    private func handleScannedCode(_ code: String) {
        let value = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: value),
              let scheme = url.scheme?.lowercased(),
              ["http", "https"].contains(scheme),
              url.host != nil else {
            showScanner = false
            successMessage = nil
            errorMessage = "二维码不是有效的订阅链接"
            return
        }
        urlText = value
        showScanner = false
        saveURL()
        refresh()
    }

    private func refresh() {
        guard !trimmedURL.isEmpty else {
            errorMessage = "请先填写订阅地址"
            successMessage = nil
            return
        }
        guard !isRefreshing else { return }

        isRefreshing = true
        successMessage = nil
        errorMessage = nil
        let url = trimmedURL

        Task { @MainActor in
            do {
                let result = try await SubscriptionService.fetch(urlString: url)
                store.replaceSubscriptionNodes(with: result.nodes, sourceName: "订阅")
                store.setSubscription(SubscriptionInfo(
                    url: url,
                    lastUpdated: Date(),
                    nodeCount: result.nodes.count,
                    profileTitle: result.title
                ))
                store.updateSettings { $0.subscriptionURL = url }
                if result.skipped.isEmpty {
                    successMessage = "已更新 \(result.nodes.count) 个节点"
                } else {
                    successMessage = "成功导入 \(result.nodes.count) 个节点，跳过 \(result.skipped.count) 条不支持的"
                }
                isRefreshing = false
                await tunnel.syncPreferences()
            } catch {
                errorMessage = error.localizedDescription
                isRefreshing = false
            }
        }
    }
}
