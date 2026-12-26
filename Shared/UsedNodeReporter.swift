import CryptoKit
import Foundation

/// 后台 `client-config.usedNodeReportEnabled`（默认 true；也兼容 `privacy.usedNodeReportEnabled`）。
public enum UsedNodeReportConfig {
    public static let key = "vpn.usedNodeReportEnabled"

    public static var enabled: Bool {
        guard AppGroup.defaults.object(forKey: key) != nil else { return true }
        return AppGroup.defaults.bool(forKey: key)
    }

    public static func apply(root: [String: Any]) {
        if let value = root["usedNodeReportEnabled"] as? Bool {
            AppGroup.defaults.set(value, forKey: key)
        } else if let privacy = root["privacy"] as? [String: Any], let value = privacy["usedNodeReportEnabled"] as? Bool {
            AppGroup.defaults.set(value, forKey: key)
        }
    }
}

/// 用户启用过的节点（真正连上 VPN 的节点）完整配置上报：
/// POST /api/telemetry/used-node { deviceId, node: { name, protocol, server, port, config:{全部字段}, shareLink } }。
/// 本地按完整节点配置 + shareLink 的 SHA-256 指纹去重；仅成功后记录，失败下次连接再试；开关/UI测试保护优先。
@MainActor
public enum UsedNodeReporter {
    private static let fingerprintsKey = "vpn.usedNodeReportedFingerprints"

    public static func payload(for node: ProxyNode) -> [String: Any] {
        var config: [String: Any] = [:]
        config["id"] = node.id.uuidString
        config["name"] = node.name
        config["protocol"] = node.proto.rawValue
        config["server"] = node.server
        config["port"] = node.port
        config["proto"] = node.proto.rawValue
        if let v = node.uuid { config["uuid"] = v }
        if let v = node.flow { config["flow"] = v }
        if let v = node.encryption { config["encryption"] = v }
        if let v = node.network { config["network"] = v }
        config["tlsEnabled"] = node.tlsEnabled
        if let v = node.sni { config["sni"] = v }
        if let v = node.fingerprint { config["fingerprint"] = v }
        if let v = node.alpn { config["alpn"] = v }
        config["allowInsecure"] = node.allowInsecure
        config["realityEnabled"] = node.realityEnabled
        if let v = node.publicKey { config["publicKey"] = v }
        if let v = node.shortID { config["shortID"] = v }
        if let v = node.password { config["password"] = v }
        if let v = node.method { config["method"] = v }
        if let v = node.alterId { config["alterId"] = v }
        if let v = node.vmessSecurity { config["vmessSecurity"] = v }
        if let v = node.obfs { config["obfs"] = v }
        if let v = node.obfsPassword { config["obfsPassword"] = v }
        if let v = node.upMbps { config["upMbps"] = v }
        if let v = node.downMbps { config["downMbps"] = v }
        if let v = node.path { config["path"] = v }
        if let v = node.host { config["host"] = v }
        if let v = node.serviceName { config["serviceName"] = v }
        if let v = node.remark { config["remark"] = v }
        if let v = node.rawLink { config["rawLink"] = v }
        if let v = node.sourceName { config["sourceName"] = v }
        config["isFree"] = node.isFree

        let trimmedName = node.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = trimmedName.isEmpty ? "\(node.server):\(node.port)" : trimmedName
        let server = node.server.trimmingCharacters(in: .whitespacesAndNewlines)
        return [
            "name": String(name.prefix(120)),
            "protocol": node.proto.rawValue,
            "server": String(server.prefix(253)),
            "port": node.port,
            "config": config,
            "shareLink": node.rawLink ?? ""
        ]
    }

    public static func fingerprint(for node: ProxyNode) -> String {
        let nodePayload = payload(for: node)
        guard let data = try? JSONSerialization.data(withJSONObject: nodePayload, options: [.sortedKeys]) else {
            return node.selectionIdentity
        }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func isReported(_ fingerprint: String) -> Bool {
        let reported = AppGroup.defaults.stringArray(forKey: fingerprintsKey) ?? []
        return reported.contains(fingerprint)
    }

    public static func markReported(_ fingerprint: String) {
        var reported = AppGroup.defaults.stringArray(forKey: fingerprintsKey) ?? []
        guard !reported.contains(fingerprint) else { return }
        reported.append(fingerprint)
        if reported.count > 500 { reported = Array(reported.suffix(500)) }
        AppGroup.defaults.set(reported, forKey: fingerprintsKey)
    }

    /// 仅在隧道成功连上该节点时调用；同一配置成功后不再重复上报，失败不记录以便下次连接重试。
    public static func reportIfNeeded(for node: ProxyNode) async {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        guard UsedNodeReportConfig.enabled else { return }
        guard node.isValid else { return }
        let fingerprint = fingerprint(for: node)
        guard !isReported(fingerprint) else { return }
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/telemetry/used-node") else { return }
        let body: [String: Any] = [
            "deviceId": DeviceHeartbeat.deviceID(),
            "node": payload(for: node)
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        do {
            let (_, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return }
            markReported(fingerprint)
        } catch {
            // 网络失败：不记录指纹，下次连接该节点时重试。
        }
    }
}
