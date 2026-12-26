import Foundation

/// 软件更新服务的地址约定。
///
/// 订阅属于机场运营者，更新通道属于软件开发者，两者必须独立配置。
/// App 内预置开发者更新地址，普通用户只需要填写自己的订阅链接。
public enum ServiceEndpoint {

    /// 自有后台，仅用于平台免费节点等客户端服务。
    /// UI 测试/演示模式下切到本机不可达地址（端口 9）：即使有调用点漏加守卫，也绝不会打到生产后端。
    public static var backendBase: String {
        if RuntimeEnvironment.isUITesting {
            return "http://127.0.0.1:9/uitest-network-disabled"
        }
        return "https://vpn.sunshuaibo.online/vpn"
    }

    /// 平台免费节点接口所用的后台根地址。
    public static var freeNodesBase: String { backendBase }

    /// 软件更新走 GitHub Releases，避免依赖后台补丁接口。
    public static let defaultUpdateServer = "https://api.github.com/repos/sunshuaibo/myvpn/releases/latest"

    /// 详情页，设置里作为只读入口展示。
    public static let releasesPage = "https://github.com/sunshuaibo/myvpn/releases"

    /// 规范化更新服务根地址：补 HTTPS、去尾部斜杠、去掉误填的 `/api`。
    public static func normalizedBase(_ raw: String) -> String? {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return nil }
        if !value.contains("://") { value = "https://" + value }

        guard var components = URLComponents(string: value),
              let scheme = components.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              components.host != nil else { return nil }

        var segments = components.path.split(separator: "/", omittingEmptySubsequences: true)
        if segments.last?.lowercased() == "api" { segments.removeLast() }
        components.path = segments.isEmpty ? "" : "/" + segments.joined(separator: "/")
        components.query = nil
        components.fragment = nil
        return components.string?.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }
}
