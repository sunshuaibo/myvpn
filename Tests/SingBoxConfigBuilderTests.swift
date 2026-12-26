import XCTest

/// 校验生成的 sing-box 配置结构、核心 schema 与当前内置分流行为。
/// 断言直接对应构建器实际输出，防止后续改动破坏协议字段或离线规则。
final class SingBoxConfigBuilderTests: XCTestCase {

    private func makeVLESSReality() -> ProxyNode {
        ProxyNode(
            name: "test",
            proto: .vless,
            server: "1.2.3.4",
            port: 443,
            uuid: "b831381d-6324-4d53-ad4f-8cda48b30811",
            flow: "xtls-rprx-vision",
            encryption: "none",
            network: "tcp",
            tlsEnabled: true,
            sni: "www.microsoft.com",
            fingerprint: "chrome",
            realityEnabled: true,
            publicKey: "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0",
            shortID: "0123456789abcdef"
        )
    }

    private func options(
        ipv6: Bool = false,
        bypassPrivateNetwork: Bool = true
    ) -> AdvancedOptions {
        AdvancedOptions(
            dohURL: "https://1.1.1.1/dns-query",
            localDNS: "223.5.5.5",
            enableIPv6: ipv6,
            bypassPrivateNetwork: bypassPrivateNetwork
        )
    }

    private func build(_ node: ProxyNode,
                       _ mode: RoutingMode,
                       _ opts: AdvancedOptions? = nil,
                       ruleSetDirectory: URL? = nil) throws -> [String: Any] {
        let json = try SingBoxConfigBuilder.build(
            node: node,
            mode: mode,
            options: opts ?? options(),
            ruleSetDirectory: ruleSetDirectory
        )
        let data = try XCTUnwrap(json.data(using: .utf8))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    // MARK: - VLESS + Reality

    func testVLESSRealityOutbound() throws {
        let config = try build(makeVLESSReality(), .rule)
        let outbounds = try XCTUnwrap(config["outbounds"] as? [[String: Any]])
        let proxy = try XCTUnwrap(outbounds.first { $0["tag"] as? String == "proxy" })

        XCTAssertEqual(proxy["type"] as? String, "vless")
        XCTAssertEqual(proxy["server"] as? String, "1.2.3.4")
        XCTAssertEqual(proxy["server_port"] as? Int, 443)
        XCTAssertEqual(proxy["uuid"] as? String, "b831381d-6324-4d53-ad4f-8cda48b30811")
        XCTAssertEqual(proxy["flow"] as? String, "xtls-rprx-vision")

        let tls = try XCTUnwrap(proxy["tls"] as? [String: Any])
        XCTAssertEqual(tls["enabled"] as? Bool, true)
        XCTAssertEqual(tls["server_name"] as? String, "www.microsoft.com")

        let utls = try XCTUnwrap(tls["utls"] as? [String: Any])
        XCTAssertEqual(utls["fingerprint"] as? String, "chrome")

        let reality = try XCTUnwrap(tls["reality"] as? [String: Any])
        XCTAssertEqual(reality["enabled"] as? Bool, true)
        XCTAssertEqual(reality["public_key"] as? String, "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0")
        XCTAssertEqual(reality["short_id"] as? String, "0123456789abcdef")

        // transport 在 tcp 下不应出现
        XCTAssertNil(proxy["transport"])
    }

    // MARK: - 其他协议

    func testVMessOutbound() throws {
        let node = ProxyNode(
            name: "vmess",
            proto: .vmess,
            server: "5.6.7.8",
            port: 443,
            uuid: "b831381d-6324-4d53-ad4f-8cda48b30811",
            network: "ws",
            tlsEnabled: true,
            sni: "vm.example.com",
            alterId: 0,
            vmessSecurity: "auto",
            path: "/ws",
            host: "vm.example.com"
        )
        let config = try build(node, .rule)
        let outbounds = try XCTUnwrap(config["outbounds"] as? [[String: Any]])
        let proxy = try XCTUnwrap(outbounds.first { $0["tag"] as? String == "proxy" })
        XCTAssertEqual(proxy["type"] as? String, "vmess")
        XCTAssertEqual(proxy["security"] as? String, "auto")
        XCTAssertEqual(proxy["alter_id"] as? Int, 0)
        let transport = try XCTUnwrap(proxy["transport"] as? [String: Any])
        XCTAssertEqual(transport["type"] as? String, "ws")
        XCTAssertEqual(transport["path"] as? String, "/ws")
    }

    // MARK: - 分流模式
    func testRuleModeUsesBuiltInDomainSuffixesWithoutRemoteRuleSets() throws {
        let config = try build(makeVLESSReality(), .rule)
        let route = try XCTUnwrap(config["route"] as? [String: Any])
        XCTAssertEqual(route["final"] as? String, "proxy")
        XCTAssertNil(route["rule_set"], "规则模式只使用内置域名后缀，不下载远程 rule_set")

        let rules = try XCTUnwrap(route["rules"] as? [[String: Any]])
        let actions = rules.compactMap { $0["action"] as? String }
        XCTAssertTrue(actions.contains("sniff"))
        XCTAssertTrue(actions.contains("hijack-dns"))
        XCTAssertTrue(rules.allSatisfy { $0["rule_set"] == nil })

        let domainRule = try XCTUnwrap(rules.first { $0["domain_suffix"] != nil })
        XCTAssertEqual(domainRule["outbound"] as? String, "direct")
        let routeSuffixes = try XCTUnwrap(domainRule["domain_suffix"] as? [String])
        XCTAssertEqual(routeSuffixes, SingBoxConfigBuilder.chinaDomainSuffixes)
        XCTAssertTrue(routeSuffixes.contains("qq.com"))
        XCTAssertTrue(routeSuffixes.contains("baidu.com"))
        XCTAssertTrue(routeSuffixes.contains("gov.cn"))
        XCTAssertTrue(routeSuffixes.contains("cn"))

        let dns = try XCTUnwrap(config["dns"] as? [String: Any])
        let dnsRules = try XCTUnwrap(dns["rules"] as? [[String: Any]])
        let dnsDomainRule = try XCTUnwrap(dnsRules.first { $0["domain_suffix"] != nil })
        XCTAssertEqual(dnsDomainRule["server"] as? String, "dns-direct")
        XCTAssertEqual(
            dnsDomainRule["domain_suffix"] as? [String],
            SingBoxConfigBuilder.chinaDomainSuffixes
        )

        let serialized = try JSONSerialization.data(withJSONObject: config)
        let json = try XCTUnwrap(String(data: serialized, encoding: .utf8))
        XCTAssertFalse(json.contains("geosite-cn"))
        XCTAssertFalse(json.contains("geoip-cn"))
        XCTAssertFalse(json.contains("raw.githubusercontent.com"))
    }

    func testRuleModeUsesBundledRuleSetsWhenInstalled() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("ruleset-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        for name in [RuleSetInstaller.geositeCN, RuleSetInstaller.geoipCN] {
            try Data([0x01]).write(to: directory.appendingPathComponent("\(name).srs"))
        }

        let config = try build(makeVLESSReality(), .rule, ruleSetDirectory: directory)
        let route = try XCTUnwrap(config["route"] as? [String: Any])
        let ruleSets = try XCTUnwrap(route["rule_set"] as? [[String: Any]])
        XCTAssertEqual(ruleSets.count, 2)
        XCTAssertTrue(ruleSets.allSatisfy { $0["type"] as? String == "local" })
        XCTAssertTrue(ruleSets.allSatisfy { $0["format"] as? String == "binary" })

        let rules = try XCTUnwrap(route["rules"] as? [[String: Any]])
        XCTAssertEqual(rules.filter { $0["rule_set"] != nil }.count, 2)

        let dns = try XCTUnwrap(config["dns"] as? [String: Any])
        let dnsRules = try XCTUnwrap(dns["rules"] as? [[String: Any]])
        XCTAssertTrue(dnsRules.contains { ($0["rule_set"] as? [String]) == [RuleSetInstaller.geositeCN] })
    }

    func testPrivateNetworkBypassDoesNotExcludeTunOrChangeDNSRules() throws {
        // 全局模式（用户复现场景）+ 规则模式都验证：bypass 只影响 route ip_is_private→direct，
        // 不再排除 TUN 自身 172.19.0.0/30 / DNS 网段，也不再添加 ip_is_private→dns-direct。
        for mode in [RoutingMode.global, RoutingMode.rule] {
            let on = try build(makeVLESSReality(), mode, options(ipv6: true, bypassPrivateNetwork: true))
            let off = try build(makeVLESSReality(), mode, options(ipv6: true, bypassPrivateNetwork: false))

            let routeOn = try XCTUnwrap(on["route"] as? [String: Any])
            let routeRulesOn = try XCTUnwrap(routeOn["rules"] as? [[String: Any]])
            let privateRule = try XCTUnwrap(routeRulesOn.first { ($0["ip_is_private"] as? Bool) == true })
            XCTAssertEqual(privateRule["outbound"] as? String, "direct")
            XCTAssertTrue(routeRulesOn.contains { ($0["protocol"] as? String) == "dns" && ($0["action"] as? String) == "hijack-dns" })

            let routeOff = try XCTUnwrap(off["route"] as? [String: Any])
            let routeRulesOff = try XCTUnwrap(routeOff["rules"] as? [[String: Any]])
            XCTAssertFalse(routeRulesOff.contains { ($0["ip_is_private"] as? Bool) == true })

            let tunOn = try XCTUnwrap((on["inbounds"] as? [[String: Any]])?.first)
            let tunOff = try XCTUnwrap((off["inbounds"] as? [[String: Any]])?.first)
            XCTAssertNil(tunOn["route_exclude_address"], "开启 bypass 也不能排除 TUN 自身/DNS 网段")
            XCTAssertNil(tunOff["route_exclude_address"])
            XCTAssertEqual(tunOn["address"] as? [String], tunOff["address"] as? [String])
            let tunAddresses = try XCTUnwrap(tunOn["address"] as? [String])
            XCTAssertTrue(tunAddresses.contains("172.19.0.1/30"))

            let dnsOn = try XCTUnwrap(on["dns"] as? [String: Any])
            let dnsOff = try XCTUnwrap(off["dns"] as? [String: Any])
            XCTAssertEqual(dnsOn["final"] as? String, "dns-remote", "全局/规则模式 DNS 最终解析必须走远程 DoH")
            XCTAssertEqual(dnsOff["final"] as? String, "dns-remote")
            let rulesOn = try XCTUnwrap(dnsOn["rules"] as? [[String: Any]])
            let rulesOff = try XCTUnwrap(dnsOff["rules"] as? [[String: Any]])
            XCTAssertEqual(rulesOn.count, rulesOff.count, "bypass 开关不能改变 DNS 规则数量")
            let dataOn = try JSONSerialization.data(withJSONObject: rulesOn, options: [.sortedKeys])
            let dataOff = try JSONSerialization.data(withJSONObject: rulesOff, options: [.sortedKeys])
            XCTAssertEqual(dataOn, dataOff, "bypass=true/false 的 DNS rules 必须完全一致")
            XCTAssertFalse(rulesOn.contains { ($0["ip_is_private"] as? Bool) == true }, "不得再有 ip_is_private→dns-direct")
            XCTAssertTrue(rulesOn.contains { ($0["domain"] as? [String]) == ["vpn.sunshuaibo.online"] && ($0["server"] as? String) == "dns-direct" })

            let servers = try XCTUnwrap(dnsOn["servers"] as? [[String: Any]])
            let remote = try XCTUnwrap(servers.first { ($0["tag"] as? String) == "dns-remote" })
            XCTAssertEqual(remote["type"] as? String, "https")
            XCTAssertEqual(remote["detour"] as? String, "proxy", "DoH 必须经代理出站")
        }
    }

    func testPrivateNetworkBypassCanBeDisabled() throws {
        let config = try build(
            makeVLESSReality(),
            .rule,
            options(bypassPrivateNetwork: false)
        )
        let route = try XCTUnwrap(config["route"] as? [String: Any])
        let rules = try XCTUnwrap(route["rules"] as? [[String: Any]])
        XCTAssertFalse(rules.contains { ($0["ip_is_private"] as? Bool) == true })

        let inbounds = try XCTUnwrap(config["inbounds"] as? [[String: Any]])
        let tun = try XCTUnwrap(inbounds.first)
        XCTAssertNil(tun["route_exclude_address"])

        let dns = try XCTUnwrap(config["dns"] as? [String: Any])
        let dnsRules = try XCTUnwrap(dns["rules"] as? [[String: Any]])
        XCTAssertFalse(dnsRules.contains { ($0["ip_is_private"] as? Bool) == true })
    }

    func testGlobalModeHasNoRuleSets() throws {
        let config = try build(makeVLESSReality(), .global)
        let route = try XCTUnwrap(config["route"] as? [String: Any])
        XCTAssertEqual(route["final"] as? String, "proxy")
        XCTAssertNil(route["rule_set"], "全局模式不需要 rule-set")
    }

    func testDirectModeFinalIsDirect() throws {
        let config = try build(makeVLESSReality(), .direct)
        let route = try XCTUnwrap(config["route"] as? [String: Any])
        XCTAssertEqual(route["final"] as? String, "direct")
    }

    // MARK: - DNS

    func testDoHConfiguration() throws {
        let config = try build(makeVLESSReality(), .rule)
        let dns = try XCTUnwrap(config["dns"] as? [String: Any])
        let servers = try XCTUnwrap(dns["servers"] as? [[String: Any]])

        let remote = try XCTUnwrap(servers.first { $0["tag"] as? String == "dns-remote" })
        XCTAssertEqual(remote["type"] as? String, "https")
        XCTAssertEqual(remote["server"] as? String, "1.1.1.1")
        XCTAssertEqual(remote["path"] as? String, "/dns-query")
        XCTAssertEqual(remote["detour"] as? String, "proxy")

        let direct = try XCTUnwrap(servers.first { $0["tag"] as? String == "dns-direct" })
        XCTAssertEqual(direct["server"] as? String, "223.5.5.5")
        // 1.12+ 不允许 detour 到空的 direct 出站
        XCTAssertNil(direct["detour"])

        XCTAssertEqual(dns["final"] as? String, "dns-remote")
        XCTAssertEqual(dns["strategy"] as? String, "ipv4_only")
        // 1.14 已弃用，不应出现
        XCTAssertNil(dns["independent_cache"])
    }

    func testIPv6EnablesPreferIPv4AndV6Address() throws {
        let config = try build(makeVLESSReality(), .rule, options(ipv6: true))
        let dns = try XCTUnwrap(config["dns"] as? [String: Any])
        XCTAssertEqual(dns["strategy"] as? String, "prefer_ipv4")

        let inbounds = try XCTUnwrap(config["inbounds"] as? [[String: Any]])
        let tun = try XCTUnwrap(inbounds.first)
        let addresses = try XCTUnwrap(tun["address"] as? [String])
        XCTAssertTrue(addresses.contains { $0.contains(":") }, "应包含 IPv6 地址")
    }

    func testIPv4OnlyHasNoV6Address() throws {
        let config = try build(makeVLESSReality(), .rule, options(ipv6: false))
        let inbounds = try XCTUnwrap(config["inbounds"] as? [[String: Any]])
        let tun = try XCTUnwrap(inbounds.first)
        let addresses = try XCTUnwrap(tun["address"] as? [String])
        XCTAssertFalse(addresses.contains { $0.contains(":") })
    }

    // MARK: - 其他协议出站

    func testHysteria2Outbound() throws {
        var node = ProxyNode(name: "h", proto: .hysteria2, server: "1.2.3.4", port: 8443,
                             tlsEnabled: true, sni: "example.com", password: "pw")
        node.obfs = "salamander"
        node.obfsPassword = "xyz"

        let config = try build(node, .global)
        let outbounds = try XCTUnwrap(config["outbounds"] as? [[String: Any]])
        let proxy = try XCTUnwrap(outbounds.first { $0["tag"] as? String == "proxy" })

        XCTAssertEqual(proxy["type"] as? String, "hysteria2")
        XCTAssertEqual(proxy["password"] as? String, "pw")
        let obfs = try XCTUnwrap(proxy["obfs"] as? [String: Any])
        XCTAssertEqual(obfs["type"] as? String, "salamander")
        XCTAssertEqual(obfs["password"] as? String, "xyz")
    }

    func testTrojanOutbound() throws {
        let node = ProxyNode(name: "t", proto: .trojan, server: "1.2.3.4", port: 443,
                             tlsEnabled: true, sni: "e.com", password: "pw")
        let config = try build(node, .global)
        let outbounds = try XCTUnwrap(config["outbounds"] as? [[String: Any]])
        let proxy = try XCTUnwrap(outbounds.first { $0["tag"] as? String == "proxy" })
        XCTAssertEqual(proxy["type"] as? String, "trojan")
        XCTAssertNotNil(proxy["tls"])
    }

    func testShadowsocksOutbound() throws {
        let node = ProxyNode(name: "s", proto: .shadowsocks, server: "1.2.3.4", port: 8388,
                             tlsEnabled: false, password: "pw", method: "aes-256-gcm")
        let config = try build(node, .global)
        let outbounds = try XCTUnwrap(config["outbounds"] as? [[String: Any]])
        let proxy = try XCTUnwrap(outbounds.first { $0["tag"] as? String == "proxy" })
        XCTAssertEqual(proxy["type"] as? String, "shadowsocks")
        XCTAssertEqual(proxy["method"] as? String, "aes-256-gcm")
        XCTAssertNil(proxy["tls"])
    }

    func testAnyTLSOutboundWithTLSFields() throws {
        let node = ProxyNode(
            name: "a", proto: .anytls, server: "1.2.3.4", port: 443,
            tlsEnabled: false, sni: "any.example.com", fingerprint: "chrome",
            alpn: ["h2", "http/1.1"], allowInsecure: true, password: "pw"
        )
        let config = try build(node, .global)
        let outbounds = try XCTUnwrap(config["outbounds"] as? [[String: Any]])
        let proxy = try XCTUnwrap(outbounds.first { $0["tag"] as? String == "proxy" })
        XCTAssertEqual(proxy["type"] as? String, "anytls")
        XCTAssertEqual(proxy["server"] as? String, "1.2.3.4")
        XCTAssertEqual(proxy["server_port"] as? Int, 443)
        XCTAssertEqual(proxy["password"] as? String, "pw")
        let tls = try XCTUnwrap(proxy["tls"] as? [String: Any])
        XCTAssertEqual(tls["enabled"] as? Bool, true)
        XCTAssertEqual(tls["server_name"] as? String, "any.example.com")
        XCTAssertEqual(tls["insecure"] as? Bool, true)
        XCTAssertEqual(tls["alpn"] as? [String], ["h2", "http/1.1"])
        let utls = try XCTUnwrap(tls["utls"] as? [String: Any])
        XCTAssertEqual(utls["enabled"] as? Bool, true)
        XCTAssertEqual(utls["fingerprint"] as? String, "chrome")
    }

    func testHysteria2BandwidthAndHTTPUpgradeTransport() throws {
        let hy = ProxyNode(
            name: "h", proto: .hysteria2, server: "1.2.3.4", port: 443,
            tlsEnabled: true, password: "pw", upMbps: 100, downMbps: 500
        )
        let hyConfig = try build(hy, .global)
        let hyOutbounds = try XCTUnwrap(hyConfig["outbounds"] as? [[String: Any]])
        let hyProxy = try XCTUnwrap(hyOutbounds.first { $0["tag"] as? String == "proxy" })
        XCTAssertEqual(hyProxy["up_mbps"] as? Int, 100)
        XCTAssertEqual(hyProxy["down_mbps"] as? Int, 500)

        let vless = ProxyNode(
            name: "u", proto: .vless, server: "1.2.3.4", port: 443,
            uuid: "uuid", network: "httpupgrade", tlsEnabled: true,
            path: "/upgrade", host: "cdn.example.com"
        )
        let vConfig = try build(vless, .global)
        let vOutbounds = try XCTUnwrap(vConfig["outbounds"] as? [[String: Any]])
        let vProxy = try XCTUnwrap(vOutbounds.first { $0["tag"] as? String == "proxy" })
        let transport = try XCTUnwrap(vProxy["transport"] as? [String: Any])
        XCTAssertEqual(transport["type"] as? String, "httpupgrade")
        XCTAssertEqual(transport["path"] as? String, "/upgrade")
        XCTAssertEqual(transport["host"] as? String, "cdn.example.com")
    }

    func testAnyTLSMissingPasswordThrows() {
        let node = ProxyNode(name: "bad-any", proto: .anytls, server: "1.2.3.4", port: 443, tlsEnabled: true)
        XCTAssertThrowsError(try SingBoxConfigBuilder.build(node: node, mode: .rule, options: options()))
    }

    func testTemporarySpeedTestConfigHasAllProtocolsMixedInboundSelectorAndClashAPI() throws {
        let nodes: [ProxyNode] = [
            ProxyNode(name: "v", proto: .vless, server: "v.example.com", port: 443, uuid: "uuid-v", network: "tcp", tlsEnabled: true),
            ProxyNode(name: "m", proto: .vmess, server: "m.example.com", port: 443, uuid: "uuid-m", tlsEnabled: true, alterId: 0, vmessSecurity: "auto"),
            ProxyNode(name: "t", proto: .trojan, server: "t.example.com", port: 443, tlsEnabled: true, password: "tp"),
            ProxyNode(name: "h", proto: .hysteria2, server: "h.example.com", port: 443, tlsEnabled: true, password: "hp"),
            ProxyNode(name: "s", proto: .shadowsocks, server: "s.example.com", port: 8388, tlsEnabled: false, password: "sp", method: "aes-256-gcm"),
            ProxyNode(name: "a", proto: .anytls, server: "a.example.com", port: 443, tlsEnabled: true, password: "ap"),
        ]
        let json = try SingBoxConfigBuilder.buildSpeedTestConfig(nodes: nodes, inboundPort: 23456, clashPort: 23457, secret: "s3cret")
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let inbound = try XCTUnwrap((root["inbounds"] as? [[String: Any]])?.first)
        XCTAssertEqual(inbound["type"] as? String, "mixed")
        XCTAssertEqual(inbound["listen"] as? String, "127.0.0.1")
        XCTAssertEqual(inbound["listen_port"] as? Int, 23456)

        let outbounds = try XCTUnwrap(root["outbounds"] as? [[String: Any]])
        let types = outbounds.compactMap { $0["type"] as? String }
        XCTAssertEqual(Set(types), Set(["vless", "vmess", "trojan", "hysteria2", "shadowsocks", "anytls", "selector", "direct"]))
        let selector = try XCTUnwrap(outbounds.first { $0["type"] as? String == "selector" })
        XCTAssertEqual(selector["tag"] as? String, "proxy")
        XCTAssertEqual((selector["outbounds"] as? [String])?.count, 6)
        let nodeTags = outbounds.filter { ($0["tag"] as? String)?.hasPrefix("node-") == true }.compactMap { $0["tag"] as? String }
        XCTAssertEqual(Set(selector["outbounds"] as? [String] ?? []), Set(nodeTags))

        let route = try XCTUnwrap(root["route"] as? [String: Any])
        XCTAssertEqual(route["final"] as? String, "proxy")
        let experimental = try XCTUnwrap(root["experimental"] as? [String: Any])
        let clash = try XCTUnwrap(experimental["clash_api"] as? [String: Any])
        XCTAssertEqual(clash["external_controller"] as? String, "127.0.0.1:23457")
        XCTAssertEqual(clash["secret"] as? String, "s3cret")
    }

    // MARK: - 非法输入

    func testInvalidNodeThrows() {
        let node = ProxyNode(name: "bad", proto: .vless, server: "1.2.3.4", port: 443)
        XCTAssertThrowsError(try SingBoxConfigBuilder.build(node: node, mode: .rule, options: options()))
    }

    func testEmptyServerThrows() {
        let node = ProxyNode(name: "bad", proto: .shadowsocks, server: "", port: 8388,
                             tlsEnabled: false, password: "p", method: "aes-256-gcm")
        XCTAssertThrowsError(try SingBoxConfigBuilder.build(node: node, mode: .rule, options: options()))
    }
}
