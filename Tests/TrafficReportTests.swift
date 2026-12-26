import XCTest

final class TrafficReportTests: XCTestCase {

    func testConfigDefaultsAndApplyRanges() {
        let g = AppGroup.defaults
        let keys = [TrafficReportConfig.intervalKey, TrafficReportConfig.enabledKey]
        let old = keys.map { g.object(forKey: $0) }
        defer {
            for (k, v) in zip(keys, old) {
                if let v { g.set(v, forKey: k) } else { g.removeObject(forKey: k) }
            }
        }
        g.removeObject(forKey: TrafficReportConfig.intervalKey)
        g.removeObject(forKey: TrafficReportConfig.enabledKey)
        XCTAssertEqual(TrafficReportConfig.intervalSeconds, 15)
        XCTAssertTrue(TrafficReportConfig.enabled)

        TrafficReportConfig.apply(root: ["trafficReportIntervalSeconds": 0, "trafficReportEnabled": true])
        XCTAssertEqual(TrafficReportConfig.intervalSeconds, 0)
        XCTAssertFalse(TrafficReportConfig.isActive, "间隔 0 恒关闭")

        TrafficReportConfig.apply(root: ["trafficReportIntervalSeconds": 2, "trafficReportEnabled": true])
        XCTAssertEqual(TrafficReportConfig.intervalSeconds, 5)
        TrafficReportConfig.apply(root: ["trafficReportIntervalSeconds": 999, "trafficReportEnabled": true])
        XCTAssertEqual(TrafficReportConfig.intervalSeconds, 300)
        TrafficReportConfig.apply(root: ["trafficReportIntervalSeconds": 30, "trafficReportEnabled": true])
        XCTAssertEqual(TrafficReportConfig.intervalSeconds, 30)
        XCTAssertTrue(TrafficReportConfig.enabled)

        TrafficReportConfig.apply(root: ["trafficReportEnabled": false])
        XCTAssertFalse(TrafficReportConfig.enabled)
        XCTAssertFalse(TrafficReportConfig.isActive)
    }

    func testPendingMergeKeepsReportIdOnRetryAndClampsBytes() {
        let existing = TrafficReportPending(reportId: "report-1", uploadBytes: 100, downloadBytes: 200, nodeKey: "old.example.com:443")
        let merged = TrafficReportPolicy.merge(existing: existing, deltaUpload: 50, deltaDownload: 75, nodeKey: "new.example.com:443", newReportId: "should-not-use")
        XCTAssertEqual(merged.reportId, "report-1", "重试必须沿用同一 reportId")
        XCTAssertEqual(merged.uploadBytes, 150)
        XCTAssertEqual(merged.downloadBytes, 275)
        XCTAssertEqual(merged.nodeKey, "new.example.com:443")

        let fresh = TrafficReportPolicy.merge(existing: nil, deltaUpload: -10, deltaDownload: 0, nodeKey: nil, newReportId: "new-id")
        XCTAssertEqual(fresh.reportId, "new-id")
        XCTAssertEqual(fresh.uploadBytes, 0)
        XCTAssertEqual(fresh.downloadBytes, 0)

        let huge = TrafficReportPolicy.merge(existing: TrafficReportPending(reportId: "r", uploadBytes: TrafficReportPolicy.maxBytes - 5, downloadBytes: 0), deltaUpload: 100, deltaDownload: TrafficReportPolicy.maxBytes * 2, nodeKey: nil)
        XCTAssertEqual(huge.uploadBytes, TrafficReportPolicy.maxBytes)
        XCTAssertEqual(huge.downloadBytes, TrafficReportPolicy.maxBytes)
    }

    func testSuccessStatusesClearPendingAndFailuresKeepIt() {
        XCTAssertTrue(TrafficReportPolicy.clearsPending(statusCode: 201))
        XCTAssertTrue(TrafficReportPolicy.clearsPending(statusCode: 200))
        XCTAssertTrue(TrafficReportPolicy.clearsPending(statusCode: 204))
        XCTAssertFalse(TrafficReportPolicy.clearsPending(statusCode: 400))
        XCTAssertFalse(TrafficReportPolicy.clearsPending(statusCode: 429))
        XCTAssertFalse(TrafficReportPolicy.clearsPending(statusCode: 500))
    }

    func testPendingStoreRoundTripAndPayload() throws {
        let suite = "test.traffic.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        XCTAssertNil(TrafficReportStore.load(defaults: defaults))
        let pending = TrafficReportPending(reportId: UUID().uuidString, uploadBytes: 1234, downloadBytes: 987654, nodeKey: "1.2.3.4:443")
        TrafficReportStore.save(pending, defaults: defaults)
        XCTAssertEqual(TrafficReportStore.load(defaults: defaults), pending)
        let body = TrafficReportPolicy.payload(deviceId: "device-12345678", pending: pending)
        XCTAssertEqual(body["deviceId"] as? String, "device-12345678")
        XCTAssertEqual(body["reportId"] as? String, pending.reportId)
        XCTAssertEqual(body["uploadBytes"] as? Int64, 1234)
        XCTAssertEqual(body["downloadBytes"] as? Int64, 987654)
        XCTAssertEqual(body["nodeKey"] as? String, "1.2.3.4:443")
        TrafficReportStore.clear(defaults: defaults)
        XCTAssertNil(TrafficReportStore.load(defaults: defaults))
    }
}
