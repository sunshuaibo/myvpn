import Foundation

public enum SingBoxConfigError: LocalizedError {
    case invalidNode(String)
    case emptyDNS

    public var errorDescription: String? {
        switch self {
        case .invalidNode(let reason): return "节点配置无效：\(reason)"
        case .emptyDNS: return "DNS 配置无效"
        }
    }
}

/// 把节点 + 分流模式 + 高级选项编译成 sing-box 配置 JSON。
/// 目标版本：sing-box 1.14.x（Libbox.xcframework 需同版本构建）。
public enum SingBoxConfigBuilder {

    public static let ruleSetGeositeCN =
        "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs"
    public static let ruleSetGeoipCN =
        "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs"

    /// 规则模式用的内置域名后缀。
    /// 不用远程 rule-set：raw.githubusercontent.com 在部分网络下不可达，
    /// 会让 sing-box 在启动阶段直接失败（表现为隧道闪断、全网不通）。
    public static let chinaDomainSuffixes: [String] = [
        "qq.com", "qpic.cn", "qlogo.cn", "gtimg.cn", "weixin.com", "weixin.qq.com",
        "tenpay.com", "wechat.com",
        "baidu.com", "bdstatic.com", "bdimg.com", "baidupcs.com",
        "taobao.com", "tmall.com", "alicdn.com", "alipay.com", "alipayobjects.com",
        "aliyun.com", "aliyuncs.com", "aliyundrive.com", "alibaba.com", "1688.com",
        "jd.com", "360buyimg.com", "jd.hk",
        "bilibili.com", "biliapi.net", "hdslb.com", "bilivideo.com",
        "zhihu.com", "zhimg.com", "weibo.com", "weibo.cn", "sina.com.cn", "sinaimg.cn",
        "sohu.com", "163.com", "126.net", "126.com", "netease.com",
        "iqiyi.com", "qiyipic.com", "youku.com", "mgtv.com", "douban.com", "doubanio.com",
        "douyin.com", "bytedance.com", "byteimg.com", "toutiao.com", "kuaishou.com",
        "xiaohongshu.com", "xhscdn.com",
        "meituan.com", "meituan.net", "dianping.com", "ele.me", "ctrip.com", "qunar.com",
        "xiaomi.com", "mi.com", "miui.com", "huawei.com", "hicloud.com",
        "oppo.com", "vivo.com", "realme.com", "oneplus.com",
        "12306.cn", "gov.cn", "edu.cn", "org.cn", "com.cn", "net.cn",
        "csdn.net", "cnblogs.com", "gitee.com", "oschina.net", "jianshu.com",
        "pinduoduo.com", "yangkeduo.com", "pddpic.com",
        "kugou.com", "qqmusic.com", "music.163.com",
        "v2ex.com", "sspai.com", "36kr.com",
        "icloud.com", "icloud.com.cn", "apple.com", "apple.com.cn",
        // 兜底：所有 .cn 域名直连；完整分流仍以 geosite-cn/geoip-cn 为准
        "cn",
    ]

    /// 生成完整配置
    public static func build(node: ProxyNode,
                             mode: RoutingMode,
                             options: AdvancedOptions,
                             ruleSetDirectory: URL? = RuleSetInstaller.sharedDirectory) throws -> String {
        guard node.isValid else {
            throw SingBoxConfigError.invalidNode("缺少必需字段（\(node.proto.displayName)）")
        }

        let proxyOutbound = try makeProxyOutbound(node)

        var root: [String: Any] = [:]
        root["log"] = [
            "level": "warn",
            "timestamp": true,
        ]

        root["dns"] = makeDNS(mode: mode, options: options, ruleSetDirectory: ruleSetDirectory)

        var tun: [String: Any] = [
            "type": "tun",
            "tag": "tun-in",
            "address": tunAddresses(enableIPv6: options.enableIPv6),
            "mtu": 1400,
            "auto_route": true,
            "strict_route": false,
            "stack": "gvisor",
        ]
        if options.bypassPrivateNetwork {
            // 让 sing-box 不劫持私有网段，交由系统直连
            tun["route_exclude_address"] = privateCIDRs(enableIPv6: options.enableIPv6)
        }
        root["inbounds"] = [tun]

        root["outbounds"] = [
            proxyOutbound,
            ["type": "direct", "tag": "direct"],
            ["type": "block", "tag": "block"],
        ]

        root["route"] = makeRoute(mode: mode, options: options, ruleSetDirectory: ruleSetDirectory)

        root["experimental"] = [
            "cache_file": ["enabled": true],
            "clash_api": [
                "external_controller": "127.0.0.1:19090",
                "secret": "myvpn-local",
            ],
        ]

        let data = try JSONSerialization.data(
            withJSONObject: root,
            options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        )
        guard let json = String(data: data, encoding: .utf8) else {
            throw SingBoxConfigError.invalidNode("配置序列化失败")
        }
        return json
    }

    /// 临时测速核心配置：所有待测节点作为独立 outbounds + 本地 mixed 入站 + selector 组 + Clash API。
    /// 通过 Clash API PUT /proxies/proxy 切换节点，客户端经本地 HTTP/SOCKS 代理跑真实吞吐量。
    public static func buildSpeedTestConfig(nodes: [ProxyNode],
                                            inboundPort: Int,
                                            clashPort: Int,
                                            secret: String) throws -> String {
        guard !nodes.isEmpty else {
            throw SingBoxConfigError.invalidNode("没有待测节点")
        }
        var proxies: [[String: Any]] = []
        var tags: [String] = []
        for (index, node) in nodes.enumerated() {
            guard node.isValid else { continue }
            var outbound = try makeProxyOutbound(node)
            let tag = "node-\(index)-\(node.id.uuidString)"
            outbound["tag"] = tag
            proxies.append(outbound)
            tags.append(tag)
        }
        guard let firstTag = tags.first else {
            throw SingBoxConfigError.invalidNode("没有可用节点")
        }
        let selector: [String: Any] = [
            "type": "selector",
            "tag": "proxy",
            "outbounds": tags,
            "default": firstTag,
            "interrupt_exist_connections": true,
        ]
        let mixedInbound: [String: Any] = [
            "type": "mixed",
            "tag": "mixed-in",
            "listen": "127.0.0.1",
            "listen_port": inboundPort,
        ]
        let directOutbound: [String: Any] = ["type": "direct", "tag": "direct"]
        let route: [String: Any] = [
            "final": "proxy",
            // 临时核心运行在 App 普通进程（非 NetworkExtension/TUN），出站走系统默认 socket 路由；
            // 不启用 auto_detect_interface，避免绑定默认接口（系统 VPN 开启时可能是 utun）导致拨号失败/回环。
            "auto_detect_interface": false,
        ]
        let clashAPI: [String: Any] = [
            "external_controller": "127.0.0.1:\(clashPort)",
            "secret": secret,
        ]
        let root: [String: Any] = [
            "log": ["level": "error", "timestamp": false] as [String: Any],
            "inbounds": [mixedInbound],
            "outbounds": proxies + [selector, directOutbound],
            "route": route,
            "experimental": ["clash_api": clashAPI] as [String: Any],
        ]
        let data = try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        guard let json = String(data: data, encoding: .utf8) else {
            throw SingBoxConfigError.invalidNode("测速配置序列化失败")
        }
        return json
    }

    // MARK: - DNS

    private static func makeDNS(mode: RoutingMode,
                                options: AdvancedOptions,
                                ruleSetDirectory: URL?) -> [String: Any] {
        let (host, path) = splitDoHURL(options.dohURL)

        var remote: [String: Any] = [
            "type": "https",
            "tag": "dns-remote",
            "server": host,
            "path": path,
        ]
        if mode != .direct {
            remote["detour"] = "proxy"
        }

        // sing-box 1.12+ 的 UDP DNS 默认使用直连拨号；
        // 显式 detour 到空的 direct 出站会被拒绝：
        // "detour to an empty direct outbound makes no sense"
        let direct: [String: Any] = [
            "type": "udp",
            "tag": "dns-direct",
            "server": options.localDNS,
        ]

        var rules: [[String: Any]] = []
        if mode == .rule,
           RuleSetInstaller.installedPath(RuleSetInstaller.geositeCN, in: ruleSetDirectory) != nil {
            rules.append(["rule_set": [RuleSetInstaller.geositeCN], "server": "dns-direct"])
        }
        if mode == .rule {
            rules.append(["domain_suffix": chinaDomainSuffixes, "server": "dns-direct"])
        }
        rules.append(["domain": ["vpn.sunshuaibo.online"], "server": "dns-direct"])
        if options.bypassPrivateNetwork {
            rules.append(["ip_is_private": true, "server": "dns-direct"])
        }

        var dns: [String: Any] = [
            "servers": [remote, direct],
            "rules": rules,
            "final": mode == .direct ? "dns-direct" : "dns-remote",
            "strategy": options.enableIPv6 ? "prefer_ipv4" : "ipv4_only",
        ]
        if rules.isEmpty {
            dns.removeValue(forKey: "rules")
        }
        return dns
    }

    private static func splitDoHURL(_ raw: String) -> (String, String) {
        guard let url = URL(string: raw), let host = url.host, !host.isEmpty else {
            return ("1.1.1.1", "/dns-query")
        }
        let path = url.path.isEmpty ? "/dns-query" : url.path
        return (host, path)
    }

    // MARK: - 路由

    private static func makeRoute(mode: RoutingMode,
                                  options: AdvancedOptions,
                                  ruleSetDirectory: URL?) -> [String: Any] {
        var rules: [[String: Any]] = [
            // 嗅探域名，供 geosite 域名规则使用
            ["action": "sniff"],
            // DNS 请求交给内部 DNS 模块
            ["protocol": "dns", "action": "hijack-dns"],
        ]

        var ruleSets: [[String: Any]] = []
        if mode == .rule {
            for (tag, name) in [
                (RuleSetInstaller.geositeCN, RuleSetInstaller.geositeCN),
                (RuleSetInstaller.geoipCN, RuleSetInstaller.geoipCN),
            ] {
                if let path = RuleSetInstaller.installedPath(name, in: ruleSetDirectory) {
                    ruleSets.append([
                        "type": "local",
                        "tag": tag,
                        "format": "binary",
                        "path": path,
                    ])
                }
            }
        }

        rules.append(["domain": ["vpn.sunshuaibo.online"], "outbound": "direct"])
        if options.bypassPrivateNetwork {
            rules.append([
                "ip_is_private": true,
                "outbound": "direct",
            ])
        }

        if mode == .rule {
            if ruleSets.contains(where: { $0["tag"] as? String == RuleSetInstaller.geositeCN }) {
                rules.append(["rule_set": [RuleSetInstaller.geositeCN], "outbound": "direct"])
            }
            if ruleSets.contains(where: { $0["tag"] as? String == RuleSetInstaller.geoipCN }) {
                rules.append(["rule_set": [RuleSetInstaller.geoipCN], "outbound": "direct"])
            }
            // 规则集缺失时的离线兜底
            rules.append(["domain_suffix": chinaDomainSuffixes, "outbound": "direct"])
        }

        var route: [String: Any] = [
            "rules": rules,
            "final": mode == .direct ? "direct" : "proxy",
            "auto_detect_interface": true,
            "default_domain_resolver": "dns-direct",
        ]
        if !ruleSets.isEmpty {
            route["rule_set"] = ruleSets
        }
        return route
    }

    private static func tunAddresses(enableIPv6: Bool) -> [String] {
        var addresses = ["172.19.0.1/30"]
        if enableIPv6 {
            addresses.append("fdfe:dcba:9876::1/126")
        }
        return addresses
    }

    private static func privateCIDRs(enableIPv6: Bool) -> [String] {
        var cidrs = [
            "10.0.0.0/8",
            "100.64.0.0/10",
            "127.0.0.0/8",
            "169.254.0.0/16",
            "172.16.0.0/12",
            "192.168.0.0/16",
            "224.0.0.0/4",
            "255.255.255.255/32",
        ]
        if enableIPv6 {
            cidrs.append(contentsOf: [
                "::1/128",
                "fc00::/7",
                "fe80::/10",
            ])
        }
        return cidrs
    }

    // MARK: - Outbound

    private static func makeProxyOutbound(_ node: ProxyNode) throws -> [String: Any] {
        switch node.proto {
        case .vless:
            return try makeVLESS(node)
        case .vmess:
            return try makeVMess(node)
        case .trojan:
            return try makeTrojan(node)
        case .hysteria2:
            return try makeHysteria2(node)
        case .shadowsocks:
            return try makeShadowsocks(node)
        case .anytls:
            return try makeAnyTLS(node)
        }
    }

    private static func makeVLESS(_ node: ProxyNode) throws -> [String: Any] {
        guard let uuid = node.uuid, !uuid.isEmpty else {
            throw SingBoxConfigError.invalidNode("VLESS 缺少 UUID")
        }
        var outbound: [String: Any] = [
            "type": "vless",
            "tag": "proxy",
            "server": node.server,
            "server_port": node.port,
            "uuid": uuid,
            "packet_encoding": "xudp",
        ]

        let network = (node.network ?? "tcp").lowercased()
        if let flow = node.flow, !flow.isEmpty, network == "tcp" {
            outbound["flow"] = flow
        }
        if let tls = makeTLS(node) {
            outbound["tls"] = tls
        }
        if let transport = makeTransport(node, network: network) {
            outbound["transport"] = transport
        }
        return outbound
    }

    private static func makeVMess(_ node: ProxyNode) throws -> [String: Any] {
        guard let uuid = node.uuid, !uuid.isEmpty else {
            throw SingBoxConfigError.invalidNode("VMess 缺少 UUID")
        }
        var outbound: [String: Any] = [
            "type": "vmess",
            "tag": "proxy",
            "server": node.server,
            "server_port": node.port,
            "uuid": uuid,
            "security": node.vmessSecurity ?? "auto",
            "alter_id": node.alterId ?? 0,
        ]
        if let tls = makeTLS(node) {
            outbound["tls"] = tls
        }
        let network = (node.network ?? "tcp").lowercased()
        if let transport = makeTransport(node, network: network) {
            outbound["transport"] = transport
        }
        return outbound
    }

    private static func makeTrojan(_ node: ProxyNode) throws -> [String: Any] {
        guard let password = node.password, !password.isEmpty else {
            throw SingBoxConfigError.invalidNode("Trojan 缺少密码")
        }
        var outbound: [String: Any] = [
            "type": "trojan",
            "tag": "proxy",
            "server": node.server,
            "server_port": node.port,
            "password": password,
        ]
        var nodeWithTLS = node
        nodeWithTLS.tlsEnabled = true
        if let tls = makeTLS(nodeWithTLS) {
            outbound["tls"] = tls
        }
        let network = (node.network ?? "tcp").lowercased()
        if let transport = makeTransport(node, network: network) {
            outbound["transport"] = transport
        }
        return outbound
    }

    private static func makeHysteria2(_ node: ProxyNode) throws -> [String: Any] {
        var outbound: [String: Any] = [
            "type": "hysteria2",
            "tag": "proxy",
            "server": node.server,
            "server_port": node.port,
        ]
        if let password = node.password, !password.isEmpty {
            outbound["password"] = password
        }
        if let up = node.upMbps, up > 0 { outbound["up_mbps"] = up }
        if let down = node.downMbps, down > 0 { outbound["down_mbps"] = down }
        var nodeWithTLS = node
        nodeWithTLS.tlsEnabled = true
        if let tls = makeTLS(nodeWithTLS) {
            outbound["tls"] = tls
        }
        if let obfs = node.obfs, !obfs.isEmpty {
            var obfsDict: [String: Any] = ["type": obfs]
            if let password = node.obfsPassword, !password.isEmpty {
                obfsDict["password"] = password
            }
            outbound["obfs"] = obfsDict
        }
        return outbound
    }

    private static func makeShadowsocks(_ node: ProxyNode) throws -> [String: Any] {
        guard let password = node.password, !password.isEmpty else {
            throw SingBoxConfigError.invalidNode("Shadowsocks 缺少密码")
        }
        guard let method = node.method, !method.isEmpty else {
            throw SingBoxConfigError.invalidNode("Shadowsocks 缺少加密方式")
        }
        return [
            "type": "shadowsocks",
            "tag": "proxy",
            "server": node.server,
            "server_port": node.port,
            "method": method,
            "password": password,
        ]
    }

    /// AnyTLS 出站（sing-box 原生支持 anytls）：必须启用 TLS，字段为 password + tls。
    private static func makeAnyTLS(_ node: ProxyNode) throws -> [String: Any] {
        guard let password = node.password, !password.isEmpty else {
            throw SingBoxConfigError.invalidNode("AnyTLS 缺少密码")
        }
        var outbound: [String: Any] = [
            "type": "anytls",
            "tag": "proxy",
            "server": node.server,
            "server_port": node.port,
            "password": password,
        ]
        var nodeWithTLS = node
        nodeWithTLS.tlsEnabled = true
        if let tls = makeTLS(nodeWithTLS) {
            outbound["tls"] = tls
        }
        return outbound
    }

    private static func makeTLS(_ node: ProxyNode) -> [String: Any]? {
        guard node.tlsEnabled || node.realityEnabled else { return nil }
        var tls: [String: Any] = ["enabled": true]
        if let sni = node.sni, !sni.isEmpty {
            tls["server_name"] = sni
        }
        if node.allowInsecure {
            tls["insecure"] = true
        }
        if let fingerprint = node.fingerprint, !fingerprint.isEmpty {
            tls["utls"] = [
                "enabled": true,
                "fingerprint": fingerprint,
            ]
        }
        if let alpn = node.alpn, !alpn.isEmpty {
            tls["alpn"] = alpn
        }
        if node.realityEnabled {
            var reality: [String: Any] = ["enabled": true]
            if let publicKey = node.publicKey, !publicKey.isEmpty {
                reality["public_key"] = publicKey
            }
            if let shortID = node.shortID, !shortID.isEmpty {
                reality["short_id"] = shortID
            }
            tls["reality"] = reality
        }
        return tls
    }

    private static func makeTransport(_ node: ProxyNode, network: String) -> [String: Any]? {
        switch network {
        case "tcp", "":
            return nil
        case "ws":
            var transport: [String: Any] = ["type": "ws"]
            if let path = node.path, !path.isEmpty {
                transport["path"] = path
            }
            if let host = node.host, !host.isEmpty {
                transport["headers"] = ["Host": host]
            }
            return transport
        case "grpc":
            var transport: [String: Any] = ["type": "grpc"]
            let serviceName = node.serviceName ?? node.path ?? ""
            transport["service_name"] = serviceName
            return transport
        case "http", "h2":
            var transport: [String: Any] = ["type": "http"]
            if let host = node.host, !host.isEmpty {
                transport["host"] = [host]
            }
            if let path = node.path, !path.isEmpty {
                transport["path"] = path
            }
            return transport
        case "httpupgrade":
            var transport: [String: Any] = ["type": "httpupgrade"]
            if let host = node.host, !host.isEmpty { transport["host"] = host }
            if let path = node.path, !path.isEmpty { transport["path"] = path }
            return transport
        default:
            return nil
        }
    }
}
