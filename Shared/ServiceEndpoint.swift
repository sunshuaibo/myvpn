import Foundation

/// 软件更新服务的地址约定。
///
/// 订阅属于机场运营者，更新通道属于软件开发者，两者必须独立配置。
/// App 内预置开发者更新地址，普通用户只需要填写自己的订阅链接。
public enum ServiceEndpoint {

    /// 本软件默认的更新通道。用户仍可在设置中改到其它自建更新服务。
    public static let defaultUpdateServer = "https://vpn.sunshuaibo.online/vpn"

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
