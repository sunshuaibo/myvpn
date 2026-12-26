import Foundation
import Libbox
import NetworkExtension
import os
import UserNotifications

/// 隧道主进程。负责初始化 Libbox、启动 sing-box 服务、向 App 汇报流量与状态。
/// 必须为 public：Info.plist 的 NSExtensionPrincipalClass 通过模块名实例化它。
public final class PacketTunnelProvider: NEPacketTunnelProvider {

    private let logger = Logger(subsystem: "com.myvpn.client", category: "Tunnel")
    private lazy var platform = PlatformInterface(self)

    private var commandServer: LibboxCommandServer?
    private var trafficTimer: DispatchSourceTimer?
    private var nodeGateTimer: DispatchSourceTimer?
    private var nodeGateInterval: TimeInterval = 5
    private var vpnHeartbeatTimer: DispatchSourceTimer?
    private var trafficReportTimer: DispatchSourceTimer?
    private var lastVpnHeartbeatAt: TimeInterval = 0
    private let stateQueue = DispatchQueue(label: "com.myvpn.client.tunnel.state")
    private var lastCounters: TrafficCounters?
    private var isStopping = false

    // MARK: - 诊断日志

    /// 同时写 os_log 和 App Group，前者给设备日志，后者给 App 界面展示
    func trace(_ message: String) {
        logger.info("\(message, privacy: .public)")
        var lines = AppGroup.defaults.stringArray(forKey: AppGroup.Key.tunnelTrace) ?? []
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        lines.append("\(formatter.string(from: Date())) \(message)")
        if lines.count > 60 {
            lines.removeFirst(lines.count - 60)
        }
        AppGroup.defaults.set(lines, forKey: AppGroup.Key.tunnelTrace)
    }

    // MARK: - 生命周期

    public override func startTunnel(options: [String: NSObject]?) async throws {
        trace("=== startTunnel 进入 ===")
        AppGroup.defaults.set("startTunnel 开始", forKey: "vpn.tunnelPhase")
        do {
            try doStartTunnel(options)
            AppGroup.defaults.set("startTunnel 成功", forKey: "vpn.tunnelPhase")
            trace("=== startTunnel 成功 ===")
        } catch {
            let reason = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            AppGroup.defaults.set("startTunnel 失败: \(reason)", forKey: "vpn.tunnelPhase")
            trace("!!! startTunnel 失败: \(reason)")
            throw error
        }
    }

    private func doStartTunnel(_ options: [String: NSObject]?) throws {
        trace("1/6 解析配置")
        let config = try resolveConfig(options)
        trace("    配置长度 \(config.count) 字节")

        let basePath = AppGroup.sharedDirectory.path
        let workingPath = basePath + "/Working"
        try? FileManager.default.createDirectory(atPath: workingPath, withIntermediateDirectories: true)
        trace("2/6 工作目录 \(basePath)")

        // Libbox 工作目录
        let setupOptions = LibboxSetupOptions()
        setupOptions.basePath = basePath
        setupOptions.workingPath = workingPath
        setupOptions.tempPath = NSTemporaryDirectory()
        setupOptions.logMaxLines = 500
        setupOptions.debug = false
        setupOptions.crashReportSource = "NetworkExtension"
        setupOptions.appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        setupOptions.appMarketingVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        // iOS NetworkExtension 有严格内存上限；不开 OOM killer 会被系统直接 SIGKILL，
        // 表现就是连接闪断且扩展来不及写任何日志。
        setupOptions.oomKillerEnabled = true
        setupOptions.powerReportEnabled = false

        var setupError: NSError?
        _ = LibboxSetup(setupOptions, &setupError)
        if let setupError {
            throw TunnelError.startup("Libbox 初始化失败：\(setupError.localizedDescription)")
        }
        trace("3/6 LibboxSetup 完成")

        // 命令服务器
        var serverError: NSError?
        commandServer = LibboxNewCommandServer(platform, platform, &serverError)
        if let serverError {
            throw TunnelError.startup("命令服务器创建失败：\(serverError.localizedDescription)")
        }
        guard let commandServer else {
            throw TunnelError.startup("命令服务器为空")
        }
        try commandServer.start()
        trace("4/6 命令服务器已启动")

        // 启动 sing-box 服务
        do {
            try commandServer.startOrReloadService(config, options: LibboxOverrideOptions())
        } catch {
            throw TunnelError.startup("sing-box 启动失败：\(error.localizedDescription)")
        }
        trace("5/6 sing-box 服务已启动")

        startTrafficSampling()
        startNodeGate()
        startVpnHeartbeat()
        DomainStatsService.shared.start()
        startTrafficReporting()
        DeviceHeartbeat.send(vpnConnected: true)
        trace("6/6 流量采样已启动")

        AppGroup.defaults.set("", forKey: AppGroup.Key.lastStopReason)
    }

    public override func stopTunnel(with reason: NEProviderStopReason) async {
        trace("=== stopTunnel 原因 \(reason.rawValue) ===")
        isStopping = true
        stopTrafficSampling()
        stopNodeGate()
        stopVpnHeartbeat()
        stopTrafficReporting(flush: true)
        DomainStatsService.shared.stop()
        VPNLiveActivityUpdater.endAll()

        try? commandServer?.closeService()
        commandServer?.close()
        commandServer = nil
        platform.reset()

        AppGroup.defaults.set(
            StopReasonText.describe(reason),
            forKey: AppGroup.Key.lastStopReason
        )
        AppGroup.defaults.set("已停止: \(StopReasonText.describe(reason))", forKey: "vpn.tunnelPhase")
    }

    public override func sleep() async {
        commandServer?.pause()
        stopTrafficSampling()
        stopNodeGate()
        stopVpnHeartbeat()
        stopTrafficReporting(flush: true)
        DomainStatsService.shared.stop()
    }

    public override func wake() {
        commandServer?.wake()
        startTrafficSampling()
        startNodeGate()
        startVpnHeartbeat()
        DomainStatsService.shared.start()
        startTrafficReporting()
        DeviceHeartbeat.send(vpnConnected: true)
    }

    // MARK: - App 通信

    public override func handleAppMessage(_ messageData: Data) async -> Data? {
        guard let command = String(data: messageData, encoding: .utf8) else { return nil }
        switch command {
        case "stats":
            if let counters = TrafficStats.load() {
                return try? JSONEncoder().encode(counters)
            }
            return nil
        case "trace":
            let lines = AppGroup.defaults.stringArray(forKey: AppGroup.Key.tunnelTrace) ?? []
            return lines.joined(separator: "\n").data(using: .utf8)
        case "reload":
            return reloadService()
        default:
            return nil
        }
    }

    /// 由 PlatformInterface 的 serviceReload 回调触发
    func requestReload() {
        Task { _ = reloadService() }
    }

    private func reloadService() -> Data? {
        guard !isStopping else { return nil }
        let config: String
        do {
            config = try resolveConfig(nil)
        } catch {
            return error.localizedDescription.data(using: .utf8)
        }
        do {
            reasserting = true
            defer { reasserting = false }
            try commandServer?.startOrReloadService(config, options: LibboxOverrideOptions())
            trace("配置热重载成功")
            return nil
        } catch {
            trace("配置热重载失败: \(error.localizedDescription)")
            return error.localizedDescription.data(using: .utf8)
        }
    }

    // MARK: - 配置来源

    private func resolveConfig(_ options: [String: NSObject]?) throws -> String {
        if let text = options?["configContent"] as? String, !text.isEmpty {
            trace("    配置来自 startTunnel options")
            return text
        }
        if let text = AppGroup.defaults.string(forKey: AppGroup.Key.activeConfig),
           !text.isEmpty {
            trace("    配置来自 App Group")
            return text
        }
        trace("    !! 两处都没有配置")
        throw TunnelError.config("没有可用的节点配置")
    }

    // MARK: - 节点停用检查

    private func startNodeGate() {
        stateQueue.async { [weak self] in
            guard let self else { return }
            self.nodeGateTimer?.cancel()
            let timer = DispatchSource.makeTimerSource(queue: self.stateQueue)
            timer.schedule(deadline: .now() + 3, repeating: self.nodeGateInterval)
            timer.setEventHandler { [weak self] in self?.checkNodeGate() }
            self.nodeGateTimer = timer
            timer.resume()
        }
    }

    private func stopNodeGate() {
        stateQueue.async { [weak self] in
            self?.nodeGateTimer?.cancel()
            self?.nodeGateTimer = nil
        }
    }

    private func checkNodeGate() {
        guard !isStopping,
              let key = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeKey),
              !key.isEmpty,
              let url = URL(string: ServiceEndpoint.backendBase + "/api/system-notifications/active?deviceId=" + (DeviceHeartbeat.deviceID().addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "")) else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self, let data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            DeviceHeartbeat.configure(from: root)
            if ForceUpdatePolicy.isRequired() {
                self.stateQueue.async {
                    guard !self.isStopping else { return }
                    self.isStopping = true
                    let minimum = ForceUpdatePolicy.minimumVersion
                    let content = UNMutableNotificationContent()
                    content.title = "MyVPN 需要更新"
                    content.body = minimum.isEmpty ? "当前版本已停止支持，请更新后连接" : "当前版本低于最低支持版本 \(minimum)"
                    content.sound = .default
                    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "force.update", content: content, trigger: nil))
                    AppGroup.defaults.set(true, forKey: AppGroup.Key.suppressOnDemand)
                self.cancelTunnelWithError(NSError(domain: "com.myvpn.client", code: 1002, userInfo: [NSLocalizedDescriptionKey: "需要更新到 \(minimum)"]))
                }
                return
            }
            if let seconds = root["nodeCheckIntervalSeconds"] as? NSNumber {
                let value = min(max(seconds.doubleValue, 3), 3600)
                if value != self.nodeGateInterval {
                    self.nodeGateInterval = value
                    self.startNodeGate()
                }
            }
            guard let items = root["items"] as? [[String: Any]] else { return }
            guard let item = items.first(where: {
                ($0["nodeKey"] as? String) == key
            }) else { return }
            let reason = item["body"] as? String ?? "节点已停用，请切换其他节点"
            if let notificationId = (item["id"] as? NSNumber)?.intValue {
                DeviceHeartbeat.ackSystemNotification(notificationId)
            }
            self.stateQueue.async {
                guard !self.isStopping else { return }
                self.isStopping = true
                self.trace("当前节点已被后台停用：\(reason)")
                let content = UNMutableNotificationContent()
                content.title = "节点已停用"
                content.body = reason
                content.sound = .default
                UNUserNotificationCenter.current().add(UNNotificationRequest(
                    identifier: "node.disabled", content: content, trigger: nil
                ))
                AppGroup.defaults.set(true, forKey: AppGroup.Key.suppressOnDemand)
                self.cancelTunnelWithError(NSError(
                    domain: "com.myvpn.client", code: 1001,
                    userInfo: [NSLocalizedDescriptionKey: reason]
                ))
            }
        }.resume()
    }

    private func startVpnHeartbeat() {
        stateQueue.async { [weak self] in
            guard let self else { return }
            self.vpnHeartbeatTimer?.cancel()
            let timer = DispatchSource.makeTimerSource(queue: self.stateQueue)
            timer.schedule(deadline: .now() + 1, repeating: 5)
            timer.setEventHandler { [weak self] in
                guard let self, !self.isStopping else { return }
                let now = Date().timeIntervalSince1970
                let interval = max(5, AppGroup.defaults.integer(forKey: "vpn.vpnHeartbeatIntervalSeconds") == 0
                    ? 15 : AppGroup.defaults.integer(forKey: "vpn.vpnHeartbeatIntervalSeconds"))
                if now - self.lastVpnHeartbeatAt >= Double(interval) {
                    self.lastVpnHeartbeatAt = now
                    DeviceHeartbeat.send(vpnConnected: true)
                }
            }
            self.vpnHeartbeatTimer = timer
            timer.resume()
        }
    }

    private func stopVpnHeartbeat() {
        stateQueue.async { [weak self] in
            self?.vpnHeartbeatTimer?.cancel()
            self?.vpnHeartbeatTimer = nil
        }
    }

    /// 实时流量增量上报：每秒检查一次后台 trafficReportIntervalSeconds，按间隔读取 DomainStatsService
    /// 的真连接增量并独立 POST /api/telemetry/traffic；扩展进程负责（App 进程不启动，避免双计）。
    private func startTrafficReporting() {
        stateQueue.async { [weak self] in
            guard let self else { return }
            self.trafficReportTimer?.cancel()
            let timer = DispatchSource.makeTimerSource(queue: self.stateQueue)
            timer.schedule(deadline: .now() + 1, repeating: 1)
            timer.setEventHandler { [weak self] in
                guard let self, !self.isStopping else { return }
                TrafficReportService.shared.reportTick()
            }
            self.trafficReportTimer = timer
            timer.resume()
        }
    }

    private func stopTrafficReporting(flush: Bool) {
        stateQueue.async { [weak self] in
            if flush { TrafficReportService.shared.reportTick(force: true) }
            self?.trafficReportTimer?.cancel()
            self?.trafficReportTimer = nil
        }
    }

    // MARK: - 流量采样

    private func startTrafficSampling() {
        stateQueue.async { [weak self] in
            guard let self else { return }
            self.trafficTimer?.cancel()
            let timer = DispatchSource.makeTimerSource(queue: self.stateQueue)
            timer.schedule(deadline: .now() + 1, repeating: 2)
            timer.setEventHandler { [weak self] in
                guard let self else { return }
                let counters = TrafficStats.current()
                TrafficStats.save(counters)
                // 实时活动只展示连接状态；不再从扩展推送速率（App 后台被挂起时无法可靠刷新，会显示冻结数字）。
            }
            self.trafficTimer = timer
            timer.resume()
        }
    }

    private func stopTrafficSampling() {
        stateQueue.async { [weak self] in
            self?.trafficTimer?.cancel()
            self?.trafficTimer = nil
        }
    }
}
