import CryptoKit
import Foundation

public struct PatchMetadata: Equatable, Sendable {
    public let version: String
    public let url: String
    public let sha256: String
    public let size: Int?
    public let notes: String
    public let channel: String
    public let kind: String
    public let minAppVersion: String?

    public var isConfig: Bool { kind == "config" }
}

public enum UpdateServiceError: LocalizedError {
    case invalidServer
    case httpStatus(Int)
    case invalidResponse(String)
    case hashMismatch
    case incompatible(String)
    case disabledForUITesting

    public var errorDescription: String? {
        switch self {
        case .invalidServer: return "更新服务地址无效，请填写例如 http://服务器/vpn"
        case .httpStatus(let code): return "更新服务返回 HTTP \(code)"
        case .invalidResponse(let reason): return "更新响应无效：\(reason)"
        case .hashMismatch: return "补丁 SHA-256 校验不一致，已停止应用"
        case .incompatible(let version): return "该补丁要求 App 版本不低于 \(version)"
        case .disabledForUITesting: return "UI 测试/演示模式已禁用网络请求"
        }
    }
}

/// 远程补丁检查与安全应用。服务端只分发文件，iOS 不执行任何下载代码。
public enum UpdateService {

    public static func normalizedBase(_ raw: String) throws -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              ["http", "https"].contains(scheme),
              components.host != nil else {
            throw UpdateServiceError.invalidServer
        }
        components.query = nil
        components.fragment = nil
        var path = components.path
        while path.hasSuffix("/") { path.removeLast() }
        components.path = path
        return components.string ?? trimmed
    }

    public static func fetchLatest(server: String,
                                   channel: String = "stable",
                                   currentVersion: String) async throws -> PatchMetadata {
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw UpdateServiceError.disabledForUITesting }
        let trimmed = server.trimmingCharacters(in: .whitespacesAndNewlines)
        if isGitHubReleaseEndpoint(trimmed) {
            return try await fetchGitHubRelease(trimmed)
        }
        let base = try normalizedBase(trimmed)
        guard var components = URLComponents(string: base + "/api/patches/latest") else {
            throw UpdateServiceError.invalidServer
        }
        components.queryItems = [
            URLQueryItem(name: "channel", value: channel),
            URLQueryItem(name: "currentVersion", value: currentVersion),
        ]
        guard let url = components.url else { throw UpdateServiceError.invalidServer }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw UpdateServiceError.httpStatus(http.statusCode)
        }
        return try parseMetadata(data)
    }

    public static func isGitHubReleaseEndpoint(_ value: String) -> Bool {
        guard let url = URL(string: value), let host = url.host?.lowercased() else { return false }
        return host == "api.github.com" || (host == "github.com" && url.path.contains("/releases"))
    }

    private static func fetchGitHubRelease(_ endpoint: String) async throws -> PatchMetadata {
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw UpdateServiceError.disabledForUITesting }
        guard let url = URL(string: endpoint) else { throw UpdateServiceError.invalidServer }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("MyVPN-iOS", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw UpdateServiceError.httpStatus(http.statusCode)
        }
        return try parseGitHubRelease(data)
    }

    /// 解析 GitHub `/releases/latest` 响应，并优先选择 IPA 资产。
    public static func parseGitHubRelease(_ data: Data) throws -> PatchMetadata {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tag = root["tag_name"] as? String, !tag.isEmpty else {
            throw UpdateServiceError.invalidResponse("不是 GitHub Release")
        }
        let assets = (root["assets"] as? [[String: Any]]) ?? []
        let asset = assets.first(where: {
            ($0["name"] as? String)?.lowercased().hasSuffix(".ipa") == true
        }) ?? assets.first
        guard let asset,
              let download = asset["browser_download_url"] as? String,
              !download.isEmpty else {
            throw UpdateServiceError.invalidResponse("Release 中没有可下载资产")
        }
        let digest = (asset["digest"] as? String ?? "")
            .replacingOccurrences(of: "sha256:", with: "")
            .lowercased()
        return PatchMetadata(
            version: tag.hasPrefix("v") ? String(tag.dropFirst()) : tag,
            url: download,
            sha256: digest,
            size: asset["size"] as? Int,
            notes: (root["body"] as? String) ?? (root["name"] as? String) ?? "",
            channel: "stable",
            kind: "ipa",
            minAppVersion: nil
        )
    }

    /// 同时兼容服务端直接返回补丁对象和 { patch: {...} } 包装。
    public static func parseMetadata(_ data: Data) throws -> PatchMetadata {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw UpdateServiceError.invalidResponse("不是 JSON 对象")
        }
        let object = (root["patch"] as? [String: Any])
            ?? (root["data"] as? [String: Any])
            ?? root
        guard let version = object["version"] as? String, !version.isEmpty else {
            throw UpdateServiceError.invalidResponse("缺少 version")
        }
        let url = (object["url"] as? String)
            ?? (object["downloadURL"] as? String)
            ?? (object["downloadUrl"] as? String)
            ?? ""
        guard !url.isEmpty else { throw UpdateServiceError.invalidResponse("缺少下载地址") }
        let kind = (object["kind"] as? String)
            ?? (object["type"] as? String)
            ?? (url.lowercased().hasSuffix(".json") ? "config" : "package")
        return PatchMetadata(
            version: version,
            url: url,
            sha256: (object["sha256"] as? String ?? "").lowercased(),
            size: object["size"] as? Int,
            notes: object["notes"] as? String ?? "",
            channel: object["channel"] as? String ?? "stable",
            kind: kind,
            minAppVersion: object["minAppVersion"] as? String
        )
    }

    public static func downloadURL(for metadata: PatchMetadata, server: String) throws -> URL {
        let base = try normalizedBase(server)
        if let absolute = URL(string: metadata.url), absolute.scheme != nil {
            return absolute
        }
        if metadata.url.hasPrefix("/") {
            guard var originComponents = URLComponents(string: base) else {
                throw UpdateServiceError.invalidServer
            }
            originComponents.path = ""
            originComponents.query = nil
            guard let origin = originComponents.string,
                  let url = URL(string: origin + metadata.url) else {
                throw UpdateServiceError.invalidServer
            }
            return url
        }
        guard let url = URL(string: base + "/" + metadata.url) else {
            throw UpdateServiceError.invalidServer
        }
        return url
    }

    /// 版本按点分数字比较，忽略 -beta 等后缀。
    public static func isNewer(_ candidate: String, than current: String) -> Bool {
        let lhs = candidate.split(separator: "-").first.map(String.init) ?? candidate
        let rhs = current.split(separator: "-").first.map(String.init) ?? current
        let left = lhs.split(separator: ".").map { Int($0) ?? 0 }
        let right = rhs.split(separator: ".").map { Int($0) ?? 0 }
        for index in 0..<max(left.count, right.count) {
            let a = index < left.count ? left[index] : 0
            let b = index < right.count ? right[index] : 0
            if a != b { return a > b }
        }
        return false
    }

    /// 是否应该向用户展示这个补丁。
    /// 安装包只有严格高于当前版本才展示；配置补丁按是否已应用判断。
    public static func shouldOffer(_ metadata: PatchMetadata,
                                   currentVersion: String,
                                   lastAppliedConfig: String) -> Bool {
        if metadata.isConfig {
            return metadata.version != lastAppliedConfig
        }
        return isNewer(metadata.version, than: currentVersion)
    }

    public static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func downloadConfig(_ metadata: PatchMetadata,
                                      server: String,
                                      currentAppVersion: String) async throws -> [String: Any] {
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw UpdateServiceError.disabledForUITesting }
        guard metadata.isConfig else {
            throw UpdateServiceError.invalidResponse("该版本是安装包，不是配置补丁")
        }
        if let minimum = metadata.minAppVersion,
           isNewer(minimum, than: currentAppVersion) {
            throw UpdateServiceError.incompatible(minimum)
        }
        let url = try downloadURL(for: metadata, server: server)
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw UpdateServiceError.httpStatus(http.statusCode)
        }
        guard data.count <= 1_048_576 else {
            throw UpdateServiceError.invalidResponse("配置补丁超过 1MB")
        }
        if !metadata.sha256.isEmpty,
           sha256Hex(data) != metadata.sha256.lowercased() {
            throw UpdateServiceError.hashMismatch
        }
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw UpdateServiceError.invalidResponse("配置补丁不是 JSON 对象")
        }
        return object
    }

    /// 只应用白名单中的配置字段，不执行 JSON 里的其他内容。返回修改的字段数。
    @MainActor
    @discardableResult
    public static func applyConfig(_ patch: [String: Any], to store: ConfigStore) -> Int {
        let settings = (patch["settings"] as? [String: Any]) ?? patch
        var changes = 0

        if let rawMode = settings["routingMode"] as? String,
           let mode = RoutingMode(rawValue: rawMode) {
            store.updateSettings { $0.routingMode = mode }
            changes += 1
        }
        if let subscriptionURL = settings["subscriptionURL"] as? String {
            store.updateSettings { $0.subscriptionURL = subscriptionURL }
            changes += 1
        }
        if let advanced = settings["advanced"] as? [String: Any] {
            if let value = advanced["dohURL"] as? String, !value.isEmpty {
                store.updateSettings { $0.advanced.dohURL = value }
                changes += 1
            }
            if let value = advanced["localDNS"] as? String, !value.isEmpty {
                store.updateSettings { $0.advanced.localDNS = value }
                changes += 1
            }
            if let value = advanced["enableIPv6"] as? Bool {
                store.updateSettings { $0.advanced.enableIPv6 = value }
                changes += 1
            }
            if let value = advanced["bypassPrivateNetwork"] as? Bool {
                store.updateSettings { $0.advanced.bypassPrivateNetwork = value }
                changes += 1
            }
        }
        return changes
    }
}
