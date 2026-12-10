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
    @State private var selection: RootTab = .home

    var body: some View {
        TabView(selection: $selection) {
            HomeView()
                .tabItem { Label("首页", systemImage: "shield.lefthalf.filled") }
                .tag(RootTab.home)

            NodesView()
                .tabItem { Label("节点", systemImage: "server.rack") }
                .tag(RootTab.nodes)

            SubscriptionsView()
                .tabItem { Label("订阅", systemImage: "arrow.triangle.2.circlepath") }
                .tag(RootTab.subscriptions)

            SettingsView()
                .tabItem { Label("设置", systemImage: "gearshape") }
                .tag(RootTab.settings)
        }
        .tint(Theme.accent)
        .background(Theme.background.ignoresSafeArea())
        .onAppear(perform: configureAppearance)
        .task {
            await refreshSubscriptionIfNeeded()
            await tunnel.bootstrap()
        }
    }

    /// iOS 16 使用 UIKit 外观保证 TabBar / NavigationBar 不会回退成浅色。
    private func configureAppearance() {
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
