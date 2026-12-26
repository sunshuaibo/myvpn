import Foundation

/// 支持的代理协议。后续新增协议时在此处扩展，并在 SingBoxConfigBuilder 中补充 outbound 生成。
public enum ProxyProtocol: String, Codable, CaseIterable, Identifiable, Sendable {
    case vless
    case vmess
    case hysteria2
    case trojan
    case shadowsocks
    case anytls

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .vless: return "VLESS"
        case .vmess: return "VMess"
        case .hysteria2: return "Hysteria2"
        case .trojan: return "Trojan"
        case .shadowsocks: return "Shadowsocks"
        case .anytls: return "AnyTLS"
        }
    }

    /// 默认端口
    public var defaultPort: Int {
        switch self {
        case .vless, .vmess, .trojan, .hysteria2, .anytls: return 443
        case .shadowsocks: return 8388
        }
    }
}

/// 一个节点。字段刻意保持扁平，方便直接映射成 sing-box outbound。
public struct ProxyNode: Codable, Identifiable, Hashable, Sendable {
    public var id: UUID
    public var name: String
    public var proto: ProxyProtocol
    public var server: String
    public var port: Int

    // VLESS
    public var uuid: String?
    public var flow: String?
    public var encryption: String?
    /// tcp / ws / grpc / http
    public var network: String?

    // 共用 TLS
    public var tlsEnabled: Bool
    public var sni: String?
    /// uTLS 指纹：chrome / safari / firefox / randomized ...
    public var fingerprint: String?
    /// TLS ALPN（如 ["h2", "http/1.1"]），sing-box tls.alpn / Clash alpn。
    public var alpn: [String]?
    public var allowInsecure: Bool

    // Reality
    public var realityEnabled: Bool
    public var publicKey: String?
    public var shortID: String?

    // Trojan / Hysteria2 / Shadowsocks
    public var password: String?
    public var method: String?
    /// VMess alterId 与加密方式
    public var alterId: Int?
    public var vmessSecurity: String?
    /// Hysteria2 混淆
    public var obfs: String?
    public var obfsPassword: String?
    /// Hysteria2 带宽（Mbps，可选）；对应 sing-box up_mbps/down_mbps 与 Clash up/down。
    public var upMbps: Int?
    public var downMbps: Int?

    // WS / gRPC 传输层
    public var path: String?
    public var host: String?
    public var serviceName: String?

    // 元数据
    public var remark: String?
    public var rawLink: String?
    public var sourceName: String?
    /// 平台下发的免费节点，不允许编辑或删除
    public var isFree: Bool

    public init(
        id: UUID = UUID(),
        name: String,
        proto: ProxyProtocol,
        server: String,
        port: Int,
        uuid: String? = nil,
        flow: String? = nil,
        encryption: String? = nil,
        network: String? = nil,
        tlsEnabled: Bool = true,
        sni: String? = nil,
        fingerprint: String? = nil,
        alpn: [String]? = nil,
        allowInsecure: Bool = false,
        realityEnabled: Bool = false,
        publicKey: String? = nil,
        shortID: String? = nil,
        password: String? = nil,
        method: String? = nil,
        alterId: Int? = nil,
        vmessSecurity: String? = nil,
        obfs: String? = nil,
        obfsPassword: String? = nil,
        upMbps: Int? = nil,
        downMbps: Int? = nil,
        path: String? = nil,
        host: String? = nil,
        serviceName: String? = nil,
        remark: String? = nil,
        rawLink: String? = nil,
        sourceName: String? = nil,
        isFree: Bool = false
    ) {
        self.id = id
        self.name = name
        self.proto = proto
        self.server = server
        self.port = port
        self.uuid = uuid
        self.flow = flow
        self.encryption = encryption
        self.network = network
        self.tlsEnabled = tlsEnabled
        self.sni = sni
        self.fingerprint = fingerprint
        self.alpn = alpn
        self.allowInsecure = allowInsecure
        self.realityEnabled = realityEnabled
        self.publicKey = publicKey
        self.shortID = shortID
        self.password = password
        self.method = method
        self.alterId = alterId
        self.vmessSecurity = vmessSecurity
        self.obfs = obfs
        self.obfsPassword = obfsPassword
        self.upMbps = upMbps
        self.downMbps = downMbps
        self.path = path
        self.host = host
        self.serviceName = serviceName
        self.remark = remark
        self.rawLink = rawLink
        self.sourceName = sourceName
        self.isFree = isFree
    }

    /// 容错解码：旧版本 JSON 缺字段时不整体失败
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decodeIfPresent(UUID.self, forKey: .id)) ?? UUID()
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? "未命名节点"
        proto = (try? c.decodeIfPresent(ProxyProtocol.self, forKey: .proto)) ?? .vless
        server = (try? c.decodeIfPresent(String.self, forKey: .server)) ?? ""
        port = (try? c.decodeIfPresent(Int.self, forKey: .port)) ?? 443
        uuid = try? c.decodeIfPresent(String.self, forKey: .uuid)
        flow = try? c.decodeIfPresent(String.self, forKey: .flow)
        encryption = try? c.decodeIfPresent(String.self, forKey: .encryption)
        network = try? c.decodeIfPresent(String.self, forKey: .network)
        tlsEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .tlsEnabled)) ?? true
        sni = try? c.decodeIfPresent(String.self, forKey: .sni)
        fingerprint = try? c.decodeIfPresent(String.self, forKey: .fingerprint)
        alpn = try? c.decodeIfPresent([String].self, forKey: .alpn)
        allowInsecure = (try? c.decodeIfPresent(Bool.self, forKey: .allowInsecure)) ?? false
        realityEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .realityEnabled)) ?? false
        publicKey = try? c.decodeIfPresent(String.self, forKey: .publicKey)
        shortID = try? c.decodeIfPresent(String.self, forKey: .shortID)
        password = try? c.decodeIfPresent(String.self, forKey: .password)
        method = try? c.decodeIfPresent(String.self, forKey: .method)
        alterId = try? c.decodeIfPresent(Int.self, forKey: .alterId)
        vmessSecurity = try? c.decodeIfPresent(String.self, forKey: .vmessSecurity)
        obfs = try? c.decodeIfPresent(String.self, forKey: .obfs)
        obfsPassword = try? c.decodeIfPresent(String.self, forKey: .obfsPassword)
        upMbps = try? c.decodeIfPresent(Int.self, forKey: .upMbps)
        downMbps = try? c.decodeIfPresent(Int.self, forKey: .downMbps)
        path = try? c.decodeIfPresent(String.self, forKey: .path)
        host = try? c.decodeIfPresent(String.self, forKey: .host)
        serviceName = try? c.decodeIfPresent(String.self, forKey: .serviceName)
        remark = try? c.decodeIfPresent(String.self, forKey: .remark)
        rawLink = try? c.decodeIfPresent(String.self, forKey: .rawLink)
        sourceName = try? c.decodeIfPresent(String.self, forKey: .sourceName)
        isFree = (try? c.decodeIfPresent(Bool.self, forKey: .isFree)) ?? false
    }

    /// 列表里展示的标题
    public var displayName: String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "\(server):\(port)" : trimmed
    }

    /// 服务器地址摘要
    public var endpoint: String {
        server.contains(":") ? "[\(server)]:\(port)" : "\(server):\(port)"
    }

    /// 节点线路稳定身份（不含 id/name/remark/rawLink/sourceName/isFree 等展示/来源字段）：
    /// 后台更新节点显示名（分享链接 fragment / vmess ps，如 US-Reality-… → USA）后，
    /// 刷新列表仍可据此匹配回同一台线路，保留当前选中并更新显示名。
    public var selectionIdentity: String {
        var parts: [String] = []
        parts.reserveCapacity(26)
        parts.append(proto.rawValue)
        parts.append(server.lowercased())
        parts.append(String(port))
        parts.append(uuid ?? "")
        parts.append(password ?? "")
        parts.append(method ?? "")
        parts.append(flow ?? "")
        parts.append(encryption ?? "")
        parts.append(network ?? "")
        parts.append(String(tlsEnabled))
        parts.append(sni ?? "")
        parts.append(fingerprint ?? "")
        parts.append((alpn ?? []).joined(separator: ","))
        parts.append(String(allowInsecure))
        parts.append(String(realityEnabled))
        parts.append(publicKey ?? "")
        parts.append(shortID ?? "")
        parts.append(String(alterId ?? 0))
        parts.append(vmessSecurity ?? "")
        parts.append(obfs ?? "")
        parts.append(obfsPassword ?? "")
        parts.append(String(upMbps ?? 0))
        parts.append(String(downMbps ?? 0))
        parts.append(path ?? "")
        parts.append(host ?? "")
        parts.append(serviceName ?? "")
        return parts.joined(separator: "\u{1F}")
    }

    /// 同线路最小身份（协议+服务器+端口+凭证）：用于仅展示字段之外配置有轻微归一化差异时的兜底匹配。
    public var endpointIdentity: String {
        var parts: [String] = []
        parts.reserveCapacity(6)
        parts.append(proto.rawValue)
        parts.append(server.lowercased())
        parts.append(String(port))
        parts.append(uuid ?? "")
        parts.append(password ?? "")
        parts.append(method ?? "")
        return parts.joined(separator: "|")
    }

    /// 是否是有效的可连接节点
    public var isValid: Bool {
        guard !server.isEmpty, port > 0, port <= 65535 else { return false }
        switch proto {
        case .vless: return !(uuid ?? "").isEmpty
        case .vmess: return !(uuid ?? "").isEmpty
        case .trojan, .hysteria2, .anytls: return !(password ?? "").isEmpty
        case .shadowsocks: return !(password ?? "").isEmpty && !(method ?? "").isEmpty
        }
    }
}

/// 分流模式
public enum RoutingMode: String, Codable, CaseIterable, Identifiable, Sendable {
    case global
    case rule
    case direct

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .global: return "全局"
        case .rule: return "规则"
        case .direct: return "直连"
        }
    }

    public var detail: String {
        switch self {
        case .global: return "所有流量都走代理"
        case .rule: return "国内域名与 IP 直连，其余走代理"
        case .direct: return "所有流量都不经过代理"
        }
    }
}

/// 高级选项
public struct AdvancedOptions: Codable, Hashable, Sendable {
    /// DoH 地址，默认 https://1.1.1.1/dns-query
    public var dohURL: String = "https://1.1.1.1/dns-query"
    /// 国内域名使用的本地 DNS
    public var localDNS: String = "223.5.5.5"
    /// 是否启用 IPv6
    public var enableIPv6: Bool = false
    /// 局域网与私有网段强制直连
    public var bypassPrivateNetwork: Bool = true

    public init() {}

    public init(dohURL: String, localDNS: String, enableIPv6: Bool, bypassPrivateNetwork: Bool) {
        self.dohURL = dohURL
        self.localDNS = localDNS
        self.enableIPv6 = enableIPv6
        self.bypassPrivateNetwork = bypassPrivateNetwork
    }
}
