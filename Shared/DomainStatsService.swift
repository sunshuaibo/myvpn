import Foundation

/// 全局域名流量聚合：只按天统计域名、访问次数和上下行字节，不保存用户/设备或单条访问历史。
final class DomainStatsService {
    static let shared = DomainStatsService()

    private let queue = DispatchQueue(label: "com.myvpn.client.domain-stats")
    private var timer: DispatchSourceTimer?
    private var uploadTimer: DispatchSourceTimer?
    private var running = false
    private var snapshots: [String: Snapshot] = [:]
    private var pendingUpload: Int64 = 0
    private var pendingDownload: Int64 = 0
    private let key = "vpn.domainStats"

    private struct Snapshot {
        let host: String
        let upload: Int64
        let download: Int64
    }

    private init() {}

    func start() {
        // UI 测试/演示模式：不启动本机采样与后续域名统计上报。
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        queue.async { [weak self] in
            guard let self, !self.running else { return }
            self.running = true
            self.schedule()
            self.poll()
        }
    }

    func stop() {
        queue.async { [weak self] in
            guard let self else { return }
            self.running = false
            self.timer?.cancel()
            self.uploadTimer?.cancel()
            self.timer = nil
            self.uploadTimer = nil
            self.upload()
        }
    }

    private func schedule() {
        let poll = DispatchSource.makeTimerSource(queue: queue)
        poll.schedule(deadline: .now() + 1, repeating: 1)
        poll.setEventHandler { [weak self] in self?.poll() }
        poll.resume()
        timer = poll

        let upload = DispatchSource.makeTimerSource(queue: queue)
        upload.schedule(deadline: .now() + 60, repeating: 60)
        upload.setEventHandler { [weak self] in self?.upload() }
        upload.resume()
        uploadTimer = upload
    }

    /// 读取 sing-box 本机 Clash API 的连接快照。只查看域名和字节计数。
    private func poll() {
        let domainEnabled = (AppGroup.defaults.object(forKey: "vpn.privacyDomainStatsEnabled") as? Bool) ?? true
        let trafficEnabled = TrafficReportConfig.enabled && TrafficReportConfig.intervalSeconds > 0
        guard running, domainEnabled || trafficEnabled else { return }
        guard running, let url = URL(string: "http://127.0.0.1:19090/connections") else { return }
        var request = URLRequest(url: url, timeoutInterval: 3)
        request.setValue("Bearer myvpn-local", forHTTPHeaderField: "Authorization")
        URLSession.shared.dataTask(with: request) { [weak self] data, _, _ in
            guard let self, let data else { return }
            self.queue.async { self.consume(data) }
        }.resume()
    }

    private func consume(_ data: Data) {
        let domainEnabled = (AppGroup.defaults.object(forKey: "vpn.privacyDomainStatsEnabled") as? Bool) ?? true
        let trafficEnabled = TrafficReportConfig.enabled && TrafficReportConfig.intervalSeconds > 0
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let connections = root["connections"] as? [[String: Any]] else { return }
        var next: [String: Snapshot] = [:]
        for connection in connections {
            guard let id = connection["id"] as? String else { continue }
            guard usesProxyNode(connection) else { continue }
            let metadata = connection["metadata"] as? [String: Any] ?? [:]
            let host = normalize(
                (metadata["host"] as? String)?.isEmpty == false
                    ? metadata["host"] as? String
                    : "ip:" + ((metadata["destinationIP"] as? String) ?? "")
            )
            guard let host, host != "vpn.sunshuaibo.online", host != "api.github.com" else { continue }
            let upload = (connection["upload"] as? NSNumber)?.int64Value ?? 0
            let download = (connection["download"] as? NSNumber)?.int64Value ?? 0
            let previous = snapshots[id]
            let deltaUp = max(0, upload - (previous?.upload ?? 0))
            let deltaDown = max(0, download - (previous?.download ?? 0))
            if deltaUp > 0 || deltaDown > 0 || previous == nil {
                if domainEnabled {
                    record(host: host, upload: deltaUp, download: deltaDown, request: previous == nil)
                }
                if trafficEnabled {
                    // 实时流量增量与域名统计解耦：关闭域名统计时仍独立累计；上限 10GiB（后端单字段上限）。
                    pendingUpload = min(TrafficReportPolicy.maxBytes, pendingUpload + deltaUp)
                    pendingDownload = min(TrafficReportPolicy.maxBytes, pendingDownload + deltaDown)
                }
            }
            next[id] = Snapshot(host: host, upload: upload, download: download)
        }
        snapshots = next
    }

    private func usesProxyNode(_ connection: [String: Any]) -> Bool {
        guard let chains = connection["chains"] as? [String], !chains.isEmpty else { return false }
        let direct: Set<String> = ["DIRECT", "REJECT", "REJECT-DROP", "PASS", "BLOCK", "COMPATIBLE"]
        return chains.contains { !direct.contains($0.uppercased()) }
    }

    private func normalize(_ raw: String?) -> String? {
        guard var host = raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !host.isEmpty else { return nil }
        if let scheme = host.range(of: "://") { host = String(host[scheme.upperBound...]) }
        host = host.split(separator: "/").first.map(String.init) ?? host
        host = host.split(separator: "?").first.map(String.init) ?? host
        host = host.split(separator: "%").first.map(String.init) ?? host
        if host.hasPrefix("ip:") {
            let ip = host.dropFirst(3).trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
            return ip.isEmpty ? nil : "ip:" + String(ip.prefix(253))
        }
        if host.hasPrefix("[") {
            host = String(host.dropFirst().prefix { $0 != "]" })
        } else if host.filter({ $0 == ":" }).count == 1 {
            host = host.split(separator: ":").first.map(String.init) ?? host
        }
        host = host.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        if host.isEmpty || host == "localhost" || host == "::1" { return nil }
        return String(host.prefix(253))
    }

    private func record(host: String, upload: Int64, download: Int64, request: Bool) {
        let day = dayString(Date())
        var days = load()
        var hosts = days[day] as? [String: [String: Int64]] ?? [:]
        var item = hosts[host] ?? ["upload": 0, "download": 0, "requests": 0]
        item["upload"] = (item["upload"] ?? 0) + max(0, upload)
        item["download"] = (item["download"] ?? 0) + max(0, download)
        item["requests"] = (item["requests"] ?? 0) + (request ? 1 : 0)
        hosts[host] = item
        days[day] = hosts
        if days.count > 7 {
            for old in days.keys.sorted().dropLast(7) { days.removeValue(forKey: old) }
        }
        save(days)
    }

    private func load() -> [String: Any] {
        guard let text = AppGroup.defaults.string(forKey: key),
              let data = text.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return object
    }

    private func save(_ days: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: days),
              let text = String(data: data, encoding: .utf8) else { return }
        AppGroup.defaults.set(text, forKey: key)
    }

    private func upload() {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        let days = load()
        for (day, value) in days {
            guard let hosts = value as? [String: [String: Int64]], !hosts.isEmpty else { continue }
            let items = hosts.map { host, item in
                [
                    "host": host,
                    "upload": item["upload"] ?? 0,
                    "download": item["download"] ?? 0,
                    "requests": item["requests"] ?? 0,
                ] as [String: Any]
            }
            let payload: [String: Any] = [
                "day": day,
                "batchId": UUID().uuidString,
                // 让域名统计按设备归属（每用户访问历史）；可选字段，后端按 deviceId 关联设备。
                "deviceId": DeviceHeartbeat.deviceID(),
                "items": items,
            ]
            guard let url = URL(string: ServiceEndpoint.backendBase + "/api/telemetry/domains"),
                  let body = try? JSONSerialization.data(withJSONObject: payload) else { continue }
            var request = URLRequest(url: url, timeoutInterval: 8)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
            URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
                guard let self, let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return }
                self.queue.async {
                    var current = self.load()
                    current.removeValue(forKey: day)
                    self.save(current)
                }
            }.resume()
        }
    }

    func takeTrafficDelta() -> (upload: Int64, download: Int64) {
        queue.sync {
            let result = (pendingUpload, pendingDownload)
            pendingUpload = 0
            pendingDownload = 0
            return result
        }
    }

    private func dayString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}
