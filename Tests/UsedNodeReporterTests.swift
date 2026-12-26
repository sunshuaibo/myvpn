import XCTest

@MainActor
final class UsedNodeReporterTests: XCTestCase {

    private func sampleNode() -> ProxyNode {
        var node = ProxyNode(
            name: "My AnyTLS", proto: .anytls, server: "any.example.com", port: 443,
            tlsEnabled: true, sni: "sni.example.com", fingerprint: "chrome",
            alpn: ["h2", "http/1.1"], allowInsecure: true,
            password: "secret-password", rawLink: "anytls://secret-password@any.example.com:443#My%20AnyTLS",
            sourceName: "订阅"
        )
        node.remark = "My AnyTLS"
        return node
    }

    func testPayloadIncludesFullNodeConfigAndShareLink() throws {
        let node = sampleNode()
        let payload = UsedNodeReporter.payload(for: node)
        XCTAssertEqual(payload["name"] as? String, "My AnyTLS")
        XCTAssertEqual(payload["protocol"] as? String, "anytls")
        XCTAssertEqual(payload["server"] as? String, "any.example.com")
        XCTAssertEqual(payload["port"] as? Int, 443)
        XCTAssertEqual(payload["shareLink"] as? String, node.rawLink)
        let config = try XCTUnwrap(payload["config"] as? [String: Any])
        XCTAssertEqual(config["protocol"] as? String, "anytls")
        XCTAssertEqual(config["password"] as? String, "secret-password")
        XCTAssertEqual(config["tlsEnabled"] as? Bool, true)
        XCTAssertEqual(config["sni"] as? String, "sni.example.com")
        XCTAssertEqual(config["fingerprint"] as? String, "chrome")
        XCTAssertEqual(config["alpn"] as? [String], ["h2", "http/1.1"])
        XCTAssertEqual(config["allowInsecure"] as? Bool, true)
        XCTAssertEqual(config["sourceName"] as? String, "订阅")
        XCTAssertEqual(config["rawLink"] as? String, node.rawLink)
        XCTAssertEqual(config["isFree"] as? Bool, false)
        let json = try JSONSerialization.data(withJSONObject: payload)
        XCTAssertLessThan(json.count, 32768, "node.config/payload 应满足后端 32KB 上限")
    }

    func testFingerprintStableAndChangesWithConfigOrName() {
        let base = sampleNode()
        let first = UsedNodeReporter.fingerprint(for: base)
        XCTAssertEqual(first, UsedNodeReporter.fingerprint(for: base), "同配置指纹应稳定")
        var renamed = base
        renamed.name = "Renamed"
        XCTAssertNotEqual(first, UsedNodeReporter.fingerprint(for: renamed))
        var changedPassword = base
        changedPassword.password = "other-password"
        XCTAssertNotEqual(first, UsedNodeReporter.fingerprint(for: changedPassword))
        var otherServer = base
        otherServer.server = "other.example.com"
        XCTAssertNotEqual(first, UsedNodeReporter.fingerprint(for: otherServer))
    }

    func testReportedFingerprintDedupStorage() {
        let key = "vpn.usedNodeReportedFingerprints"
        let old = AppGroup.defaults.stringArray(forKey: key)
        defer {
            if let old { AppGroup.defaults.set(old, forKey: key) } else { AppGroup.defaults.removeObject(forKey: key) }
        }
        AppGroup.defaults.removeObject(forKey: key)
        let fp = "fingerprint-test-\(UUID().uuidString)"
        XCTAssertFalse(UsedNodeReporter.isReported(fp))
        UsedNodeReporter.markReported(fp)
        XCTAssertTrue(UsedNodeReporter.isReported(fp))
        UsedNodeReporter.markReported(fp)
        XCTAssertEqual(AppGroup.defaults.stringArray(forKey: key)?.filter { $0 == fp }.count, 1, "同一指纹只记录一次")
    }
}
