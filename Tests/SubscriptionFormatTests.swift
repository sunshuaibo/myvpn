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
}
