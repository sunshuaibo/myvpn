import CryptoKit
import Foundation

/// 平台免费节点缓存键（App Group）。ETag/响应版本/内容 hash 同时校验，304 或版本未变时完全不改本地状态。
public enum FreeNodesCacheKeys {
    public static let etag = "vpn.freeNodes.etag"
    public static let version = "vpn.freeNodes.version"
    public static let contentHash = "vpn.freeNodes.contentHash"
    public static let lastSyncAt = "vpn.freeNodes.lastSyncAt"
}

public struct FreeNodesFetchResult {
    public let notModified: Bool
    public let nodes: [ProxyNode]
    public let etag: String?
    public let version: String?
    public let contentHash: String?

    public init(notModified: Bool, nodes: [ProxyNode] = [], etag: String? = nil, version: String? = nil, contentHash: String? = nil) {
        self.notModified = notModified
        self.nodes = nodes
        self.etag = etag
        self.version = version
        self.contentHash = contentHash
    }
}

/// 后台 `freeNodesRefreshMinutes`：默认 60；0=关闭定时；其余夹到 5–1440 分钟。
public enum FreeNodesSyncConfig {
    public static let key = "vpn.freeNodesRefreshMinutes"

    public static var minutes: Int {
        guard AppGroup.defaults.object(forKey: key) != nil else { return 60 }
        let value = AppGroup.defaults.integer(forKey: key)
        if value == 0 { return 0 }
        return min(max(value, 5), 1440)
    }

    public static func apply(root: [String: Any]) {
        guard let number = root["freeNodesRefreshMinutes"] as? NSNumber else { return }
        let value: Int
        if number.intValue == 0 { value = 0 } else { value = min(max(number.intValue, 5), 1440) }
        AppGroup.defaults.set(value, forKey: key)
    }
}

/// 拉取平台下发的免费节点。接口返回与普通订阅相同的 Base64 分享链接，带 ETag / version 响应头。
public enum FreeNodesService {

    public static var endpoint: String {
        ServiceEndpoint.backendBase.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            + "/api/free-nodes"
    }

    /// 纯响应策略（可单测）：
    /// - 304 → notModified，不解析 body；
    /// - 200 且响应版本未变 / 内容 hash 未变 → notModified，不解析节点；
    /// - 只有 2xx 且内容确实变化才解析节点并返回 changed。
    public static func evaluateResponse(statusCode: Int,
                                        data: Data,
                                        etagHeader: String?,
                                        versionHeader: String?,
                                        previousVersion: String?,
                                        previousHash: String?) -> FreeNodesFetchResult {
        if statusCode == 304 {
            return FreeNodesFetchResult(notModified: true)
        }
        guard (200...299).contains(statusCode) else {
            return FreeNodesFetchResult(notModified: true) // 调用方先检查 HTTP 状态并抛错；此处防御
        }
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let normalizedVersion = versionHeader?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let normalizedVersion, !normalizedVersion.isEmpty, normalizedVersion == previousVersion {
            return FreeNodesFetchResult(notModified: true, etag: etagHeader, version: normalizedVersion, contentHash: hash)
        }
        if let previousHash, !previousHash.isEmpty, previousHash == hash {
            return FreeNodesFetchResult(notModified: true, etag: etagHeader, version: normalizedVersion, contentHash: hash)
        }
        guard let text = String(data: data, encoding: .utf8) else {
            return FreeNodesFetchResult(notModified: true, etag: etagHeader, version: normalizedVersion, contentHash: hash)
        }
        let parsed = LinkParser.parseMany(text)
        let nodes = parsed.nodes.map { node -> ProxyNode in
            var copy = node
            copy.isFree = true
            copy.sourceName = "平台免费"
            return copy
        }
        return FreeNodesFetchResult(notModified: false, nodes: nodes, etag: etagHeader, version: normalizedVersion, contentHash: hash)
    }

    public static func fetch(etag: String? = nil, previousVersion: String? = nil, previousHash: String? = nil, timeout: TimeInterval = 15) async throws -> FreeNodesFetchResult {
        // UI 测试/演示模式：不请求生产平台节点接口（RootView 自动刷新、节点页与首页连接都会走这里）。
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw URLError(.cancelled) }
        guard let url = URL(string: endpoint) else { throw SubscriptionError.invalidURL }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown"
        request.setValue("ios", forHTTPHeaderField: "X-App-Platform")
        request.setValue(version, forHTTPHeaderField: "X-App-Version")
        request.setValue("text/plain, */*", forHTTPHeaderField: "Accept")
        request.setValue("v2rayNG/1.9.0", forHTTPHeaderField: "User-Agent")
        if let etag, !etag.isEmpty {
            request.setValue(etag, forHTTPHeaderField: "If-None-Match")
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw SubscriptionError.decodeFailed }
        if http.statusCode == 304 {
            return FreeNodesFetchResult(notModified: true,
                                        etag: http.value(forHTTPHeaderField: "ETag") ?? etag,
                                        version: previousVersion)
        }
        guard (200...299).contains(http.statusCode) else {
            throw SubscriptionError.httpStatus(http.statusCode)
        }
        return evaluateResponse(statusCode: http.statusCode,
                                data: data,
                                etagHeader: http.value(forHTTPHeaderField: "ETag"),
                                versionHeader: http.value(forHTTPHeaderField: "X-Free-Nodes-Version"),
                                previousVersion: previousVersion,
                                previousHash: previousHash)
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
