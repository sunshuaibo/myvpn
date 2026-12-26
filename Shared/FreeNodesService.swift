import Foundation

/// 拉取平台下发的免费节点。接口返回与普通订阅相同的 Base64 分享链接。
public enum FreeNodesService {

    public static var endpoint: String {
        ServiceEndpoint.backendBase.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            + "/api/free-nodes"
    }

    public static func fetch(timeout: TimeInterval = 15) async throws -> [ProxyNode] {
        // UI 测试/演示模式：不请求生产平台节点接口（RootView 自动刷新、节点页与首页连接都会走这里）。
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw URLError(.cancelled) }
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

    /// 把拉取错误翻译成用户可读的中文原因（首页连接失败/后台刷新失败提示用）。
    public static func readableMessage(for error: Error) -> String {
        if let sub = error as? SubscriptionError {
            switch sub {
            case .invalidURL: return "免费节点服务地址无效"
            case .httpStatus(let code): return "服务器暂时不可用（HTTP \(code)），请稍后重试"
            case .emptyResult: return "暂时没有可用的免费节点，请稍后重试"
            case .decodeFailed: return "免费节点数据解析失败，请稍后重试"
            }
        }
        if let urlError = error as? URLError {
            switch urlError.code {
            case .timedOut: return "请求超时，请检查网络后重试"
            case .notConnectedToInternet, .networkConnectionLost, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed:
                return "网络不可用，请检查连接"
            default: return "网络请求失败，请稍后重试"
            }
        }
        return error.localizedDescription
    }

    /// 兼容旧调用：统一转给 ConfigStore.refreshFreeNodes（带去重/加载态/失败原因，失败保留本地缓存）。
    @MainActor
    public static func refresh(into store: ConfigStore) async {
        _ = await store.refreshFreeNodes()
    }
}
