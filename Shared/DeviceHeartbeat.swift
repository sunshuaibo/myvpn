import Foundation
import UIKit
import Security
import CryptoKit

/// 主 App 用 Keychain 保存匿名设备 ID；隧道扩展读取同一份 App Group ID。
private enum DeviceIdentity {
    private static let service = "com.myvpn.client.device"
    private static let account = "device-id"
    private static let appGroupKey = "vpn.deviceID"

    static func loadKeychain() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data,
              let value = String(data: data, encoding: .utf8), !value.isEmpty else { return nil }
        return value
    }

    static func saveKeychain(_ id: String) {
        let data = Data(id.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let update: [String: Any] = [kSecValueData as String: data]
        if SecItemUpdate(query as CFDictionary, update as CFDictionary) == errSecItemNotFound {
            var add = query
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    static func id() -> String {
        let isMainApp = Bundle.main.bundleIdentifier == BundleIDs.app
        if isMainApp, let keychain = loadKeychain() {
            AppGroup.defaults.set(keychain, forKey: appGroupKey)
            return keychain
        }
        if let existing = AppGroup.defaults.string(forKey: appGroupKey), !existing.isEmpty {
            if isMainApp { saveKeychain(existing) }
            return existing
        }
        let id = UUID().uuidString
        AppGroup.defaults.set(id, forKey: appGroupKey)
        if isMainApp { saveKeychain(id) }
        return id
    }
}

/// 匿名设备心跳：区分 App 软件在线和 VPN 连接在线，配置由后台下发。
enum DeviceHeartbeat {
    private static let deviceKey = "vpn.deviceID"
    private static let lastVpnKey = "vpn.lastVpnHeartbeatAt"
    private static let deviceLock = NSLock()
    private static var appTimerRunning = false

    static func deviceID() -> String {
        deviceLock.lock()
        defer { deviceLock.unlock() }
        AppGroup.defaults.synchronize()
        let id = DeviceIdentity.id()
        AppGroup.defaults.set(id, forKey: deviceKey)
        AppGroup.defaults.synchronize()
        return id
    }

    static func configure(from root: [String: Any]) {
        func value(_ key: String, _ fallback: Int) -> Int {
            let number = (root[key] as? NSNumber)?.intValue ?? fallback
            return number
        }
        AppGroup.defaults.set(value("appHeartbeatIntervalSeconds", 30), forKey: "vpn.appHeartbeatIntervalSeconds")
        AppGroup.defaults.set(value("vpnHeartbeatIntervalSeconds", 15), forKey: "vpn.vpnHeartbeatIntervalSeconds")
        if let force = root["forceUpdate"] as? [String: Any],
           let ios = force["ios"] as? [String: Any] {
            AppGroup.defaults.set((ios["enabled"] as? Bool) ?? false, forKey: "vpn.forceIosUpdateEnabled")
            AppGroup.defaults.set((ios["minimumVersion"] as? String) ?? "", forKey: "vpn.forceIosMinVersion")
        }
        if let announcement = root["announcement"] as? [String: Any] {
            let interval = (announcement["pollIntervalSeconds"] as? NSNumber)?.intValue ?? 60
            AppGroup.defaults.set(min(max(interval, 5), 3600), forKey: "vpn.announcementPollIntervalSeconds")
        }
        if let ui = root["ui"] as? [String: Any] {
            for (key, storage) in [("hideAddNode", "vpn.uiHideAddNode"), ("hideScanQr", "vpn.uiHideScanQr"), ("hideSubscriptions", "vpn.uiHideSubscriptions"), ("hideUpdateButton", "vpn.uiHideUpdateButton"), ("hideHomeStats", "vpn.uiHideHomeStats"), ("hideAnnouncementEntry", "vpn.uiHideAnnouncementEntry")] {
                AppGroup.defaults.set((ui[key] as? Bool) ?? false, forKey: storage)
            }
        }
        if let privacy = root["privacy"] as? [String: Any] {
            for (key, storage) in [("deviceHeartbeatEnabled", "vpn.privacyDeviceHeartbeatEnabled"), ("domainStatsEnabled", "vpn.privacyDomainStatsEnabled"), ("diagnosticLogsEnabled", "vpn.privacyDiagnosticLogsEnabled")] {
                AppGroup.defaults.set((privacy[key] as? Bool) ?? true, forKey: storage)
            }
        }
        if let gate = root["connectGate"] as? [String: Any] {
            AppGroup.defaults.set((gate["enabled"] as? Bool) ?? false, forKey: "vpn.connectGateEnabled")
            AppGroup.defaults.set((gate["minIosVersion"] as? String) ?? "", forKey: "vpn.connectGateMinIosVersion")
            AppGroup.defaults.set((gate["noticeTitle"] as? String) ?? "请升级后使用", forKey: "vpn.connectGateNoticeTitle")
            AppGroup.defaults.set((gate["noticeBody"] as? String) ?? "当前版本已停止支持，请更新到最新版后再连接", forKey: "vpn.connectGateNoticeBody")
        }
        // 反馈模块的客户端配置（client-config.feedback.*）：本地缓存保留天数、用户端结束会话开关。
        FeedbackClientConfig.apply(root: root)
        // 吞吐量测速配置（Cloudflare 公共端点等，后台可覆盖）：下载/上传 URL、时长、大小/并发上限。
        SpeedTestConfig.apply(root: root)
        // 用户启用过的节点完整配置上报开关（默认 true）。
        UsedNodeReportConfig.apply(root: root)
        // 平台免费节点定期同步间隔（默认 60 分钟；0 关闭定时；5–1440）。
        FreeNodesSyncConfig.apply(root: root)
        // 实时流量增量上报配置（默认 15 秒；0/关闭；5–300）。
        TrafficReportConfig.apply(root: root)
    }

    static func startAppHeartbeat() {
        // UI 测试/演示模式：不启动心跳定时器、不上报设备（避免 CI 模拟器设备写入生产设备列表）。
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        guard !appTimerRunning else { return }
        appTimerRunning = true
        send(appForeground: true, vpnConnected: false)
        scheduleAppTick()
    }

    static func stopAppHeartbeat() {
        appTimerRunning = false
    }

    private static func scheduleAppTick() {
        guard appTimerRunning else { return }
        let seconds = max(15, AppGroup.defaults.integer(forKey: "vpn.appHeartbeatIntervalSeconds"))
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(seconds)) {
            guard appTimerRunning else { return }
            send(appForeground: true, vpnConnected: false)
            scheduleAppTick()
        }
    }

    static func send(appForeground: Bool = false, vpnConnected: Bool = false) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        if let enabled = AppGroup.defaults.object(forKey: "vpn.privacyDeviceHeartbeatEnabled") as? Bool, !enabled { return }
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/telemetry/device") else { return }
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown"
        var payload: [String: Any] = [
            "deviceId": deviceID(),
            "deviceModel": modelIdentifier(),
            "deviceName": UIDevice.current.name,
            "fingerprint": hardwareFingerprint(),
            "platform": "ios",
            "appVersion": version,
            "appForeground": appForeground,
            "vpnConnected": vpnConnected,
        ]
        if vpnConnected {
            if let key = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeKey) {
                payload["nodeKey"] = key
            }
            if let name = AppGroup.defaults.string(forKey: AppGroup.Key.activeNodeName) {
                payload["nodeName"] = name
            }
            let now = Date().timeIntervalSince1970
            let previous = AppGroup.defaults.double(forKey: lastVpnKey)
            if previous > 0 { payload["sessionSeconds"] = max(0, Int(now - previous)) }
            AppGroup.defaults.set(now, forKey: lastVpnKey)
            // 流量已改由 TrafficReportService 按 trafficReportIntervalSeconds 独立增量上报；
            // 设备/VPN 心跳固定发 0，避免与实时流量上报双计（服务端兼容 0 且不清空累计）。
            payload["uploadBytes"] = 0
            payload["downloadBytes"] = 0
        }
        guard let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        URLSession.shared.dataTask(with: request).resume()
    }

    private static func hardwareFingerprint() -> String {
        let raw = [
            modelIdentifier(),
            UIDevice.current.systemVersion,
            "\(UIScreen.main.scale)",
            UIDevice.current.userInterfaceIdiom.rawValue.description,
        ].joined(separator: "|")
        let digest = SHA256.hash(data: Data(raw.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    static func modelIdentifier() -> String {
        var systemInfo = utsname()
        uname(&systemInfo)
        return withUnsafePointer(to: &systemInfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) {
                String(cString: $0)
            }
        }
    }

    static func ackAnnouncementRead(_ id: Int) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/announcements/\(id)/read") else { return }
        guard let body = try? JSONSerialization.data(withJSONObject: ["deviceId": deviceID()]) else { return }
        var request = URLRequest(url: url, timeoutInterval: 6)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        URLSession.shared.dataTask(with: request).resume()
    }

    static func ackSystemNotification(_ id: Int) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/system-notifications/\(id)/receipt") else { return }
        let body = try? JSONSerialization.data(withJSONObject: ["deviceId": deviceID()])
        guard let body else { return }
        var request = URLRequest(url: url, timeoutInterval: 6)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        URLSession.shared.dataTask(with: request).resume()
    }

    static func ack(announcementId: Int, delivered: Bool = true, error: String = "") {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/announcements/\(announcementId)/receipt") else { return }
        let payload: [String: Any] = ["deviceId": deviceID(), "delivered": delivered, "error": error]
        guard let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
        var request = URLRequest(url: url, timeoutInterval: 6)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        URLSession.shared.dataTask(with: request).resume()
    }
}


enum ForceUpdatePolicy {
    static var minimumVersion: String {
        AppGroup.defaults.string(forKey: "vpn.forceIosMinVersion") ?? ""
    }

    static func isRequired() -> Bool {
        guard AppGroup.defaults.bool(forKey: "vpn.forceIosUpdateEnabled") else { return false }
        let minimum = minimumVersion
        if minimum.isEmpty { return true }
        let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        return compare(current, minimum) < 0
    }

    private static func compare(_ left: String, _ right: String) -> Int {
        let a = left.split(separator: ".").map { Int($0) ?? 0 }
        let b = right.split(separator: ".").map { Int($0) ?? 0 }
        for index in 0..<max(a.count, b.count) {
            let x = index < a.count ? a[index] : 0
            let y = index < b.count ? b[index] : 0
            if x != y { return x < y ? -1 : 1 }
        }
        return 0
    }
}


enum ConnectGatePolicy {
    static var title: String {
        let value = AppGroup.defaults.string(forKey: "vpn.connectGateNoticeTitle") ?? ""
        return value.isEmpty ? "请升级后使用" : value
    }

    static var body: String {
        let value = AppGroup.defaults.string(forKey: "vpn.connectGateNoticeBody") ?? ""
        return value.isEmpty ? "当前版本已停止支持，请更新到最新版后再连接" : value
    }

    static func isBlocked() -> Bool {
        guard AppGroup.defaults.bool(forKey: "vpn.connectGateEnabled") else { return false }
        let minimum = AppGroup.defaults.string(forKey: "vpn.connectGateMinIosVersion") ?? ""
        if minimum.isEmpty { return true }
        let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        let a = current.split(separator: ".").map { Int($0) ?? 0 }
        let b = minimum.split(separator: ".").map { Int($0) ?? 0 }
        for index in 0..<max(a.count, b.count) {
            let x = index < a.count ? a[index] : 0
            let y = index < b.count ? b[index] : 0
            if x != y { return x < y }
        }
        return false
    }
}

extension Notification.Name {
    static let openUpdateFromNotification = Notification.Name("vpn.openUpdateFromNotification")
    static let triggerUpdateCheck = Notification.Name("vpn.triggerUpdateCheck")
}
