import XCTest

final class LinkParserTests: XCTestCase {

    private let realityLink =
        "vless://b831381d-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443"
        + "?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome"
        + "&pbk=jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0&sid=0123456789abcdef"
        + "&type=tcp&flow=xtls-rprx-vision#%E9%A6%99%E6%B8%AF%E8%8A%82%E7%82%B901"

    // MARK: - VLESS + Reality（核心场景）

    func testVLESSRealityAllFields() throws {
        let node = try XCTUnwrap(LinkParser.parse(realityLink))

        XCTAssertEqual(node.proto, .vless)
        XCTAssertEqual(node.server, "1.2.3.4")
        XCTAssertEqual(node.port, 443)
        XCTAssertEqual(node.name, "香港节点01")
        XCTAssertEqual(node.uuid, "b831381d-6324-4d53-ad4f-8cda48b30811")
        XCTAssertEqual(node.flow, "xtls-rprx-vision")
        XCTAssertEqual(node.network, "tcp")
        XCTAssertTrue(node.tlsEnabled)
        XCTAssertTrue(node.realityEnabled)
        XCTAssertEqual(node.sni, "www.microsoft.com")
        XCTAssertEqual(node.fingerprint, "chrome")
        XCTAssertEqual(node.publicKey, "jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0")
        XCTAssertEqual(node.shortID, "0123456789abcdef")
        XCTAssertTrue(node.isValid)
    }

    func testVLESSRealityDefaultsFlowWhenOmitted() throws {
        let link = "vless://uuid-1@5.6.7.8:443?security=reality"
            + "&sni=a.com&pbk=KEY&sid=aa&type=tcp"
        let node = try XCTUnwrap(LinkParser.parse(link))
        // Reality + TCP 未显式给 flow 时应补默认值
        XCTAssertEqual(node.flow, "xtls-rprx-vision")
        XCTAssertEqual(node.fingerprint, "chrome")
    }

    func testVLESSWebSocket() throws {
        let link = "vless://uuid-2@example.com:443?type=ws&security=tls"
            + "&sni=example.com&path=%2Fray&host=example.com#WS"
        let node = try XCTUnwrap(LinkParser.parse(link))
        XCTAssertEqual(node.network, "ws")
        XCTAssertEqual(node.path, "/ray")
        XCTAssertEqual(node.host, "example.com")
        XCTAssertTrue(node.tlsEnabled)
        XCTAssertFalse(node.realityEnabled)
        XCTAssertNil(node.flow, "非 tcp 传输不应带 flow")
    }

    // 后台把免费节点分享链接 fragment 改成新的显示名（如 USA）：name/displayName 用新名，host:port 保留。
    func testFragmentIsNodeDisplayName() throws {
        let link = "vless://stable-uuid@186.244.214.24:443?security=tls&sni=example.com&type=tcp#USA"
        let node = try XCTUnwrap(LinkParser.parse(link))
        XCTAssertEqual(node.name, "USA")
        XCTAssertEqual(node.displayName, "USA")
        XCTAssertEqual(node.endpoint, "186.244.214.24:443")
    }

    // MARK: - 其他协议

    func testTrojan() throws {
        let link = "trojan://pa55w0rd@1.2.3.4:443?sni=example.com&allowInsecure=1#Trojan"
        let node = try XCTUnwrap(LinkParser.parse(link))
        XCTAssertEqual(node.proto, .trojan)
        XCTAssertEqual(node.password, "pa55w0rd")
        XCTAssertEqual(node.sni, "example.com")
        XCTAssertTrue(node.allowInsecure)
        XCTAssertTrue(node.tlsEnabled)
    }

    func testHysteria2() throws {
        let link = "hysteria2://pw@1.2.3.4:8443?sni=example.com&insecure=1"
            + "&obfs=salamander&obfs-password=xyz#HY2"
        let node = try XCTUnwrap(LinkParser.parse(link))
        XCTAssertEqual(node.proto, .hysteria2)
        XCTAssertEqual(node.port, 8443)
        XCTAssertEqual(node.password, "pw")
        XCTAssertEqual(node.obfs, "salamander")
        XCTAssertEqual(node.obfsPassword, "xyz")
        XCTAssertTrue(node.allowInsecure)
    }

    func testHysteria2ShortScheme() throws {
        let node = try XCTUnwrap(LinkParser.parse("hy2://pw@1.2.3.4:443#x"))
        XCTAssertEqual(node.proto, .hysteria2)
    }

    // MARK: - Shadowsocks 三种格式

    func testShadowsocksWholeBase64() throws {
        // ss://base64(method:password@host:port)
        let body = Data("aes-256-gcm:secret@1.2.3.4:8388".utf8).base64EncodedString()
        let node = try XCTUnwrap(LinkParser.parse("ss://\(body)#SS"))
        XCTAssertEqual(node.proto, .shadowsocks)
        XCTAssertEqual(node.method, "aes-256-gcm")
        XCTAssertEqual(node.password, "secret")
        XCTAssertEqual(node.server, "1.2.3.4")
        XCTAssertEqual(node.port, 8388)
    }

    func testShadowsocksUserInfoBase64() throws {
        // ss://base64(method:password)@host:port —— 曾经解析失败
        let userInfo = Data("aes-256-gcm:secret".utf8).base64EncodedString()
        let node = try XCTUnwrap(LinkParser.parse("ss://\(userInfo)@1.2.3.4:8388#SS"))
        XCTAssertEqual(node.method, "aes-256-gcm")
        XCTAssertEqual(node.password, "secret")
    }

    func testShadowsocksPlainUserInfo() throws {
        let node = try XCTUnwrap(
            LinkParser.parse("ss://chacha20-ietf-poly1305:pw123@5.6.7.8:8389#C")
        )
        XCTAssertEqual(node.method, "chacha20-ietf-poly1305")
        XCTAssertEqual(node.password, "pw123")
    }

    // MARK: - 边界

    func testIPv6Host() throws {
        let node = try XCTUnwrap(
            LinkParser.parse("vless://uuid-3@[2001:db8::1]:443?security=reality&sni=a.com&pbk=K&sid=aa#v6")
        )
        XCTAssertEqual(node.server, "2001:db8::1")
        XCTAssertEqual(node.port, 443)
        XCTAssertEqual(node.endpoint, "[2001:db8::1]:443")
    }

    func testDefaultPortWhenMissing() throws {
        let node = try XCTUnwrap(LinkParser.parse("trojan://pw@9.9.9.9?sni=c.com#x"))
        XCTAssertEqual(node.port, 443)
    }

    func testNameFallsBackToEndpoint() throws {
        let node = try XCTUnwrap(LinkParser.parse("vless://uuid-4@5.6.7.8:8080?security=none"))
        XCTAssertEqual(node.name, "5.6.7.8:8080")
    }

    func testInvalidInputReturnsNil() {
        XCTAssertNil(LinkParser.parse("notalink"))
        XCTAssertNil(LinkParser.parse("http://example.com"))
        XCTAssertNil(LinkParser.parse("vless://"))
    }

    // MARK: - 批量 / 订阅

    func testBatchImportFromBase64Subscription() {
        let lines = [
            realityLink,
            "trojan://pw@1.2.3.4:443?sni=e.com#T",
            "hysteria2://pw@1.2.3.5:8443#H",
        ].joined(separator: "\n")
        let encoded = Data(lines.utf8).base64EncodedString()

        let result = LinkParser.parseMany(encoded)
        XCTAssertEqual(result.nodes.count, 3)
        XCTAssertTrue(result.failed.isEmpty)
        XCTAssertEqual(Set(result.nodes.map(\.proto)), [.vless, .trojan, .hysteria2])
    }

    func testBatchLinesWithGarbage() {
        let text = """
        # 注释行应被跳过
        vless://uuid-5@1.1.1.1:443?security=none#A

        trojan://pw@2.2.2.2:443#B
        """
        let result = LinkParser.parseMany(text)
        XCTAssertEqual(result.nodes.count, 2)
    }

    func testDuplicateSignatureStable() throws {
        // 同一链接解析两次，签名（协议+地址+端口+名称）应一致，供去重使用
        let a = try XCTUnwrap(LinkParser.parse(realityLink))
        let b = try XCTUnwrap(LinkParser.parse(realityLink))
        XCTAssertEqual(a.proto, b.proto)
        XCTAssertEqual(a.server, b.server)
        XCTAssertEqual(a.port, b.port)
        XCTAssertEqual(a.name, b.name)
    }
}
