import Foundation

/// 后台 `trafficReportIntervalSeconds`（默认 15；0=关闭；有效 5–300）与 `trafficReportEnabled` 合并开关。
/// 与设备/VPN 心跳独立；在线判定仍由心跳决定。UI 测试/生产禁用模式不发送。
public enum TrafficReportConfig {
    public static let intervalKey = "vpn.trafficReportIntervalSeconds"
    public static let enabledKey = "vpn.trafficReportEnabled"

    public static var intervalSeconds: Int {
        guard AppGroup.defaults.object(forKey: intervalKey) != nil else { return 15 }
        let value = AppGroup.defaults.integer(forKey: intervalKey)
        if value == 0 { return 0 }
        return min(max(value, 5), 300)
    }

    public static var enabled: Bool {
        guard AppGroup.defaults.object(forKey: enabledKey) != nil else { return true }
        return AppGroup.defaults.bool(forKey: enabledKey)
    }

    public static var isActive: Bool {
        !RuntimeEnvironment.productionNetworkDisabled && enabled && intervalSeconds > 0
    }

    public static func apply(root: [String: Any]) {
        if let number = root["trafficReportIntervalSeconds"] as? NSNumber {
            let raw = number.intValue
            let value = raw == 0 ? 0 : min(max(raw, 5), 300)
            AppGroup.defaults.set(value, forKey: intervalKey)
        }
        if let flag = root["trafficReportEnabled"] as? Bool {
            AppGroup.defaults.set(flag, forKey: enabledKey)
        }
    }
}

/// 已发送/待重试的不可变 in-flight 快照；同一 reportId 重试期间 bytes/nodeKey 必须原样不变。
public struct TrafficReportPending: Codable, Equatable {
    public var reportId: String
    public var uploadBytes: Int64
    public var downloadBytes: Int64
    public var nodeKey: String?

    public init(reportId: String, uploadBytes: Int64, downloadBytes: Int64, nodeKey: String? = nil) {
        self.reportId = reportId
        self.uploadBytes = uploadBytes
        self.downloadBytes = downloadBytes
        self.nodeKey = nodeKey
    }
}

/// 持久上报状态：
/// - `inFlight`：已冻结、正在发送或确认丢失等待原样重试的快照（同 reportId / 同字节 / 同 nodeKey）；
/// - `deltaUpload/deltaDownload`：in-flight 之外新产生的流量，绝不并入已发送快照；等本次有结论后生成新 reportId 再发。
public struct TrafficReportState: Codable, Equatable {
    public var inFlight: TrafficReportPending?
    public var deltaUpload: Int64
    public var deltaDownload: Int64

    public init(inFlight: TrafficReportPending? = nil, deltaUpload: Int64 = 0, deltaDownload: Int64 = 0) {
        self.inFlight = inFlight
        self.deltaUpload = deltaUpload
        self.deltaDownload = deltaDownload
    }
}

public enum TrafficReportPolicy {
    public static let maxBytes: Int64 = 10 * 1024 * 1024 * 1024

    /// 把新流量累计到独立 delta；绝不修改 inFlight 快照。
    public static func accumulate(_ state: inout TrafficReportState, deltaUpload: Int64, deltaDownload: Int64) {
        state.deltaUpload = min(maxBytes, max(0, state.deltaUpload) + max(0, deltaUpload))
        state.deltaDownload = min(maxBytes, max(0, state.deltaDownload) + max(0, deltaDownload))
    }

    /// 决定本次要发送的不可变快照：
    /// - 已有 inFlight：无论已有多少新 delta，都只返回原始快照（同 reportId/bytes/nodeKey）重试；
    /// - 无 inFlight 且有 delta：用新 reportId 把当前 delta 冻结成快照，并从 delta 中扣除对应字节；
    /// - 没有待发送流量：返回 nil。
    public static func prepareSnapshot(_ state: inout TrafficReportState,
                                       nodeKey: String?,
                                       newReportId: String = UUID().uuidString) -> TrafficReportPending? {
        if let existing = state.inFlight {
            return existing
        }
        guard state.deltaUpload > 0 || state.deltaDownload > 0 else { return nil }
        let normalizedNodeKey: String? = {
            guard let nodeKey = nodeKey?.trimmingCharacters(in: .whitespacesAndNewlines), !nodeKey.isEmpty else { return nil }
            return String(nodeKey.prefix(255))
        }()
        let snapshot = TrafficReportPending(reportId: newReportId,
                                            uploadBytes: state.deltaUpload,
                                            downloadBytes: state.deltaDownload,
                                            nodeKey: normalizedNodeKey)
        state.inFlight = snapshot
        state.deltaUpload = 0
        state.deltaDownload = 0
        return snapshot
    }

    /// 处理一次发送结果（nil = 网络错误/超时/无 HTTP 响应）：
    /// - 2xx（201 新建 / 200 duplicate / 204 ignored）：清除该 in-flight 快照；delta 原样保留等下轮新 reportId；
    /// - 非 2xx 或 nil：快照保持原样，后续重试仍发同 reportId/同字节/同 nodeKey，delta 不动。
    public static func settle(_ state: inout TrafficReportState, sent: TrafficReportPending, statusCode: Int?) {
        guard state.inFlight?.reportId == sent.reportId else { return }
        guard let statusCode, clearsPending(statusCode: statusCode) else { return }
        state.inFlight = nil
    }

    public static func clearsPending(statusCode: Int) -> Bool {
        (200...299).contains(statusCode)
    }

    public static func payload(deviceId: String, pending: TrafficReportPending) -> [String: Any] {
        var body: [String: Any] = [
            "deviceId": deviceId,
            "reportId": pending.reportId,
            "uploadBytes": pending.uploadBytes,
            "downloadBytes": pending.downloadBytes,
        ]
        if let nodeKey = pending.nodeKey, !nodeKey.isEmpty {
            body["nodeKey"] = nodeKey
        }
        return body
    }
}

public enum TrafficReportStore {
    public static let stateKey = "vpn.trafficReportState"
    public static let lastAttemptKey = "vpn.trafficReportLastAttemptAt"

    public static func loadState(defaults: UserDefaults = AppGroup.defaults) -> TrafficReportState {
        if let text = defaults.string(forKey: stateKey), let data = text.data(using: .utf8),
           let state = try? JSONDecoder().decode(TrafficReportState.self, from: data) {
            return state
        }
        // 兼容旧验证包仅有 pending 的格式：按其作为独立 delta 保留，避免升级丢失未确认字节。
        if let text = defaults.string(forKey: "vpn.trafficReportPending"), let data = text.data(using: .utf8),
           let legacy = try? JSONDecoder().decode(TrafficReportPending.self, from: data) {
            return TrafficReportState(inFlight: nil, deltaUpload: legacy.uploadBytes, deltaDownload: legacy.downloadBytes)
        }
        return TrafficReportState()
    }

    public static func saveState(_ state: TrafficReportState, defaults: UserDefaults = AppGroup.defaults) {
        guard let data = try? JSONEncoder().encode(state), let text = String(data: data, encoding: .utf8) else { return }
        defaults.set(text, forKey: stateKey)
    }

    public static func clearState(defaults: UserDefaults = AppGroup.defaults) {
        defaults.removeObject(forKey: stateKey)
    }
}

/// 隧道扩展内的实时流量增量上报器（App 进程不启动该定时器，避免与扩展双边重复采集）。
/// 关键不变量：inFlight 快照一旦发送（含响应丢失/失败），reportId、字节、nodeKey 全部冻结；
/// 新流量只进入 state.delta，绝不并入 inFlight。2xx 清除快照后 delta 下轮用新 reportId 发送。
public final class TrafficReportService: @unchecked Sendable {
    public static let shared = TrafficReportService()

    private let queue = DispatchQueue(label: "com.myvpn.client.traffic-report")
    private var requestInFlight = false

    private init() {}

    /// 由隧道扩展定时调用；force 用于停止前尝试立即 flush（仍遵守 enabled/interval>0 开关）。
    public func reportTick(force: Bool = false) {
        queue.async { [weak self] in self?.tick(force: force) }
    }

    private func tick(force: Bool) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        let enabled = TrafficReportConfig.enabled
        let intervalSeconds = TrafficReportConfig.intervalSeconds
        guard enabled, intervalSeconds > 0 else { return }
        guard !requestInFlight else { return }
        let now = Date().timeIntervalSince1970
        let lastAttempt = AppGroup.defaults.double(forKey: TrafficReportStore.lastAttemptKey)
        if !force, lastAttempt > 0, now - lastAttempt < Double(intervalSeconds) { return }

        let delta = DomainStatsService.shared.takeTrafficDelta()
        var state = TrafficReportStore.loadState()
        TrafficReportPolicy.accumulate(&state, deltaUpload: delta.upload, deltaDownload: delta.download)
        let activeNodeKey = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeKey)
        guard let snapshot = TrafficReportPolicy.prepareSnapshot(&state, nodeKey: activeNodeKey) else {
            TrafficReportStore.saveState(state)
            return
        }
        AppGroup.defaults.set(now, forKey: TrafficReportStore.lastAttemptKey)
        // 发送前持久化：inFlight 快照 + 尚未发送的 delta 都在 App Group；进程重启/失败均保留同一 reportId 与字节。
        TrafficReportStore.saveState(state)
        send(snapshot)
    }

    private func send(_ snapshot: TrafficReportPending) {
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/telemetry/traffic") else { return }
        let body: [String: Any] = TrafficReportPolicy.payload(deviceId: DeviceHeartbeat.deviceID(), pending: snapshot)
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        requestInFlight = true
        URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
            guard let self else { return }
            self.queue.async {
                defer { self.requestInFlight = false }
                // 只有收到 HTTP 响应才改变持久状态；网络错误/超时 response=nil 时保持 inFlight 与 delta 原样等待原样重试。
                guard let http = response as? HTTPURLResponse else { return }
                var state = TrafficReportStore.loadState()
                let before = state
                TrafficReportPolicy.settle(&state, sent: snapshot, statusCode: http.statusCode)
                if state != before {
                    TrafficReportStore.saveState(state)
                }
            }
        }.resume()
    }
}
