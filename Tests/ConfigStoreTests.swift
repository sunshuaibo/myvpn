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

    // MARK: - 后台节点改名：选中保持与新显示名同步

    func testReplacePlatformNodesKeepsSelectionWhenBackendRenamesNode() {
        var original = ProxyNode(
            name: "US-Reality-186.244.214.24",
            proto: .vless,
            server: "186.244.214.24",
            port: 443,
            uuid: "stable-uuid",
            network: "tcp",
            tlsEnabled: true,
            sni: "example.com"
        )
        original.isFree = true
        original.sourceName = "平台免费"
        store.add([original])
        store.select(original.id)
        defaults.set(original.name, forKey: AppGroup.Key.activeNodeName)

        // 后台只改分享链接 fragment 的名称（UUID/协议/地址/端口/凭证全部不变）。
        let renamed = ProxyNode(
            name: "USA",
            proto: .vless,
            server: "186.244.214.24",
            port: 443,
            uuid: "stable-uuid",
            network: "tcp",
            tlsEnabled: true,
            sni: "example.com"
        )
        store.replacePlatformNodes(with: [renamed])

        XCTAssertEqual(store.selectedNode?.name, "USA", "免费节点改名后应保留同线路选中并展示新名")
        XCTAssertEqual(store.selectedNode?.endpoint, "186.244.214.24:443", "host:port 不应改变")
        XCTAssertNotEqual(store.selectedNodeID, original.id, "新拉取节点 UUID 应更新")
        XCTAssertEqual(defaults.string(forKey: AppGroup.Key.activeNodeName), "USA", "activeNodeName 应同步新名")
    }

    func testReplaceSubscriptionNodesKeepsSelectionWhenBackendRenamesNode() {
        let original = ProxyNode(
            name: "US-Reality-186.244.214.24",
            proto: .vless,
            server: "186.244.214.24",
            port: 443,
            uuid: "stable-uuid",
            network: "tcp",
            tlsEnabled: true,
            sni: "example.com"
        )
        store.replaceSubscriptionNodes(with: [original], sourceName: "订阅")
        store.select(store.selectedNode?.id)
        XCTAssertEqual(store.selectedNode?.name, original.name)
        defaults.set(original.name, forKey: AppGroup.Key.activeNodeName)

        let renamed = ProxyNode(
            name: "USA",
            proto: .vless,
            server: "186.244.214.24",
            port: 443,
            uuid: "stable-uuid",
            network: "tcp",
            tlsEnabled: true,
            sni: "example.com"
        )
        store.replaceSubscriptionNodes(with: [renamed], sourceName: "订阅")

        XCTAssertEqual(store.selectedNode?.name, "USA", "订阅节点改名后仍应按线路身份保留选中")
        XCTAssertEqual(store.selectedNode?.endpoint, "186.244.214.24:443")
        XCTAssertEqual(defaults.string(forKey: AppGroup.Key.activeNodeName), "USA")
    }

    // MARK: - 设置

    func testUpdateSettingsPersists() {
        store.updateSettings { $0.routingMode = .direct }
        XCTAssertEqual(store.settings.routingMode, .direct)

        let reloaded = ConfigStore(defaults: defaults)
        XCTAssertEqual(reloaded.settings.routingMode, .direct)
    }
}
