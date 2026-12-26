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

/// 一次待上报/上报中的流量增量；reportId 在网络失败重试期间保持不变。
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

public enum TrafficReportPolicy {
    public static let maxBytes: Int64 = 10 * 1024 * 1024 * 1024

    /// 把新流量增量并入当前 pending；已有 pending 时必须沿用原 reportId。
    public static func merge(existing: TrafficReportPending?,
                             deltaUpload: Int64,
                             deltaDownload: Int64,
                             nodeKey: String?,
                             newReportId: String? = nil) -> TrafficReportPending {
        var pending = existing ?? TrafficReportPending(reportId: newReportId ?? UUID().uuidString, uploadBytes: 0, downloadBytes: 0, nodeKey: nil)
        pending.uploadBytes = min(maxBytes, max(0, pending.uploadBytes) + max(0, deltaUpload))
        pending.downloadBytes = min(maxBytes, max(0, pending.downloadBytes) + max(0, deltaDownload))
        if let nodeKey = nodeKey?.trimmingCharacters(in: .whitespacesAndNewlines), !nodeKey.isEmpty {
            pending.nodeKey = String(nodeKey.prefix(255))
        }
        return pending
    }

    /// 仅 2xx（201 新建 / 200 duplicate / 204 ignored）视为终态并清空 pending；其它状态/网络错误保留 pending 用同一 reportId 重试。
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
    public static let pendingKey = "vpn.trafficReportPending"
    public static let lastAttemptKey = "vpn.trafficReportLastAttemptAt"

    public static func load(defaults: UserDefaults = AppGroup.defaults) -> TrafficReportPending? {
        guard let text = defaults.string(forKey: pendingKey), let data = text.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(TrafficReportPending.self, from: data)
    }

    public static func save(_ pending: TrafficReportPending, defaults: UserDefaults = AppGroup.defaults) {
        guard let data = try? JSONEncoder().encode(pending), let text = String(data: data, encoding: .utf8) else { return }
        defaults.set(text, forKey: pendingKey)
    }

    public static func clear(defaults: UserDefaults = AppGroup.defaults) {
        defaults.removeObject(forKey: pendingKey)
    }
}

/// 隧道扩展内的实时流量增量上报器（App 进程不启动该定时器，避免与扩展双边重复采集）。
/// 数据源：DomainStatsService 从 sing-box Clash API 连接计数得到的累计增量（不受域名统计开关影响）；
/// 每 interval 秒取增量并入持久 pending：失败保留同一 reportId 与字节；2xx 才清空。
public final class TrafficReportService: @unchecked Sendable {
    public static let shared = TrafficReportService()

    private let queue = DispatchQueue(label: "com.myvpn.client.traffic-report")
    private var inFlight = false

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
        guard !inFlight else { return }
        let now = Date().timeIntervalSince1970
        let lastAttempt = AppGroup.defaults.double(forKey: TrafficReportStore.lastAttemptKey)
        if !force, lastAttempt > 0, now - lastAttempt < Double(intervalSeconds) { return }

        let delta = DomainStatsService.shared.takeTrafficDelta()
        let activeNodeKey = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeKey)
        let existing = TrafficReportStore.load()
        let merged = TrafficReportPolicy.merge(existing: existing,
                                               deltaUpload: delta.upload,
                                               deltaDownload: delta.download,
                                               nodeKey: activeNodeKey)
        guard merged.uploadBytes > 0 || merged.downloadBytes > 0 else { return }
        AppGroup.defaults.set(now, forKey: TrafficReportStore.lastAttemptKey)
        TrafficReportStore.save(merged)
        send(merged)
    }

    private func send(_ pending: TrafficReportPending) {
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/telemetry/traffic") else { return }
        let body: [String: Any] = TrafficReportPolicy.payload(deviceId: DeviceHeartbeat.deviceID(), pending: pending)
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        inFlight = true
        URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
            guard let self else { return }
            self.queue.async {
                defer { self.inFlight = false }
                guard let http = response as? HTTPURLResponse else { return }
                if TrafficReportPolicy.clearsPending(statusCode: http.statusCode) {
                    // 只清除本次已确认的 pending；上报期间新产生的流量仍在 DomainStatsService.pending 中，
                    // 下个周期会生成新的 reportId，不会被这里误清。
                    TrafficReportStore.clear()
                }
            }
        }.resume()
    }
}
