import Foundation

/// 解析完整 sing-box JSON 配置订阅的 `outbounds` 数组：
/// 支持 vless / vmess / trojan / hysteria2 / shadowsocks / anytls 真节点；
/// selector / urltest / direct / block / dns 及其它暂不支持的类型会跳过并计入失败/跳过列表（不生成节点）。
public enum SingBoxConfigParser {

    public static func looksLikeSingBox(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("{"), let data = trimmed.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return root["outbounds"] is [Any]
    }

    public static func parse(_ text: String) -> (nodes: [ProxyNode], failed: [String]) {
        guard let data = text.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let outbounds = root["outbounds"] as? [Any] else {
            return ([], ["不是有效的 sing-box JSON"])
        }
        var nodes: [ProxyNode] = []
        var failed: [String] = []
        for value in outbounds {
            guard let outbound = value as? [String: Any] else { continue }
            let type = (string(outbound["type"]) ?? "").lowercased()
            let tag = string(outbound["tag"]) ?? ""
            switch type {
            case "vless", "vmess", "trojan", "hysteria2", "shadowsocks", "anytls":
                if let node = makeNode(outbound, type: type) {
                    nodes.append(node)
                } else {
                    failed.append(tag.isEmpty ? type : tag)
                }
            case "selector", "urltest", "direct", "block", "dns", "fallback", "load_balance":
                // 策略组/内置出站：不是可用代理节点，计入跳过数量供 UI 给出可读提示。
                failed.append(tag.isEmpty ? type : "\(tag) [\(type)]")
            case "":
                continue
            default:
                // 其它暂不支持协议（wireguard/tuic/ssh/http/socks 等）显式计入跳过，不静默丢失。
                failed.append(tag.isEmpty ? type : "\(tag) [\(type)]")
            }
        }
        return (nodes, failed)
    }

    // MARK: - 节点映射

    private static func makeNode(_ ob: [String: Any], type: String) -> ProxyNode? {
        guard let server = nonEmpty(string(ob["server"])),
              let port = int(ob["server_port"]) ?? int(ob["port"]),
              port > 0, port <= 65535 else { return nil }
        let name = nonEmpty(string(ob["tag"])) ?? "\(server):\(port)"
        let tlsInfo = parseTLS(ob["tls"] as? [String: Any])
        let transport = parseTransport(ob["transport"] as? [String: Any])

        func tlsEnabled(defaultValue: Bool = false) -> Bool {
            if let raw = ob["tls"] as? [String: Any], let enabled = bool(raw["enabled"]) {
                return enabled || defaultValue // trojan/hysteria2/anytls 强制走 TLS
            }
            return defaultValue
        }

        switch type {
        case "vless":
            guard let uuid = nonEmpty(string(ob["uuid"])) else { return nil }
            return ProxyNode(
                name: name, proto: .vless, server: server, port: port,
                uuid: uuid, flow: nonEmpty(string(ob["flow"])), encryption: "none",
                network: transport.network, tlsEnabled: tlsEnabled(),
                sni: tlsInfo.sni, fingerprint: tlsInfo.fingerprint, alpn: tlsInfo.alpn,
                allowInsecure: tlsInfo.allowInsecure,
                realityEnabled: tlsInfo.realityEnabled, publicKey: tlsInfo.publicKey, shortID: tlsInfo.shortID,
                path: transport.path, host: transport.host, serviceName: transport.serviceName,
                remark: name, sourceName: "sing-box"
            )
        case "vmess":
            guard let uuid = nonEmpty(string(ob["uuid"])) else { return nil }
            return ProxyNode(
                name: name, proto: .vmess, server: server, port: port,
                uuid: uuid, network: transport.network, tlsEnabled: tlsEnabled(),
                sni: tlsInfo.sni, fingerprint: tlsInfo.fingerprint, alpn: tlsInfo.alpn,
                allowInsecure: tlsInfo.allowInsecure,
                alterId: int(ob["alter_id"]) ?? 0,
                vmessSecurity: nonEmpty(string(ob["security"])) ?? "auto",
                path: transport.path, host: transport.host, serviceName: transport.serviceName,
                remark: name, sourceName: "sing-box"
            )
        case "trojan":
            guard let password = nonEmpty(string(ob["password"])) else { return nil }
            return ProxyNode(
                name: name, proto: .trojan, server: server, port: port,
                network: transport.network, tlsEnabled: true,
                sni: tlsInfo.sni, fingerprint: tlsInfo.fingerprint, alpn: tlsInfo.alpn,
                allowInsecure: tlsInfo.allowInsecure,
                realityEnabled: tlsInfo.realityEnabled, publicKey: tlsInfo.publicKey, shortID: tlsInfo.shortID,
                password: password,
                path: transport.path, host: transport.host, serviceName: transport.serviceName,
                remark: name, sourceName: "sing-box"
            )
        case "hysteria2":
            let password = string(ob["password"]) ?? ""
            let obfsInfo = ob["obfs"] as? [String: Any]
            let obfsType = nonEmpty(string(obfsInfo?["type"]) ?? string(ob["obfs"]))
            let obfsPassword = nonEmpty(string(obfsInfo?["password"]) ?? string(ob["obfs_password"]))
            return ProxyNode(
                name: name, proto: .hysteria2, server: server, port: port,
                tlsEnabled: true,
                sni: tlsInfo.sni, fingerprint: tlsInfo.fingerprint, alpn: tlsInfo.alpn,
                allowInsecure: tlsInfo.allowInsecure,
                password: password, obfs: obfsType, obfsPassword: obfsPassword,
                upMbps: int(ob["up_mbps"]), downMbps: int(ob["down_mbps"]),
                remark: name, sourceName: "sing-box"
            )
        case "shadowsocks":
            guard let password = nonEmpty(string(ob["password"])),
                  let method = nonEmpty(string(ob["method"])) else { return nil }
            return ProxyNode(
                name: name, proto: .shadowsocks, server: server, port: port,
                tlsEnabled: false, password: password, method: method.lowercased(),
                remark: name, sourceName: "sing-box"
            )
        case "anytls":
            guard let password = nonEmpty(string(ob["password"])) else { return nil }
            return ProxyNode(
                name: name, proto: .anytls, server: server, port: port,
                tlsEnabled: true,
                sni: tlsInfo.sni, fingerprint: tlsInfo.fingerprint, alpn: tlsInfo.alpn,
                allowInsecure: tlsInfo.allowInsecure,
                realityEnabled: tlsInfo.realityEnabled, publicKey: tlsInfo.publicKey, shortID: tlsInfo.shortID,
                password: password,
                remark: name, sourceName: "sing-box"
            )
        default:
            return nil
        }
    }

    private static func parseTLS(_ tls: [String: Any]?) -> (
        sni: String?, fingerprint: String?, allowInsecure: Bool, alpn: [String]?,
        realityEnabled: Bool, publicKey: String?, shortID: String?
    ) {
        guard let tls else { return (nil, nil, false, nil, false, nil, nil) }
        let sni = nonEmpty(string(tls["server_name"]) ?? string(tls["sni"]))
        let insecure = bool(tls["insecure"]) ?? false
        let alpn = stringArray(tls["alpn"])
        let utls = tls["utls"] as? [String: Any]
        let utlsEnabled = bool(utls?["enabled"]) ?? (utls != nil)
        let fingerprint = utlsEnabled ? nonEmpty(string(utls?["fingerprint"])) : nil
        let reality = tls["reality"] as? [String: Any]
        let realityEnabled = bool(reality?["enabled"]) ?? (reality != nil)
        return (
            sni, fingerprint, insecure, alpn, realityEnabled,
            nonEmpty(string(reality?["public_key"])), nonEmpty(string(reality?["short_id"]))
        )
    }

    private static func parseTransport(_ transport: [String: Any]?) -> (network: String, path: String?, host: String?, serviceName: String?) {
        guard let transport else { return ("tcp", nil, nil, nil) }
        let type = (string(transport["type"]) ?? "tcp").lowercased()
        let headers = transport["headers"] as? [String: Any]
        let headerHost = nonEmpty(string(headers?["Host"]) ?? string(headers?["host"]))
        switch type {
        case "ws":
            let path = firstString(transport["path"])
            let host = headerHost ?? firstString(transport["host"])
            return ("ws", path, host, nil)
        case "grpc":
            return ("grpc", nil, nil, nonEmpty(string(transport["service_name"]) ?? string(transport["serviceName"])))
        case "http", "h2":
            return ("http", firstString(transport["path"]), firstString(transport["host"]), nil)
        case "httpupgrade":
            return ("httpupgrade", firstString(transport["path"]), headerHost ?? firstString(transport["host"]), nil)
        case "tcp", "":
            return ("tcp", nil, nil, nil)
        default:
            return (type, firstString(transport["path"]), headerHost ?? firstString(transport["host"]), nil)
        }
    }

    // MARK: - JSON helpers

    private static func nonEmpty(_ value: String?) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func string(_ value: Any?) -> String? {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return nil
    }

    private static func int(_ value: Any?) -> Int? {
        if let value = value as? Int { return value }
        if let value = value as? NSNumber { return value.intValue }
        if let value = value as? String { return Int(value.trimmingCharacters(in: .whitespacesAndNewlines)) }
        return nil
    }

    private static func bool(_ value: Any?) -> Bool? {
        if let value = value as? Bool { return value }
        if let value = value as? NSNumber { return value.boolValue }
        if let value = value as? String {
            let lower = value.lowercased()
            if ["true", "1", "yes"].contains(lower) { return true }
            if ["false", "0", "no"].contains(lower) { return false }
        }
        return nil
    }

    private static func stringArray(_ value: Any?) -> [String]? {
        guard let raw = value as? [Any] else {
            if let one = nonEmpty(string(value)) { return [one] }
            return nil
        }
        let values = raw.compactMap { nonEmpty(string($0)) }
        return values.isEmpty ? nil : values
    }

    private static func firstString(_ value: Any?) -> String? {
        if let array = value as? [Any] {
            for item in array { if let s = nonEmpty(string(item)) { return s } }
            return nil
        }
        return nonEmpty(string(value))
    }
}
