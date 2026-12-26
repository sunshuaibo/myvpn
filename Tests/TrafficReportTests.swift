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

    /// QA 场景：commit_then_fail（服务端已提交但响应丢失/503）→ 重试前新增流量 → 旧快照 duplicate 200 → 新 delta 用新 reportId 201。
    /// 终值必须是 原值只计一次 + 新增全额；新增 50 不能被并入旧 reportId 后被 duplicate 误清。
    func testCommitThenFailRetryBeforeNewTrafficKeepsOriginalSnapshotAndNewDeltaSeparate() {
        var state = TrafficReportState()
        TrafficReportPolicy.accumulate(&state, deltaUpload: 100, deltaDownload: 0)
        let original = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "old.example.com:443", newReportId: "R-100")
        XCTAssertEqual(original?.reportId, "R-100")
        XCTAssertEqual(original?.uploadBytes, 100)
        XCTAssertEqual(original?.nodeKey, "old.example.com:443")
        XCTAssertEqual(state.deltaUpload, 0)

        // 服务端已按 R=100 入库但响应丢失（或 503）：保持 inFlight 原样。
        TrafficReportPolicy.settle(&state, sent: original!, statusCode: nil)
        XCTAssertEqual(state.inFlight, original)
        TrafficReportPolicy.settle(&state, sent: original!, statusCode: 503)
        XCTAssertEqual(state.inFlight, original)

        // 重试前又产生 50 新流量 + 切换了节点：只能进入 delta，绝不能改 inFlight。
        TrafficReportPolicy.accumulate(&state, deltaUpload: 50, deltaDownload: 0)
        let retry = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "new.example.com:443", newReportId: "SHOULD-NOT-USE")
        XCTAssertEqual(retry, original, "重试必须原样发送旧快照（同 reportId/100 字节/旧 nodeKey）")
        XCTAssertEqual(state.deltaUpload, 50, "新流量必须仍在独立 delta")

        // 旧快照重试收到 duplicate 200：只清旧快照，不动 delta。
        TrafficReportPolicy.settle(&state, sent: retry!, statusCode: 200)
        XCTAssertNil(state.inFlight)
        XCTAssertEqual(state.deltaUpload, 50, "duplicate 200 不能清掉新增 50")
        XCTAssertEqual(state.downloadBytesForTest, 0)

        // 下轮用全新 reportId 发送新增 50，201 成功。
        let next = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "new.example.com:443", newReportId: "R-50")
        XCTAssertEqual(next?.reportId, "R-50")
        XCTAssertEqual(next?.uploadBytes, 50)
        XCTAssertEqual(next?.downloadBytes, 0)
        XCTAssertEqual(next?.nodeKey, "new.example.com:443")
        TrafficReportPolicy.settle(&state, sent: next!, statusCode: 201)
        XCTAssertNil(state.inFlight)
        XCTAssertEqual(state.deltaUpload, 0)

        // 终值核对：旧批 100（服务端一次）+ 新批 50（一次）=150；没有丢失没有双计。
        let acceptedOnce = (original?.uploadBytes ?? 0) + (next?.uploadBytes ?? 0)
        XCTAssertEqual(acceptedOnce, 150)
    }

    func testNodeKeyFrozenOnRetryAndFreshNodeKeyForNewDelta() {
        var state = TrafficReportState()
        TrafficReportPolicy.accumulate(&state, deltaUpload: 10, deltaDownload: 20)
        let snapshot = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "hk.example.com:443", newReportId: "R-old")
        XCTAssertEqual(snapshot?.nodeKey, "hk.example.com:443")
        TrafficReportPolicy.settle(&state, sent: snapshot!, statusCode: 500)

        TrafficReportPolicy.accumulate(&state, deltaUpload: 5, deltaDownload: 6)
        let retry = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "us.example.com:443", newReportId: "R-new")
        XCTAssertEqual(retry?.nodeKey, "hk.example.com:443", "重试旧快照时切节点不得覆盖 nodeKey")
        XCTAssertEqual(retry?.reportId, "R-old")
        XCTAssertEqual(retry?.uploadBytes, 10)
        XCTAssertEqual(retry?.downloadBytes, 20)
        TrafficReportPolicy.settle(&state, sent: retry!, statusCode: 201)
        XCTAssertEqual(state.deltaUpload, 5)
        XCTAssertEqual(state.deltaDownload, 6)

        let next = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "us.example.com:443", newReportId: "R-new")
        XCTAssertEqual(next?.nodeKey, "us.example.com:443", "新流量新批次可按当时节点归属")
        XCTAssertEqual(next?.uploadBytes, 5)
        XCTAssertEqual(next?.downloadBytes, 6)
    }

    func test204IgnoredClearsSnapshotWithoutRetryButKeepsDelta() {
        var state = TrafficReportState()
        TrafficReportPolicy.accumulate(&state, deltaUpload: 30, deltaDownload: 40)
        let snap = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "a:1", newReportId: "R-204")!
        TrafficReportPolicy.accumulate(&state, deltaUpload: 10, deltaDownload: 0)
        TrafficReportPolicy.settle(&state, sent: snap, statusCode: 204)
        XCTAssertNil(state.inFlight, "204 ignored 为终态，不再重试该快照")
        XCTAssertEqual(state.deltaUpload, 10)
        XCTAssertEqual(state.deltaDownload, 0)
        let next = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "b:2", newReportId: "R-next")
        XCTAssertEqual(next?.reportId, "R-next")
        XCTAssertEqual(next?.uploadBytes, 10)
    }

    func testNon2xxAndNetworkErrorLeaveSnapshotAndDeltaUntouched() {
        var state = TrafficReportState()
        TrafficReportPolicy.accumulate(&state, deltaUpload: 100, deltaDownload: 200)
        let snap = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "n:1", newReportId: "R1")!
        TrafficReportPolicy.accumulate(&state, deltaUpload: 50, deltaDownload: 60)
        let before = state
        TrafficReportPolicy.settle(&state, sent: snap, statusCode: nil)
        TrafficReportPolicy.settle(&state, sent: snap, statusCode: 429)
        TrafficReportPolicy.settle(&state, sent: snap, statusCode: 500)
        XCTAssertEqual(state, before)
        XCTAssertEqual(state.inFlight, snap)
        XCTAssertEqual(state.deltaUpload, 50)
        XCTAssertEqual(state.deltaDownload, 60)
    }

    /// 重启后 inFlight 快照与 delta 仍从 App Group 持久化恢复；重试仍原样。
    func testInFlightSnapshotAndDeltaSurviveRestart() throws {
        let suite = "test.traffic.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        var state = TrafficReportStore.loadState(defaults: defaults)
        TrafficReportPolicy.accumulate(&state, deltaUpload: 100, deltaDownload: 250)
        let snap = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: "old:443", newReportId: "R-persist")!
        TrafficReportPolicy.settle(&state, sent: snap, statusCode: nil)
        TrafficReportPolicy.accumulate(&state, deltaUpload: 50, deltaDownload: 75)
        TrafficReportStore.saveState(state, defaults: defaults)

        // 模拟扩展重启：重新从磁盘/Defaults 读取。
        let restored = TrafficReportStore.loadState(defaults: defaults)
        XCTAssertEqual(restored.inFlight, snap)
        XCTAssertEqual(restored.inFlight?.reportId, "R-persist")
        XCTAssertEqual(restored.inFlight?.uploadBytes, 100)
        XCTAssertEqual(restored.inFlight?.downloadBytes, 250)
        XCTAssertEqual(restored.inFlight?.nodeKey, "old:443")
        XCTAssertEqual(restored.deltaUpload, 50)
        XCTAssertEqual(restored.deltaDownload, 75)
        // 用恢复的状态重试，仍发原快照且不吞 delta。
        var forRetry = restored
        let retry = TrafficReportPolicy.prepareSnapshot(&forRetry, nodeKey: "new:443", newReportId: "R-other")
        XCTAssertEqual(retry, snap)
        TrafficReportPolicy.settle(&forRetry, sent: retry!, statusCode: 200)
        XCTAssertNil(forRetry.inFlight)
        XCTAssertEqual(forRetry.deltaUpload, 50)
        XCTAssertEqual(forRetry.deltaDownload, 75)
    }

    func testPayloadFieldsAndUpperBounds() {
        let pending = TrafficReportPending(reportId: "report-uuid", uploadBytes: 1234, downloadBytes: 987654, nodeKey: "1.2.3.4:443")
        let body = TrafficReportPolicy.payload(deviceId: "device-12345678", pending: pending)
        XCTAssertEqual(body["deviceId"] as? String, "device-12345678")
        XCTAssertEqual(body["reportId"] as? String, "report-uuid")
        XCTAssertEqual(body["uploadBytes"] as? Int64, 1234)
        XCTAssertEqual(body["downloadBytes"] as? Int64, 987654)
        XCTAssertEqual(body["nodeKey"] as? String, "1.2.3.4:443")
        XCTAssertTrue(TrafficReportPolicy.clearsPending(statusCode: 201))
        XCTAssertTrue(TrafficReportPolicy.clearsPending(statusCode: 200))
        XCTAssertTrue(TrafficReportPolicy.clearsPending(statusCode: 204))
        XCTAssertFalse(TrafficReportPolicy.clearsPending(statusCode: 400))
        XCTAssertFalse(TrafficReportPolicy.clearsPending(statusCode: 500))
        var state = TrafficReportState(deltaUpload: TrafficReportPolicy.maxBytes - 5, deltaDownload: TrafficReportPolicy.maxBytes * 2)
        TrafficReportPolicy.accumulate(&state, deltaUpload: 100, deltaDownload: 100)
        XCTAssertEqual(state.deltaUpload, TrafficReportPolicy.maxBytes)
        XCTAssertEqual(state.deltaDownload, TrafficReportPolicy.maxBytes)
    }
}

private extension TrafficReportState {
    var downloadBytesForTest: Int64 { inFlight?.downloadBytes ?? deltaDownload }
}
