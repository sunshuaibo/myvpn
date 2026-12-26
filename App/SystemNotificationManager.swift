import Foundation
import UserNotifications

/// iOS 本机系统通知：VPN 状态、版本更新、后台公告。
final class SystemNotificationManager: NSObject, UNUserNotificationCenterDelegate {
    static let shared = SystemNotificationManager()

    private let center = UNUserNotificationCenter.current()
    private var started = false
    private var timer: Timer?
    private let lastAnnouncementKey = "vpn.lastAnnouncementID"
    private let notifiedUpdateKey = "vpn.notifiedUpdateVersion"

    private override init() {
        super.init()
        center.delegate = self
    }

    func start() {
        // UI 测试/演示模式：不请求通知权限、不启动公告轮询/更新检查/反馈轮询（全部会打生产）。
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        guard !started else { return }
        started = true
        center.requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, _ in
            guard granted else { return }
            DispatchQueue.main.async {
                self?.pollAnnouncements()
                self?.startAnnouncementTimer()
                self?.checkForUpdate()
            }
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }

    func notifyVPNConnected(node: String) {
        post(id: "vpn.connected", title: "MyVPN 已连接", body: node.isEmpty ? "VPN 连接成功" : "已连接到 \(node)")
    }

    func notifyVPNDisconnected(reason: String? = nil) {
        post(id: "vpn.disconnected", title: "MyVPN 已断开", body: reason?.isEmpty == false ? reason! : "VPN 连接已断开")
    }

    func notifyVPNError(_ message: String) {
        post(id: "vpn.error", title: "MyVPN 连接失败", body: message)
    }

    func notifyConnectBlocked() {
        let content = UNMutableNotificationContent()
        content.title = ConnectGatePolicy.title
        content.body = ConnectGatePolicy.body
        content.sound = .default
        content.userInfo = ["open_update": true]
        center.add(UNNotificationRequest(identifier: "connect.blocked", content: content, trigger: nil))
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        if let announcementId = (info["announcement_id"] as? NSNumber)?.intValue {
            DeviceHeartbeat.ackAnnouncementRead(announcementId)
        }
        if let threadId = (info["feedback_thread_id"] as? NSNumber)?.intValue {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: .openFeedbackFromNotification, object: threadId)
            }
        }
        if (info["open_update"] as? Bool) == true {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: .openUpdateFromNotification, object: nil)
            }
        }
        completionHandler()
    }

    func notifyFeedbackReply(threadId: Int, body: String) {
        post(id: "feedback.reply.\(threadId)", title: "MyVPN 管理员回复", body: body, userInfo: ["feedback_thread_id": threadId])
    }

    func notifyUpdate(version: String) {
        post(id: "update.\(version)", title: "MyVPN 新版本", body: "发现新版本 v\(version)，请更新后继续使用")
    }

    private func post(id: String, title: String, body: String, userInfo: [String: Any] = [:], completion: ((Bool) -> Void)? = nil) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.userInfo = userInfo
        let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
        center.getNotificationSettings { [weak self] settings in
            let allowed = [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
            guard allowed, let self else { completion?(false); return }
            self.center.add(request) { error in
                completion?(error == nil)
            }
        }
    }

    private func startAnnouncementTimer() {
        timer?.invalidate()
        let configured = AppGroup.defaults.integer(forKey: "vpn.announcementPollIntervalSeconds")
        let interval = TimeInterval(min(max(configured > 0 ? configured : 60, 5), 3600))
        timer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
            self?.pollAnnouncements()
        }
    }

    func refreshConfig() {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        pollAnnouncements(); pollUnreadFeedback()
    }

    func pollUnreadFeedback() {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return }
        let deviceId = DeviceHeartbeat.deviceID().addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/feedback/unread?deviceId=" + deviceId) else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data, let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let items = root["items"] as? [[String: Any]] else { return }
            var last = AppGroup.defaults.integer(forKey: "vpn.lastFeedbackNotifiedID")
            for item in items {
                guard let id = (item["id"] as? NSNumber)?.intValue, id > last, let threadId = (item["threadId"] as? NSNumber)?.intValue else { continue }
                let body = (item["body"] as? String ?? "").isEmpty ? "[图片或附件]" : (item["body"] as? String ?? "")
                self?.notifyFeedbackReply(threadId: threadId, body: String(body.prefix(120)))
                last = id
            }
            AppGroup.defaults.set(last, forKey: "vpn.lastFeedbackNotifiedID")
        }.resume()
    }

    func pollAnnouncements(completion: (() -> Void)? = nil) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { completion?(); return }
        let deviceId = DeviceHeartbeat.deviceID().addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        guard let url = URL(string: ServiceEndpoint.backendBase + "/api/announcements/active?deviceId=" + deviceId) else { completion?(); return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self, let data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let items = root["items"] as? [[String: Any]] else { completion?(); return }
            DeviceHeartbeat.configure(from: root)
            let policyURL = URL(string: ServiceEndpoint.backendBase + "/api/device-policy?deviceId=" + (DeviceHeartbeat.deviceID().addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""))
            if let policyURL {
                URLSession.shared.dataTask(with: policyURL) { data, _, _ in
                    guard let data, let policy = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
                    let blocked = (policy["banConnect"] as? Bool) == true || (policy["banned"] as? Bool) == true
                    AppGroup.defaults.set(blocked, forKey: "vpn.deviceBlocked")
                }.resume()
            }
            let last = AppGroup.defaults.integer(forKey: self.lastAnnouncementKey)
            var newest = last
            var fresh: [[String: Any]] = []
            for item in items {
                guard let id = (item["id"] as? NSNumber)?.intValue else { continue }
                if id > last { fresh.append(item) }
                newest = max(newest, id)
            }
            for item in fresh.sorted(by: {
                (($0["id"] as? NSNumber)?.intValue ?? 0) < (($1["id"] as? NSNumber)?.intValue ?? 0)
            }) {
                let id = (item["id"] as? NSNumber)?.intValue ?? 0
                let title = item["title"] as? String ?? "MyVPN 公告"
                let body = item["body"] as? String ?? ""
                self.post(id: "announcement.\(id)", title: title, body: body, userInfo: ["announcement_id": id]) { delivered in
                    DeviceHeartbeat.ack(announcementId: id, delivered: delivered, error: delivered ? "" : "notification_not_displayed_or_permission_denied")
                }
            }
            if newest > last { AppGroup.defaults.set(newest, forKey: self.lastAnnouncementKey) }
            completion?()
        }.resume()
    }

    func checkForUpdate(completion: (() -> Void)? = nil) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { completion?(); return }
        guard let url = URL(string: "https://api.github.com/repos/sunshuaibo/myvpn/releases/latest") else { completion?(); return }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: request) { [weak self] data, _, _ in
            guard let self, let data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let tag = root["tag_name"] as? String else { completion?(); return }
            let latest = tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
            let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
            guard Self.compare(latest, current) > 0 else { completion?(); return }
            guard AppGroup.defaults.string(forKey: self.notifiedUpdateKey) != latest else { completion?(); return }
            AppGroup.defaults.set(latest, forKey: self.notifiedUpdateKey)
            self.notifyUpdate(version: latest)
            completion?()
        }.resume()
    }

    func refreshInBackground(completion: @escaping () -> Void) {
        guard !RuntimeEnvironment.productionNetworkDisabled else { completion(); return }
        let group = DispatchGroup()
        group.enter()
        pollAnnouncements { group.leave() }
        group.enter()
        checkForUpdate { group.leave() }
        group.notify(queue: .main) { completion() }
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
