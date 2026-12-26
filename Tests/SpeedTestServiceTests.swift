import XCTest

final class SpeedTestServiceTests: XCTestCase {

    func testMbpsFormula() {
        let value = SpeedTestService.mbps(bytes: 12_500_000, seconds: 10)
        XCTAssertEqual(value ?? 0, 10.0, accuracy: 0.0001)
        XCTAssertNil(SpeedTestService.mbps(bytes: 0, seconds: 10))
        XCTAssertNil(SpeedTestService.mbps(bytes: 100, seconds: 0))
    }

    func testThroughputOutcomeValues() {
        XCTAssertEqual(ThroughputOutcome.success(42.5).mbps, 42.5)
        XCTAssertNil(ThroughputOutcome.timeout.mbps)
        XCTAssertNil(ThroughputOutcome.failed.mbps)
        XCTAssertNil(ThroughputOutcome.httpError(403).mbps)
        XCTAssertNil(ThroughputOutcome.networkError("x").mbps)
        XCTAssertNil(ThroughputOutcome.cancelled.mbps)
        XCTAssertNil(ThroughputOutcome.unsupported("x").mbps)
    }

    // 后台 client-config.speedTest 字段读取/覆盖（enabled/URL/时长/上限/并发/latency URL）。
    func testSpeedTestConfigAppliesBackendValuesAndRestores() {
        let defaults = AppGroup.defaults
        let keys = [SpeedTestConfig.enabledKey, SpeedTestConfig.downloadKey, SpeedTestConfig.uploadKey,
                    SpeedTestConfig.durationKey, SpeedTestConfig.maxBytesKey, SpeedTestConfig.maxConcurrentKey,
                    SpeedTestConfig.latencyKey]
        let old = keys.map { defaults.object(forKey: $0) }
        defer {
            for (key, value) in zip(keys, old) {
                if let value { defaults.set(value, forKey: key) } else { defaults.removeObject(forKey: key) }
            }
        }
        SpeedTestConfig.apply(root: ["speedTest": [
            "enabled": false,
            "downloadUrl": "https://example.com/down?bytes=12345",
            "uploadUrl": "https://example.com/up",
            "durationSeconds": 15,
            "maxBytes": 123456,
            "maxConcurrent": 2,
            "latencyTestUrl": "https://example.com/down?bytes=0"
        ]])
        let config = SpeedTestConfig.current
        XCTAssertFalse(config.enabled)
        XCTAssertEqual(config.downloadUrl, "https://example.com/down?bytes=12345")
        XCTAssertEqual(config.uploadUrl, "https://example.com/up")
        XCTAssertEqual(config.durationSeconds, 15)
        XCTAssertEqual(config.maxBytes, 123456)
        XCTAssertEqual(config.maxConcurrent, 2)
        XCTAssertEqual(config.latencyTestUrl, "https://example.com/down?bytes=0")
    }
}
