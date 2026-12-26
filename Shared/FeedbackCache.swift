import Foundation

/// 反馈会话本地磁盘缓存（Application Support/FeedbackCache）。
/// - 先进缓存、再后台静默刷新：缓存的是服务端原始响应（E2EE 仍是密文，读取时用 Keychain 线程密钥解密，不落明文）。
/// - 清理：按后台 `feedback.feedbackClientCacheDays`（默认 7；0=永久保留）删除最后写入时间超过 N 天的缓存文件。
public enum FeedbackCache {
    private static let folderName = "FeedbackCache"

    private static var rootURL: URL {
        let base = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent(folderName, isDirectory: true)
    }

    private static func fileURL(_ name: String) -> URL { rootURL.appendingPathComponent(name) }
    private static func ensureDirectory() {
        try? FileManager.default.createDirectory(at: rootURL, withIntermediateDirectories: true)
    }

    private static func save(_ root: [String: Any], name: String) {
        // UI 测试/演示模式不落盘缓存（避免测试间互相污染）。
        guard !RuntimeEnvironment.isUITesting else { return }
        ensureDirectory()
        let wrapper: [String: Any] = ["savedAt": Date().timeIntervalSince1970, "payload": root]
        guard let data = try? JSONSerialization.data(withJSONObject: wrapper) else { return }
        try? data.write(to: fileURL(name), options: .atomic)
    }

    private static func load(name: String) -> [String: Any]? {
        guard let data = try? Data(contentsOf: fileURL(name)),
              let wrapper = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let payload = wrapper["payload"] as? [String: Any] else { return nil }
        return payload
    }

    public static func saveTypes(_ root: [String: Any]) { save(root, name: "types.json") }
    public static func loadTypes() -> [String: Any]? { load(name: "types.json") }
    public static func saveThreads(_ root: [String: Any]) { save(root, name: "threads.json") }
    public static func loadThreads() -> [String: Any]? { load(name: "threads.json") }
    public static func saveThreadDetail(id: Int, root: [String: Any]) { save(root, name: "thread-\(id).json") }
    public static func loadThreadDetail(id: Int) -> [String: Any]? { load(name: "thread-\(id).json") }
    public static func removeThreadDetail(id: Int) { try? FileManager.default.removeItem(at: fileURL("thread-\(id).json")) }

    /// 按后台配置的 feedbackClientCacheDays 清理本地缓存；0 表示永久保留，不删除。
    public static func pruneExpired(now: Date = Date()) {
        let days = FeedbackClientConfig.clientCacheDays
        guard days > 0 else { return }
        guard let urls = try? FileManager.default.contentsOfDirectory(at: rootURL, includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles]) else { return }
        let cutoff = now.addingTimeInterval(-Double(days) * 86_400)
        for url in urls {
            let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            if modified < cutoff { try? FileManager.default.removeItem(at: url) }
        }
    }

    public static func clearAll() { try? FileManager.default.removeItem(at: rootURL) }
}
