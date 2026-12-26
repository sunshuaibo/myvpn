import Combine
import Foundation

/// 用户设置（持久化在 App Group）
public struct AppSettings: Codable, Hashable, Sendable {
    public var routingMode: RoutingMode = .rule
    public var advanced: AdvancedOptions = AdvancedOptions()
    /// 开机（冷启动）自动连接
    public var autoConnectOnLaunch: Bool = false
    /// 仅在 Wi-Fi 下自动连接
    public var autoConnectWifiOnly: Bool = false
    /// 首页显示流量统计
    public var showTrafficStats: Bool = true
    /// 订阅地址
    public var subscriptionURL: String = ""
    /// 启动时自动刷新订阅
    public var autoUpdateSubscription: Bool = true

    public init() {}
}

/// 订阅状态
public struct SubscriptionInfo: Codable, Hashable, Sendable {
    public var url: String = ""
    public var lastUpdated: Date?
    public var nodeCount: Int = 0
    /// 服务端返回的节点标题，用于判断订阅是否变化
    public var profileTitle: String?

    public init(url: String = "", lastUpdated: Date? = nil, nodeCount: Int = 0, profileTitle: String? = nil) {
        self.url = url
        self.lastUpdated = lastUpdated
        self.nodeCount = nodeCount
        self.profileTitle = profileTitle
    }
}

public enum ConfigStoreError: LocalizedError {
    case importFailed(String)

    public var errorDescription: String? {
        switch self {
        case .importFailed(let reason): return "导入失败：\(reason)"
        }
    }
}

/// 全局配置存储。所有数据只写入 App Group 的 UserDefaults，不会发送到任何服务器。
@MainActor
public final class ConfigStore: ObservableObject {
    public static let shared = ConfigStore()

    @Published public private(set) var nodes: [ProxyNode] = []
    @Published public private(set) var settings = AppSettings()
    @Published public private(set) var subscription = SubscriptionInfo()
    @Published public private(set) var selectedNodeID: UUID?
    /// 平台免费节点后台拉取状态（首页 loading / 禁用重复点击 / 失败原因展示）。
    @Published public private(set) var freeNodesLoading = false
    @Published public private(set) var freeNodesError: String?
    /// 最近一次平台免费节点同步完成（成功/304/失败尝试）的时间，用于按 freeNodesRefreshMinutes 定时调度。
    @Published public private(set) var lastFreeNodesSyncAt: Date?

    private let defaults: UserDefaults
    public typealias FreeNodesFetcher = (_ etag: String?, _ previousVersion: String?, _ previousHash: String?) async throws -> FreeNodesFetchResult
    private let freeNodesFetcher: FreeNodesFetcher
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private var freeNodesRefreshTask: Task<Bool, Never>?

    public init(defaults: UserDefaults = AppGroup.defaults, freeNodesFetcher: FreeNodesFetcher? = nil) {
        self.defaults = defaults
        self.freeNodesFetcher = freeNodesFetcher ?? { etag, previousVersion, previousHash in
            try await FreeNodesService.fetch(etag: etag, previousVersion: previousVersion, previousHash: previousHash)
        }
        encoder.dateEncodingStrategy = .iso8601
        decoder.dateDecodingStrategy = .iso8601
        reload()
    }

    // MARK: - 读取

    public func reload() {
        nodes = decode([ProxyNode].self, key: AppGroup.Key.nodes) ?? []
        settings = decode(AppSettings.self, key: AppGroup.Key.settings) ?? AppSettings()
        subscription = decode(SubscriptionInfo.self, key: AppGroup.Key.subscription) ?? SubscriptionInfo()

        if let raw = defaults.string(forKey: AppGroup.Key.selectedNodeID), let uuid = UUID(uuidString: raw) {
            selectedNodeID = uuid
        } else {
            selectedNodeID = tagged.first?.id ?? nodes.first?.id
        }
        // 选中的节点被删掉时回退到第一个
        if let id = selectedNodeID, !nodes.contains(where: { $0.id == id }) {
            selectedNodeID = nodes.first?.id
            persistSelection()
        }
        let lastSync = defaults.double(forKey: FreeNodesCacheKeys.lastSyncAt)
        lastFreeNodesSyncAt = lastSync > 0 ? Date(timeIntervalSince1970: lastSync) : nil
    }

    public var selectedNode: ProxyNode? {
        guard let selectedNodeID else { return nil }
        return nodes.first { $0.id == selectedNodeID }
    }

    // MARK: - 节点增删改

    @discardableResult
    public func add(_ newNodes: [ProxyNode]) -> Int {
        guard !newNodes.isEmpty else { return 0 }
        var existing = Set(nodes.map { "\($0.proto.rawValue)|\($0.server)|\($0.port)|\($0.name)" })
        var added = 0
        for var node in newNodes {
            let signature = "\(node.proto.rawValue)|\(node.server)|\(node.port)|\(node.name)"
            if existing.contains(signature) { continue }
            if node.id.uuidString.isEmpty { node.id = UUID() }
            nodes.append(node)
            existing.insert(signature)
            added += 1
        }
        if selectedNodeID == nil { selectedNodeID = nodes.first?.id; persistSelection() }
        persistNodes()
        return added
    }

    public func update(_ node: ProxyNode) {
        guard let index = nodes.firstIndex(where: { $0.id == node.id }) else { return }
        nodes[index] = node
        persistNodes()
    }

    /// 用平台免费节点替换旧列表；保留用户已有节点（手动/订阅）与当前选择。
    /// 免费节点每次拉取都会生成新 UUID，且后台可能更新节点显示名（如 US-Reality-… → USA）：
    /// 若之前选中的是免费节点，按协议/服务器/端口/凭证等线路稳定身份匹配回同一台（不依赖 name），并更新为新显示名；
    /// 找不到时退回第一台新免费节点，而不是留下指向已删除旧节点的失效选择。
    public func replacePlatformNodes(with newNodes: [ProxyNode]) {
        let previousSelection = selectedNodeID
        let previousSelectedNode = previousSelection.flatMap { id in nodes.first(where: { $0.id == id }) }
        nodes.removeAll { $0.isFree }
        var tagged = newNodes
        for index in tagged.indices {
            tagged[index].isFree = true
            tagged[index].sourceName = "平台免费"
        }
        let activeKey = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeKey) ?? ""
        if let previousSelectedNode, !previousSelectedNode.isFree, nodes.contains(where: { $0.id == previousSelectedNode.id }) {
            // 手动 / 订阅节点被选中：保持原选择不动。
            selectedNodeID = previousSelectedNode.id
        } else if let previousSelectedNode, previousSelectedNode.isFree,
                  let matched = tagged.first(where: { $0.selectionIdentity == previousSelectedNode.selectionIdentity })
                      ?? tagged.first(where: { $0.endpointIdentity == previousSelectedNode.endpointIdentity }) {
            selectedNodeID = matched.id
        } else if previousSelectedNode?.isFree == true {
            if let previousSelectedNode, !activeKey.isEmpty, activeKey == "\(previousSelectedNode.server):\(previousSelectedNode.port)" {
                // 当前正在连接的平台免费节点被后台下架：保持隧道/选中不自动切换或断开；暂保留该当前行供首页/状态显示，
                // 待用户断开（activeNodeKey 清空）后的下一次同步再移除。
                tagged.append(previousSelectedNode)
                selectedNodeID = previousSelectedNode.id
            } else {
                selectedNodeID = tagged.first?.id ?? nodes.first?.id
            }
        } else if let previousSelection, nodes.contains(where: { $0.id == previousSelection }) {
            selectedNodeID = previousSelection
        } else {
            selectedNodeID = nodes.first?.id
        }
        nodes.append(contentsOf: tagged)
        syncActiveNodeNameFromSelection(previousName: previousSelectedNode?.name)
        persistSelection()
        persistNodes()
    }

    // MARK: - 平台免费节点

    /// 拉取并合并平台免费节点。App 启动/进前台、首页无节点点连接、节点页进入时都走这里：
    /// - 并发调用共享同一个请求（不会重复拉取）；
    /// - 失败/空结果保留现有节点与选择不动，只记录可读原因 `freeNodesError`；
    /// - 成功后自动选中第一台（新用户）或保持原有选择（手动/订阅/同名免费节点）。
    @discardableResult
    public func refreshFreeNodes() async -> Bool {
        if let existing = freeNodesRefreshTask {
            return await existing.value
        }
        freeNodesLoading = true
        freeNodesError = nil
        let etag = defaults.string(forKey: FreeNodesCacheKeys.etag)
        let previousVersion = defaults.string(forKey: FreeNodesCacheKeys.version)
        let previousHash = defaults.string(forKey: FreeNodesCacheKeys.contentHash)
        let fetcher = freeNodesFetcher
        let task = Task { [weak self] () -> Bool in
            do {
                let fetched = try await fetcher(etag, previousVersion, previousHash)
                guard let self else { return false }
                let now = Date()
                self.lastFreeNodesSyncAt = now
                self.defaults.set(now.timeIntervalSince1970, forKey: FreeNodesCacheKeys.lastSyncAt)
                if fetched.notModified {
                    // 304 或版本/内容 hash 未变：不动 nodes、不重写存储、不同步显示名、不触发任何切换/重启。
                    self.freeNodesError = nil
                    return true
                }
                self.replacePlatformNodes(with: fetched.nodes)
                if let etag = fetched.etag { self.defaults.set(etag, forKey: FreeNodesCacheKeys.etag) }
                if let version = fetched.version { self.defaults.set(version, forKey: FreeNodesCacheKeys.version) }
                if let hash = fetched.contentHash { self.defaults.set(hash, forKey: FreeNodesCacheKeys.contentHash) }
                self.freeNodesError = nil
                return true
            } catch {
                guard let self else { return false }
                let now = Date()
                self.lastFreeNodesSyncAt = now
                self.defaults.set(now.timeIntervalSince1970, forKey: FreeNodesCacheKeys.lastSyncAt)
                self.freeNodesError = "获取免费节点失败：" + FreeNodesService.readableMessage(for: error)
                return false
            }
        }
        freeNodesRefreshTask = task
        let ok = await task.value
        freeNodesRefreshTask = nil
        freeNodesLoading = false
        return ok
    }

    public func clearFreeNodesError() {
        freeNodesError = nil
    }

    public func delete(id: UUID) {
        guard !(nodes.first(where: { $0.id == id })?.isFree ?? false) else { return }
        nodes.removeAll { $0.id == id }
        if selectedNodeID == id {
            selectedNodeID = nodes.first?.id
            persistSelection()
        }
        persistNodes()
    }

    public func delete(at offsets: IndexSet) {
        let ids = offsets.compactMap { $0 < nodes.count ? nodes[$0].id : nil }
        for id in ids { delete(id: id) }
    }

    public func move(from source: IndexSet, to destination: Int) {
        let moving = source.compactMap { $0 < nodes.count ? nodes[$0] : nil }
        guard !moving.isEmpty else { return }
        var remaining = nodes
        for index in source.sorted(by: >) where index < remaining.count {
            remaining.remove(at: index)
        }
        let insertIndex = min(max(destination, 0), remaining.count)
        remaining.insert(contentsOf: moving, at: insertIndex)
        nodes = remaining
        persistNodes()
    }

    public func select(_ id: UUID?) {
        selectedNodeID = id
        persistSelection()
    }

    /// 用订阅拉取的结果替换订阅来源的节点，手动添加的节点保留
    public func replaceSubscriptionNodes(with newNodes: [ProxyNode], sourceName: String) {
        let previousSelectedNode = selectedNodeID.flatMap { id in nodes.first(where: { $0.id == id }) }
        nodes.removeAll { $0.sourceName == sourceName }
        var tagged = newNodes
        for index in tagged.indices {
            tagged[index].sourceName = sourceName
        }
        nodes.insert(contentsOf: tagged, at: 0)
        if let previousSelectedNode, previousSelectedNode.sourceName != sourceName, nodes.contains(where: { $0.id == previousSelectedNode.id }) {
            // 选中的是手动节点或平台免费节点：保持不动。
            selectedNodeID = previousSelectedNode.id
        } else if let previousSelectedNode, previousSelectedNode.sourceName == sourceName,
                  let matched = tagged.first(where: { $0.selectionIdentity == previousSelectedNode.selectionIdentity })
                      ?? tagged.first(where: { $0.endpointIdentity == previousSelectedNode.endpointIdentity }) {
            // 订阅节点每次刷新都会生成新 UUID：按协议/服务器/端口/凭证等稳定身份匹配回同一台，不依赖 name，
            // 后台改名后仍保留选中并展示新名称。
            selectedNodeID = matched.id
        } else if selectedNodeID == nil || !nodes.contains(where: { $0.id == selectedNodeID }) {
            selectedNodeID = nodes.first?.id
        }
        syncActiveNodeNameFromSelection(previousName: previousSelectedNode?.name)
        persistSelection()
        persistNodes()
    }

    /// 节点刷新后若被选中线路的名称变化（后台改名），且 App Group 里 activeNodeName 记录的正是旧名，
    /// 同步为新名，供 Live Activity / 通知 / 扩展心跳读取同一份新名称。名称未变或 activeNodeName 指向别处则不动。
    private func syncActiveNodeNameFromSelection(previousName: String?) {
        guard let previousName, let selected = selectedNode, selected.name != previousName else { return }
        if defaults.string(forKey: AppGroup.Key.activeNodeName) == previousName {
            defaults.set(selected.name, forKey: AppGroup.Key.activeNodeName)
        }
    }

    // MARK: - 设置

    public func updateSettings(_ transform: (inout AppSettings) -> Void) {
        var copy = settings
        transform(&copy)
        settings = copy
        persist(settings, key: AppGroup.Key.settings)
    }

    public func setSubscription(_ info: SubscriptionInfo) {
        subscription = info
        persist(info, key: AppGroup.Key.subscription)
    }

    // MARK: - 导入导出

    public struct ExportPayload: Codable {
        public var version: Int
        public var nodes: [ProxyNode]
        public var settings: AppSettings
        public var exportedAt: Date
    }

    public func exportJSON() throws -> String {
        let payload = ExportPayload(
            version: 1,
            nodes: nodes,
            settings: settings,
            exportedAt: Date()
        )
        let data = try encoder.encode(payload)
        guard let text = String(data: data, encoding: .utf8) else {
            throw ConfigStoreError.importFailed("编码失败")
        }
        return text
    }

    public func importJSON(_ text: String) throws {
        guard let data = text.data(using: .utf8) else {
            throw ConfigStoreError.importFailed("文本不是合法 UTF-8")
        }
        // 先按完整导出格式解析，失败则退化为「节点链接数组」
        if let payload = try? decoder.decode(ExportPayload.self, from: data) {
            nodes = payload.nodes
            settings = payload.settings
            if selectedNodeID == nil || !nodes.contains(where: { $0.id == selectedNodeID }) {
                selectedNodeID = nodes.first?.id
            }
            persistNodes()
            persist(settings, key: AppGroup.Key.settings)
            persistSelection()
            return
        }
        if let list = try? decoder.decode([ProxyNode].self, from: data) {
            nodes = list
            selectedNodeID = nodes.first?.id
            persistNodes()
            persistSelection()
            return
        }
        // 最后尝试按分享链接逐行导入
        let parsed = LinkParser.parseMany(text)
        guard !parsed.nodes.isEmpty else {
            throw ConfigStoreError.importFailed("无法识别的配置格式")
        }
        add(parsed.nodes)
    }

    // MARK: - 持久化

    /// 清除本客户端在 App Group 中的全部个人数据，但保留内置规则集。
    public func clearAllData() {
        let keys = [
            AppGroup.Key.nodes,
            AppGroup.Key.subscription,
            AppGroup.Key.settings,
            AppGroup.Key.selectedNodeID,
            AppGroup.Key.traffic,
            AppGroup.Key.lastStopReason,
            AppGroup.Key.activeConfig,
            AppGroup.Key.tunnelTrace,
            AppGroup.Key.updateServer,
            AppGroup.Key.updateChannel,
            "vpn.tunnelPhase",
            "vpn.lastAppliedPatch",
        ]
        for key in keys {
            defaults.removeObject(forKey: key)
        }
        defaults.synchronize()

        nodes = []
        settings = AppSettings()
        subscription = SubscriptionInfo()
        selectedNodeID = nil
    }

    private func persistNodes() {
        persist(nodes, key: AppGroup.Key.nodes)
    }

    private func persistSelection() {
        if let selectedNodeID {
            defaults.set(selectedNodeID.uuidString, forKey: AppGroup.Key.selectedNodeID)
        } else {
            defaults.removeObject(forKey: AppGroup.Key.selectedNodeID)
        }
    }

    private func persist<T: Encodable>(_ value: T, key: String) {
        do {
            let data = try encoder.encode(value)
            defaults.set(data, forKey: key)
        } catch {
            Log.error("持久化 \(key) 失败: \(error.localizedDescription)")
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? decoder.decode(type, from: data)
    }
}
