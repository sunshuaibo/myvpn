import XCTest

@MainActor
final class FreeNodesSyncTests: XCTestCase {

    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUp() async throws {
        try await super.setUp()
        suiteName = "test.freeNodes.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
    }

    override func tearDown() async throws {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        try await super.tearDown()
    }

    private func vlessNode(_ name: String, server: String = "1.2.3.4", tag: String = "1.2.3.4:443") -> ProxyNode {
        ProxyNode(name: name, proto: .vless, server: server, port: 443,
                  uuid: "11111111-2222-3333-4444-555555555555", network: "tcp", tlsEnabled: true)
    }

    // MARK: - 响应策略

    func test304IsNotModifiedAndDoesNotParseBody() {
        let result = FreeNodesService.evaluateResponse(
            statusCode: 304, data: Data("not valid link".utf8), etagHeader: "W/\"old\"",
            versionHeader: "old-version", previousVersion: "old-version", previousHash: "old-hash"
        )
        XCTAssertTrue(result.notModified)
        XCTAssertTrue(result.nodes.isEmpty)
    }

    func testVersionUnchangedIsNotModifiedEvenBodyChanges() {
        let body = Data("vless://11111111-2222-3333-4444-555555555555@1.2.3.4:443?security=tls#New".utf8)
        let result = FreeNodesService.evaluateResponse(
            statusCode: 200, data: body, etagHeader: "W/\"same\"",
            versionHeader: "free-nodes-abc", previousVersion: "free-nodes-abc", previousHash: "different-hash"
        )
        XCTAssertTrue(result.notModified, "响应版本未变应什么都不做")
        XCTAssertTrue(result.nodes.isEmpty)
    }

    func testContentHashUnchangedIsNotModified() {
        let body = Data("anything".utf8)
        let hash = FreeNodesService.evaluateResponse(
            statusCode: 200, data: body, etagHeader: nil, versionHeader: nil, previousVersion: nil, previousHash: nil
        ).contentHash
        XCTAssertNotNil(hash)
        let second = FreeNodesService.evaluateResponse(
            statusCode: 200, data: body, etagHeader: nil, versionHeader: nil, previousVersion: "v1", previousHash: hash
        )
        XCTAssertTrue(second.notModified, "内容 hash 未变不应替换")
    }

    func testChangedResponseParsesFreeNodes() throws {
        let raw = ["vless://11111111-2222-3333-4444-555555555555@1.2.3.4:443?security=tls#NodeA",
                   "vless://11111111-2222-3333-4444-555555555556@5.6.7.8:443?security=tls#NodeB"].joined(separator: "\n")
        let result = FreeNodesService.evaluateResponse(
            statusCode: 200, data: Data(raw.utf8), etagHeader: "W/\"new\"",
            versionHeader: "free-nodes-new", previousVersion: "free-nodes-old", previousHash: "old-hash"
        )
        XCTAssertFalse(result.notModified)
        XCTAssertEqual(result.nodes.count, 2)
        XCTAssertTrue(result.nodes.allSatisfy { $0.isFree && $0.sourceName == "平台免费" })
        XCTAssertEqual(result.etag, "W/\"new\"")
        XCTAssertEqual(result.version, "free-nodes-new")
        XCTAssertFalse(result.contentHash?.isEmpty ?? true)
    }

    // MARK: - ConfigStore 刷新

    func testNotModified304PassesETagAndDoesNotMutateNodesOrSelection() async {
        let store = ConfigStore(defaults: defaults, freeNodesFetcher: { etag, _, _ in
            XCTAssertEqual(etag, "W/\"cached-etag\"")
            return FreeNodesFetchResult(notModified: true)
        })
        let manual = vlessNode("Manual", server: "9.9.9.9")
        store.add([manual])
        store.replacePlatformNodes(with: [vlessNode("Free-A", server: "1.1.1.1")])
        store.select(store.nodes.first { $0.name == "Free-A" }?.id)
        let oldID = store.selectedNodeID
        let oldNames = store.nodes.map(\.name)
        defaults.set("W/\"cached-etag\"", forKey: FreeNodesCacheKeys.etag)
        let ok = await store.refreshFreeNodes()
        XCTAssertTrue(ok)
        XCTAssertEqual(store.nodes.map(\.name), oldNames, "304 不能改节点列表")
        XCTAssertEqual(store.selectedNodeID, oldID, "304 不能改变选中节点")
        XCTAssertNotNil(store.lastFreeNodesSyncAt)
    }

    func testChangedETagReplacesFreeNodesAndNextRefreshSendsCachedMetadata() async {
        final class Capture {
            var calls: [(String?, String?, String?)] = []
        }
        let capture = Capture()
        let first = vlessNode("Free-New", server: "2.2.2.2")
        let store = ConfigStore(defaults: defaults, freeNodesFetcher: { etag, version, hash in
            capture.calls.append((etag, version, hash))
            if capture.calls.count == 1 {
                return FreeNodesFetchResult(notModified: false, nodes: [first], etag: "W/\"etag-2\"", version: "v2", contentHash: "hash-2")
            }
            return FreeNodesFetchResult(notModified: true)
        })
        store.replacePlatformNodes(with: [vlessNode("Free-Old", server: "1.1.1.1")])
        defaults.set("W/\"etag-1\"", forKey: FreeNodesCacheKeys.etag)
        defaults.set("v1", forKey: FreeNodesCacheKeys.version)
        defaults.set("hash-1", forKey: FreeNodesCacheKeys.contentHash)

        let ok1 = await store.refreshFreeNodes()
        XCTAssertTrue(ok1)
        XCTAssertEqual(store.nodes.filter { $0.isFree }.map(\.name), ["Free-New"])
        XCTAssertEqual(defaults.string(forKey: FreeNodesCacheKeys.etag), "W/\"etag-2\"")
        XCTAssertEqual(defaults.string(forKey: FreeNodesCacheKeys.version), "v2")
        XCTAssertEqual(defaults.string(forKey: FreeNodesCacheKeys.contentHash), "hash-2")

        let ok2 = await store.refreshFreeNodes()
        XCTAssertTrue(ok2)
        XCTAssertEqual(capture.calls.count, 2)
        XCTAssertEqual(capture.calls[1].0, "W/\"etag-2\"", "第二次请求应带上次 ETag")
        XCTAssertEqual(capture.calls[1].1, "v2")
        XCTAssertEqual(capture.calls[1].2, "hash-2")
        XCTAssertEqual(store.nodes.filter { $0.isFree }.map(\.name), ["Free-New"])
    }

    func testActiveConnectedFreeNodeRemovedStaysSelectedAndTunnelIdentityUnchanged() async {
        let g = AppGroup.defaults
        let oldKey = g.string(forKey: AppGroup.Key.activeNodeKey)
        let oldName = g.string(forKey: AppGroup.Key.activeNodeName)
        defer {
            if let oldKey { g.set(oldKey, forKey: AppGroup.Key.activeNodeKey) } else { g.removeObject(forKey: AppGroup.Key.activeNodeKey) }
            if let oldName { g.set(oldName, forKey: AppGroup.Key.activeNodeName) } else { g.removeObject(forKey: AppGroup.Key.activeNodeName) }
        }
        let active = vlessNode("Free-Active", server: "3.3.3.3")
        g.set("3.3.3.3:443", forKey: AppGroup.Key.activeNodeKey)
        g.set("Free-Active", forKey: AppGroup.Key.activeNodeName)
        let store = ConfigStore(defaults: defaults, freeNodesFetcher: { _, _, _ in
            FreeNodesFetchResult(notModified: false, nodes: [self.vlessNode("Free-B", server: "4.4.4.4")], etag: "e3", version: "v3", contentHash: "h3")
        })
        store.replacePlatformNodes(with: [active])
        let activeID = store.selectedNodeID
        XCTAssertEqual(store.selectedNode?.name, "Free-Active")
        let ok3 = await store.refreshFreeNodes()
        XCTAssertTrue(ok3)
        XCTAssertEqual(store.selectedNodeID, activeID, "正在连接的已下架免费节点不能被自动切走")
        XCTAssertEqual(store.selectedNode?.name, "Free-Active")
        XCTAssertEqual(g.string(forKey: AppGroup.Key.activeNodeKey), "3.3.3.3:443", "隧道活动身份不变，不触发切换/重启")
        XCTAssertEqual(g.string(forKey: AppGroup.Key.activeNodeName), "Free-Active")
        XCTAssertTrue(store.nodes.contains { $0.name == "Free-Active" })
        XCTAssertTrue(store.nodes.contains { $0.name == "Free-B" })
    }

    func testDisconnectedRemovedFreeNodeFallsBackToNewList() async {
        let g = AppGroup.defaults
        let oldKey = g.string(forKey: AppGroup.Key.activeNodeKey)
        let oldName = g.string(forKey: AppGroup.Key.activeNodeName)
        defer {
            if let oldKey { g.set(oldKey, forKey: AppGroup.Key.activeNodeKey) } else { g.removeObject(forKey: AppGroup.Key.activeNodeKey) }
            if let oldName { g.set(oldName, forKey: AppGroup.Key.activeNodeName) } else { g.removeObject(forKey: AppGroup.Key.activeNodeName) }
        }
        g.removeObject(forKey: AppGroup.Key.activeNodeKey)
        g.removeObject(forKey: AppGroup.Key.activeNodeName)
        let store = ConfigStore(defaults: defaults, freeNodesFetcher: { _, _, _ in
            FreeNodesFetchResult(notModified: false, nodes: [self.vlessNode("Free-B", server: "4.4.4.4")], etag: "e4", version: "v4", contentHash: "h4")
        })
        store.replacePlatformNodes(with: [vlessNode("Free-Old", server: "3.3.3.3")])
        let ok4 = await store.refreshFreeNodes()
        XCTAssertTrue(ok4)
        XCTAssertEqual(store.nodes.filter { $0.isFree }.map(\.name), ["Free-B"])
        XCTAssertEqual(store.selectedNode?.name, "Free-B")
    }

    func testFreeNodesSyncConfigParsingAndClamp() {
        let g = AppGroup.defaults
        let old = g.object(forKey: FreeNodesSyncConfig.key)
        defer { if let old { g.set(old, forKey: FreeNodesSyncConfig.key) } else { g.removeObject(forKey: FreeNodesSyncConfig.key) } }
        g.removeObject(forKey: FreeNodesSyncConfig.key)
        XCTAssertEqual(FreeNodesSyncConfig.minutes, 60)
        FreeNodesSyncConfig.apply(root: ["freeNodesRefreshMinutes": 0])
        XCTAssertEqual(FreeNodesSyncConfig.minutes, 0)
        FreeNodesSyncConfig.apply(root: ["freeNodesRefreshMinutes": 3])
        XCTAssertEqual(FreeNodesSyncConfig.minutes, 5)
        FreeNodesSyncConfig.apply(root: ["freeNodesRefreshMinutes": 5000])
        XCTAssertEqual(FreeNodesSyncConfig.minutes, 1440)
        FreeNodesSyncConfig.apply(root: ["freeNodesRefreshMinutes": 30])
        XCTAssertEqual(FreeNodesSyncConfig.minutes, 30)
    }
}
