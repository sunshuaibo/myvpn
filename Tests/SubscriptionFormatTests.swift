import XCTest

final class SubscriptionFormatTests: XCTestCase {

    func testVMessBase64Link() throws {
        let json = #"{"v":"2","ps":"VMess 节点","add":"2.3.4.5","port":"443","id":"b831381d-6324-4d53-ad4f-8cda48b30811","aid":"0","scy":"auto","net":"ws","host":"vm.example.com","path":"/ws","tls":"tls","sni":"vm.example.com","fp":"chrome"}"#
        let link = "vmess://" + Data(json.utf8).base64EncodedString()
        let node = try XCTUnwrap(LinkParser.parse(link))

        XCTAssertEqual(node.proto, .vmess)
        XCTAssertEqual(node.name, "VMess 节点")
        XCTAssertEqual(node.server, "2.3.4.5")
        XCTAssertEqual(node.port, 443)
        XCTAssertEqual(node.uuid, "b831381d-6324-4d53-ad4f-8cda48b30811")
        XCTAssertEqual(node.alterId, 0)
        XCTAssertEqual(node.vmessSecurity, "auto")
        XCTAssertEqual(node.network, "ws")
        XCTAssertEqual(node.path, "/ws")
        XCTAssertEqual(node.host, "vm.example.com")
        XCTAssertTrue(node.tlsEnabled)
        XCTAssertEqual(node.sni, "vm.example.com")
        XCTAssertTrue(node.isValid)
    }

    func testClashBlockYAML() throws {
        let yaml = """
        proxies:
          - name: "Clash VLESS"
            type: vless
            server: a.example.com
            port: 443
            uuid: b831381d-6324-4d53-ad4f-8cda48b30811
            tls: true
            servername: a.example.com
            network: ws
            ws-opts:
              path: /ray
              headers:
                Host: a.example.com
            client-fingerprint: chrome
          - name: "Clash VMess"
            type: vmess
            server: b.example.com
            port: 443
            uuid: b831381d-6324-4d53-ad4f-8cda48b30811
            alterId: 0
            cipher: auto
            tls: true
            network: grpc
            grpc-opts:
              grpc-service-name: svc
          - name: "Clash SS"
            type: ss
            server: c.example.com
            port: 8388
            cipher: aes-256-gcm
            password: secret

        proxy-groups:
          - name: PROXY
            type: select
            proxies: [Clash VLESS, Clash VMess]
        """
        let result = ClashConfigParser.parse(yaml)
        XCTAssertEqual(result.nodes.count, 3)
        XCTAssertEqual(result.nodes[0].proto, .vless)
        XCTAssertEqual(result.nodes[0].path, "/ray")
        XCTAssertEqual(result.nodes[0].host, "a.example.com")
        XCTAssertEqual(result.nodes[0].fingerprint, "chrome")
        XCTAssertEqual(result.nodes[1].proto, .vmess)
        XCTAssertEqual(result.nodes[1].serviceName, "svc")
        XCTAssertEqual(result.nodes[2].proto, .shadowsocks)
        XCTAssertTrue(result.nodes.allSatisfy { $0.isValid })
    }

    func testClashInlineFlowYAML() throws {
        let yaml = """
        proxies: [{name: "T", type: trojan, server: t.example.com, port: 443, password: pw, sni: t.example.com}]
        """
        let result = ClashConfigParser.parse(yaml)
        XCTAssertEqual(result.nodes.count, 1)
        XCTAssertEqual(result.nodes[0].proto, .trojan)
        XCTAssertEqual(result.nodes[0].sni, "t.example.com")
    }

    // MARK: - sing-box JSON / Clash YAML / anytls（1.0.46）

    private let singBoxJSON = #"""
    {
      "log": {"level": "info"},
      "dns": {"servers": [{"tag": "local", "address": "223.5.5.5"}]},
      "inbounds": [{"type": "tun", "tag": "tun-in"}],
      "outbounds": [
        {"type": "selector", "tag": "Proxy", "outbounds": ["US", "JP", "Auto"]},
        {"type": "urltest", "tag": "Auto", "outbounds": ["US", "JP"]},
        {"type": "direct", "tag": "direct"},
        {"type": "block", "tag": "block"},
        {"type": "dns", "tag": "dns-out"},
        {
          "type": "vless", "tag": "US", "server": "us.example.com", "server_port": 443,
          "uuid": "uuid-vless", "flow": "xtls-rprx-vision",
          "tls": {"enabled": true, "server_name": "sni.example.com", "insecure": false, "alpn": ["h2", "http/1.1"],
                  "utls": {"enabled": true, "fingerprint": "chrome"},
                  "reality": {"enabled": true, "public_key": "PBK", "short_id": "sid01"}},
          "transport": {"type": "ws", "path": "/ws", "headers": {"Host": "cdn.example.com"}}
        },
        {
          "type": "vmess", "tag": "JP", "server": "jp.example.com", "server_port": 8443,
          "uuid": "uuid-vmess", "security": "auto", "alter_id": 0,
          "tls": {"enabled": true, "server_name": "jp.example.com"},
          "transport": {"type": "grpc", "service_name": "grpcsvc"}
        },
        {
          "type": "trojan", "tag": "SG", "server": "sg.example.com", "server_port": 443, "password": "trpass",
          "tls": {"enabled": true, "server_name": "sg.example.com"},
          "transport": {"type": "httpupgrade", "path": "/upgrade", "headers": {"Host": "sg.example.com"}}
        },
        {
          "type": "hysteria2", "tag": "HK", "server": "hk.example.com", "server_port": 443, "password": "hypass",
          "up_mbps": 100, "down_mbps": 500, "obfs": {"type": "salamander", "password": "obfspw"},
          "tls": {"enabled": true, "server_name": "hk.example.com", "insecure": true}
        },
        {"type": "shadowsocks", "tag": "SS", "server": "ss.example.com", "server_port": 8388, "method": "aes-256-gcm", "password": "sspass"},
        {
          "type": "anytls", "tag": "ANY", "server": "any.example.com", "server_port": 443, "password": "anypass",
          "tls": {"enabled": true, "server_name": "any.example.com", "alpn": ["h2"], "utls": {"enabled": true, "fingerprint": "chrome"}}
        }
      ],
      "route": {"final": "Proxy"}
    }
    """#

    func testSingBoxJSONOutboundsWithGroupsAndAllProtocols() throws {
        let result = LinkParser.parseMany(singBoxJSON)
        XCTAssertEqual(result.nodes.count, 6, "应解析 vless/vmess/trojan/hysteria2/shadowsocks/anytls 6 个真节点")
        XCTAssertEqual(result.failed.count, 5, "selector/urltest/direct/block/dns 应计入跳过")
        XCTAssertTrue(result.nodes.allSatisfy { $0.isValid && $0.sourceName == "sing-box" })

        let us = try XCTUnwrap(result.nodes.first { $0.name == "US" })
        XCTAssertEqual(us.proto, .vless)
        XCTAssertEqual(us.uuid, "uuid-vless")
        XCTAssertEqual(us.flow, "xtls-rprx-vision")
        XCTAssertEqual(us.network, "ws")
        XCTAssertEqual(us.path, "/ws")
        XCTAssertEqual(us.host, "cdn.example.com")
        XCTAssertTrue(us.tlsEnabled)
        XCTAssertTrue(us.realityEnabled)
        XCTAssertEqual(us.sni, "sni.example.com")
        XCTAssertEqual(us.fingerprint, "chrome")
        XCTAssertEqual(us.publicKey, "PBK")
        XCTAssertEqual(us.shortID, "sid01")
        XCTAssertEqual(us.alpn, ["h2", "http/1.1"])

        let jp = try XCTUnwrap(result.nodes.first { $0.name == "JP" })
        XCTAssertEqual(jp.proto, .vmess)
        XCTAssertEqual(jp.port, 8443)
        XCTAssertEqual(jp.vmessSecurity, "auto")
        XCTAssertEqual(jp.alterId, 0)
        XCTAssertEqual(jp.network, "grpc")
        XCTAssertEqual(jp.serviceName, "grpcsvc")

        let sg = try XCTUnwrap(result.nodes.first { $0.name == "SG" })
        XCTAssertEqual(sg.proto, .trojan)
        XCTAssertEqual(sg.password, "trpass")
        XCTAssertEqual(sg.network, "httpupgrade")
        XCTAssertEqual(sg.path, "/upgrade")
        XCTAssertEqual(sg.host, "sg.example.com")
        XCTAssertTrue(sg.tlsEnabled)

        let hk = try XCTUnwrap(result.nodes.first { $0.name == "HK" })
        XCTAssertEqual(hk.proto, .hysteria2)
        XCTAssertEqual(hk.password, "hypass")
        XCTAssertEqual(hk.upMbps, 100)
        XCTAssertEqual(hk.downMbps, 500)
        XCTAssertEqual(hk.obfs, "salamander")
        XCTAssertEqual(hk.obfsPassword, "obfspw")
        XCTAssertTrue(hk.allowInsecure)
        XCTAssertEqual(hk.sni, "hk.example.com")

        let ss = try XCTUnwrap(result.nodes.first { $0.name == "SS" })
        XCTAssertEqual(ss.proto, .shadowsocks)
        XCTAssertEqual(ss.method, "aes-256-gcm")
        XCTAssertEqual(ss.password, "sspass")

        let any = try XCTUnwrap(result.nodes.first { $0.name == "ANY" })
        XCTAssertEqual(any.proto, .anytls)
        XCTAssertEqual(any.password, "anypass")
        XCTAssertTrue(any.tlsEnabled)
        XCTAssertEqual(any.sni, "any.example.com")
        XCTAssertEqual(any.fingerprint, "chrome")
        XCTAssertEqual(any.alpn, ["h2"])
    }

    func testSingBoxJSONBase64WrappedSubscription() throws {
        let encoded = Data(singBoxJSON.utf8).base64EncodedString()
        let result = LinkParser.parseMany(encoded)
        XCTAssertEqual(result.nodes.count, 6)
        XCTAssertEqual(result.failed.count, 5)
    }

    func testClashProxiesWithAnyTLSHysteria2AndUnsupportedSkip() throws {
        let yaml = """
        proxies:
          - name: "US Vless"
            type: vless
            server: us.example.com
            port: 443
            uuid: uuid-vless
            flow: xtls-rprx-vision
            tls: true
            servername: sni.example.com
            client-fingerprint: chrome
            alpn:
              - h2
              - http/1.1
            reality-opts:
              public-key: PBK
              short-id: abcd
            network: ws
            ws-opts:
              path: /ray
              headers:
                Host: cdn.example.com
          - name: "AnyTLS Node"
            type: anytls
            server: any.example.com
            port: 443
            password: anypass
            sni: any.example.com
            skip-cert-verify: true
            client-fingerprint: chrome
            alpn:
              - h2
          - name: "HY2 Node"
            type: hy2
            server: hy.example.com
            port: 443
            password: hypass
            sni: hy.example.com
            skip-cert-verify: true
            obfs: salamander
            obfs-password: obfspw
            up: 100 Mbps
            down: "500 Mbps"
          - name: "SS Node"
            type: ss
            server: ss.example.com
            port: 8388
            cipher: aes-256-gcm
            password: sspass
          - name: "Unsupported TUIC"
            type: tuic
            server: tuic.example.com
            port: 443
        """
        let result = LinkParser.parseMany(yaml)
        XCTAssertEqual(result.nodes.count, 4)
        XCTAssertEqual(result.failed, ["Unsupported TUIC"])
        XCTAssertTrue(result.nodes.allSatisfy { $0.isValid })

        let vless = try XCTUnwrap(result.nodes.first { $0.name == "US Vless" })
        XCTAssertEqual(vless.proto, .vless)
        XCTAssertEqual(vless.flow, "xtls-rprx-vision")
        XCTAssertTrue(vless.realityEnabled)
        XCTAssertEqual(vless.publicKey, "PBK")
        XCTAssertEqual(vless.shortID, "abcd")
        XCTAssertEqual(vless.alpn, ["h2", "http/1.1"])
        XCTAssertEqual(vless.network, "ws")
        XCTAssertEqual(vless.path, "/ray")
        XCTAssertEqual(vless.host, "cdn.example.com")

        let any = try XCTUnwrap(result.nodes.first { $0.name == "AnyTLS Node" })
        XCTAssertEqual(any.proto, .anytls)
        XCTAssertEqual(any.password, "anypass")
        XCTAssertTrue(any.tlsEnabled)
        XCTAssertTrue(any.allowInsecure)
        XCTAssertEqual(any.sni, "any.example.com")
        XCTAssertEqual(any.fingerprint, "chrome")
        XCTAssertEqual(any.alpn, ["h2"])

        let hy = try XCTUnwrap(result.nodes.first { $0.name == "HY2 Node" })
        XCTAssertEqual(hy.proto, .hysteria2)
        XCTAssertEqual(hy.password, "hypass")
        XCTAssertEqual(hy.obfs, "salamander")
        XCTAssertEqual(hy.obfsPassword, "obfspw")
        XCTAssertEqual(hy.upMbps, 100)
        XCTAssertEqual(hy.downMbps, 500)
        XCTAssertTrue(hy.allowInsecure)

        let ss = try XCTUnwrap(result.nodes.first { $0.name == "SS Node" })
        XCTAssertEqual(ss.proto, .shadowsocks)
        XCTAssertEqual(ss.method, "aes-256-gcm")
    }

    func testAnyTLSShareLink() throws {
        let node = try XCTUnwrap(LinkParser.parse("anytls://anypass@any.example.com:443?sni=any.example.com&insecure=1&fp=chrome&alpn=h2%2Chttp%2F1.1#AnyTLS%20Link"))
        XCTAssertEqual(node.proto, .anytls)
        XCTAssertEqual(node.name, "AnyTLS Link")
        XCTAssertEqual(node.password, "anypass")
        XCTAssertTrue(node.tlsEnabled)
        XCTAssertTrue(node.allowInsecure)
        XCTAssertEqual(node.sni, "any.example.com")
        XCTAssertEqual(node.fingerprint, "chrome")
        XCTAssertEqual(node.alpn, ["h2", "http/1.1"])
        XCTAssertTrue(node.isValid)
    }
}
