import SwiftUI
import UIKit

private enum RootTab: Int {
    case home
    case nodes
    case subscriptions
    case settings
}

@MainActor
struct RootView: View {
    @EnvironmentObject private var store: ConfigStore
    @EnvironmentObject private var tunnel: TunnelManager
    @AppStorage("app.language") private var appLanguage = "system"
    @Environment(\.scenePhase) private var scenePhase
    @State private var selection: RootTab = .home
    @State private var forceUpdateRequired = false
    @State private var showFeedbackFromNotification = false
    @State private var feedbackThreadId = 0
    @AppStorage("vpn.liveActivityEnabled") private var liveActivityEnabled = true

    private var selectedLocale: Locale {
        switch appLanguage {
        case "en": return Locale(identifier: "en")
        case "zh-Hans": return Locale(identifier: "zh-Hans")
        default: return Locale.current
        }
    }

    var body: some View {
        TabView(selection: $selection) {
            HomeView()
                .tabItem { Label("首页", systemImage: "shield.lefthalf.filled") }
                .tag(RootTab.home)

            NodesView()
                .tabItem { Label("节点", systemImage: "server.rack") }
                .tag(RootTab.nodes)

            if isUITestingBypass() || !AppGroup.defaults.bool(forKey: "vpn.uiHideSubscriptions") {
                SubscriptionsView()
                    .tabItem { Label("订阅", systemImage: "arrow.triangle.2.circlepath") }
                    .tag(RootTab.subscriptions)
            }

            SettingsView()
                .tabItem { Label("设置", systemImage: "gearshape") }
                .tag(RootTab.settings)
        }
        .tint(Theme.accent)
        .background(Theme.background.ignoresSafeArea())
        .environment(\.locale, selectedLocale)
        .onAppear(perform: configureAppearance)
        .task {
            // 启动即在后台拉取平台免费节点（与后续首页连接/节点页刷新共享同一任务，不阻塞首屏）。
            // UI 测试/演示模式不访问生产：Heartbeat/通知/免费节点/订阅/更新检查全部跳过。
            if !RuntimeEnvironment.isUITesting {
                Task { _ = await store.refreshFreeNodes() }
            }
            await refreshSubscriptionIfNeeded()
            await tunnel.bootstrap()
            if !RuntimeEnvironment.isUITesting {
                SystemNotificationManager.shared.start()
                BackgroundRefreshManager.shared.schedule()
                FeedbackCache.pruneExpired()
            }
            syncLiveActivity()
        }
        .task {
            // 平台免费节点定期同步：前台 App 或 VPN 连接期间按后台 freeNodesRefreshMinutes（默认 60，0 关闭）
            // 动态调度；每 15 秒读一次最新配置/上次同步时间，间隔变化即生效；后台被挂起时不要求。
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 15_000_000_000)
                if Task.isCancelled { break }
                guard !RuntimeEnvironment.productionNetworkDisabled else { continue }
                guard scenePhase == .active || tunnel.phase.isConnected else { continue }
                let minutes = FreeNodesSyncConfig.minutes
                guard minutes > 0 else { continue }
                let last = store.lastFreeNodesSyncAt ?? .distantPast
                if Date().timeIntervalSince(last) >= Double(minutes * 60) {
                    _ = await store.refreshFreeNodes()
                }
            }
        }
        .onChange(of: tunnel.phase) { _ in syncLiveActivity() }
        // 平台/订阅节点刷新后选中线路显示名可能由后台更新（如 US-Reality-… → USA）：同步刷新灵动岛/锁屏中的节点名。
        .onChange(of: store.selectedNode?.name) { _ in syncLiveActivity() }
        .onChange(of: liveActivityEnabled) { enabled in
            if enabled { syncLiveActivity() } else { VPNLiveActivityManager.stop() }
        }
        .task {
            while !Task.isCancelled {
                SystemNotificationManager.shared.refreshConfig()
                let required = ForceUpdatePolicy.isRequired()
                if required {
                    if tunnel.phase.isConnected { tunnel.disconnect() }
                    if !forceUpdateRequired {
                        let minimum = ForceUpdatePolicy.minimumVersion
                        SystemNotificationManager.shared.notifyUpdate(version: minimum.isEmpty ? "最新" : minimum)
                    }
                    forceUpdateRequired = true
                } else {
                    forceUpdateRequired = false
                }
                try? await Task.sleep(nanoseconds: 5_000_000_000)
            }
        }
        .fullScreenCover(isPresented: $forceUpdateRequired) {
            ForceUpdateView(minimumVersion: ForceUpdatePolicy.minimumVersion)
                .interactiveDismissDisabled()
        }
        .fullScreenCover(isPresented: $showFeedbackFromNotification) {
            NavigationStack { FeedbackView(initialThreadId: feedbackThreadId) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .openFeedbackFromNotification)) { note in
            feedbackThreadId = note.object as? Int ?? 0
            showFeedbackFromNotification = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .openUpdateFromNotification)) { _ in
            selection = .settings
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                NotificationCenter.default.post(name: .triggerUpdateCheck, object: nil)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .openSubscriptionsTab)) { _ in
            selection = .subscriptions
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active {
                DeviceHeartbeat.startAppHeartbeat()
                // 回到前台立即用最新流量刷新灵动岛/锁屏 Live Activity。
                syncLiveActivity()
                // 回到前台时自动刷新平台免费节点；失败保留已有节点/选择，只在无节点时提示。
                if !RuntimeEnvironment.isUITesting {
                    Task { _ = await store.refreshFreeNodes() }
                    FeedbackCache.pruneExpired()
                }
            } else {
                DeviceHeartbeat.stopAppHeartbeat()
                if phase == .background { BackgroundRefreshManager.shared.schedule() }
            }
        }
    }

    private func syncLiveActivity() {
        if liveActivityEnabled {
            // 灵动岛/锁屏只同步连接状态与节点名；首页实时速率仍由 tunnel.upRate/downRate 正常驱动，不受影响。
            VPNLiveActivityManager.sync(phase: tunnel.phase, nodeName: store.selectedNode?.name)
        } else {
            VPNLiveActivityManager.stop()
        }
    }

    /// iOS 16–18 使用 UIKit 外观保证 TabBar / NavigationBar 不回退成浅色。
    /// iOS 26+ 必须保留系统默认外观，才能使用原生 Liquid Glass。
    private func configureAppearance() {
        if #available(iOS 26.0, *) { return }

        let tabAppearance = UITabBarAppearance()
        tabAppearance.configureWithOpaqueBackground()
        tabAppearance.backgroundColor = UIColor(Theme.background)
        tabAppearance.shadowColor = UIColor(Theme.divider)

        let itemAppearance = UITabBarItemAppearance()
        itemAppearance.normal.iconColor = UIColor(Theme.textTertiary)
        itemAppearance.normal.titleTextAttributes = [
            .foregroundColor: UIColor(Theme.textTertiary),
        ]
        itemAppearance.selected.iconColor = UIColor(Theme.accent)
        itemAppearance.selected.titleTextAttributes = [
            .foregroundColor: UIColor(Theme.accent),
        ]
        tabAppearance.stackedLayoutAppearance = itemAppearance
        tabAppearance.inlineLayoutAppearance = itemAppearance
        tabAppearance.compactInlineLayoutAppearance = itemAppearance

        UITabBar.appearance().standardAppearance = tabAppearance
        UITabBar.appearance().scrollEdgeAppearance = tabAppearance

        let navAppearance = UINavigationBarAppearance()
        navAppearance.configureWithOpaqueBackground()
        navAppearance.backgroundColor = UIColor(Theme.background)
        navAppearance.shadowColor = .clear
        navAppearance.titleTextAttributes = [
            .foregroundColor: UIColor(Theme.textPrimary),
        ]
        navAppearance.largeTitleTextAttributes = [
            .foregroundColor: UIColor(Theme.textPrimary),
        ]
        UINavigationBar.appearance().standardAppearance = navAppearance
        UINavigationBar.appearance().scrollEdgeAppearance = navAppearance
        UINavigationBar.appearance().compactAppearance = navAppearance
    }

    /// 启动时按现有设置自动刷新订阅，不改动连接状态机。
    private func refreshSubscriptionIfNeeded() async {
        guard !RuntimeEnvironment.isUITesting else { return }
        guard store.settings.autoUpdateSubscription else { return }
        let url = store.settings.subscriptionURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !url.isEmpty else { return }
        guard let result = try? await SubscriptionService.fetch(urlString: url) else {
            Log.error("启动时刷新订阅失败")
            return
        }
        store.replaceSubscriptionNodes(with: result.nodes, sourceName: "订阅")
        store.setSubscription(SubscriptionInfo(
            url: url,
            lastUpdated: Date(),
            nodeCount: result.nodes.count,
            profileTitle: result.title
        ))
    }
}

extension Notification.Name {
    static let openSubscriptionsTab = Notification.Name("MyVPN.openSubscriptionsTab")
}
