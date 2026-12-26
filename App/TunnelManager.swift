import Combine
import Foundation
import NetworkExtension

/// 连接状态机。负责 NETunnelProviderManager 的建立、配置下发、状态与流量采集。
@MainActor
final class TunnelManager: ObservableObject {

    /// VPN 状态的中文描述
    enum Phase: Equatable {
        case notConfigured
        case disconnected
        case connecting
        case connected
        case disconnecting
        case reconnecting

        var title: String {
            switch self {
            case .notConfigured: return "未配置"
            case .disconnected: return "未连接"
            case .connecting: return "连接中"
            case .connected: return "已连接"
            case .disconnecting: return "断开中"
            case .reconnecting: return "重连中"
            }
        }

        var isBusy: Bool {
            switch self {
            case .connecting, .disconnecting, .reconnecting: return true
            default: return false
            }
        }

        var isConnected: Bool {
            if case .connected = self { return true }
            return false
        }

        /// 是否处于「本来应该建立/保持连接」的阶段，用于判断异常断开。
        var wasActive: Bool {
            switch self {
            case .connecting, .connected, .reconnecting: return true
            default: return false
            }
        }
    }

    @Published private(set) var phase: Phase = .notConfigured
    @Published private(set) var rawStatus: NEVPNStatus = .invalid
    @Published private(set) var lastError: String?
    /// 首页点连接时正在自动拉取平台免费节点（loading 态 / 禁用重复点击）。
    @Published private(set) var isPreparingFreeNodes = false
    @Published private(set) var stopReasonHint: String?
    /// 已连接/连接中切换节点时显示「正在切换到 XXX…」，直到新节点连接成功/失败。
    @Published private(set) var switchingNodeName: String?
    /// 设置页高级配置触发的静默重启提示（正在应用设置…）。
    @Published private(set) var applyingSettings = false
    /// 最近一次自动重启原因：advanced-settings / node-switch（诊断用）。
    @Published private(set) var lastRestartReason: String?
    @Published private(set) var counters = TrafficCounters()
    @Published private(set) var upRate: Double = 0
    @Published private(set) var downRate: Double = 0
    @Published private(set) var samples: [SpeedSample] = []
    /// 扩展返回的诊断日志（连接失败时在首页展示）
    @Published private(set) var tunnelTrace: [String] = []

    /// 曲线上的一个采样点
    struct SpeedSample: Identifiable {
        let id = UUID()
        let up: Double
        let down: Double
        let time: Date
    }

    /// deinit 是非隔离上下文，只能安全访问 let + Sendable 的成员，
    /// 因此把需要清理的对象放进这个容器。
    private final class CleanupBag: @unchecked Sendable {
        var observer: NSObjectProtocol?
        var task: Task<Void, Never>?
    }

    private var manager: NETunnelProviderManager?
    private let bag = CleanupBag()
    private var previousCounters: TrafficCounters?
    private let store: ConfigStore
    private var userInitiatedDisconnect = false
    private var isBootstrapping = false
    private var isRestartingForConfig = false
    /// 本进程启动时间：connectedDate 早于它的连接属于冷启动/回前台恢复的既有连接，不能再次弹「已连接」。
    private let launchTime = Date()
    private var hasCompletedBootstrap = false
    private var connectionNotifyPolicy = ConnectionNotifyPolicy(
        persistedConnectedDate: AppGroup.defaults.object(forKey: AppGroup.Key.lastConnectedNotifyDate) as? Date
    )

    /// App Group 是否真的可用；轻松签等工具漏签 entitlements 时会变成 false。
    var appGroupAvailable: Bool {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: AppGroup.identifier) != nil
    }

    /// 主 App 里是否嵌入了隧道扩展。
    var extensionPresent: Bool {
        guard let plugins = Bundle.main.builtInPlugInsURL else { return false }
        let path = plugins.appendingPathComponent("MyVPNTunnel.appex").path
        return FileManager.default.fileExists(atPath: path)
    }

    init(store: ConfigStore = .shared) {
        self.store = store
        bag.observer = NotificationCenter.default.addObserver(
            forName: .NEVPNStatusDidChange,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard let connection = notification.object as? NEVPNConnection else { return }
            Task { @MainActor in
                // connectedDate 作为连接会话标识：同一会话重复回调（前后台/重载）只通知一次。
                self?.apply(status: connection.status, connectedDate: connection.connectedDate)
            }
        }
        Task { await bootstrap() }
    }

    deinit {
        if let observer = bag.observer {
            NotificationCenter.default.removeObserver(observer)
        }
        bag.task?.cancel()
    }

    // MARK: - 初始化

    func bootstrap() async {
        do {
            let managers = try await NETunnelProviderManager.loadAllFromPreferences()
            if let existing = managers.first(where: { isOurs($0) }) {
                manager = existing
                isBootstrapping = true
                apply(status: existing.connection.status, connectedDate: existing.connection.connectedDate, bootstrap: true)
                isBootstrapping = false
                let status = existing.connection.status
                if status != .connected && status != .connecting && status != .reasserting {
                    if applyOnDemandSettings(existing, settings: store.settings) {
                        try? await existing.saveToPreferences()
                    }
                }
            } else {
                phase = .disconnected
            }
        } catch {
            lastError = "读取 VPN 配置失败：\(error.localizedDescription)"
            phase = .disconnected
        }
        hasCompletedBootstrap = true
        if let reason = AppGroup.defaults.string(forKey: AppGroup.Key.lastStopReason),
           !reason.isEmpty {
            stopReasonHint = reason
            AppGroup.defaults.removeObject(forKey: AppGroup.Key.lastStopReason)
        }
    }

    private func isOurs(_ manager: NETunnelProviderManager) -> Bool {
        guard let proto = manager.protocolConfiguration as? NETunnelProviderProtocol else { return false }
        return proto.providerBundleIdentifier == BundleIDs.tunnelExtension
    }

    // MARK: - 连接

    func connect() async {
        if isPreparingFreeNodes { return }
        if AppGroup.defaults.bool(forKey: "vpn.deviceBlocked") {
            lastError = "该设备已被后台禁止连接"
            return
        }
        if ConnectGatePolicy.isBlocked() {
            lastError = ConnectGatePolicy.body
            SystemNotificationManager.shared.notifyConnectBlocked()
            return
        }
        if ForceUpdatePolicy.isRequired() {
            lastError = "当前版本已停止支持，请先更新"
            SystemNotificationManager.shared.notifyUpdate(version: ForceUpdatePolicy.minimumVersion)
            return
        }
        var candidate = store.selectedNode
        // 有本地节点但选择丢失时，直接用第一台本地节点（手动/订阅/缓存免费节点），不覆盖用户数据。
        if candidate == nil, let first = store.nodes.first {
            store.select(first.id)
            candidate = first
        }
        if candidate == nil {
            // 首页（新用户无任何节点）直接点连接：自动拉取平台免费节点，成功后继续连接，无需手动去「节点」页。
            isPreparingFreeNodes = true
            lastError = nil
            let ok = await store.refreshFreeNodes()
            isPreparingFreeNodes = false
            candidate = store.selectedNode
            if candidate == nil {
                lastError = ok ? "暂时没有可用的免费节点，请稍后重试或在「节点」页手动添加" : (store.freeNodesError ?? "获取免费节点失败，请检查网络后重试")
                return
            }
        }
        guard let node = candidate else { return }
        guard node.isValid else {
            lastError = "当前节点的配置不完整，请检查地址、端口和凭据"
            return
        }

        let settings = store.settings
        do {
            AppGroup.defaults.set("\(node.server):\(node.port)", forKey: AppGroup.Key.activeNodeKey)
            AppGroup.defaults.set(node.name, forKey: AppGroup.Key.activeNodeName)
            let json = try SingBoxConfigBuilder.build(
                node: node,
                mode: settings.routingMode,
                options: settings.advanced
            )
            // 扩展优先从这个键读取，保证 App 被杀掉后仍能正确拉起
            AppGroup.defaults.set(json, forKey: AppGroup.Key.activeConfig)
            stopReasonHint = nil
            lastError = nil
            userInitiatedDisconnect = false

            let manager = try await prepareManager(node: node, mode: settings.routingMode, config: json, settings: settings)
            try manager.connection.startVPNTunnel(options: ["configContent": json as NSObject])
            startStatsPolling()
        } catch {
            if isRestartingForConfig {
                switchingNodeName = nil
                applyingSettings = false
            }
            lastError = error.localizedDescription
            Log.error("连接失败: \(error.localizedDescription)")
            SystemNotificationManager.shared.notifyVPNError(error.localizedDescription)
        }
    }

    func disconnect() {
        AppGroup.defaults.removeObject(forKey: AppGroup.Key.activeNodeKey)
        AppGroup.defaults.removeObject(forKey: AppGroup.Key.activeNodeName)
        switchingNodeName = nil
        applyingSettings = false
        userInitiatedDisconnect = true
        Task { [weak self] in
            guard let self else { return }
            await self.disableOnDemandIfNeeded()
            self.manager?.connection.stopVPNTunnel()
        }
    }

    /// 节点选择唯一入口：同一节点不重启；未连接只保存选择；已连接/连接中切换不同节点 → 自动重启隧道应用新节点。
    func selectNode(_ nodeID: UUID) async {
        let unchanged = store.selectedNodeID == nodeID
        store.select(nodeID)
        guard !unchanged else { return }
        await syncPreferences(restartIfConnected: true)
    }

    /// 设置页任何影响隧道的项目（bypass/路由/DoH/本地DNS/IPv6 等）统一入口：
    /// 仅在「有效生成配置变化 且 VPN connected/connecting/reconnecting」时静默重启；未连接只保存；
    /// 切回原值不重启；正在切节点/重启中忽略重复请求。
    func applyTunnelSettingsChange() async {
        guard let node = store.selectedNode else { return }
        let settings = store.settings
        guard let json = try? SingBoxConfigBuilder.build(
            node: node,
            mode: settings.routingMode,
            options: settings.advanced
        ) else { return }
        let previousConfig = AppGroup.defaults.string(forKey: AppGroup.Key.activeConfig)
        let managerStatus = manager?.connection.status
        let connectionActive = phase == .connected || phase == .connecting || phase == .reconnecting
            || managerStatus == .connected || managerStatus == .connecting || managerStatus == .reasserting
        if TunnelConfigChangePolicy.shouldRestart(previousConfig: previousConfig, newConfig: json, connectionActive: connectionActive, restartInProgress: isRestartingForConfig) {
            await syncPreferences(restartIfConnected: true, restartReason: TunnelRestartReason.advancedSettings)
        } else if TunnelConfigChangePolicy.shouldSaveWithoutRestart(previousConfig: previousConfig, newConfig: json, connectionActive: connectionActive, restartInProgress: isRestartingForConfig) {
            await syncPreferences(restartIfConnected: false)
        }
    }

    private func disableOnDemandIfNeeded() async {
        guard let manager, manager.isOnDemandEnabled else { return }
        manager.isOnDemandEnabled = false
        try? await manager.saveToPreferences()
    }

    /// 删除系统 VPN 配置，并清空 TunnelManager 的内存状态。
    func removeVPNConfiguration() async {
        userInitiatedDisconnect = true
        await disableOnDemandIfNeeded()
        manager?.connection.stopVPNTunnel()

        if let managers = try? await NETunnelProviderManager.loadAllFromPreferences() {
            for item in managers where isOurs(item) {
                try? await item.removeFromPreferences()
            }
        }
        manager = nil
        rawStatus = .invalid
        phase = .notConfigured
        lastError = nil
        stopReasonHint = nil
        tunnelTrace = []
        stopStatsPolling()
        userInitiatedDisconnect = false
    }

    func toggle() async {
        switch phase {
        case .connected, .connecting, .reconnecting:
            disconnect()
        default:
            await connect()
        }
    }

    // MARK: - 配置写入系统

    @discardableResult
    private func applyOnDemandSettings(_ manager: NETunnelProviderManager, settings: AppSettings) -> Bool {
        let onDemand = settings.autoConnectOnLaunch || settings.autoConnectWifiOnly
        let oldEnabled = manager.isOnDemandEnabled
        var changed = oldEnabled != onDemand
        manager.isOnDemandEnabled = onDemand
        if onDemand {
            let rule: NEOnDemandRule
            if settings.autoConnectWifiOnly {
                let wifiRule = NEOnDemandRuleConnect()
                wifiRule.interfaceTypeMatch = .wiFi
                rule = wifiRule
            } else {
                let anyRule = NEOnDemandRuleConnect()
                anyRule.interfaceTypeMatch = .any
                rule = anyRule
            }
            manager.onDemandRules = [rule]
        } else {
            if !(manager.onDemandRules ?? []).isEmpty { changed = true }
            manager.onDemandRules = []
        }
        return changed
    }

    private func prepareManager(node: ProxyNode,
                                mode: RoutingMode,
                                config: String,
                                settings: AppSettings) async throws -> NETunnelProviderManager {
        let manager: NETunnelProviderManager
        if let existing = self.manager, isOurs(existing) {
            manager = existing
        } else {
            let all = try await NETunnelProviderManager.loadAllFromPreferences()
            if let existing = all.first(where: { isOurs($0) }) {
                manager = existing
            } else {
                manager = NETunnelProviderManager()
            }
        }

        let proto = NETunnelProviderProtocol()
        proto.providerBundleIdentifier = BundleIDs.tunnelExtension
        proto.serverAddress = node.endpoint
        proto.username = node.displayName
        proto.providerConfiguration = ["configContent": config]
        proto.disconnectOnSleep = false
        // iOS 16 起可排除本地网络，避免局域网访问被劫持
        proto.excludeLocalNetworks = settings.advanced.bypassPrivateNetwork

        manager.protocolConfiguration = proto
        manager.localizedDescription = "MyVPN · \(node.displayName)"
        manager.isEnabled = true

        // 自动连接策略
        applyOnDemandSettings(manager, settings: settings)

        try await manager.saveToPreferences()
        try await manager.loadFromPreferences()
        self.manager = manager
        return manager
    }

    /// 设置变更后同步到已保存的系统配置（例如切换分流模式）。
    /// 已连接时只热重载 sing-box 配置，不调用 saveToPreferences，
    /// 避免 iOS 重启隧道导致用户看到断线。
    func syncPreferences(restartIfConnected: Bool = false, restartReason: String = TunnelRestartReason.nodeSwitch) async {
        guard let node = store.selectedNode else { return }
        let settings = store.settings
        do {
            AppGroup.defaults.set("\(node.server):\(node.port)", forKey: AppGroup.Key.activeNodeKey)
            AppGroup.defaults.set(node.name, forKey: AppGroup.Key.activeNodeName)
            let json = try SingBoxConfigBuilder.build(
                node: node,
                mode: settings.routingMode,
                options: settings.advanced
            )
            AppGroup.defaults.set(json, forKey: AppGroup.Key.activeConfig)
            guard let manager, isOurs(manager) else { return }

            let status = manager.connection.status
            // 分流模式切换：已连接/连接中时不能只依赖扩展热重载，保存新配置后自动重启隧道应用新规则。
            if restartIfConnected, status == .connected || status == .reasserting || status == .connecting {
                guard !isRestartingForConfig else { return }
                await restartTunnelForConfig(node: node, settings: settings, json: json, manager: manager, reason: restartReason)
                return
            }
            let isConnected = status == .connected || status == .reasserting

            if !isConnected {
                applyOnDemandSettings(manager, settings: settings)
            }
            if !isConnected, let proto = manager.protocolConfiguration as? NETunnelProviderProtocol {
                proto.providerConfiguration = ["configContent": json]
                proto.serverAddress = node.endpoint
                proto.username = node.displayName
                manager.protocolConfiguration = proto
                try await manager.saveToPreferences()
            }

            // 已连接时热重载，不断开 VPN 隧道
            if isConnected,
               let session = manager.connection as? NETunnelProviderSession,
               let payload = "reload".data(using: .utf8) {
                try? session.sendProviderMessage(payload) { [weak self] response in
                    guard let response,
                          let text = String(data: response, encoding: .utf8),
                          !text.isEmpty else { return }
                    Task { @MainActor in
                        self?.lastError = "分流配置热重载失败：\(text)"
                    }
                }
            }
        } catch {
            Log.error("同步配置失败: \(error.localizedDescription)")
        }
    }

    /// 已连接时切换规则/全局/直连等：保存新配置 → 停止旧隧道 → 等系统断开 → 复用 connect() 自动重连，全程无需用户手动操作。
    private func restartTunnelForConfig(node: ProxyNode, settings: AppSettings, json: String, manager: NETunnelProviderManager, reason: String) async {
        isRestartingForConfig = true
        lastRestartReason = reason
        AppGroup.defaults.set(reason, forKey: "vpn.lastRestartReason")
        if reason == TunnelRestartReason.advancedSettings {
            applyingSettings = true
            switchingNodeName = nil
        } else {
            applyingSettings = false
            switchingNodeName = node.displayName
        }
        if let proto = manager.protocolConfiguration as? NETunnelProviderProtocol {
            proto.providerConfiguration = ["configContent": json]
            proto.serverAddress = node.endpoint
            proto.username = node.displayName
            manager.protocolConfiguration = proto
            try? await manager.saveToPreferences()
            try? await manager.loadFromPreferences()
        }
        manager.connection.stopVPNTunnel()
        // 系统释放旧隧道最多等约 6 秒；随后走正常 connect() 应用新分流规则。
        for _ in 0..<60 {
            let status = manager.connection.status
            if status == .disconnected || status == .invalid { break }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        try? await Task.sleep(nanoseconds: 200_000_000)
        await connect()
        if phase != .connecting && phase != .connected && phase != .reconnecting {
            isRestartingForConfig = false
            switchingNodeName = nil
            applyingSettings = false
        }
    }

    // MARK: - 状态

    private func apply(status: NEVPNStatus, connectedDate: Date? = nil, bootstrap: Bool = false) {
        let previous = phase
        rawStatus = status
        reloadTrace()
        let sessionConnectedDate = connectedDate ?? manager?.connection.connectedDate
        if status != .connected {
            // 只要离开 connected 就重置状态机的 wasConnected；lastHandledConnectedDate 保留用于同一会话去重。
            _ = connectionNotifyPolicy.apply(isConnected: false, connectedDate: sessionConnectedDate)
        }
        switch status {
        case .invalid:
            phase = .notConfigured
            switchingNodeName = nil
            applyingSettings = false
        case .disconnected:
            phase = .disconnected
            stopStatsPolling()
            if AppGroup.defaults.bool(forKey: AppGroup.Key.suppressOnDemand) {
                AppGroup.defaults.set(false, forKey: AppGroup.Key.suppressOnDemand)
                Task { [weak self] in await self?.disableOnDemandIfNeeded() }
            }
            if previous.wasActive {
                // 切换分流模式触发的自动重启不是异常断线：不通知、不记录断开错误。
                if !isRestartingForConfig {
                    switchingNodeName = nil
                    applyingSettings = false
                    SystemNotificationManager.shared.notifyVPNDisconnected()
                    if !userInitiatedDisconnect {
                        captureLastDisconnectError(hadTrace: !tunnelTrace.isEmpty)
                    }
                }
            }
            userInitiatedDisconnect = false
        case .connecting:
            phase = .connecting
        case .connected:
            phase = .connected
            isRestartingForConfig = false
            switchingNodeName = nil
            applyingSettings = false
            startStatsPolling()
            // 该节点已真正连上（用户启用过）：向后台提交完整节点配置（本地指纹去重、失败下次重试）。
            if let connectedNode = store.selectedNode {
                Task { await UsedNodeReporter.reportIfNeeded(for: connectedNode) }
            }
            // 冷启动/回前台或 bootstrap 阶段读到的既有连接：只记录会话基线，不通知。
            // 另外用 connectedDate <= launchTime 兜底：即使观察者先送来 disconnected，随后才补发既有连接的 connected 回调，也不会误弹。
            let restoringExistingConnection = bootstrap || isBootstrapping || !hasCompletedBootstrap
                || (sessionConnectedDate.map { $0 <= launchTime } ?? false)
            let shouldNotifyConnected = connectionNotifyPolicy.apply(
                isConnected: true,
                connectedDate: sessionConnectedDate,
                isRestoring: restoringExistingConnection
            )
            if let handled = connectionNotifyPolicy.handledConnectedDate {
                AppGroup.defaults.set(handled, forKey: AppGroup.Key.lastConnectedNotifyDate)
            }
            if shouldNotifyConnected {
                SystemNotificationManager.shared.notifyVPNConnected(node: store.selectedNode?.name ?? "")
            }
        case .reasserting:
            phase = .reconnecting
        case .disconnecting:
            phase = .disconnecting
        @unknown default:
            phase = .disconnected
        }
    }

    /// 读取系统级断开原因。扩展崩溃或签名不完整时，扩展不会留下日志，
    /// 这里是唯一能拿到 iOS 给出的具体原因的地方。
    private func captureLastDisconnectError(hadTrace: Bool) {
        guard let connection = manager?.connection else {
            lastError = "VPN 配置不存在，请重新保存节点后再连接。"
            return
        }
        connection.fetchLastDisconnectError { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                if let error {
                    let nsError = error as NSError
                    self.lastError = "隧道断开：\(error.localizedDescription)（\(nsError.domain) \(nsError.code)）"
                    SystemNotificationManager.shared.notifyVPNError(self.lastError ?? "VPN 连接异常断开")
                } else if !hadTrace {
                    self.lastError = "隧道扩展没有启动：没有系统断开原因，也没有扩展日志。请确认签名时勾选 PlugIns，并保留 App Group。"
                    SystemNotificationManager.shared.notifyVPNError(self.lastError ?? "VPN 连接异常断开")
                } else {
                    self.lastError = "隧道已断开，扩展日志已保留，可在下方查看。"
                }
            }
        }
    }

    // MARK: - 流量

    private func startStatsPolling() {
        guard bag.task == nil else { return }
        bag.task = Task { [weak self] in
            while !Task.isCancelled {
                await self?.pollStats()
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
    }

    private func stopStatsPolling() {
        bag.task?.cancel()
        bag.task = nil
        upRate = 0
        downRate = 0
        samples.removeAll()
    }

    private func pollStats() async {
        guard let session = manager?.connection as? NETunnelProviderSession else {
            if let cached = TrafficStats.load() { ingest(counters: cached) }
            return
        }
        guard let command = "stats".data(using: .utf8) else { return }
        do {
            let data = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data?, Error>) in
                do {
                    try session.sendProviderMessage(command) { response in
                        continuation.resume(returning: response)
                    }
                } catch {
                    continuation.resume(throwing: error)
                }
            }
            guard let data, let decoded = try? JSONDecoder().decode(TrafficCounters.self, from: data) else {
                if let cached = TrafficStats.load() { ingest(counters: cached) }
                return
            }
            ingest(counters: decoded)
        } catch {
            if let cached = TrafficStats.load() { ingest(counters: cached) }
        }
    }

    private func ingest(counters: TrafficCounters) {
        let rates = counters.rate(comparedTo: previousCounters)
        previousCounters = counters
        self.counters = counters
        upRate = rates.up
        downRate = rates.down

        samples.append(SpeedSample(up: rates.up, down: rates.down, time: counters.timestamp))
        if samples.count > 60 {
            samples.removeFirst(samples.count - 60)
        }
    }

    /// 读取扩展写入的诊断日志
    func reloadTrace() {
        let lines = AppGroup.defaults.stringArray(forKey: AppGroup.Key.tunnelTrace) ?? []
        if lines != tunnelTrace {
            tunnelTrace = lines
        }
    }

    // MARK: - 展示辅助

    var totalReceivedText: String {
        TrafficStats.format(Double(counters.received))
    }

    var totalSentText: String {
        TrafficStats.format(Double(counters.sent))
    }

    func clearError() {
        lastError = nil
    }

    func clearStopHint() {
        stopReasonHint = nil
    }
}
