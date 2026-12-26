import Foundation

/// 分享链接解析器。
/// 支持 vless:// / trojan:// / hysteria2://(hy2://) / ss://，
/// 既可解析单条链接，也可解析整段 base64 订阅内容或逐行粘贴的多条链接。
public enum LinkParser {

    // MARK: - 批量

    /// 解析一段文本，返回成功节点与失败行。
    /// - 若整段是 base64（订阅常见），先解码再逐行解析
    public static func parseMany(_ blob: String) -> (nodes: [ProxyNode], failed: [String]) {
        var nodes: [ProxyNode] = []
        var failed: [String] = []

        // 先处理 Base64 包裹的整段订阅（可能包含 sing-box JSON / Clash YAML / 分享链接）。
        let expanded = expandBase64IfNeeded(blob)
        let trimmedExpanded = expanded.trimmingCharacters(in: .whitespacesAndNewlines)
        if SingBoxConfigParser.looksLikeSingBox(trimmedExpanded) {
            return SingBoxConfigParser.parse(trimmedExpanded)
        }
        if ClashConfigParser.looksLikeClash(expanded) {
            let clash = ClashConfigParser.parse(expanded)
            if !clash.nodes.isEmpty || !clash.failed.isEmpty { return clash }
        }

        let text = expanded
        let lines = text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n")

        for rawLine in lines {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty else { continue }
            guard !line.hasPrefix("//"), !line.hasPrefix("#") else { continue }
            if let node = parse(line) {
                nodes.append(node)
            } else if line.contains("://") {
                failed.append(String(line.prefix(80)))
            }
        }
        return (nodes, failed)
    }

    /// 逐行解析，跳过非法行（给「从剪贴板导入」使用）
    public static func parseMultiple(_ text: String) -> [ProxyNode] {
        parseMany(text).nodes
    }

    // MARK: - 单条

    public static func parse(_ raw: String) -> ProxyNode? {
        let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let schemeEnd = line.range(of: "://") else { return nil }
        let scheme = line[line.startIndex..<schemeEnd.lowerBound].lowercased()
        var rest = String(line[schemeEnd.upperBound...])
        guard !rest.isEmpty else { return nil }

        // VMess 是 vmess://base64(JSON)，不是 userinfo@host 形式
        if scheme == "vmess" {
            return buildVMess(rest, raw: line)
        }

        // 1. fragment -> 备注
        var remark: String?
        if let hashIndex = rest.firstIndex(of: "#") {
            remark = percentDecode(String(rest[rest.index(after: hashIndex)...]))
            rest = String(rest[rest.startIndex..<hashIndex])
        }

        // 2. query
        var query: [String: String] = [:]
        if let qIndex = rest.firstIndex(of: "?") {
            query = parseQuery(String(rest[rest.index(after: qIndex)...]))
            rest = String(rest[rest.startIndex..<qIndex])
        }

        // 3. Shadowsocks 的 userinfo 段可能是整体 base64
        if scheme == "ss" {
            if let decoded = base64Decode(rest), decoded.contains("@") {
                rest = decoded
            }
        }

        // 4. userinfo@host:port
        guard let atIndex = rest.lastIndex(of: "@") else { return nil }
        let userinfo = percentDecode(String(rest[rest.startIndex..<atIndex]))
        let hostPort = String(rest[rest.index(after: atIndex)...])
        guard let (host, port) = splitHostPort(hostPort), !host.isEmpty else { return nil }

        let displayRemark = remark?.trimmingCharacters(in: .whitespaces)
        let fallbackName = "\(host):\(port)"
        let nodeName = (displayRemark?.isEmpty == false) ? displayRemark! : fallbackName

        switch scheme {
        case "vless":
            return buildVLESS(userinfo: userinfo, host: host, port: port, query: query,
                              remark: displayRemark, name: nodeName, raw: line)
        case "trojan":
            return buildTrojan(userinfo: userinfo, host: host, port: port, query: query,
                               remark: displayRemark, name: nodeName, raw: line)
        case "hysteria2", "hy2":
            return buildHysteria2(userinfo: userinfo, host: host, port: port, query: query,
                                  remark: displayRemark, name: nodeName, raw: line)
        case "ss":
            return buildShadowsocks(userinfo: userinfo, host: host, port: port, query: query,
                                    remark: displayRemark, name: nodeName, raw: line)
        case "anytls":
            return buildAnyTLS(userinfo: userinfo, host: host, port: port, query: query,
                               remark: displayRemark, name: nodeName, raw: line)
        default:
            return nil
        }
    }

    // MARK: - 各协议构造

    private static func buildVMess(_ payload: String, raw: String) -> ProxyNode? {
        let encoded = payload.split(separator: "#", maxSplits: 1).first.map(String.init) ?? payload
        guard let json = base64Decode(encoded),
              let data = json.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let server = stringValue(object["add"]), !server.isEmpty,
              let port = intValue(object["port"]), port > 0, port <= 65535,
              let uuid = stringValue(object["id"]), !uuid.isEmpty else {
            return nil
        }
        let name = stringValue(object["ps"]).flatMap { $0.isEmpty ? nil : $0 }
            ?? "\(server):\(port)"
        let network = (stringValue(object["net"]) ?? "tcp").lowercased()
        let tls = (stringValue(object["tls"]) ?? "").lowercased()
        let host = stringValue(object["host"])
        let path = stringValue(object["path"])
        var node = ProxyNode(
            name: name,
            proto: .vmess,
            server: server,
            port: port,
            uuid: uuid,
            network: network,
            tlsEnabled: tls == "tls" || tls == "true",
            password: nil
        )
        node.alterId = intValue(object["aid"]) ?? 0
        node.vmessSecurity = stringValue(object["scy"]) ?? stringValue(object["security"]) ?? "auto"
        node.sni = stringValue(object["sni"]) ?? stringValue(object["peer"])
        node.fingerprint = stringValue(object["fp"])
        node.host = host
        node.path = path
        if network == "grpc" {
            node.serviceName = path
        }
        node.allowInsecure = boolValue(object["allowInsecure"]) ?? boolValue(object["allowinsecure"]) ?? false
        node.rawLink = raw
        return node
    }

    private static func buildVLESS(userinfo: String, host: String, port: Int,
                                   query: [String: String], remark: String?,
                                   name: String, raw: String) -> ProxyNode? {
        guard !userinfo.isEmpty else { return nil }
        let security = (query["security"] ?? "none").lowercased()
        let isReality = security == "reality"
        let isTLS = security == "tls" || isReality

        var node = ProxyNode(
            name: name,
            proto: .vless,
            server: host,
            port: port,
            uuid: userinfo,
            flow: nil,
            encryption: query["encryption"] ?? "none",
            network: query["type"] ?? "tcp",
            tlsEnabled: isTLS
        )
        node.sni = nonEmpty(query["sni"]) ?? nonEmpty(query["peer"]) ?? nonEmpty(query["host"])
        node.fingerprint = nonEmpty(query["fp"]) ?? (isReality ? "chrome" : nil)
        node.realityEnabled = isReality
        node.publicKey = nonEmpty(query["pbk"])
        node.shortID = nonEmpty(query["sid"])
        node.allowInsecure = (query["allowinsecure"] == "1" || query["insecure"] == "1")
        node.path = nonEmpty(query["path"])
        node.host = nonEmpty(query["host"])
        node.serviceName = nonEmpty(query["servicename"])
        node.remark = remark
        node.rawLink = raw

        if let flow = nonEmpty(query["flow"]) {
            node.flow = flow
        } else if isReality && (node.network ?? "tcp") == "tcp" {
            // Reality + TCP 的默认传输流控
            node.flow = "xtls-rprx-vision"
        }
        return node
    }

    private static func buildTrojan(userinfo: String, host: String, port: Int,
                                    query: [String: String], remark: String?,
                                    name: String, raw: String) -> ProxyNode? {
        guard !userinfo.isEmpty else { return nil }
        var node = ProxyNode(
            name: name,
            proto: .trojan,
            server: host,
            port: port,
            network: query["type"] ?? "tcp",
            tlsEnabled: true,
            password: userinfo
        )
        node.sni = nonEmpty(query["sni"]) ?? nonEmpty(query["peer"]) ?? nonEmpty(query["host"])
        node.fingerprint = nonEmpty(query["fp"])
        node.allowInsecure = (query["allowinsecure"] == "1" || query["insecure"] == "1")
        node.path = nonEmpty(query["path"])
        node.host = nonEmpty(query["host"])
        node.serviceName = nonEmpty(query["servicename"])
        node.remark = remark
        node.rawLink = raw
        return node
    }

    private static func buildHysteria2(userinfo: String, host: String, port: Int,
                                       query: [String: String], remark: String?,
                                       name: String, raw: String) -> ProxyNode? {
        // hysteria2 的 userinfo 就是密码，可能为空（无认证）
        var node = ProxyNode(
            name: name,
            proto: .hysteria2,
            server: host,
            port: port,
            tlsEnabled: true,
            password: userinfo
        )
        node.sni = nonEmpty(query["sni"]) ?? nonEmpty(query["peer"])
        node.allowInsecure = (query["insecure"] == "1" || query["allowinsecure"] == "1")
        node.obfs = nonEmpty(query["obfs"])
        node.obfsPassword = nonEmpty(query["obfs-password"])
        node.remark = remark
        node.rawLink = raw
        return node
    }

    private static func buildShadowsocks(userinfo: String, host: String, port: Int,
                                         query: [String: String], remark: String?,
                                         name: String, raw: String) -> ProxyNode? {
        // userinfo 可能是明文 "method:password"，也可能是该段的 base64
        var credentials = userinfo
        if !credentials.contains(":") {
            if let decoded = base64Decode(credentials) {
                credentials = decoded
            }
        }
        let parts = credentials.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty else { return nil }
        var node = ProxyNode(
            name: name,
            proto: .shadowsocks,
            server: host,
            port: port,
            tlsEnabled: false,
            password: String(parts[1]),
            method: String(parts[0]).lowercased()
        )
        node.remark = remark
        node.rawLink = raw
        return node
    }

    private static func buildAnyTLS(userinfo: String, host: String, port: Int,
                                    query: [String: String], remark: String?,
                                    name: String, raw: String) -> ProxyNode? {
        guard !userinfo.isEmpty else { return nil }
        let security = (query["security"] ?? "tls").lowercased()
        let isReality = security == "reality"
        var node = ProxyNode(
            name: name, proto: .anytls, server: host, port: port,
            tlsEnabled: true, password: userinfo
        )
        node.sni = nonEmpty(query["sni"]) ?? nonEmpty(query["peer"]) ?? nonEmpty(query["host"])
        node.fingerprint = nonEmpty(query["fp"]) ?? (isReality ? "chrome" : nil)
        node.allowInsecure = (query["allowinsecure"] == "1" || query["insecure"] == "1")
        node.alpn = nonEmpty(query["alpn"])?.split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        node.realityEnabled = isReality
        node.publicKey = nonEmpty(query["pbk"])
        node.shortID = nonEmpty(query["sid"])
        node.remark = remark
        node.rawLink = raw
        return node
    }

    // MARK: - 工具

    private static func nonEmpty(_ value: String?) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func stringValue(_ value: Any?) -> String? {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return nil
    }

    private static func intValue(_ value: Any?) -> Int? {
        if let value = value as? Int { return value }
        if let value = value as? NSNumber { return value.intValue }
        if let value = value as? String { return Int(value) }
        return nil
    }

    private static func boolValue(_ value: Any?) -> Bool? {
        if let value = value as? Bool { return value }
        if let value = value as? NSNumber { return value.boolValue }
        if let value = value as? String {
            return ["1", "true", "yes"].contains(value.lowercased())
        }
        return nil
    }

    static func percentDecode(_ string: String) -> String {
        string.removingPercentEncoding ?? string
    }

    static func parseQuery(_ raw: String) -> [String: String] {
        var result: [String: String] = [:]
        for pair in raw.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard let keyPart = kv.first else { continue }
            let key = percentDecode(String(keyPart)).lowercased()
            let value = kv.count > 1 ? percentDecode(String(kv[1])) : ""
            result[key] = value
        }
        return result
    }

    static func splitHostPort(_ string: String) -> (String, Int)? {
        var s = string
        if s.hasPrefix("[") {
            guard let close = s.firstIndex(of: "]") else { return nil }
            let host = String(s[s.index(after: s.startIndex)..<close])
            let remainder = s[s.index(after: close)...]
            if remainder.hasPrefix(":") {
                guard let port = Int(remainder.dropFirst()) else { return nil }
                return (host, port)
            }
            return (host, 443)
        }
        guard let colon = s.lastIndex(of: ":") else {
            return s.isEmpty ? nil : (s, 443)
        }
        let host = String(s[s.startIndex..<colon])
        let portPart = String(s[s.index(after: colon)...])
        if portPart.isEmpty {
            return host.isEmpty ? nil : (host, 443)
        }
        guard let port = Int(portPart) else { return nil }
        return (host, port)
    }

    /// 整段 base64 订阅解码；不是 base64 时原样返回
    static func expandBase64IfNeeded(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return text }
        // 已经是明文分享链接 / sing-box JSON / Clash YAML，直接返回，避免误当 Base64 解码。
        if trimmed.contains("://") || trimmed.hasPrefix("{") || ClashConfigParser.looksLikeClash(trimmed) { return text }
        guard let decoded = base64Decode(trimmed) else { return text }
        let decodedTrimmed = decoded.trimmingCharacters(in: .whitespacesAndNewlines)
        if decoded.contains("://") || decodedTrimmed.hasPrefix("{") || ClashConfigParser.looksLikeClash(decoded) {
            return decoded
        }
        return text
    }

    static func base64Decode(_ string: String) -> String? {
        var s = string.trimmingCharacters(in: .whitespacesAndNewlines)
        s = s.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        // 补齐 padding
        let remainder = s.count % 4
        if remainder > 0 {
            s += String(repeating: "=", count: 4 - remainder)
        }
        guard let data = Data(base64Encoded: s, options: [.ignoreUnknownCharacters]) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
