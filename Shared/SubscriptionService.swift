import Foundation

public enum SubscriptionError: LocalizedError {
    case invalidURL
    case httpStatus(Int)
    case emptyResult
    case decodeFailed

    public var errorDescription: String? {
        switch self {
        case .invalidURL: return "订阅地址无效"
        case .httpStatus(let code): return "服务器返回 HTTP \(code)"
        case .emptyResult: return "订阅内容里没有解析到节点"
        case .decodeFailed: return "订阅内容无法解析"
        }
    }
}

public struct SubscriptionResult {
    public let nodes: [ProxyNode]
    public let title: String?
    public let rawText: String
    /// 被跳过的策略组/不支持的协议名称（用于「成功导入 N 个节点，跳过 M 条不支持的」提示）。
    public let skipped: [String]
}

/// 拉取订阅并解析为节点列表。仅做一次性 GET，不附带任何标识信息。
public enum SubscriptionService {

    public static func fetch(urlString: String, timeout: TimeInterval = 20) async throws -> SubscriptionResult {
        // UI 测试/演示模式：禁止订阅拉取（启动自动刷新、手动刷新都不会打生产/外部地址）。
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw URLError(.cancelled) }
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var components = URLComponents(string: trimmed), components.scheme != nil else {
            throw SubscriptionError.invalidURL
        }
        // 兼容机场常见的 &flag= 之类参数
        if components.path.isEmpty { components.path = "/" }
        guard let url = components.url else { throw SubscriptionError.invalidURL }

        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "GET"
        // 常见订阅需要这些头才会返回 base64 文本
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
        guard !parsed.nodes.isEmpty else {
            throw SubscriptionError.emptyResult
        }
        return SubscriptionResult(
            nodes: parsed.nodes,
            title: extractTitle(from: text),
            rawText: text,
            skipped: parsed.failed
        )
    }

    /// 订阅文件首行常带 "STATUS=..." / "REMARKS=..." 之类的注释
    private static func extractTitle(from text: String) -> String? {
        let expanded = LinkParser.expandBase64IfNeeded(text)
        for line in expanded.split(separator: "\n", maxSplits: 40, omittingEmptySubsequences: true) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            for prefix in ["# ", "//", "REMARKS=", "remarks="] where trimmed.hasPrefix(prefix) {
                let value = trimmed.dropFirst(prefix.count).trimmingCharacters(in: .whitespaces)
                if !value.isEmpty, !value.contains("://") {
                    return String(value.prefix(40))
                }
            }
        }
        return nil
    }
}
