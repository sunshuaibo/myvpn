import XCTest

final class SettingsRestartPolicyTests: XCTestCase {

    func testChangedConfigWhileActiveTriggersRestart() {
        XCTAssertTrue(TunnelConfigChangePolicy.shouldRestart(
            previousConfig: "old", newConfig: "new", connectionActive: true, restartInProgress: false
        ))
        XCTAssertFalse(TunnelConfigChangePolicy.shouldSaveWithoutRestart(
            previousConfig: "old", newConfig: "new", connectionActive: true, restartInProgress: false
        ))
    }

    func testDisconnectedOnlySavesWithoutRestart() {
        XCTAssertFalse(TunnelConfigChangePolicy.shouldRestart(
            previousConfig: "old", newConfig: "new", connectionActive: false, restartInProgress: false
        ))
        XCTAssertTrue(TunnelConfigChangePolicy.shouldSaveWithoutRestart(
            previousConfig: "old", newConfig: "new", connectionActive: false, restartInProgress: false
        ))
    }

    func testRevertToOriginalDoesNotRestartOrSync() {
        XCTAssertFalse(TunnelConfigChangePolicy.shouldRestart(
            previousConfig: "same", newConfig: "same", connectionActive: true, restartInProgress: false
        ))
        XCTAssertFalse(TunnelConfigChangePolicy.shouldSaveWithoutRestart(
            previousConfig: "same", newConfig: "same", connectionActive: false, restartInProgress: false
        ))
        XCTAssertFalse(TunnelConfigChangePolicy.isEffectiveChange(previousConfig: "same", newConfig: "same"))
        XCTAssertTrue(TunnelConfigChangePolicy.isEffectiveChange(previousConfig: nil, newConfig: "same"))
    }

    func testRestartInProgressIgnoresDuplicateRequests() {
        XCTAssertFalse(TunnelConfigChangePolicy.shouldRestart(
            previousConfig: "old", newConfig: "new", connectionActive: true, restartInProgress: true
        ))
        XCTAssertFalse(TunnelConfigChangePolicy.shouldSaveWithoutRestart(
            previousConfig: "old", newConfig: "new", connectionActive: false, restartInProgress: true
        ))
    }

    func testRestartReasonDiagnostics() {
        XCTAssertEqual(TunnelRestartReason.advancedSettings, "advanced-settings")
        XCTAssertEqual(TunnelRestartReason.nodeSwitch, "node-switch")
    }
}
