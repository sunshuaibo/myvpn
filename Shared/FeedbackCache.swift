import CryptoKit
import Foundation

/// 反馈会话本地磁盘缓存（Application Support/FeedbackCache）。
/// - 文本缓存（threads/types/thread-*.json）：先展示缓存，再后台静默刷新；E2EE 文本仍为密文，读取时用 Keychain 线程密钥解密。
/// - 附件缓存（attachments/thread-<id>/att-<hash>.*）：受控的持久明文缓存——E2EE 图片/视频/文件首次解密后写入，
///   普通明文图片/视频下载后也写入；文件名只含 threadId+messageId+nonce 的哈希，不含明文原名；之后进入/切会话/重启直接本地读取。
///   注意与系统临时目录的外部查看器临时文件区分：这里位于 App 私有缓存目录，仅由本 App 读取并受统一清理策略管理。
/// - 清理：按后台 `feedback.feedbackClientCacheDays`（默认 7；0=永久保留）清理超过 N 天未更新的文本与附件缓存；
///   服务端会话列表不再包含某 thread 时，立即删除该 thread 的本地文本与全部附件缓存。
public enum FeedbackCache {
    private static let folderName = "FeedbackCache"

    /// 单元测试可注入独立临时目录，避免污染模拟器真实缓存（生产保持 nil）。
    static var rootOverride: URL?
    /// 附件持久缓存总容量上限（默认 512MB）；超限按最近访问时间（LRU）淘汰最旧附件。
    static var attachmentCacheByteLimit: Int = 512 * 1024 * 1024

    private static var rootURL: URL {
        if let rootOverride { return rootOverride }
        let base = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent(folderName, isDirectory: true)
    }

    private static var attachmentsRoot: URL {
        rootURL.appendingPathComponent("attachments", isDirectory: true)
    }

    private static func threadAttachmentsDir(_ threadId: Int) -> URL {
        attachmentsRoot.appendingPathComponent("thread-\(threadId)", isDirectory: true)
    }

    private static func fileURL(_ name: String) -> URL { rootURL.appendingPathComponent(name) }

    /// 反馈缓存位于 Application Support，默认会进 iCloud/电脑备份；根目录、attachments 及每个 thread 子目录都必须排除备份，
    /// 避免 E2EE 解密后的明文离开本机。
    private static func excludeFromBackup(_ url: URL) {
        var mutable = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? mutable.setResourceValues(values)
    }

    private static func ensureDirectory(_ url: URL) {
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        excludeFromBackup(url)
    }

    private static func ensureExcludedIfExists(_ url: URL) {
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        excludeFromBackup(url)
    }

    /// 对已存在的根目录/附件目录首次访问时补设排除备份（不同层级都设置，确保新建子目录也受保护）。
    private static func ensureBaseExclusions() {
        ensureExcludedIfExists(rootURL)
        ensureExcludedIfExists(attachmentsRoot)
    }

    /// 读取命中时 touch 最近访问时间，使 TTL 按「未访问」而不是「首次写入」淘汰。
    private static func touch(_ url: URL, at date: Date = Date()) {
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        try? FileManager.default.setAttributes([.modificationDate: date], ofItemAtPath: url.path)
    }

    // MARK: - 文本/会话列表缓存

    private static func save(_ root: [String: Any], name: String) {
        // UI 测试/演示模式不落盘缓存（避免测试间互相污染）。
        guard !RuntimeEnvironment.isUITesting else { return }
        ensureDirectory(rootURL)
        let wrapper: [String: Any] = ["savedAt": Date().timeIntervalSince1970, "payload": root]
        guard let data = try? JSONSerialization.data(withJSONObject: wrapper) else { return }
        let target = fileURL(name)
        try? data.write(to: target, options: .atomic)
        excludeFromBackup(target)
    }

    private static func load(name: String) -> [String: Any]? {
        ensureBaseExclusions()
        let url = fileURL(name)
        guard let data = try? Data(contentsOf: url),
              let wrapper = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let payload = wrapper["payload"] as? [String: Any] else { return nil }
        touch(url)
        return payload
    }

    public static func saveTypes(_ root: [String: Any]) { save(root, name: "types.json") }
    public static func loadTypes() -> [String: Any]? { load(name: "types.json") }
    public static func saveThreads(_ root: [String: Any]) { save(root, name: "threads.json") }
    public static func loadThreads() -> [String: Any]? { load(name: "threads.json") }
    public static func saveThreadDetail(id: Int, root: [String: Any]) { save(root, name: "thread-\(id).json") }
    public static func loadThreadDetail(id: Int) -> [String: Any]? { load(name: "thread-\(id).json") }
    public static func removeThreadDetail(id: Int) { try? FileManager.default.removeItem(at: fileURL("thread-\(id).json")) }

    /// 删除某 thread 的本地文本缓存 + 全部附件缓存（服务端已清理/列表不再包含该会话时调用）。
    public static func removeThread(id: Int) {
        try? FileManager.default.removeItem(at: fileURL("thread-\(id).json"))
        try? FileManager.default.removeItem(at: threadAttachmentsDir(id))
        let dir = attachmentsRoot
        if let remaining = try? FileManager.default.contentsOfDirectory(atPath: dir.path), remaining.isEmpty {
            try? FileManager.default.removeItem(at: dir)
        } else {
            ensureExcludedIfExists(dir)
        }
    }

    /// 当前本地磁盘存在缓存（文本详情或附件）的 threadId 集合。
    public static func cachedThreadIDs() -> Set<Int> {
        ensureBaseExclusions()
        var ids = Set<Int>()
        let fm = FileManager.default
        if let names = try? fm.contentsOfDirectory(atPath: rootURL.path) {
            for name in names where name.hasPrefix("thread-") && name.hasSuffix(".json") {
                let raw = String(name.dropFirst("thread-".count).dropLast(".json".count))
                if let id = Int(raw), id > 0 { ids.insert(id) }
            }
        }
        if let dirs = try? fm.contentsOfDirectory(atPath: attachmentsRoot.path) {
            for name in dirs where name.hasPrefix("thread-") {
                let raw = String(name.dropFirst("thread-".count))
                if let id = Int(raw), id > 0 { ids.insert(id) }
            }
        }
        return ids
    }

    // MARK: - 持久附件缓存

    public struct CachedAttachment {
        public let name: String
        public let mime: String
        public let type: String
        public let data: Data
        /// 本地持久缓存文件 URL（文件名是安全哈希，不含原文名）；图片解码用 data，视频/文件播放/分享用该 URL。
        public let fileURL: URL
    }

    /// 安全扩展名：仅允许白名单字符，不含任何原文 basename；用于视频 AVPlayer 识别容器与 ShareLink 导出。
    private static func safeExtension(type: String, mime: String, name: String) -> String {
        if type == "image" { return "img" }
        let lowerMime = mime.lowercased()
        if type == "video" {
            if lowerMime.contains("mp4") { return "mp4" }
            if lowerMime.contains("quicktime") { return "mov" }
            if lowerMime.contains("webm") { return "webm" }
            let ext = (name as NSString).pathExtension.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
            return ["mp4", "mov", "webm"].contains(ext) ? ext : "mp4"
        }
        let ext = (name as NSString).pathExtension.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
        return ext.isEmpty || ext.count > 8 ? "bin" : ext
    }

    private static func attachmentBaseName(threadId: Int, messageId: Int, nonce: String) -> String {
        let raw = "fb-attachment|\(threadId)|\(messageId)|\(nonce)"
        let digest = SHA256.hash(data: Data(raw.utf8))
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return "att-" + String(hex.prefix(32))
    }

    /// 写入受控持久附件缓存。文件名=att-<sha256(threadId|messageId|nonce)前32位>.<安全扩展名>；原始展示名仅存元数据。
    @discardableResult
    public static func saveAttachment(threadId: Int, messageId: Int, nonce: String, name: String, mime: String, type: String, data: Data) -> CachedAttachment? {
        guard !RuntimeEnvironment.isUITesting else { return nil }
        guard threadId > 0, messageId > 0, !data.isEmpty else { return nil }
        let dir = threadAttachmentsDir(threadId)
        do {
            ensureDirectory(rootURL)
            ensureDirectory(attachmentsRoot)
            ensureDirectory(dir)
            let base = attachmentBaseName(threadId: threadId, messageId: messageId, nonce: nonce)
            let ext = safeExtension(type: type, mime: mime, name: name)
            let dataURL = dir.appendingPathComponent("\(base).\(ext)")
            let metaURL = dir.appendingPathComponent("\(base).meta.json")
            // 解密后的明文附件写入时即使用完全文件保护（设备锁定时不可读取），且文件/目录排除 iCloud 备份。
            // 模拟器不实现数据保护，保持原子写；真机编译分支始终 .completeFileProtection。
#if targetEnvironment(simulator)
            let writeOptions: Data.WritingOptions = [.atomic]
#else
            let writeOptions: Data.WritingOptions = [.atomic, .completeFileProtection]
#endif
            try data.write(to: dataURL, options: writeOptions)
            let meta: [String: Any] = ["name": name, "mime": mime, "type": type, "file": dataURL.lastPathComponent]
            let metaData = try JSONSerialization.data(withJSONObject: meta)
            try metaData.write(to: metaURL, options: writeOptions)
            excludeFromBackup(dataURL)
            excludeFromBackup(metaURL)
            enforceAttachmentCapacityLimit()
            return CachedAttachment(name: name, mime: mime, type: type, data: data, fileURL: dataURL)
        } catch {
            return nil
        }
    }

    /// 读取本地持久附件缓存；不存在/损坏返回 nil（调用方再走网络下载/解密）。
    public static func loadAttachment(threadId: Int, messageId: Int, nonce: String) -> CachedAttachment? {
        guard threadId > 0, messageId > 0 else { return nil }
        ensureBaseExclusions()
        let dir = threadAttachmentsDir(threadId)
        ensureExcludedIfExists(dir)
        let base = attachmentBaseName(threadId: threadId, messageId: messageId, nonce: nonce)
        let metaURL = dir.appendingPathComponent("\(base).meta.json")
        guard let metaData = try? Data(contentsOf: metaURL),
              let meta = try? JSONSerialization.jsonObject(with: metaData) as? [String: Any],
              let fileName = meta["file"] as? String,
              fileName.hasPrefix(base + "."), !fileName.contains("/"), !fileName.contains(".."),
              let name = meta["name"] as? String,
              let mime = meta["mime"] as? String,
              let type = meta["type"] as? String else { return nil }
        let dataURL = dir.appendingPathComponent(fileName)
        guard let data = try? Data(contentsOf: dataURL), !data.isEmpty else { return nil }
        // LRU：命中读取时刷新元数据/数据的最近访问时间，TTL 按未访问天数清理。
        let now = Date()
        touch(metaURL, at: now)
        touch(dataURL, at: now)
        return CachedAttachment(name: name, mime: mime, type: type, data: data, fileURL: dataURL)
    }

    private static func cleanupEmptyAttachmentDirectories() {
        let fm = FileManager.default
        guard let dirs = try? fm.contentsOfDirectory(at: attachmentsRoot, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) else { return }
        for dir in dirs {
            let remaining = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
            if remaining.isEmpty { try? fm.removeItem(at: dir) }
        }
        if let remaining = try? fm.contentsOfDirectory(atPath: attachmentsRoot.path), remaining.isEmpty {
            try? fm.removeItem(at: attachmentsRoot)
        }
    }

    /// 512MB（可配置）容量上限：把每个附件的 data+meta 视为一组，按最近访问时间淘汰最旧组。
    static func enforceAttachmentCapacityLimit() {
        let fm = FileManager.default
        let limit = max(attachmentCacheByteLimit, 0)
        ensureExcludedIfExists(attachmentsRoot)
        guard let enumerator = fm.enumerator(at: attachmentsRoot, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey, .isRegularFileKey], options: []) else { return }
        struct AttachmentGroup {
            var urls: [URL] = []
            var size: Int = 0
            var lastAccess: Date = .distantPast
        }
        var groups: [String: AttachmentGroup] = [:]
        var total = 0
        for case let url as URL in enumerator {
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
                  values.isRegularFile == true else { continue }
            let size = values.fileSize ?? 0
            let date = values.contentModificationDate ?? .distantPast
            let name = url.lastPathComponent
            let base: String
            if name.hasSuffix(".meta.json") {
                base = String(name.dropLast(".meta.json".count))
            } else {
                base = (name as NSString).deletingPathExtension
            }
            let key = url.deletingLastPathComponent().path + "/" + base
            var group = groups[key] ?? AttachmentGroup()
            group.urls.append(url)
            group.size += size
            group.lastAccess = max(group.lastAccess, date)
            groups[key] = group
            total += size
        }
        guard total > limit else { return }
        var remaining = total
        for group in groups.values.sorted(by: { $0.lastAccess < $1.lastAccess }) {
            if remaining <= limit { break }
            for url in group.urls { try? fm.removeItem(at: url) }
            remaining -= group.size
        }
        cleanupEmptyAttachmentDirectories()
    }

    // MARK: - 清理

    /// 按后台配置的 feedbackClientCacheDays 清理本地缓存（文本 + 附件递归）；0 表示永久保留。
    /// `policyDays` 仅供单元测试注入，生产调用不传即实时读取 client-config 缓存值。
    public static func pruneExpired(now: Date = Date(), policyDays: Int? = nil) {
        ensureBaseExclusions()
        let days = policyDays ?? FeedbackClientConfig.clientCacheDays
        let fm = FileManager.default
        if days > 0 {
            let cutoff = now.addingTimeInterval(-Double(days) * 86_400)
            if let enumerator = fm.enumerator(at: rootURL, includingPropertiesForKeys: [.contentModificationDateKey, .isDirectoryKey], options: []) {
                var staleFiles: [URL] = []
                var directories: [URL] = []
                for case let url as URL in enumerator {
                    guard let values = try? url.resourceValues(forKeys: [.contentModificationDateKey, .isDirectoryKey]) else { continue }
                    if values.isDirectory == true {
                        directories.append(url)
                        continue
                    }
                    if let modified = values.contentModificationDate, modified < cutoff {
                        staleFiles.append(url)
                    }
                }
                for url in staleFiles { try? fm.removeItem(at: url) }
                // 自底向上删除空目录（例如某 thread 的附件全部过期后）。
                for dir in directories.sorted(by: { $0.path.count > $1.path.count }) {
                    let remaining = (try? fm.contentsOfDirectory(atPath: dir.path)) ?? []
                    if remaining.isEmpty { try? fm.removeItem(at: dir) }
                }
            }
        }
        // 即使 TTL=0（永久），附件缓存仍遵守容量上限（LRU）；超限淘汰最久未访问的附件。
        enforceAttachmentCapacityLimit()
    }

    public static func clearAll() { try? FileManager.default.removeItem(at: rootURL) }
}
