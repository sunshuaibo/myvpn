import Foundation

/// 解析 Clash / Clash Meta 订阅的 `proxies:` 列表。
///
/// 这是一个面向订阅文件的最小 YAML 子集解析器：支持块映射、块列表、
/// 常见 flow 映射 `{}` / 数组 `[]`、引号和嵌套 `ws-opts` / `grpc-opts` /
/// `reality-opts`。不支持锚点、复杂多行字符串和 merge key。
public enum ClashConfigParser {

    public static func looksLikeClash(_ text: String) -> Bool {
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let value = line.trimmingCharacters(in: .whitespaces)
            if value.hasPrefix("proxies:") { return true }
        }
        return false
    }

    public static func parse(_ text: String) -> (nodes: [ProxyNode], failed: [String]) {
        guard let root = MiniYAML.parse(text) as? [String: Any],
              let values = root["proxies"] as? [Any] else {
            return ([], ["未找到 proxies 列表"])
        }
        var nodes: [ProxyNode] = []
        var failed: [String] = []
        for value in values {
            guard let dictionary = value as? [String: Any] else { continue }
            if let node = makeNode(dictionary) {
                nodes.append(node)
            } else {
                let name = string(dictionary["name"]) ?? "未命名节点"
                failed.append(name)
            }
        }
        return (nodes, failed)
    }

    private static func makeNode(_ input: [String: Any]) -> ProxyNode? {
        func value(_ keys: String...) -> Any? {
            for key in keys where input[key] != nil { return input[key] }
            return nil
        }
        func string(_ value: Any?) -> String? {
            if let value = value as? String { return value }
            if let value = value as? NSNumber { return value.stringValue }
            return nil
        }
        func bool(_ value: Any?) -> Bool? {
            if let value = value as? Bool { return value }
            if let value = value as? NSNumber { return value.boolValue }
            if let value = value as? String {
                return ["true", "1", "yes"].contains(value.lowercased())
            }
            return nil
        }

        guard let type = string(value("type"))?.lowercased(),
              let server = string(value("server")), !server.isEmpty,
              let port = int(value("port")), port > 0, port <= 65535 else { return nil }

        let name = string(value("name")) ?? "\(server):\(port)"
        var network = (string(value("network")) ?? "tcp").lowercased()
        let tls = bool(value("tls")) ?? (type == "trojan" || type == "hysteria2" || type == "hy2" || type == "anytls")
        let sni = string(value("servername", "sni", "server-name"))
        let insecure = bool(value("skip-cert-verify")) ?? false
        let ws = value("ws-opts") as? [String: Any]
        let grpc = value("grpc-opts") as? [String: Any]
        let reality = value("reality-opts") as? [String: Any]
        let wsPath = string(ws?["path"])
        let wsHeaders = ws?["headers"] as? [String: Any]
        let wsHost = string(wsHeaders?["Host"]) ?? string(wsHeaders?["host"])
        let grpcService = string(grpc?["grpc-service-name"])
        if network == "ws", bool(ws?["v2ray-http-upgrade"]) == true { network = "httpupgrade" }
        let alpn = (value("alpn") as? [Any])?.compactMap { string($0) }.filter { !$0.isEmpty }
        let fingerprint = string(value("client-fingerprint"))
        let realityEnabled = bool(reality?["enabled"]) ?? (reality != nil)

        var node: ProxyNode?
        switch type {
        case "vless":
            guard let uuid = string(value("uuid")), !uuid.isEmpty else { return nil }
            node = ProxyNode(
                name: name, proto: .vless, server: server, port: port,
                uuid: uuid, flow: string(value("flow")), encryption: "none",
                network: network, tlsEnabled: tls,
                sni: sni, fingerprint: fingerprint, alpn: alpn,
                allowInsecure: insecure,
                realityEnabled: realityEnabled,
                publicKey: string(reality?["public-key"]),
                shortID: string(reality?["short-id"]),
                path: wsPath, host: wsHost, serviceName: grpcService,
                remark: name, sourceName: "Clash"
            )
        case "vmess":
            guard let uuid = string(value("uuid")), !uuid.isEmpty else { return nil }
            node = ProxyNode(
                name: name, proto: .vmess, server: server, port: port,
                uuid: uuid, network: network, tlsEnabled: tls,
                sni: sni, fingerprint: fingerprint, alpn: alpn,
                allowInsecure: insecure,
                alterId: int(value("alterId", "alter-id", "aid")) ?? 0,
                vmessSecurity: string(value("cipher", "security")) ?? "auto",
                path: wsPath, host: wsHost, serviceName: grpcService,
                remark: name, sourceName: "Clash"
            )
        case "trojan":
            guard let password = string(value("password")), !password.isEmpty else { return nil }
            node = ProxyNode(
                name: name, proto: .trojan, server: server, port: port,
                network: network, tlsEnabled: true,
                sni: sni, fingerprint: fingerprint, alpn: alpn,
                allowInsecure: insecure,
                realityEnabled: realityEnabled,
                publicKey: string(reality?["public-key"]),
                shortID: string(reality?["short-id"]),
                password: password,
                path: wsPath, host: wsHost, serviceName: grpcService,
                remark: name, sourceName: "Clash"
            )
        case "ss", "shadowsocks":
            guard let password = string(value("password")), !password.isEmpty,
                  let method = string(value("cipher")), !method.isEmpty else { return nil }
            node = ProxyNode(
                name: name, proto: .shadowsocks, server: server, port: port,
                tlsEnabled: false, password: password, method: method.lowercased(),
                remark: name, sourceName: "Clash"
            )
        case "hysteria2", "hy2":
            guard let password = string(value("password", "auth")), !password.isEmpty else { return nil }
            node = ProxyNode(
                name: name, proto: .hysteria2, server: server, port: port,
                tlsEnabled: true,
                sni: sni, fingerprint: fingerprint, alpn: alpn,
                allowInsecure: insecure, password: password,
                obfs: string(value("obfs")),
                obfsPassword: string(value("obfs-password")),
                upMbps: speedMbps(value("up")),
                downMbps: speedMbps(value("down")),
                remark: name, sourceName: "Clash"
            )
        case "anytls":
            guard let password = string(value("password")), !password.isEmpty else { return nil }
            node = ProxyNode(
                name: name, proto: .anytls, server: server, port: port,
                tlsEnabled: true,
                sni: sni, fingerprint: fingerprint, alpn: alpn,
                allowInsecure: insecure,
                realityEnabled: realityEnabled,
                publicKey: string(reality?["public-key"]),
                shortID: string(reality?["short-id"]),
                password: password,
                remark: name, sourceName: "Clash"
            )
        default:
            return nil
        }
        return node
    }

    /// Clash 带宽写法可为数字或 "100 Mbps" / "50" 等；提取首个整数（Mbps）。
    private static func speedMbps(_ value: Any?) -> Int? {
        if let number = value as? NSNumber { return number.intValue }
        guard let text = value as? String else { return nil }
        var digits = ""
        for character in text {
            if character.isNumber { digits.append(character) }
            else if !digits.isEmpty { break }
        }
        return Int(digits)
    }

    private static func string(_ value: Any?) -> String? {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return nil
    }

    private static func int(_ value: Any?) -> Int? {
        if let value = value as? Int { return value }
        if let value = value as? NSNumber { return value.intValue }
        if let value = value as? String { return Int(value) }
        return nil
    }
}

// MARK: - 最小 YAML

private enum MiniYAML {
    struct Line {
        let indent: Int
        let content: String
    }

    static func parse(_ text: String) -> Any? {
        var lines = prepare(text)
        guard !lines.isEmpty else { return nil }
        var index = 0
        return parseBlock(&lines, &index, indent: lines[0].indent)
    }

    private static func prepare(_ text: String) -> [Line] {
        var result: [Line] = []
        for raw in text.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n") {
            var line = raw.replacingOccurrences(of: "\t", with: "  ")
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty || trimmed == "---" || trimmed == "..." { continue }
            if trimmed.hasPrefix("#") { continue }
            line = stripComment(line)
            let content = line.trimmingCharacters(in: .whitespaces)
            guard !content.isEmpty else { continue }
            let indent = line.prefix { $0 == " " }.count
            result.append(Line(indent: indent, content: content))
        }
        return result
    }

    private static func stripComment(_ line: String) -> String {
        var quote: Character?
        var escaped = false
        for index in line.indices {
            let character = line[index]
            if escaped { escaped = false; continue }
            if character == "\\" && quote == "\"" { escaped = true; continue }
            if character == "\"" || character == "'" {
                if quote == character { quote = nil } else if quote == nil { quote = character }
                continue
            }
            if character == "#" && quote == nil {
                let previous = index == line.startIndex ? " " : line[line.index(before: index)]
                if previous == " " { return String(line[..<index]) }
            }
        }
        return line
    }

    private static func parseBlock(_ lines: inout [Line], _ index: inout Int, indent: Int) -> Any? {
        guard index < lines.count else { return nil }
        if lines[index].content.hasPrefix("-") {
            return parseList(&lines, &index, indent: indent)
        }
        return parseMap(&lines, &index, indent: indent)
    }

    private static func parseList(_ lines: inout [Line], _ index: inout Int, indent: Int) -> [Any] {
        var result: [Any] = []
        while index < lines.count, lines[index].indent == indent,
              lines[index].content.hasPrefix("-") {
            var rest = String(lines[index].content.dropFirst())
            rest = rest.trimmingCharacters(in: .whitespaces)
            index += 1
            if rest.isEmpty {
                if index < lines.count, lines[index].indent > indent {
                    result.append(parseBlock(&lines, &index, indent: lines[index].indent) ?? NSNull())
                } else {
                    result.append(NSNull())
                }
                continue
            }
            if rest.hasPrefix("{") || rest.hasPrefix("[") {
                result.append(FlowParser.parse(rest) ?? NSNull())
                continue
            }
            if let (key, value) = splitKeyValue(rest) {
                var map: [String: Any] = [:]
                if value.isEmpty {
                    if index < lines.count, lines[index].indent > indent {
                        map[key] = parseBlock(&lines, &index, indent: lines[index].indent) ?? NSNull()
                    } else {
                        map[key] = NSNull()
                    }
                } else {
                    map[key] = parseScalar(value)
                }
                while index < lines.count, lines[index].indent > indent {
                    let childIndent = lines[index].indent
                    if let more = parseMap(&lines, &index, indent: childIndent) as? [String: Any] {
                        for (k, v) in more { map[k] = v }
                    } else { break }
                }
                result.append(map)
            } else {
                result.append(parseScalar(rest))
            }
        }
        return result
    }

    private static func parseMap(_ lines: inout [Line], _ index: inout Int, indent: Int) -> [String: Any] {
        var result: [String: Any] = [:]
        while index < lines.count, lines[index].indent == indent,
              !lines[index].content.hasPrefix("-") {
            let content = lines[index].content
            guard let (key, value) = splitKeyValue(content) else {
                index += 1
                continue
            }
            index += 1
            if value.isEmpty {
                if index < lines.count, lines[index].indent > indent {
                    result[key] = parseBlock(&lines, &index, indent: lines[index].indent) ?? NSNull()
                } else {
                    result[key] = NSNull()
                }
            } else {
                result[key] = parseScalar(value)
            }
        }
        return result
    }

    private static func splitKeyValue(_ text: String) -> (String, String)? {
        var quote: Character?
        var escaped = false
        var depth = 0
        for index in text.indices {
            let character = text[index]
            if escaped { escaped = false; continue }
            if character == "\\" && quote == "\"" { escaped = true; continue }
            if character == "\"" || character == "'" {
                if quote == character { quote = nil } else if quote == nil { quote = character }
                continue
            }
            if quote != nil { continue }
            if character == "{" || character == "[" { depth += 1 }
            if character == "}" || character == "]" { depth -= 1 }
            if character == ":" && depth == 0 {
                let key = String(text[..<index]).trimmingCharacters(in: .whitespaces)
                let value = String(text[text.index(after: index)...]).trimmingCharacters(in: .whitespaces)
                return (unquote(key), value)
            }
        }
        return nil
    }

    private static func parseScalar(_ value: String) -> Any {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("{") || trimmed.hasPrefix("[") {
            return FlowParser.parse(trimmed) ?? trimmed
        }
        let unquoted = unquote(trimmed)
        if unquoted == "true" { return true }
        if unquoted == "false" { return false }
        if unquoted == "null" || unquoted == "~" { return NSNull() }
        if let integer = Int(unquoted) { return integer }
        return unquoted
    }

    private static func unquote(_ value: String) -> String {
        guard value.count >= 2,
              let first = value.first, let last = value.last,
              (first == "\"" && last == "\"") || (first == "'" && last == "'") else {
            return value
        }
        let body = String(value.dropFirst().dropLast())
        if first == "\"" {
            return body.replacingOccurrences(of: "\\\"", with: "\"")
                .replacingOccurrences(of: "\\n", with: "\n")
        }
        return body.replacingOccurrences(of: "''", with: "'")
    }
}

/// YAML 常见 inline 值：{ key: value, ... } 与 [a, b]
private enum FlowParser {
    static func parse(_ text: String) -> Any? {
        var parser = Parser(text)
        return parser.value()
    }

    private struct Parser {
        let characters: [Character]
        var index = 0

        init(_ text: String) { characters = Array(text) }

        mutating func value() -> Any? {
            skipSpaces()
            guard index < characters.count else { return nil }
            if characters[index] == "{" { return object() }
            if characters[index] == "[" { return array() }
            if characters[index] == "\"" || characters[index] == "'" { return quoted() }
            let start = index
            while index < characters.count, ![",", "}", "]"].contains(characters[index]) {
                index += 1
            }
            return scalar(String(characters[start..<index]).trimmingCharacters(in: .whitespaces))
        }

        mutating func object() -> [String: Any]? {
            guard characters[index] == "{" else { return nil }
            index += 1
            var result: [String: Any] = [:]
            while true {
                skipSpaces()
                if index < characters.count, characters[index] == "}" { index += 1; return result }
                guard let key = keyString() else { return nil }
                skipSpaces()
                guard index < characters.count, characters[index] == ":" else { return nil }
                index += 1
                result[key] = value()
                skipSpaces()
                if index < characters.count, characters[index] == "," { index += 1; continue }
                if index < characters.count, characters[index] == "}" { index += 1; return result }
                return nil
            }
        }

        mutating func array() -> [Any]? {
            guard characters[index] == "[" else { return nil }
            index += 1
            var result: [Any] = []
            while true {
                skipSpaces()
                if index < characters.count, characters[index] == "]" { index += 1; return result }
                result.append(value() ?? NSNull())
                skipSpaces()
                if index < characters.count, characters[index] == "," { index += 1; continue }
                if index < characters.count, characters[index] == "]" { index += 1; return result }
                return nil
            }
        }

        mutating func quoted() -> String? {
            let quote = characters[index]
            index += 1
            var result = ""
            while index < characters.count {
                let character = characters[index]
                index += 1
                if character == quote { return result }
                if character == "\\" && quote == "\"", index < characters.count {
                    result.append(characters[index])
                    index += 1
                } else {
                    result.append(character)
                }
            }
            return nil
        }

        mutating func keyString() -> String? {
            skipSpaces()
            if index < characters.count, characters[index] == "\"" || characters[index] == "'" {
                return quoted()
            }
            let start = index
            while index < characters.count, characters[index] != ":" { index += 1 }
            return String(characters[start..<index]).trimmingCharacters(in: .whitespaces)
        }

        mutating func skipSpaces() {
            while index < characters.count, characters[index].isWhitespace { index += 1 }
        }

        func scalar(_ value: String) -> Any {
            if value == "true" { return true }
            if value == "false" { return false }
            if value == "null" || value == "~" { return NSNull() }
            if let integer = Int(value) { return integer }
            return value
        }
    }
}
