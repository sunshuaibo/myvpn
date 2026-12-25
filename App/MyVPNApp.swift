import SwiftUI

@main
@MainActor
struct MyVPNApp: App {
    @StateObject private var store: ConfigStore
    @StateObject private var tunnel: TunnelManager

    init() {
        let store = ConfigStore.shared
        BackgroundRefreshManager.shared.register()
        RuleSetInstaller.installIfNeeded()
        Self.prepareUITestDataIfNeeded(store: store)
        _store = StateObject(wrappedValue: store)
        _tunnel = StateObject(wrappedValue: TunnelManager(store: store))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .environmentObject(tunnel)
                .preferredColorScheme(.dark)
        }
    }

    /// UI 测试专用：只有测试进程显式设置环境变量时才注入确定性节点。
    /// 正常启动、Release 包和用户数据都不受影响。
    private static func prepareUITestDataIfNeeded(store: ConfigStore) {
#if DEBUG
        guard ProcessInfo.processInfo.environment["MYVPN_UITEST_SEED"] == "1" else { return }
        store.delete(at: IndexSet(integersIn: 0..<store.nodes.count))
        store.add([
            ProxyNode(
                name: "UI 测试节点",
                proto: .vless,
                server: "198.51.100.10",
                port: 443,
                uuid: "b831381d-6324-4d53-ad4f-8cda48b30811",
                flow: "xtls-rprx-vision",
                encryption: "none",
                network: "tcp",
                tlsEnabled: true,
                sni: "example.com",
                fingerprint: "chrome",
                realityEnabled: false
            )
        ])
#endif
    }
}
