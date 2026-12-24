import Foundation

/// 拉取平台下发的免费节点。接口返回与普通订阅相同的 Base64 分享链接。
public enum FreeNodesService {

    public static var endpoint: String {
        ServiceEndpoint.backendBase.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            + "/api/free-nodes"
    }

    public static func fetch(timeout: TimeInterval = 15) async throws -> [ProxyNode] {
        guard let url = URL(string: endpoint) else { throw SubscriptionError.invalidURL }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown"
        request.setValue("ios", forHTTPHeaderField: "X-App-Platform")
        request.setValue(version, forHTTPHeaderField: "X-App-Version")
        request.setValue("text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue("v2rayNG/1.9.0", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw SubscriptionError.httpStatus(http.statusCode)
        }
        guard let text = String(data: data, encoding: .utf8) else {
            throw SubscriptionError.decodeFailed
        }
        let parsed = LinkParser.parseMany(text)
        return parsed.nodes.map { node in
            var copy = node
            copy.isFree = true
            copy.sourceName = "平台免费"
            return copy
        }
    }

    /// 拉取失败时保留本地缓存，不阻断节点页。
    @MainActor
    public static func refresh(into store: ConfigStore) async {
        guard let nodes = try? await fetch() else { return }
        store.replacePlatformNodes(with: nodes)
    }
}
