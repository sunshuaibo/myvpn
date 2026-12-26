import XCTest

/// 反馈受控持久缓存（文本 + 解密/明文附件）单元测试：安全文件名、线程级删除、按 feedbackClientCacheDays 定期清理。
final class FeedbackCacheTests: XCTestCase {
    private var tempRoot: URL!
    // 使用测试运行时的真实当前时间作为“现在”，否则固定未来时间会把刚写入的 fresh 缓存也判成过期。
    private let now = Date()

    override func setUp() {
        super.setUp()
        tempRoot = FileManager.default.temporaryDirectory.appendingPathComponent("FeedbackCacheTests-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
        FeedbackCache.rootOverride = tempRoot
        FeedbackCache.attachmentCacheByteLimit = 512 * 1024 * 1024
    }

    override func tearDown() {
        FeedbackCache.clearAll()
        FeedbackCache.rootOverride = nil
        FeedbackCache.attachmentCacheByteLimit = 512 * 1024 * 1024
        tempRoot = nil
        super.tearDown()
    }

    private func age(_ url: URL, days: Double) throws {
        try FileManager.default.setAttributes([.modificationDate: now.addingTimeInterval(-days * 86_400)], ofItemAtPath: url.path)
    }

    func testAttachmentCacheRoundTripUsesSafeHashFilename() throws {
        let data = Data("decrypted-video-bytes".utf8)
        let saved = try XCTUnwrap(FeedbackCache.saveAttachment(
            threadId: 42, messageId: 7, nonce: "nonce-a",
            name: "年度 机密视频.mp4", mime: "video/mp4", type: "video", data: data
        ))
        let fileName = saved.fileURL.lastPathComponent
        XCTAssertTrue(fileName.hasPrefix("att-"), "附件缓存文件名应为哈希前缀：\(fileName)")
        XCTAssertFalse(fileName.contains("年度"), "文件名不得包含明文原名")
        XCTAssertFalse(fileName.contains("机密视频"), "文件名不得包含明文原名")
        XCTAssertTrue(saved.fileURL.path.contains("/attachments/thread-42/"), "附件应按 threadId 分目录：\(saved.fileURL.path)")
        XCTAssertTrue(FileManager.default.fileExists(atPath: saved.fileURL.path))
        XCTAssertEqual(saved.fileURL.pathExtension, "mp4")

        let loaded = try XCTUnwrap(FeedbackCache.loadAttachment(threadId: 42, messageId: 7, nonce: "nonce-a"))
        XCTAssertEqual(loaded.name, "年度 机密视频.mp4", "展示名只从元数据读取，不用于文件名")
        XCTAssertEqual(loaded.mime, "video/mp4")
        XCTAssertEqual(loaded.type, "video")
        XCTAssertEqual(loaded.data, data)
        XCTAssertEqual(loaded.fileURL, saved.fileURL)

        XCTAssertNil(FeedbackCache.loadAttachment(threadId: 42, messageId: 7, nonce: "other-nonce"))
        XCTAssertNil(FeedbackCache.loadAttachment(threadId: 99, messageId: 7, nonce: "nonce-a"))
    }

    func testRemoveThreadDeletesTextAndAttachmentsForThatThreadOnly() throws {
        FeedbackCache.saveThreadDetail(id: 42, root: ["thread": ["id": 42]])
        FeedbackCache.saveThreadDetail(id: 43, root: ["thread": ["id": 43]])
        XCTAssertNotNil(FeedbackCache.saveAttachment(threadId: 42, messageId: 1, nonce: "n1", name: "a.pdf", mime: "application/pdf", type: "file", data: Data("A".utf8)))
        XCTAssertNotNil(FeedbackCache.saveAttachment(threadId: 43, messageId: 2, nonce: "n2", name: "b.png", mime: "image/png", type: "image", data: Data("B".utf8)))
        XCTAssertEqual(FeedbackCache.cachedThreadIDs(), [42, 43])

        FeedbackCache.removeThread(id: 42)

        XCTAssertNil(FeedbackCache.loadThreadDetail(id: 42))
        XCTAssertNil(FeedbackCache.loadAttachment(threadId: 42, messageId: 1, nonce: "n1"))
        XCTAssertEqual(FeedbackCache.cachedThreadIDs(), [43], "只删除被服务端清理的 thread 缓存，其它会话保留")
        XCTAssertNotNil(FeedbackCache.loadThreadDetail(id: 43))
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 43, messageId: 2, nonce: "n2"))
    }

    func testPruneExpiredDeletesOldTextAndAttachmentsButKeepsFresh() throws {
        FeedbackCache.saveThreadDetail(id: 42, root: ["thread": ["id": 42]])
        let oldAttachment = try XCTUnwrap(FeedbackCache.saveAttachment(threadId: 42, messageId: 1, nonce: "old", name: "old.pdf", mime: "application/pdf", type: "file", data: Data("old".utf8)))
        FeedbackCache.saveThreadDetail(id: 43, root: ["thread": ["id": 43]])
        let freshAttachment = try XCTUnwrap(FeedbackCache.saveAttachment(threadId: 43, messageId: 2, nonce: "fresh", name: "fresh.mp4", mime: "video/mp4", type: "video", data: Data("fresh".utf8)))

        // 把 thread 42 的文本、元数据、附件数据全部改成 8 天前；thread 43 保持新写入。
        for name in ["thread-42.json"] {
            try age(tempRoot.appendingPathComponent(name), days: 8)
        }
        let dir42 = tempRoot.appendingPathComponent("attachments/thread-42")
        for file in try FileManager.default.contentsOfDirectory(at: dir42, includingPropertiesForKeys: nil) {
            try age(file, days: 8)
        }

        FeedbackCache.pruneExpired(now: now, policyDays: 7)

        XCTAssertNil(FeedbackCache.loadThreadDetail(id: 42), "超过 7 天未更新的会话文本缓存应清理")
        XCTAssertNil(FeedbackCache.loadAttachment(threadId: 42, messageId: 1, nonce: "old"), "超过 7 天未更新的附件缓存应清理")
        XCTAssertNotNil(FeedbackCache.loadThreadDetail(id: 43), "未超期的会话缓存应保留")
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 43, messageId: 2, nonce: "fresh"), "未超期的附件缓存应保留")
        XCTAssertEqual(FeedbackCache.cachedThreadIDs(), [43])
        _ = freshAttachment
    }

    func testPruneExpiredZeroDaysMeansPermanent() throws {
        let oldAttachment = try XCTUnwrap(FeedbackCache.saveAttachment(threadId: 42, messageId: 1, nonce: "old", name: "old.pdf", mime: "application/pdf", type: "file", data: Data("old".utf8)))
        try age(oldAttachment.fileURL, days: 365)
        try age(oldAttachment.fileURL.deletingLastPathComponent().appendingPathComponent(oldAttachment.fileURL.lastPathComponent.replacingOccurrences(of: ".pdf", with: ".meta.json")), days: 365)

        FeedbackCache.pruneExpired(now: now, policyDays: 0)

        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 42, messageId: 1, nonce: "old"), "feedbackClientCacheDays=0 表示永久保留，不清理")
    }

    func testLoadThreadsAndTypesStillWorkAlongsideAttachments() {
        FeedbackCache.saveTypes(["items": [["id": 1]]])
        FeedbackCache.saveThreads(["items": [["id": 42]]])
        XCTAssertNotNil(FeedbackCache.loadTypes())
        XCTAssertNotNil(FeedbackCache.loadThreads())
        XCTAssertEqual(FeedbackCache.cachedThreadIDs(), [])
    }

    // 仅单会话详情确认 400 VALIDATION_ERROR +「反馈会话不存在」才可删除本地缓存；
    // 200（超出前100但仍存在）、网络/5xx、其它错误一律保留。
    func testThreadDeletionConfirmationPolicy() {
        XCTAssertTrue(FeedbackThreadExistencePolicy.confirmsDeleted(statusCode: 400, errorCode: "VALIDATION_ERROR", message: "反馈会话不存在"))
        XCTAssertFalse(FeedbackThreadExistencePolicy.confirmsDeleted(statusCode: 200, errorCode: nil, message: nil))
        XCTAssertFalse(FeedbackThreadExistencePolicy.confirmsDeleted(statusCode: 400, errorCode: "VALIDATION_ERROR", message: "deviceId 无效"))
        XCTAssertFalse(FeedbackThreadExistencePolicy.confirmsDeleted(statusCode: 400, errorCode: "OTHER", message: "反馈会话不存在"))
        XCTAssertFalse(FeedbackThreadExistencePolicy.confirmsDeleted(statusCode: 500, errorCode: "VALIDATION_ERROR", message: "反馈会话不存在"))
        XCTAssertFalse(FeedbackThreadExistencePolicy.confirmsDeleted(statusCode: 0, errorCode: nil, message: nil))
    }

    // 隐私：根目录、attachments、thread 子目录（含已有目录首次访问补设）都必须排除 iCloud/电脑备份。
    func testCacheDirectoriesExcludedFromBackup() throws {
        FeedbackCache.saveThreadDetail(id: 42, root: ["thread": ["id": 42]])
        let saved = try XCTUnwrap(FeedbackCache.saveAttachment(
            threadId: 42, messageId: 1, nonce: "n", name: "secret.pdf", mime: "application/pdf", type: "file", data: Data("secret".utf8)
        ))
        let attachments = tempRoot.appendingPathComponent("attachments", isDirectory: true)
        let threadDir = attachments.appendingPathComponent("thread-42", isDirectory: true)
        for dir in [tempRoot!, attachments, threadDir] {
            let values = try dir.resourceValues(forKeys: [.isExcludedFromBackupKey])
            XCTAssertEqual(values.isExcludedFromBackup, true, "目录必须排除备份：\(dir.path)")
        }
        // 已有目录首次访问（如 App 升级后旧缓存目录）也要补设排除备份。
        var values = URLResourceValues()
        values.isExcludedFromBackup = false
        var legacyDir = threadDir
        try legacyDir.setResourceValues(values)
        _ = FeedbackCache.loadAttachment(threadId: 42, messageId: 1, nonce: "n")
        XCTAssertEqual(try threadDir.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertNotNil(saved.fileURL)
    }

    // 读取命中 touch 访问时间：8 天前写入但刚被读取的文本/附件，不应被 7 天 TTL 清掉。
    func testLoadTouchesAccessTimeForTextAndAttachment() throws {
        FeedbackCache.saveThreadDetail(id: 42, root: ["thread": ["id": 42]])
        let saved = try XCTUnwrap(FeedbackCache.saveAttachment(
            threadId: 42, messageId: 1, nonce: "n", name: "a.pdf", mime: "application/pdf", type: "file", data: Data("A".utf8)
        ))
        try age(tempRoot.appendingPathComponent("thread-42.json"), days: 8)
        try age(saved.fileURL, days: 8)
        try age(saved.fileURL.deletingLastPathComponent().appendingPathComponent(saved.fileURL.lastPathComponent.replacingOccurrences(of: ".pdf", with: ".meta.json")), days: 8)

        XCTAssertNotNil(FeedbackCache.loadThreadDetail(id: 42), "命中读取应 touch 文本缓存")
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 42, messageId: 1, nonce: "n"), "命中读取应 touch 附件缓存")
        FeedbackCache.pruneExpired(now: now, policyDays: 7)

        XCTAssertNotNil(FeedbackCache.loadThreadDetail(id: 42), "刚访问过的文本缓存不应按写入时间淘汰")
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 42, messageId: 1, nonce: "n"), "刚访问过的附件缓存不应按写入时间淘汰")
    }

    // 容量上限 LRU：超过上限时优先淘汰最久未访问的附件组（data+meta）。
    func testAttachmentCapacityLimitEvictsLeastRecentlyUsed() throws {
        FeedbackCache.attachmentCacheByteLimit = 1300
        let payload = Data(repeating: 0x41, count: 400)
        let a = try XCTUnwrap(FeedbackCache.saveAttachment(threadId: 1, messageId: 1, nonce: "a", name: "a.bin", mime: "application/octet-stream", type: "file", data: payload))
        Thread.sleep(forTimeInterval: 0.05)
        let b = try XCTUnwrap(FeedbackCache.saveAttachment(threadId: 1, messageId: 2, nonce: "b", name: "b.bin", mime: "application/octet-stream", type: "file", data: payload))
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 1, messageId: 1, nonce: "a"), "访问 A 使其成为较新项")
        Thread.sleep(forTimeInterval: 0.05)
        let c = try XCTUnwrap(FeedbackCache.saveAttachment(threadId: 1, messageId: 3, nonce: "c", name: "c.bin", mime: "application/octet-stream", type: "file", data: payload))
        _ = c
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 1, messageId: 1, nonce: "a"))
        XCTAssertNil(FeedbackCache.loadAttachment(threadId: 1, messageId: 2, nonce: "b"), "最久未访问的 B 应被容量淘汰")
        XCTAssertNotNil(FeedbackCache.loadAttachment(threadId: 1, messageId: 3, nonce: "c"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: a.fileURL.deletingLastPathComponent().path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: b.fileURL.deletingLastPathComponent().path))
    }
}
