import XCTest

/// TunnelManager 「节点已连接」通知状态机的单元测试：
/// 同一连接会话（相同 connectedDate）只通知一次；冷启动恢复的既有连接不通知；断开→重连新 connectedDate 再通知一次。
final class ConnectionNotifyPolicyTests: XCTestCase {
    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    private let t1 = Date(timeIntervalSince1970: 1_800_000_100)
    private let t2 = Date(timeIntervalSince1970: 1_800_000_300)

    // connected → connected（前后台切换/连接重载重复回调）不重发。
    func testConnectedToConnectedDoesNotRepeatNotification() {
        var policy = ConnectionNotifyPolicy()
        XCTAssertFalse(policy.apply(isConnected: false, connectedDate: nil))
        XCTAssertTrue(policy.apply(isConnected: true, connectedDate: t0), "首次真正连上应通知一次")
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0), "同一会话 connected 重复回调不得重发")
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0))
        XCTAssertEqual(policy.handledConnectedDate, t0)
    }

    // 冷启动/回前台：首次读到的 connected 一律不通知（即使前一状态是 disconnected / bootstrap 阶段）。
    func testColdStartExistingConnectionDoesNotNotify() {
        var policy = ConnectionNotifyPolicy(persistedConnectedDate: t0)
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0, isRestoring: true), "冷启动恢复既有连接不得通知")
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0), "同一 connectedDate 再次 apply 仍不通知")

        // bootstrap 时先收到 disconnected（previous = .disconnected），随后才收到既有连接的 connected。
        var policy2 = ConnectionNotifyPolicy()
        XCTAssertFalse(policy2.apply(isConnected: false, connectedDate: nil, isRestoring: true))
        XCTAssertFalse(policy2.apply(isConnected: true, connectedDate: t0, isRestoring: true), "bootstrap 期间绝不通知")
        XCTAssertFalse(policy2.apply(isConnected: true, connectedDate: t0))
        XCTAssertEqual(policy2.handledConnectedDate, t0)
    }

    // 没有任何持久化基线时，首次观察到的状态就是 connected（冷启动恢复）：只记录会话，不弹通知。
    func testFirstObservedConnectedIsTreatedAsColdStartBaseline() {
        var policy = ConnectionNotifyPolicy()
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0))
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0))
        XCTAssertEqual(policy.handledConnectedDate, t0)
    }

    // 未连接 → 已连接：只发一次；重复 connected 不再发。
    func testDisconnectedToConnectedNotifiesOnce() {
        var policy = ConnectionNotifyPolicy()
        XCTAssertFalse(policy.apply(isConnected: false, connectedDate: nil))
        XCTAssertTrue(policy.apply(isConnected: true, connectedDate: t0))
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0))
    }

    // 断开 → 新 connectedDate 重连：再次通知一次；同一新会话的重复回调不重发。
    func testReconnectWithNewConnectedDateNotifiesOnceAgain() {
        var policy = ConnectionNotifyPolicy(persistedConnectedDate: t0)
        XCTAssertFalse(policy.apply(isConnected: false, connectedDate: nil))
        XCTAssertTrue(policy.apply(isConnected: true, connectedDate: t1))
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t1))
        XCTAssertFalse(policy.apply(isConnected: false, connectedDate: nil))
        XCTAssertEqual(policy.handledConnectedDate, t1, "断开时不清除会话标识")
        XCTAssertTrue(policy.apply(isConnected: true, connectedDate: t2), "重连成功的新 connectedDate 应再通知一次")
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t2))
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t2))
        XCTAssertEqual(policy.handledConnectedDate, t2)
    }

    // 持久化恢复后：同一旧会话日期（例如系统短暂抖动后再报同一 connectedDate）不重发；新日期正常通知。
    func testPersistedSessionBounceDoesNotRenotifyButNewSessionDoes() {
        var policy = ConnectionNotifyPolicy(persistedConnectedDate: t0)
        XCTAssertFalse(policy.apply(isConnected: false, connectedDate: nil))
        XCTAssertFalse(policy.apply(isConnected: true, connectedDate: t0), "旧会话同一 connectedDate 不应重发")
        XCTAssertFalse(policy.apply(isConnected: false, connectedDate: nil))
        XCTAssertTrue(policy.apply(isConnected: true, connectedDate: t1), "新会话 connectedDate 应通知")
        XCTAssertEqual(policy.handledConnectedDate, t1)
    }
}
