import XCTest

/// 只验证真实纯值逻辑：速率计算、计数器重置与人类可读格式化。
final class TrafficStatsTests: XCTestCase {
    func testRateUsesElapsedTimeAndDirection() {
        let start = Date(timeIntervalSince1970: 100)
        let previous = TrafficCounters(received: 1_000, sent: 500, timestamp: start)
        let current = TrafficCounters(
            received: 3_000,
            sent: 1_500,
            timestamp: start.addingTimeInterval(2)
        )

        let rate = current.rate(comparedTo: previous)
        XCTAssertEqual(rate.down, 1_000, accuracy: 0.0001)
        XCTAssertEqual(rate.up, 500, accuracy: 0.0001)
    }

    func testRateHandlesMissingBaselineAndCounterReset() {
        let start = Date(timeIntervalSince1970: 100)
        let current = TrafficCounters(received: 100, sent: 100, timestamp: start)
        XCTAssertEqual(current.rate(comparedTo: nil).down, 0)
        XCTAssertEqual(current.rate(comparedTo: nil).up, 0)

        let previous = TrafficCounters(
            received: 2_000,
            sent: 2_000,
            timestamp: start.addingTimeInterval(-1)
        )
        let reset = current.rate(comparedTo: previous)
        XCTAssertEqual(reset.down, 0)
        XCTAssertEqual(reset.up, 0)
    }

    func testByteAndRateFormatting() {
        XCTAssertEqual(TrafficStats.format(0), "0 B")
        XCTAssertEqual(TrafficStats.format(1_024), "1.00 KB")
        XCTAssertEqual(TrafficStats.format(1_048_576), "1.00 MB")
        XCTAssertEqual(TrafficStats.formatRate(2_048), "2.00 KB/s")
    }
}
