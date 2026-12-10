import XCTest

@MainActor
final class ConfigStoreTests: XCTestCase {

    private var suiteName: String!
    private var defaults: UserDefaults!
    private var store: ConfigStore!

    override func setUp() async throws {
        try await super.setUp()
        // 每个用例用独立 suite，避免污染真实 App Group
        suiteName = "test.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
        store = ConfigStore(defaults: defaults)
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suiteName)
        store = nil
        defaults = nil
        try await super.tearDown()
    }

    private func node(_ name: String, server: String = "1.2.3.4", port: Int = 443) -> ProxyNode {
        ProxyNode(name: name, proto: .vless, server: server, port: port,
                  uuid: "uuid-\(name)", network: "tcp", tlsEnabled: true)
    }

    // MARK: - 增删改

    func testAddAndDeduplicate() {
        XCTAssertEqual(store.add([node("A"), node("B")]), 2)
        XCTAssertEqual(store.nodes.count, 2)

        // 完全相同的签名应被去重
        XCTAssertEqual(store.add([node("A")]), 0)
        XCTAssertEqual(store.nodes.count, 2)

        // 端口不同则是不同节点
        XCTAssertEqual(store.add([node("A", port: 8443)]), 1)
        XCTAssertEqual(store.nodes.count, 3)
    }

    func testAutoSelectFirstNode() {
        XCTAssertNil(store.selectedNodeID)
        store.add([node("A"), node("B")])
        XCTAssertEqual(store.selectedNodeID, store.nodes.first?.id)
    }

    func testDeleteSelectedFallsBack() {
        store.add([node("A"), node("B")])
        let firstID = store.nodes[0].id
        store.select(firstID)
        XCTAssertEqual(store.selectedNode?.name, "A")

        store.delete(id: firstID)
        XCTAssertEqual(store.nodes.count, 1)
        XCTAssertEqual(store.selectedNode?.name, "B", "删掉选中节点后应回退到剩余的第一个")
    }

    func testUpdateNode() {
        store.add([node("A")])
        var edited = store.nodes[0]
        edited.name = "A-renamed"
        edited.port = 8443
        store.update(edited)

        XCTAssertEqual(store.nodes[0].name, "A-renamed")
        XCTAssertEqual(store.nodes[0].port, 8443)
    }

    // MARK: - 持久化

    func testPersistenceAcrossInstances() {
        store.add([node("A"), node("B")])
        store.select(store.nodes[1].id)

        let reloaded = ConfigStore(defaults: defaults)
        XCTAssertEqual(reloaded.nodes.count, 2)
        XCTAssertEqual(reloaded.selectedNode?.name, "B")
    }

    // MARK: - 导入导出

    func testExportImportRoundTrip() throws {
        store.add([node("A"), node("B", port: 8443)])
        store.updateSettings { settings in
            settings.routingMode = .global
            settings.advanced.enableIPv6 = true
            settings.autoConnectOnLaunch = true
        }

        let json = try store.exportJSON()
        XCTAssertTrue(json.contains("\"nodes\""))

        // 换一个干净 store 导入
        let otherSuite = "test.\(UUID().uuidString)"
        let otherDefaults = UserDefaults(suiteName: otherSuite)!
        defer { otherDefaults.removePersistentDomain(forName: otherSuite) }
        let other = ConfigStore(defaults: otherDefaults)

        try other.importJSON(json)
        XCTAssertEqual(other.nodes.count, 2)
        XCTAssertEqual(other.settings.routingMode, .global)
        XCTAssertTrue(other.settings.advanced.enableIPv6)
        XCTAssertTrue(other.settings.autoConnectOnLaunch)
    }

    func testImportShareLinks() throws {
        let text = """
        vless://uuid-x@1.1.1.1:443?security=reality&sni=a.com&pbk=K&sid=aa#节点A
        trojan://pw@2.2.2.2:443?sni=b.com#节点B
        """
        try store.importJSON(text)
        XCTAssertEqual(store.nodes.count, 2)
        XCTAssertEqual(Set(store.nodes.map(\.proto)), [.vless, .trojan])
    }

    func testImportInvalidThrows() {
        XCTAssertThrowsError(try store.importJSON("完全不相关的内容"))
        XCTAssertTrue(store.nodes.isEmpty)
    }

    // MARK: - 订阅

    func testReplaceSubscriptionNodesKeepsManual() {
        store.add([node("manual")])
        let subNodes = [node("sub1"), node("sub2")]

        store.replaceSubscriptionNodes(with: subNodes, sourceName: "订阅")
        XCTAssertEqual(store.nodes.count, 3)
        XCTAssertEqual(store.nodes.filter { $0.sourceName == "订阅" }.count, 2)

        // 再刷新一次：只替换订阅来源的节点，手动节点保留
        store.replaceSubscriptionNodes(with: [node("sub3")], sourceName: "订阅")
        XCTAssertEqual(store.nodes.count, 2)
        XCTAssertTrue(store.nodes.contains { $0.name == "manual" })
        XCTAssertTrue(store.nodes.contains { $0.name == "sub3" })
    }

    // MARK: - 设置

    func testUpdateSettingsPersists() {
        store.updateSettings { $0.routingMode = .direct }
        XCTAssertEqual(store.settings.routingMode, .direct)

        let reloaded = ConfigStore(defaults: defaults)
        XCTAssertEqual(reloaded.settings.routingMode, .direct)
    }
}
