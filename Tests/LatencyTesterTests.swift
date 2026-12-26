import XCTest
import Network

/// 延迟测速协议分流/错误分类/进度回调单测（模拟器可跑，不依赖真实网络）。
@MainActor
final class LatencyTesterTests: XCTestCase {

    func testProbeKindSelectsQUICForHysteria2AndTCPForOthers() {
        XCTAssertEqual(LatencyTester.probeKind(for: .hysteria2), .quic, "hysteria2 为 UDP/QUIC，不能用 TCP 握手")
        XCTAssertEqual(LatencyTester.probeKind(for: .anytls), .tcp)
        XCTAssertEqual(LatencyTester.probeKind(for: .vless), .tcp)
        XCTAssertEqual(LatencyTester.probeKind(for: .vmess), .tcp)
        XCTAssertEqual(LatencyTester.probeKind(for: .trojan), .tcp)
        XCTAssertEqual(LatencyTester.probeKind(for: .shadowsocks), .tcp)
    }

    func testErrorClassificationDistinguishesFailureAndTimeout() {
        XCTAssertEqual(LatencyTester.classify(error: .posix(.ETIMEDOUT)), .timeout)
        XCTAssertEqual(LatencyTester.classify(error: .posix(.EHOSTUNREACH)), .timeout)
        XCTAssertEqual(LatencyTester.classify(error: .posix(.ENETUNREACH)), .timeout)
        XCTAssertEqual(LatencyTester.classify(error: .posix(.ECONNREFUSED)), .failed, "端口拒绝应归为连接失败")
        XCTAssertEqual(LatencyTester.classify(error: .posix(.ECONNRESET)), .failed)
    }

    func testOutcomeMillisecondsAndDescriptionCases() {
        XCTAssertEqual(LatencyTester.Outcome.success(88).milliseconds, 88)
        XCTAssertNil(LatencyTester.Outcome.timeout.milliseconds)
        XCTAssertNil(LatencyTester.Outcome.failed.milliseconds)
        XCTAssertNil(LatencyTester.Outcome.unsupported.milliseconds)
    }

    func testMeasureAllEmptyReportsZeroProgress() async {
        var progress: [(Int, Int)] = []
        let result = await LatencyTester.measureAll([]) { done, total in
            progress.append((done, total))
        }
        XCTAssertTrue(result.isEmpty)
        XCTAssertEqual(progress.count, 1)
        XCTAssertEqual(progress[0].0, 0)
        XCTAssertEqual(progress[0].1, 0)
    }

    func testResultOutcomeCompatibility() {
        let id = UUID()
        let result = LatencyTester.Result(nodeID: id, milliseconds: nil, outcome: .timeout)
        XCTAssertTrue(result.isTimeout)
        XCTAssertNil(result.milliseconds)
    }
}
