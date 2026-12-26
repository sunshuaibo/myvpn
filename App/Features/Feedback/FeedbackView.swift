import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import UIKit
import CryptoKit
import Security

extension Notification.Name {
    static let openFeedbackFromNotification = Notification.Name("openFeedbackFromNotification")
}

struct FBType: Identifiable { let id: Int; let name: String }
/// 端到端加密消息在本机的解密结果：解密失败时不产出伪正文，由界面渲染为琥珀系统提示条（E-04 / E-05）。
enum FBDecryptIssue: Equatable { case missingKey, mismatch }
struct FBMessage: Identifiable {
    let id: Int
    let sender: String
    var body: String
    let attachmentUrl: String
    let attachmentName: String
    let attachmentType: String
    let createdAt: String
    let userReadAt: String?
    let ciphertext: String
    let nonce: String
    var attachmentNonce: String = ""
    var attachmentEncrypted: Bool = false
    var decryptIssue: FBDecryptIssue? = nil
}

/// MVFB v1 解密后的附件：展示名、原 MIME、类型与原始字节。
struct FBPlainAttachment {
    let name: String
    let mime: String
    let type: String
    let data: Data
    var fileURL: URL? = nil
}

/// 加密附件加载失败原因：下载失败可重试；解密/解析失败给出「无法解密附件」。
enum FBAttachmentError: Error {
    case download
    case decrypt(String)
}

/// 单条加密附件消息的界面加载状态（按 message.id 缓存）。
private enum FBAttachmentState {
    case loading
    case ready(FBPlainAttachment)
    case failedDecrypt(String)
    case failedDownload(String)
}

private final class FBAttachmentCacheBox {
    let value: FBPlainAttachment
    init(_ value: FBPlainAttachment) { self.value = value }
}

/// 已解密/已缓存附件的进程内内存缓存（NSCache）：命中持久缓存或首次解密后放内存，再次进入直接复用，系统内存警告时自动回收。
/// 按 message.id + attachmentNonce 索引；持久明文缓存由 FeedbackCache 单独管理（App 私有缓存目录，受 feedbackClientCacheDays 清理）。
private enum FBAttachmentMemoryCache {
    private static let cache: NSCache<NSString, FBAttachmentCacheBox> = {
        let cache = NSCache<NSString, FBAttachmentCacheBox>()
        cache.countLimit = 24
        cache.totalCostLimit = 160 * 1024 * 1024
        return cache
    }()

    private static func key(_ message: FBMessage) -> NSString {
        "fb-attachment-\(message.id)-\(message.attachmentNonce)" as NSString
    }

    static func get(_ message: FBMessage) -> FBPlainAttachment? {
        cache.object(forKey: key(message))?.value
    }

    static func put(_ message: FBMessage, _ value: FBPlainAttachment) {
        cache.setObject(FBAttachmentCacheBox(value), forKey: key(message), cost: value.data.count)
    }

    static func removeAll() { cache.removeAllObjects() }
}
struct FBThread {
    let id: Int
    let categoryName: String
    let deviceModel: String
    let appVersion: String
    let platform: String
    let nodeName: String
    let filePermissionImage: Bool
    let filePermissionFile: Bool
    let filePermissionVideo: Bool
    let fileMaxMB: Int
    let videoMaxMB: Int
    let lastError: String
    let encryptionMode: String
    let createdAt: String
    let updatedAt: String
    let lastMessage: String
    let lastMessageSender: String
    let lastMessageAt: String
    let lastMessageType: String
    let unreadUser: Int
    /// 服务端会话状态：closed = 已结束（只读，禁止发送/附件）；其它值（open/pending 等）视为进行中。
    var status: String
}


enum FBError: LocalizedError {
    case noAdminKey, cryptoFailed, attachmentsDisabled, adminKeyInvalid, missingThreadKey, keychainFailed
    case adminKeyUnavailable(String)
    case uploadFailed(String)
    /// 服务端返回 409 THREAD_CLOSED：会话已结束（可能 WS 关闭事件晚到/漏收），客户端应立刻切只读并同步状态。
    case threadClosed(String)
    /// 服务端返回 403 USER_CLOSE_DISABLED：后台关闭了用户自行结束会话。
    case userCloseDisabled(String)
    case server(String)

    var errorDescription: String? {
        switch self {
        case .noAdminKey: return appText("管理员尚未配置加密密钥")
        case .cryptoFailed: return appText("加密失败，请重试")
        case .attachmentsDisabled: return appText("端到端加密会话暂不支持附件")
        case .adminKeyInvalid: return appText("管理员加密公钥无效，无法启用端到端加密")
        case .missingThreadKey: return appText("本机缺少会话密钥，无法加密")
        case .keychainFailed: return appText("无法在本机安全保存会话密钥，已取消端到端加密提交")
        case .adminKeyUnavailable(let reason): return appTextFormat("无法获取管理员加密公钥（%@）", appText(reason))
        case .uploadFailed(let reason): return appText(reason)
        case .threadClosed(let message): return appText(message)
        case .userCloseDisabled(let message): return appText(message)
        case .server(let message): return appText(message)
        }
    }
}

/// 后端签发的 OSS 直传预签名（docs/OSS_DIRECT_UPLOAD.md v1）。
struct FBPresign {
    let objectKey: String
    let uploadUrl: String
    let method: String
    let headers: [String: String]
    let expiresAt: String
}

/// 把人读错误原因统一成中文：网络类系统英文错误映射为可理解文案，不把堆栈/JSON 直接抛给用户。
private func fbReadableError(_ error: Error) -> String {
    if let fb = error as? FBError { return fb.localizedDescription }
    if let urlError = error as? URLError {
        switch urlError.code {
        case .timedOut: return appText("请求超时，请检查网络后重试")
        case .notConnectedToInternet, .networkConnectionLost, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed: return appText("网络不可用，请检查连接")
        case .badServerResponse, .cannotParseResponse: return appText("服务暂时不可用，请稍后重试")
        default: return urlError.localizedDescription
        }
    }
    return error.localizedDescription
}

enum RSA {
    static func b64url(_ value: String) -> Data? {
        var text = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while text.count % 4 != 0 { text.append("=") }
        return Data(base64Encoded: text)
    }
    static func length(_ value: Int) -> Data {
        if value < 128 { return Data([UInt8(value)]) }
        var bytes: [UInt8] = []; var v = value
        while v > 0 { bytes.insert(UInt8(v & 0xff), at: 0); v >>= 8 }
        return Data([0x80 | UInt8(bytes.count)] + bytes)
    }
    static func integer(_ input: Data) -> Data {
        var data = input; while data.count > 1 && data.first == 0 { data.removeFirst() }
        if let first = data.first, first & 0x80 != 0 { data.insert(0, at: 0) }
        return Data([0x02]) + length(data.count) + data
    }
    static func publicKey(fromJWK jwk: String) -> SecKey? {
        guard let json = jwk.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let nText = obj["n"] as? String, let eText = obj["e"] as? String,
              let n = b64url(nText), let e = b64url(eText) else { return nil }
        let seq = integer(n) + integer(e)
        let der = Data([0x30]) + length(seq.count) + seq
        let attrs: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeRSA, kSecAttrKeyClass as String: kSecAttrKeyClassPublic]
        var error: Unmanaged<CFError>?
        return SecKeyCreateWithData(der as CFData, attrs as CFDictionary, &error)
    }
}

enum FBKeychain {
    private static let service = "com.myvpn.feedback.e2ee"
    private static func query(account: String) -> [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] }
    private static func query(_ id: Int) -> [String: Any] { query(account: "thread-\(id)") }
    @discardableResult static func save(id: Int, key: Data) -> Bool {
        var q = query(id); q[kSecValueData as String] = key; q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        _ = SecItemDelete(query(id) as CFDictionary)
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
    static func load(id: Int) -> Data? {
        var q = query(id); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }
    /// 创建加密会话前先探测 Keychain 可写，避免服务端已建会话、本机却存不下密钥。
    static func isWritable() -> Bool {
        let account = "probe-\(UUID().uuidString)"
        var q = query(account: account)
        let probe = Data(repeating: 0x5a, count: 32)
        q[kSecValueData as String] = probe
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let added = SecItemAdd(q as CFDictionary, nil)
        defer { _ = SecItemDelete(query(account: account) as CFDictionary) }
        guard added == errSecSuccess else { return false }
        var read = query(account: account); read[kSecReturnData as String] = true; read[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(read as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return false }
        return data == probe
    }
}

enum FBAES {
    static func encrypt(_ text: String, threadId: Int) throws -> (String, String) {
        guard let raw = FBKeychain.load(id: threadId) else { throw FBError.missingThreadKey }
        let key = SymmetricKey(data: raw)
        let box: AES.GCM.SealedBox
        do { box = try AES.GCM.seal(Data(text.utf8), using: key) } catch { throw FBError.cryptoFailed }
        return ((box.ciphertext + box.tag).base64EncodedString(), Data(box.nonce).base64EncodedString())
    }

    /// E2EE 附件加密（与文本同一把线程密钥、同一 AES-256-GCM）：独立随机 12B nonce，输出 密文||tag16 与标准 Base64 nonce。
    static func sealData(_ data: Data, threadId: Int) throws -> (cipher: Data, nonce: String) {
        guard let raw = FBKeychain.load(id: threadId) else { throw FBError.missingThreadKey }
        let key = SymmetricKey(data: raw)
        let box: AES.GCM.SealedBox
        do { box = try AES.GCM.seal(data, using: key) } catch { throw FBError.cryptoFailed }
        return (box.ciphertext + box.tag, Data(box.nonce).base64EncodedString())
    }

    /// 解密附件密文（ciphertext||tag，nonce 为标准 Base64 12B）→ 原始字节（MVFB bundle 或旧调用方数据）。
    static func openData(_ cipher: Data, nonce: String, threadId: Int) -> Data? {
        guard let raw = FBKeychain.load(id: threadId) else { return nil }
        let key = SymmetricKey(data: raw)
        guard let nonceData = Data(base64Encoded: nonce), nonceData.count == 12, cipher.count >= 16 else { return nil }
        do {
            let nonceBox = try AES.GCM.Nonce(data: nonceData)
            let box = try AES.GCM.SealedBox(nonce: nonceBox, ciphertext: cipher.dropLast(16), tag: cipher.suffix(16))
            return try AES.GCM.open(box, using: key)
        } catch { return nil }
    }
    /// 返回明文或失败原因：缺密钥 → .missingKey；nonce/密文损坏或 GCM 认证失败 → .mismatch。
    static func open(_ message: FBMessage, threadId: Int) -> (text: String, issue: FBDecryptIssue?) {
        guard let raw = FBKeychain.load(id: threadId) else { return ("", .missingKey) }
        let key = SymmetricKey(data: raw)
        guard let nonceData = Data(base64Encoded: message.nonce), let all = Data(base64Encoded: message.ciphertext), all.count >= 16 else { return ("", .mismatch) }
        do {
            let nonce = try AES.GCM.Nonce(data: nonceData)
            let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: all.dropLast(16), tag: all.suffix(16))
            return (String(decoding: try AES.GCM.open(box, using: key), as: UTF8.self), nil)
        } catch { return ("", .mismatch) }
    }
}

/// MVFB v1 附件封装（docs/OSS_DIRECT_UPLOAD.md v2.2）：
/// `"MVFB"(4B) | version 0x01(1B) | headerLen uint32 BE(4B) | header JSON(UTF-8 紧凑) | 原始文件字节`，整体再做 AES-GCM。
enum FBArchive {
    struct Header: Codable {
        let name: String
        let mime: String
        let type: String
        let size: Int
    }

    static func sanitizeName(_ raw: String) -> String {
        let base = raw.components(separatedBy: "/").last ?? raw
        let cleaned = base.replacingOccurrences(of: "\\", with: "_").trimmingCharacters(in: .whitespacesAndNewlines)
        let name = cleaned.isEmpty ? appText("附件") : cleaned
        return String(name.prefix(255))
    }

    static func pack(name: String, mime: String, type: String, payload: Data) throws -> Data {
        let header = Header(name: sanitizeName(name), mime: mime.lowercased(), type: type, size: payload.count)
        let json: Data
        do { json = try JSONEncoder().encode(header) } catch { throw FBError.cryptoFailed }
        guard json.count <= Int(UInt32.max) else { throw FBError.cryptoFailed }
        let n = json.count
        var bundle = Data([0x4D, 0x56, 0x46, 0x42, 0x01])
        bundle.append(contentsOf: [UInt8((n >> 24) & 0xff), UInt8((n >> 16) & 0xff), UInt8((n >> 8) & 0xff), UInt8(n & 0xff)])
        bundle.append(json)
        bundle.append(payload)
        return bundle
    }

    static func unpack(_ bundle: Data) -> FBPlainAttachment? {
        guard bundle.count >= 9 else { return nil }
        let bytes = [UInt8](bundle.prefix(9))
        guard bytes[0] == 0x4D, bytes[1] == 0x56, bytes[2] == 0x46, bytes[3] == 0x42, bytes[4] == 0x01 else { return nil }
        let headerLen = (Int(bytes[5]) << 24) | (Int(bytes[6]) << 16) | (Int(bytes[7]) << 8) | Int(bytes[8])
        guard headerLen > 0, 9 + headerLen <= bundle.count else { return nil }
        let jsonData = bundle.subdata(in: 9..<(9 + headerLen))
        guard let header = try? JSONDecoder().decode(Header.self, from: jsonData) else { return nil }
        let payload = bundle.subdata(in: (9 + headerLen)..<bundle.count)
        guard ["image", "video", "file"].contains(header.type), !header.name.isEmpty, !header.mime.isEmpty, header.size == payload.count else { return nil }
        return FBPlainAttachment(name: header.name, mime: header.mime, type: header.type, data: payload)
    }
}

enum FBService {
    private static let base = ServiceEndpoint.backendBase
    static var deviceId: String { DeviceHeartbeat.deviceID() }
    static var appVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.39" }

    private static func error(from data: Data, status: Int) -> Error {
        if let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let error = root["error"] as? [String: Any] {
            let message = error["message"] as? String ?? ""
            if status == 409, (error["code"] as? String) == "THREAD_CLOSED" {
                return FBError.threadClosed(message.isEmpty ? "该反馈会话已结束" : message)
            }
            if status == 403, (error["code"] as? String) == "USER_CLOSE_DISABLED" {
                return FBError.userCloseDisabled(message.isEmpty ? "当前暂不支持用户自行结束反馈会话" : message)
            }
            if !message.isEmpty { return FBError.server(message) }
        }
        return URLError(.badServerResponse)
    }

    static func json(_ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> [String: Any] {
        // UI 测试/演示模式：反馈接口一律不走生产（配合 ServiceEndpoint 本机不可达兜底）。
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw FBError.server("UI 测试/演示模式已禁用网络请求") }
        guard let url = URL(string: base + path) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 20
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(http.statusCode) else { throw error(from: data, status: http.statusCode) }
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    private static func parseTypes(_ root: [String: Any]) -> [FBType] {
        (root["items"] as? [[String: Any]] ?? []).compactMap { item in
            guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
            return FBType(id: id, name: item["name"] as? String ?? appText("其他"))
        }
    }

    private static func parseThreads(_ root: [String: Any]) -> [FBThread] {
        (root["items"] as? [[String: Any]] ?? []).compactMap(parseThread(from:))
    }

    private static func parseThreadDetail(_ root: [String: Any]) throws -> (FBThread, [FBMessage]) {
        guard let raw = root["thread"] as? [String: Any], let thread = parseThread(from: raw) else { throw URLError(.cannotParseResponse) }
        let messages = (root["messages"] as? [[String: Any]] ?? []).compactMap(message(from:))
        return (thread, messages)
    }

    static func types() async throws -> [FBType] {
        let root = try await json("/api/feedback/types")
        FeedbackCache.saveTypes(root)
        return parseTypes(root)
    }

    static func threads() async throws -> [FBThread] {
        let root = try await json("/api/feedback/threads?deviceId=" + q(deviceId))
        let fresh = parseThreads(root)
        FeedbackCache.saveThreads(root)
        return fresh
    }

    enum ThreadExistence {
        case exists
        case deleted
        case unknown
    }

    /// 单会话详情确认会话是否存在：200 → exists；400 VALIDATION_ERROR +「反馈会话不存在」→ deleted；
    /// 网络失败/超时/5xx/其它错误 → unknown（保留缓存，等待下次确认）。
    static func verifyThreadExistence(id: Int) async -> ThreadExistence {
        guard !RuntimeEnvironment.productionNetworkDisabled else { return .unknown }
        guard let url = URL(string: base + "/api/feedback/threads/\(id)?deviceId=" + q(deviceId)) else { return .unknown }
        var request = URLRequest(url: url)
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else { return .unknown }
            if (200..<300).contains(http.statusCode) { return .exists }
            if let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let error = root["error"] as? [String: Any],
               FeedbackThreadExistencePolicy.confirmsDeleted(
                   statusCode: http.statusCode,
                   errorCode: error["code"] as? String,
                   message: error["message"] as? String
               ) {
                return .deleted
            }
            return .unknown
        } catch {
            return .unknown
        }
    }

    /// 列表缺失的候选（本地缓存有/界面已知但 fresh 列表没有）逐个查详情确认：
    /// 仅确认已删除（400 VALIDATION_ERROR）才 removeThread 删文本+附件；200（超 100 条）/unknown 保留。
    /// 返回本次确认删除的 threadId 集合，供调用方清理内存附件缓存/界面状态。
    static func pruneMissingThreads(knownIDs: Set<Int>, freshIDs: Set<Int>) async -> Set<Int> {
        let candidates = knownIDs.union(FeedbackCache.cachedThreadIDs()).subtracting(freshIDs)
        var confirmedDeleted = Set<Int>()
        for id in candidates.sorted() {
            if await verifyThreadExistence(id: id) == .deleted {
                FeedbackCache.removeThread(id: id)
                confirmedDeleted.insert(id)
            }
        }
        return confirmedDeleted
    }

    static func threadDetail(_ id: Int) async throws -> (FBThread, [FBMessage]) {
        let root = try await json("/api/feedback/threads/\(id)?deviceId=" + q(deviceId))
        FeedbackCache.saveThreadDetail(id: id, root: root)
        return try parseThreadDetail(root)
    }

    /// 用户端结束自己的反馈会话：POST /api/feedback/threads/:id/close {"deviceId"}；成功返回最新 threadItem。
    static func closeThread(id: Int) async throws -> FBThread? {
        let root = try await json("/api/feedback/threads/\(id)/close", method: "POST", body: ["deviceId": deviceId])
        if let raw = root["thread"] as? [String: Any], let thread = parseThread(from: raw) { return thread }
        return nil
    }

    // MARK: - 本地磁盘缓存读取（先展示缓存，再后台静默刷新）

    static func cachedTypes() -> [FBType]? {
        guard let root = FeedbackCache.loadTypes() else { return nil }
        let items = parseTypes(root)
        return items.isEmpty ? nil : items
    }

    static func cachedThreads() -> [FBThread]? {
        guard let root = FeedbackCache.loadThreads() else { return nil }
        return parseThreads(root)
    }

    static func cachedThreadDetail(_ id: Int) -> (FBThread, [FBMessage])? {
        guard let root = FeedbackCache.loadThreadDetail(id: id) else { return nil }
        return try? parseThreadDetail(root)
    }

    static func ticket() async throws -> String {
        let root = try await json("/api/feedback/ws-ticket", method: "POST", body: ["deviceId": deviceId])
        return root["ticket"] as? String ?? ""
    }

    private static func diagnosticFields() -> [(String, String)] {
        [
            ("deviceId", deviceId),
            ("platform", "ios"),
            ("appVersion", appVersion),
            ("deviceModel", DeviceHeartbeat.modelIdentifier()),
            ("nodeName", UserDefaults.standard.string(forKey: "vpn.lastNodeName") ?? ""),
            ("lastError", AppGroup.defaults.string(forKey: "vpn.lastError") ?? "")
        ]
    }

    /// 新建会话（纯 JSON）。附件不再随 multipart 上传：先直传 OSS 拿到 attachmentKey，再在这里引用。
    static func create(categoryId: Int, description: String, contact: String, attachmentKey: String?) async throws -> Int {
        var body: [String: Any] = [:]
        for (key, value) in diagnosticFields() { body[key] = value }
        body["categoryId"] = categoryId
        body["description"] = description
        body["contact"] = contact
        if let attachmentKey, !attachmentKey.isEmpty { body["attachmentKey"] = attachmentKey }
        let root = try await json("/api/feedback/threads", method: "POST", body: body)
        guard let thread = root["thread"] as? [String: Any], let id = (thread["id"] as? NSNumber)?.intValue else { throw URLError(.cannotParseResponse) }
        return id
    }

    /// 发送明文会话消息（纯 JSON）。附件由客户端直传 OSS 后只提交 attachmentKey。
    static func send(threadId: Int, body: String, attachmentKey: String?) async throws {
        var payload: [String: Any] = ["deviceId": deviceId, "body": body]
        if let attachmentKey, !attachmentKey.isEmpty { payload["attachmentKey"] = attachmentKey }
        _ = try await json("/api/feedback/threads/\(threadId)/messages", method: "POST", body: payload)
    }

    /// 申请 OSS 直传预签名：POST /api/feedback/attachments/presign。
    /// purpose: "thread"（新建反馈首条消息，仅 image）/ "message"（已有明文会话的 image/video/file）。
    static func presign(purpose: String, threadId: Int?, kind: String, filename: String, mime: String, size: Int) async throws -> FBPresign {
        var body: [String: Any] = ["deviceId": deviceId, "purpose": purpose, "kind": kind, "filename": filename, "mime": mime, "size": size]
        if let threadId { body["threadId"] = threadId }
        let root = try await json("/api/feedback/attachments/presign", method: "POST", body: body)
        guard let objectKey = root["objectKey"] as? String, !objectKey.isEmpty,
              let uploadUrl = root["uploadUrl"] as? String, !uploadUrl.isEmpty, URL(string: uploadUrl) != nil,
              let method = root["method"] as? String, !method.isEmpty else {
            throw FBError.uploadFailed("上传服务返回的数据异常，请重试")
        }
        var headers: [String: String] = [:]
        if let raw = root["headers"] as? [String: Any] {
            for (name, value) in raw { if let text = value as? String { headers[name] = text } }
        }
        return FBPresign(objectKey: objectKey, uploadUrl: uploadUrl, method: method, headers: headers, expiresAt: root["expiresAt"] as? String ?? "")
    }

    /// 按预签名里的 method + headers 把原始字节直接 PUT 到 OSS；不附加任何 Authorization（客户端不持有 AK/SK）。
    static func putToOSS(_ ticket: FBPresign, data: Data) async throws {
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw FBError.uploadFailed("UI 测试/演示模式已禁用网络请求") }
        guard let url = URL(string: ticket.uploadUrl) else { throw FBError.uploadFailed("上传地址无效，请重试") }
        var request = URLRequest(url: url)
        request.httpMethod = ticket.method
        request.timeoutInterval = 180
        var hasContentType = false
        for (name, value) in ticket.headers {
            request.setValue(value, forHTTPHeaderField: name)
            if name.lowercased() == "content-type" { hasContentType = true }
        }
        if !hasContentType { request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type") }
        let uploadResult: (Data, URLResponse)
        do {
            uploadResult = try await URLSession.shared.upload(for: request, from: data)
        } catch {
            throw FBError.uploadFailed("附件上传中断，请检查网络后重试")
        }
        let response = uploadResult.1
        guard let http = response as? HTTPURLResponse else { throw FBError.uploadFailed("上传服务无响应，请重试") }
        guard (200..<300).contains(http.statusCode) else { throw FBError.uploadFailed(appTextFormat("上传失败（OSS %lld），请重试", http.statusCode)) }
    }

    /// 一步完成「申请预签名 → 直传 OSS」，返回可提交的 attachmentKey（即 objectKey）。
    static func uploadAttachment(purpose: String, threadId: Int?, kind: String, filename: String, mime: String, data: Data) async throws -> String {
        let ticket = try await presign(purpose: purpose, threadId: threadId, kind: kind, filename: filename, mime: mime, size: data.count)
        try await putToOSS(ticket, data: data)
        return ticket.objectKey
    }

    static func markRead(_ id: Int) async {
        _ = try? await json("/api/feedback/threads/\(id)/read", method: "POST", body: ["deviceId": deviceId])
    }

    /// 拉取启用中的管理员加密公钥。网络/服务端失败时抛出带明确原因的 `adminKeyUnavailable`，由调用方展示。
    static func adminE2EEKeys() async throws -> [(id: Int, publicKey: String)] {
        let root: [String: Any]
        do {
            root = try await json("/api/feedback/e2ee/keys")
        } catch {
            throw FBError.adminKeyUnavailable(fbReadableError(error))
        }
        let items = root["items"] as? [[String: Any]] ?? []
        return items.compactMap { item in
            guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
            return (id, item["publicKey"] as? String ?? "")
        }
    }

    /// 用每一把启用中的管理员公钥（RSA-OAEP-256）分别封装同一把 AES-256 会话密钥。
    /// 任何一把公钥解析/加密失败都直接抛出原因，不会悄悄少交信封（服务端也会拒绝）或回退明文。
    private static func wrapSessionKey(_ aes: SymmetricKey) async throws -> [[String: Any]] {
        let admins = try await adminE2EEKeys()
        guard !admins.isEmpty else { throw FBError.noAdminKey }
        let rawKey = aes.withUnsafeBytes { Data($0) }
        var envelopes: [[String: Any]] = []
        for (id, pub) in admins {
            guard let publicKey = RSA.publicKey(fromJWK: pub) else { throw FBError.adminKeyInvalid }
            var error: Unmanaged<CFError>?
            guard let cipher = SecKeyCreateEncryptedData(publicKey, .rsaEncryptionOAEPSHA256, rawKey as CFData, &error) as Data? else { throw FBError.cryptoFailed }
            envelopes.append([
                "adminKeyId": id,
                "ephemeralKey": "rsa-oaep-256",
                "nonce": Data((0..<12).map { _ in UInt8.random(in: 0...255) }).base64EncodedString(),
                "ciphertext": cipher.base64EncodedString()
            ])
        }
        guard envelopes.count == admins.count, !envelopes.isEmpty else { throw FBError.cryptoFailed }
        return envelopes
    }

    static func createE2EE(categoryId: Int, description: String, contact: String, aes: SymmetricKey) async throws -> Int {
        let envelopes = try await wrapSessionKey(aes)
        let box: AES.GCM.SealedBox
        do { box = try AES.GCM.seal(Data(description.utf8), using: aes) } catch { throw FBError.cryptoFailed }
        var payload: [String: Any] = [:]
        for (key, value) in diagnosticFields() { payload[key] = value }
        payload["categoryId"] = categoryId
        payload["contact"] = contact
        payload["envelopes"] = envelopes
        payload["ciphertext"] = (box.ciphertext + box.tag).base64EncodedString()
        payload["nonce"] = Data(box.nonce).base64EncodedString()
        let root = try await json("/api/feedback/threads/e2ee", method: "POST", body: payload)
        guard let thread = root["thread"] as? [String: Any], let id = (thread["id"] as? NSNumber)?.intValue else { throw FBError.server("服务器未返回加密会话信息，请重试") }
        return id
    }

    static func enableE2EE(threadId: Int, aes: SymmetricKey, deviceId: String) async throws {
        let envelopes = try await wrapSessionKey(aes)
        _ = try await json("/api/feedback/threads/\(threadId)/e2ee", method: "POST", body: ["deviceId": deviceId, "envelopes": envelopes])
    }

    /// E2EE 消息：纯文本 {ciphertext, nonce}；纯附件 {attachmentKey, attachmentNonce, attachmentType}；文本+附件两者都给。
    /// 绝不发送明文 body / attachmentName；文本 nonce 与附件 nonce 由调用方各自独立随机生成。
    static func sendEncrypted(threadId: Int, deviceId: String, ciphertext: String?, nonce: String?, attachmentKey: String?, attachmentNonce: String?, attachmentType: String?) async throws {
        var payload: [String: Any] = ["deviceId": deviceId]
        if let ciphertext, let nonce, !ciphertext.isEmpty, !nonce.isEmpty {
            payload["ciphertext"] = ciphertext
            payload["nonce"] = nonce
        }
        if let attachmentKey, let attachmentNonce, let attachmentType, !attachmentKey.isEmpty, !attachmentNonce.isEmpty, !attachmentType.isEmpty {
            payload["attachmentKey"] = attachmentKey
            payload["attachmentNonce"] = attachmentNonce
            payload["attachmentType"] = attachmentType
        }
        _ = try await json("/api/feedback/threads/\(threadId)/messages", method: "POST", body: payload)
    }

    private static func q(_ value: String) -> String { value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "" }
    private static func parseThread(from item: [String: Any]) -> FBThread? {
        guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
        return FBThread(id: id, categoryName: item["categoryName"] as? String ?? appText("其他"), deviceModel: item["deviceModel"] as? String ?? "iPhone",
                        appVersion: item["appVersion"] as? String ?? "", platform: item["platform"] as? String ?? "ios", nodeName: item["nodeName"] as? String ?? "",
                        filePermissionImage: item["filePermissionImage"] as? Bool ?? false, filePermissionFile: item["filePermissionFile"] as? Bool ?? false,
                        filePermissionVideo: item["filePermissionVideo"] as? Bool ?? false, fileMaxMB: (item["fileMaxMB"] as? NSNumber)?.intValue ?? 5,
                        videoMaxMB: (item["videoMaxMB"] as? NSNumber)?.intValue ?? 30, lastError: item["lastError"] as? String ?? "",
                        encryptionMode: item["encryptionMode"] as? String ?? "server", createdAt: item["createdAt"] as? String ?? "",
                        updatedAt: item["updatedAt"] as? String ?? "", lastMessage: item["lastMessage"] as? String ?? "",
                        lastMessageSender: item["lastMessageSender"] as? String ?? "", lastMessageAt: item["lastMessageAt"] as? String ?? "",
                        lastMessageType: item["lastMessageType"] as? String ?? "", unreadUser: (item["unreadUser"] as? NSNumber)?.intValue ?? 0,
                        status: item["status"] as? String ?? "")
    }
    private static func message(from item: [String: Any]) -> FBMessage? {
        guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
        return FBMessage(id: id, sender: item["sender"] as? String ?? "user", body: item["body"] as? String ?? "",
                         attachmentUrl: item["attachmentUrl"] as? String ?? "", attachmentName: item["attachmentName"] as? String ?? "",
                         attachmentType: item["attachmentType"] as? String ?? "", createdAt: item["createdAt"] as? String ?? "",
                         userReadAt: item["userReadAt"] as? String, ciphertext: item["ciphertext"] as? String ?? "", nonce: item["nonce"] as? String ?? "",
                         attachmentNonce: item["attachmentNonce"] as? String ?? "", attachmentEncrypted: item["attachmentEncrypted"] as? Bool ?? false)
    }

}

@MainActor
struct FeedbackView: View {
    var initialThreadId: Int = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @State private var types: [FBType] = []
    @State private var threads: [FBThread] = []
    @State private var activeThread: FBThread?
    @State private var messages: [FBMessage] = []
    @State private var showNew = false
    @State private var didLoad = false
    @State private var draft = ""
    @State private var reply = ""
    @State private var categoryId = 0
    @State private var contact = ""
    @State private var errorMessage: String?
    @State private var sending = false
    @State private var attachments: [Data] = []
    @State private var attachmentName = ""
    @State private var attachmentMime = ""
    @State private var photoItem: PhotosPickerItem?
    @State private var videoItem: PhotosPickerItem?
    @State private var showFileImporter = false
    @State private var showDiagnostics = false
    @State private var showThreadList = false
    @State private var isDemoMode = false
    @State private var socket: URLSessionWebSocketTask?
    @State private var socketGeneration = UUID()
    @State private var socketConnected = false
    @State private var socketConnecting = false
    @State private var e2eeChecked = false
    @State private var e2eeKeyCount = 0
    @State private var e2eeStatusError: String?
    @State private var showPlaintextConfirm = false
    @State private var pendingPlainReason = ""
    @State private var demoPlainReason: String?
    @State private var threadsLoading = false
    @State private var threadListError: String?
    @State private var toolHint: String?
    @State private var slowLoading = false
    @State private var imageRetryTokens: [Int: Int] = [:]
    @State private var uploadingAttachment = false
    @State private var attachmentStates: [Int: FBAttachmentState] = [:]
    @State private var attachmentRetryTokens: [Int: Int] = [:]
    @State private var mediaPreview: FBMediaPreviewItem?
    @State private var showCloseConfirm = false
    @State private var closingThread = false
    @AppStorage("vpn.feedbackUserCloseEnabled", store: AppGroup.defaults) private var userCloseEnabled = true
    @FocusState private var replyFocused: Bool

    // 与 design/feedback-ui.html、design/feedback-chat-ui.html 对齐的色板
    private let bg = Color(red: 0.0196, green: 0.0314, blue: 0.0275)        // #050807
    private let card = Color(red: 0.051, green: 0.0784, blue: 0.0706)       // #0D1412
    private let dividerColor = Color(red: 0.69, green: 0.878, blue: 0.816)
    private let accent = Color(red: 0.231, green: 0.89, blue: 0.643)        // #3BE3A4
    private let accentLight = Color(red: 0.463, green: 0.957, blue: 0.765)  // #76F4C3
    private let textPrimary = Color(red: 0.933, green: 0.969, blue: 0.953)  // #EEF7F3
    private let muted = Color(red: 0.561, green: 0.639, blue: 0.608)        // #8FA39B
    private let dim = Color(red: 0.38, green: 0.463, blue: 0.427)           // #61766D
    private let userInk = Color(red: 0.016, green: 0.125, blue: 0.09)       // #042017
    private let danger = Color(red: 1, green: 0.545, blue: 0.545)
    private var line: Color { dividerColor.opacity(0.11) }
    private var lineBright: Color { dividerColor.opacity(0.13) }
    private var FBServiceBase: String { ServiceEndpoint.backendBase }

    var body: some View {
        ZStack {
            screenBackground
            VStack(spacing: 0) {
                topBar
                content
            }
        }
        .preferredColorScheme(.dark)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
        .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("完成") { replyFocused = false }.foregroundStyle(accent) } }
        .task { await initialLoad() }
        .onDisappear { replyFocused = false; stopSocket() }
        .fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.item]) { result in handleFileImport(result) }
        .sheet(isPresented: $showDiagnostics) {
            diagnosticsSheet
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showThreadList) {
            threadListSheet
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
        .alert("本次不使用端到端加密", isPresented: $showPlaintextConfirm) {
            Button("取消", role: .cancel) {}
            Button("继续提交") { performSubmit(useE2EE: false, plainReason: pendingPlainReason) }
        } message: {
            Text("\(pendingPlainReason)。继续提交后，消息会以服务器加密存储，管理员可读。")
        }
        .alert("结束本次会话？", isPresented: $showCloseConfirm) {
            Button("取消", role: .cancel) {}
            Button("结束会话", role: .destructive) {
                guard let thread = activeThread else { return }
                Task { await endThread(thread) }
            }
        } message: {
            Text("结束后将无法继续发送消息或附件；如遇新问题可随时新建反馈。")
        }
        .fullScreenCover(item: $mediaPreview) { item in
            FBMediaPreview(item: item)
        }
    }

    // MARK: - 骨架

    private var screenBackground: some View {
        ZStack {
            LinearGradient(colors: [Color(red: 0.027, green: 0.063, blue: 0.051), bg], startPoint: .top, endPoint: .bottom)
            RadialGradient(colors: [accent.opacity(0.15), accent.opacity(0)], center: .topTrailing, startRadius: 8, endRadius: 480)
        }
        .ignoresSafeArea()
    }

    private var isChatVisible: Bool { didLoad && !showNew && activeThread != nil }

    @ViewBuilder private var content: some View {
        if !didLoad {
            loadingView
        } else if showNew {
            newForm
        } else if let thread = activeThread {
            chat(thread)
        } else {
            startView
        }
    }

    private var backButton: some View {
        Button { replyFocused = false; dismiss() } label: {
            Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color(red: 0.84, green: 0.90, blue: 0.875)).frame(width: 36, height: 36).background(Color.white.opacity(0.055)).clipShape(Circle()).overlay(Circle().stroke(Color.white.opacity(0.075), lineWidth: 1))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("返回")
    }

    private var topBar: some View {
        Group {
            if isChatVisible, activeThread != nil {
                chatHeader
            } else {
                ZStack {
                    Text("问题反馈").font(.system(size: 17, weight: .bold)).foregroundStyle(textPrimary)
                    HStack {
                        backButton
                        Spacer()
                        if didLoad && showNew {
                            Button("诊断报告") { replyFocused = false; showDiagnostics = true }
                                .font(.system(size: 12, weight: .semibold)).foregroundStyle(accent).frame(minWidth: 44, minHeight: 44).buttonStyle(.plain)
                        } else {
                            Color.clear.frame(width: 56, height: 1)
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.top, 2).padding(.bottom, 8)
            }
        }
    }

    /// 会话页顶栏：返回 + 标题（E2EE 会话常驻绿色锁徽章）+ 实时连接副标题 + 类型胶囊 + 会话列表 / 新建反馈。
    private var chatHeader: some View {
        // closed：会话已结束（只读）。页眉副标题只表达「已结束」，不再显示在线/重连文案。
        let status = activeThread?.status == "closed"
            ? (text: appText("已结束 · 仅可查看历史消息"), tint: Color(red: 0.486, green: 0.573, blue: 0.533))
            : socketSubtitle
        let encrypted = activeThread?.encryptionMode == "e2ee"
        return HStack(spacing: 7) {
            backButton
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 5) {
                    // 标题与副标题必须单行：E2EE 会话头多一枚锁徽章时，优先保证标题区拿到理想宽度（实拍曾出现「问题/反馈」折行）。
                    Text("问题反馈").font(.system(size: 15, weight: .bold)).foregroundStyle(textPrimary).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                    if encrypted { e2eeHeaderChip }
                }
                HStack(spacing: 5) {
                    Circle().fill(status.tint).frame(width: 6, height: 6).shadow(color: status.tint.opacity(0.8), radius: 4)
                    Text(status.text).font(.system(size: 10, weight: .medium)).foregroundStyle(Color(red: 0.486, green: 0.639, blue: 0.561)).lineLimit(1)
                }
            }
            .layoutPriority(1)
            Spacer(minLength: 4)
            if let thread = activeThread {
                Text(LocalizedStringKey(thread.categoryName)).font(.system(size: 10, weight: .semibold)).foregroundStyle(Color(red: 0.725, green: 0.914, blue: 0.835)).lineLimit(1).truncationMode(.tail).padding(.horizontal, 9).padding(.vertical, 5).background(accent.opacity(0.08)).clipShape(Capsule()).overlay(Capsule().stroke(accent.opacity(0.18), lineWidth: 1)).frame(maxWidth: 96)
            }
            headerCircleButton("list.bullet", label: "会话列表") { replyFocused = false; showThreadList = true; refreshThreads() }
            headerCircleButton("square.and.pencil", label: "新建反馈") { startNewFeedback() }
        }
        .padding(.horizontal, 14).padding(.top, 2).padding(.bottom, 8)
        .background(Color(red: 0.024, green: 0.047, blue: 0.039).opacity(0.55))
        .overlay(alignment: .bottom) { Rectangle().fill(dividerColor.opacity(0.07)).frame(height: 1) }
    }

    private var socketSubtitle: (text: String, tint: Color) {
        if socketConnected { return (appText("管理员在线 · 实时会话"), accent) }
        if socketConnecting { return (appText("正在连接…"), Color(red: 0.878, green: 0.745, blue: 0.525)) }
        return (appText("连接已断开，正在重连…"), Color(red: 1, green: 0.545, blue: 0.545))
    }

    private var e2eeHeaderChip: some View {
        HStack(spacing: 3) {
            Image(systemName: "lock.fill").font(.system(size: 7, weight: .bold))
            Text("端到端加密").font(.system(size: 9, weight: .semibold))
        }
        .foregroundStyle(Color(red: 0.494, green: 0.949, blue: 0.769))
        .padding(.horizontal, 6).padding(.vertical, 2.5)
        .background(accent.opacity(0.10))
        .clipShape(Capsule())
        .overlay(Capsule().stroke(accent.opacity(0.22), lineWidth: 1))
        .fixedSize()
    }

    private func headerCircleButton(_ systemName: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName).font(.system(size: 12, weight: .semibold)).foregroundStyle(accent)
                .frame(width: 30, height: 30)
                .background(Color.white.opacity(0.055)).clipShape(Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.075), lineWidth: 1))
                .frame(width: 38, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var loadingView: some View {
        VStack(spacing: 12) {
            ProgressView().tint(accent)
            Text("正在加载反馈…").font(.system(size: 12)).foregroundStyle(muted)
            if slowLoading {
                Text("加载较慢，请检查网络").font(.system(size: 11)).foregroundStyle(dim).padding(.top, 6)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            try? await Task.sleep(nanoseconds: 10_000_000_000)
            if !didLoad { slowLoading = true }
        }
    }

    private var startView: some View {
        VStack(spacing: 14) {
            Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 36)).foregroundStyle(accent)
            Text("遇到问题了吗？").font(.system(size: 18, weight: .bold)).foregroundStyle(textPrimary)
            Text("选一个问题类型，简单描述一下。我们会带上必要的连接诊断信息，帮你尽快排查。").font(.system(size: 12)).foregroundStyle(muted).multilineTextAlignment(.center).lineSpacing(3).padding(.horizontal, 34)
            if let errorMessage {
                Text(errorMessage).font(.system(size: 12)).foregroundStyle(danger).multilineTextAlignment(.center).padding(.horizontal, 24)
            }
            Button { startNewFeedback() } label: {
                Text("新建问题反馈").font(.system(size: 14, weight: .bold)).foregroundStyle(userInk).padding(.horizontal, 22).frame(height: 44).background(LinearGradient(colors: [accentLight, accent], startPoint: .topLeading, endPoint: .bottomTrailing)).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .buttonStyle(.plain)
            Button("重新加载") { Task { didLoad = false; await initialLoad() } }.font(.system(size: 12, weight: .semibold)).foregroundStyle(accent).buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 12)).foregroundStyle(danger)
            Text(message).font(.system(size: 12)).foregroundStyle(Color(red: 1, green: 0.71, blue: 0.71)).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Color(red: 1, green: 0.35, blue: 0.35).opacity(0.08))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color(red: 1, green: 0.45, blue: 0.45).opacity(0.18), lineWidth: 1))
    }

    // MARK: - 新建反馈表单

    private var canSubmit: Bool {
        !sending && categoryId > 0 && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var newForm: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    VStack(alignment: .leading, spacing: 6) {
                        (Text("遇到什么").foregroundColor(textPrimary) + Text("问题").foregroundColor(accent) + Text("了吗？").foregroundColor(textPrimary))
                            .font(.system(size: 27, weight: .heavy))
                        Text("选一个问题类型，简单描述一下。我们会带上必要的连接诊断信息，帮你尽快排查。").font(.system(size: 12)).foregroundStyle(muted).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 4).padding(.horizontal, 2)

                    if let errorMessage { errorBanner(errorMessage) }

                    typeCard
                    descriptionCard
                    contactCard
                    attachmentCard
                    diagnosticsHint
                    privacyNote
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 14)
            }
            .scrollDismissesKeyboard(.interactively)
            // 固定底栏：按钮常驻，不会随内容滚走。
            VStack(spacing: 9) {
                submitButton
                Text("提交后我们会尽快查看 · MyVPN 支持").font(.system(size: 9)).foregroundStyle(Color(red: 0.306, green: 0.427, blue: 0.384)).frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 22).padding(.top, 12).padding(.bottom, 6)
            .background(LinearGradient(colors: [bg.opacity(0), bg.opacity(0.96), bg], startPoint: .top, endPoint: .bottom).ignoresSafeArea(edges: .bottom))
        }
    }

    private var typeCard: some View {
        glassCard(padding: 13) {
            VStack(alignment: .leading, spacing: 10) {
                sectionTitle("问题类型", hint: "必选")
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    ForEach(types) { type in
                        let selected = categoryId == type.id
                        Button { categoryId = type.id } label: {
                            HStack(spacing: 5) {
                                Image(systemName: iconName(for: type.name)).font(.system(size: 11, weight: .semibold))
                                Text(LocalizedStringKey(type.name)).font(.system(size: 11.5, weight: selected ? .bold : .medium)).lineLimit(1).minimumScaleFactor(0.8)
                            }
                            .foregroundStyle(selected ? userInk : Color(red: 0.663, green: 0.737, blue: 0.702))
                            .frame(maxWidth: .infinity).frame(height: 36)
                            .background {
                                if selected {
                                    LinearGradient(colors: [Color(red: 0.322, green: 0.914, blue: 0.69), Color(red: 0.184, green: 0.839, blue: 0.584)], startPoint: .topLeading, endPoint: .bottomTrailing)
                                        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                                        .shadow(color: accent.opacity(0.20), radius: 9, x: 0, y: 5)
                                } else {
                                    RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Color.white.opacity(0.028))
                                }
                            }
                            .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).stroke(selected ? Color.clear : line, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
                if types.isEmpty {
                    Text("暂时没有可用的问题类型，请稍后重试").font(.system(size: 11)).foregroundStyle(muted)
                }
            }
        }
    }

    private func iconName(for name: String) -> String {
        if name.contains("连接") || name.contains("网络") { return "wifi.exclamationmark" }
        if name.contains("慢") || name.contains("速度") { return "speedometer" }
        if name.contains("节点") { return "clock" }
        if name.contains("通知") { return "bell" }
        if name.contains("其他") { return "ellipsis.circle" }
        return "bubble.left"
    }

    private var descriptionCard: some View {
        // 基线：描述输入是内嵌深框（非玻璃卡），r14、rgba(4,10,8,.52)、描边 rgba(176,224,208,.095)。
        VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .topLeading) {
                if draft.isEmpty {
                    Text("请描述一下具体现象，例如：什么时候开始、操作了什么、有没有错误提示……").font(.system(size: 12.5)).foregroundStyle(Color(red: 0.494, green: 0.576, blue: 0.537)).lineSpacing(4).padding(.top, 8).padding(.leading, 5).padding(.trailing, 4).allowsHitTesting(false)
                }
                TextEditor(text: $draft).font(.system(size: 13)).foregroundStyle(textPrimary).tint(accent).scrollContentBackground(.hidden).background(Color.clear).frame(minHeight: 74)
                    .onChange(of: draft) { value in
                        if value.count > 500 { draft = String(value.prefix(500)) }
                    }
                    .disabled(sending)
            }
            HStack {
                Text("已输入 \(draft.count) 字").foregroundStyle(draft.count >= 500 ? danger : Color(red: 0.369, green: 0.455, blue: 0.416))
                Spacer()
                Text("最多 500 字").foregroundStyle(dim)
            }
            .font(.system(size: 10)).padding(.top, 5)
        }
        .padding(.horizontal, 14).padding(.top, 13).padding(.bottom, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.016, green: 0.039, blue: 0.031).opacity(0.52))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(dividerColor.opacity(0.095), lineWidth: 1))
        .opacity(sending ? 0.6 : 1)
    }

    private var contactCard: some View {
        // 基线：联系方式是 39 高的内嵌深框行（非玻璃卡），r12、rgba(4,10,8,.48)、描边 rgba(176,224,208,.085)。
        HStack(spacing: 9) {
            Image(systemName: "envelope").font(.system(size: 13, weight: .medium)).foregroundStyle(Color(red: 0.451, green: 0.565, blue: 0.529))
            TextField("", text: $contact, prompt: Text("联系方式").foregroundColor(Color(red: 0.455, green: 0.557, blue: 0.51))).font(.system(size: 12.5)).foregroundStyle(textPrimary).tint(accent).textInputAutocapitalization(.never).autocorrectionDisabled()
                .disabled(sending)
                .onChange(of: contact) { value in
                    if value.count > 120 { contact = String(value.prefix(120)) }
                }
            Text("选填 · 邮箱 / 微信").font(.system(size: 10)).foregroundStyle(Color(red: 0.322, green: 0.408, blue: 0.369)).fixedSize()
        }
        .padding(.horizontal, 12)
        .frame(height: 39)
        .background(Color(red: 0.016, green: 0.039, blue: 0.031).opacity(0.48))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(dividerColor.opacity(0.085), lineWidth: 1))
    }

    private var attachmentCard: some View {
        glassCard(padding: 13) {
            VStack(alignment: .leading, spacing: 10) {
                sectionTitle("图片附件", hint: "单张，可选")
                HStack(spacing: 11) {
                    if !attachments.isEmpty { attachmentPreview }
                    PhotosPicker(selection: $photoItem, matching: .images) { uploadSlot }
                        .buttonStyle(.plain)
                        .onChange(of: photoItem) { item in loadPhoto(item) }
                }
            }
        }
    }

    private var attachmentPreview: some View {
        ZStack(alignment: .topTrailing) {
            attachmentThumb
                .frame(width: 112, height: 108)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(accent.opacity(0.20), lineWidth: 1))
                .overlay(alignment: .bottomLeading) {
                    Text("截图预览").font(.system(size: 9)).foregroundStyle(Color(red: 0.75, green: 0.91, blue: 0.847)).padding(.horizontal, 6).padding(.vertical, 3).background(Color.black.opacity(0.45)).clipShape(RoundedRectangle(cornerRadius: 5)).padding(7)
                }
            if !attachments.isEmpty {
                Button { clearAttachments() } label: {
                    Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Color(red: 0.85, green: 0.90, blue: 0.875)).frame(width: 22, height: 22).background(Color.black.opacity(0.55)).clipShape(Circle()).overlay(Circle().stroke(Color.white.opacity(0.14), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .padding(7)
                .accessibilityLabel("移除图片")
            }
        }
        .frame(width: 112, height: 108)
    }

    @ViewBuilder private var attachmentThumb: some View {
        if let data = attachments.first, let image = UIImage(data: data) {
            Image(uiImage: image).resizable().scaledToFill().frame(width: 112, height: 108).clipped()
        } else {
            placeholderThumb
        }
    }

    private var placeholderThumb: some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(colors: [Color(red: 0.071, green: 0.18, blue: 0.133), Color(red: 0.039, green: 0.082, blue: 0.071)], startPoint: .topLeading, endPoint: .bottomTrailing)
            VStack(alignment: .leading, spacing: 9) {
                Capsule().fill(accent.opacity(0.75)).frame(width: 28, height: 6)
                RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Color.white.opacity(0.10), lineWidth: 1).frame(height: 42).overlay(alignment: .topLeading) {
                    VStack(spacing: 7) {
                        ForEach(0..<3, id: \.self) { _ in Rectangle().fill(Color.white.opacity(0.055)).frame(height: 1) }
                    }
                    .padding(.horizontal, 8).padding(.top, 8)
                }
                .padding(.trailing, 12)
            }
            .padding(.leading, 11).padding(.top, 12)
        }
    }

    private var uploadSlot: some View {
        VStack(spacing: 5) {
            Image(systemName: "plus").font(.system(size: 13, weight: .bold)).foregroundStyle(accent).frame(width: 26, height: 26).background(accent.opacity(0.12)).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            Text(appText(attachments.isEmpty ? "添加图片" : "更换图片")).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Color(red: 0.78, green: 0.906, blue: 0.855))
            Text("JPG / PNG / WebP\n不超过 3MB").font(.system(size: 9)).foregroundStyle(Color(red: 0.435, green: 0.549, blue: 0.494)).multilineTextAlignment(.center).lineSpacing(2)
        }
        .frame(maxWidth: .infinity).frame(height: 108)
        .background(accent.opacity(0.035))
        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(accent.opacity(0.29), style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
        .contentShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
    }

    /// 表单里的加密状态完全按实际情况展示：可用 / 未配置密钥 / 取不到密钥 / 图片附件导致的普通加密。
    private var formEncryption: (title: String, detail: String, tint: Color, symbol: String, active: Bool) {
        let amber = Color(red: 0.933, green: 0.745, blue: 0.361)
        if !e2eeChecked {
            return (appText("正在检查加密配置…"), appText("正在确认管理员端到端加密密钥"), muted, "lock", false)
        }
        if let error = e2eeStatusError {
            return (appText("未启用端到端加密"), appTextFormat("%@。此时提交会以服务器加密存储，管理员可读。", error), amber, "lock.open.fill", false)
        }
        if e2eeKeyCount == 0 {
            return (appText("未启用端到端加密"), appText("管理员尚未配置加密密钥；消息只能以服务器加密存储，管理员可读。"), amber, "lock.open.fill", false)
        }
        if !attachments.isEmpty {
            return (appText("本次使用普通加密存储"), appText("图片附件不支持端到端加密；移除图片后，新反馈会自动启用端到端加密。"), amber, "lock.open.fill", false)
        }
        return (appText("端到端加密已启用"), appText("仅管理员可解密，服务器只保存密文。"), accent, "lock.fill", true)
    }

    private var diagnosticsHint: some View {
        let encryption = formEncryption
        return glassCard(padding: 13) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 11) {
                    Image(systemName: "waveform.path.ecg").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color(red: 0.682, green: 0.737, blue: 1)).frame(width: 28, height: 28).background(Color(red: 0.439, green: 0.561, blue: 1).opacity(0.13)).clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    VStack(alignment: .leading, spacing: 3) {
                        Text("附带诊断信息").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(red: 0.882, green: 0.933, blue: 0.941))
                        Text("设备型号、App 版本、当前节点、最近一次连接错误").font(.system(size: 10.5)).foregroundStyle(muted).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                    }
                    .layoutPriority(1)
                    Spacer(minLength: 4)
                    Text("自动附带").font(.system(size: 9, weight: .semibold)).foregroundStyle(accent).padding(.horizontal, 7).padding(.vertical, 4).background(accent.opacity(0.09)).clipShape(Capsule()).overlay(Capsule().stroke(accent.opacity(0.16), lineWidth: 1)).fixedSize()
                }
                Divider().overlay(line)
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: encryption.symbol).font(.system(size: 11, weight: .semibold)).foregroundStyle(encryption.tint).frame(width: 20, height: 20).background(encryption.tint.opacity(0.11)).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text("消息加密").font(.system(size: 11, weight: .semibold)).foregroundStyle(textPrimary)
                            Text(encryption.title).font(.system(size: 9.5, weight: .semibold)).foregroundStyle(encryption.tint).lineLimit(1).minimumScaleFactor(0.8)
                        }
                        Text(encryption.detail).font(.system(size: 10)).foregroundStyle(muted).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private var privacyNote: some View {
        HStack(alignment: .top, spacing: 7) {
            Image(systemName: "lock").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color(red: 0.416, green: 0.663, blue: 0.569)).padding(.top, 2)
            Text("不会上传浏览记录、定位或其他相册图片。图片仅用于本次问题排查。").font(.system(size: 10)).foregroundStyle(dim).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 3)
    }

    private var submitButton: some View {
        let enabled = canSubmit
        return Button { requestSubmit() } label: {
            HStack(spacing: 8) {
                if sending {
                    ProgressView().tint(userInk).scaleEffect(0.75)
                } else {
                    Image(systemName: "paperplane.fill").font(.system(size: 14, weight: .bold))
                }
            Text(appText(sending ? (uploadingAttachment ? "上传中…" : "提交中…") : "提交反馈")).font(.system(size: 15, weight: .bold))
            }
            .foregroundStyle(userInk).frame(maxWidth: .infinity).frame(height: 52)
            .background(LinearGradient(colors: [Color(red: 0.396, green: 0.937, blue: 0.737), Color(red: 0.196, green: 0.851, blue: 0.612), Color(red: 0.141, green: 0.765, blue: 0.553)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .shadow(color: accent.opacity(enabled ? 0.18 : 0), radius: 14, x: 0, y: 8)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.45)
        .padding(.top, 4)
    }

    private func glassCard<Content: View>(padding: CGFloat = 14, @ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(LinearGradient(colors: [Color(red: 0.082, green: 0.125, blue: 0.11).opacity(0.92), Color(red: 0.043, green: 0.071, blue: 0.063).opacity(0.95)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .clipShape(RoundedRectangle(cornerRadius: 19, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 19, style: .continuous).stroke(line, lineWidth: 1))
            .shadow(color: Color.black.opacity(0.18), radius: 14, x: 0, y: 8)
    }

    private func sectionTitle(_ title: String, hint: String) -> some View {
        HStack {
            HStack(spacing: 8) {
                Circle().fill(accent).frame(width: 6, height: 6).shadow(color: accent.opacity(0.75), radius: 4)
                Text(LocalizedStringKey(title)).font(.system(size: 13, weight: .bold)).foregroundStyle(Color(red: 0.898, green: 0.949, blue: 0.925))
            }
            Spacer()
            Text(LocalizedStringKey(hint)).font(.system(size: 10)).foregroundStyle(dim)
        }
    }

    // MARK: - 会话

    private func chat(_ thread: FBThread) -> some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 12) {
                        if thread.encryptionMode == "e2ee" { e2eeBanner }
                        if let first = messages.first, parseDate(first.createdAt) != nil {
                            dayPill(for: first.createdAt)
                        } else if messages.isEmpty, parseDate(thread.createdAt) != nil {
                            dayPill(for: thread.createdAt)
                        }
                        if messages.isEmpty { emptyConversationHint }
                        ForEach(messages) { message in
                            messageRow(message)
                        }
                        chatDiagnostics(thread)
                        if thread.encryptionMode != "e2ee" { permissionNote(thread) }
                        if thread.encryptionMode == "e2ee" {
                            HStack(spacing: 4) {
                                Image(systemName: hasDecryptIssue ? "lock.open" : "lock.fill").font(.system(size: 9, weight: .semibold))
                Text(appText(hasDecryptIssue ? "端到端加密已启用 · 本机无法解密部分消息（密钥缺失或不匹配）" : "本会话消息已端到端加密")).font(.system(size: 9))
                            }
                            .foregroundStyle(hasDecryptIssue ? Color(red: 0.933, green: 0.745, blue: 0.361) : Color(red: 0.42, green: 0.576, blue: 0.522))
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                        }
                        if thread.encryptionMode != "e2ee" { serverEncryptionPill(thread) }
                        if thread.status != "closed" && userCloseEnabled { endThreadButton(thread) }
                        if thread.status == "closed" { closedConversationNotice }
                        Color.clear.frame(height: 1).id("fb-bottom")
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                    .padding(.bottom, 10)
                }
                .scrollDismissesKeyboard(.immediately)
                .onTapGesture { replyFocused = false }
                .onChange(of: messages.count) { _ in scrollToBottom(proxy) }
                .onChange(of: thread.encryptionMode) { _ in scrollToBottom(proxy) }
                .onAppear { scrollToBottom(proxy, animated: false) }
            }
            if let errorMessage {
                errorBanner(errorMessage).padding(.horizontal, 14).padding(.bottom, 6)
            }
            if let hint = toolHint {
                toolHintBar(hint)
            }
            composer(thread)
        }
    }

    private func scrollToBottom(_ proxy: ScrollViewProxy, animated: Bool = true) {
        DispatchQueue.main.async {
            if animated {
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("fb-bottom", anchor: .bottom) }
            } else {
                proxy.scrollTo("fb-bottom", anchor: .bottom)
            }
        }
    }

    private var e2eeBanner: some View {
        HStack(spacing: 5) {
            Image(systemName: "lock.fill").font(.system(size: 9, weight: .bold))
            Text("端到端加密 · 仅你和管理员可读").font(.system(size: 9, weight: .semibold))
        }
        .foregroundStyle(Color(red: 0.494, green: 0.949, blue: 0.769))
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(accent.opacity(0.08)).clipShape(Capsule()).overlay(Capsule().stroke(accent.opacity(0.18), lineWidth: 1))
        .frame(maxWidth: .infinity)
    }

    /// C-04：新建会话尚无消息时的居中提示胶囊（不是错误，也不是加载态）。
    private var emptyConversationHint: some View {
        HStack(spacing: 6) {
            Image(systemName: "bubble.left").font(.system(size: 12, weight: .medium))
            Text("反馈已提交，管理员会尽快回复你").font(.system(size: 10.5, weight: .medium))
        }
        .foregroundStyle(Color(red: 0.431, green: 0.522, blue: 0.478))   // #6E857A
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color.white.opacity(0.04))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.white.opacity(0.06), lineWidth: 1))
        .frame(maxWidth: .infinity)
    }

    /// 用户端「结束会话」：仅在后台 client-config.feedback.userCloseEnabled 为 true 且会话未结束时显示。
    private func endThreadButton(_ thread: FBThread) -> some View {
        Button { replyFocused = false; showCloseConfirm = true } label: {
            HStack(spacing: 5) {
                if closingThread {
                    ProgressView().tint(muted).scaleEffect(0.6).frame(width: 14, height: 14)
                } else {
                    Image(systemName: "xmark.circle").font(.system(size: 11, weight: .semibold))
                }
                Text(appText(closingThread ? "正在结束…" : "结束会话")).font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(Color(red: 1, green: 0.604, blue: 0.604))
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Color.white.opacity(0.035))
            .clipShape(Capsule())
            .overlay(Capsule().stroke(Color.white.opacity(0.08), lineWidth: 1))
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(closingThread)
        .accessibilityLabel("结束会话")
    }

    /// C-17：会话已结束（closed）时在消息流末尾显示的居中只读提示；「新建反馈」入口保持可用。
    private var closedConversationNotice: some View {
        VStack(spacing: 9) {
            HStack(spacing: 6) {
                Image(systemName: "checkmark.circle").font(.system(size: 12, weight: .semibold))
                Text("会话已结束，如有新问题请新建反馈").font(.system(size: 10.5, weight: .medium)).multilineTextAlignment(.center)
            }
            .foregroundStyle(Color(red: 0.561, green: 0.639, blue: 0.608))
            Button { startNewFeedback() } label: {
                HStack(spacing: 4) {
                    Image(systemName: "square.and.pencil").font(.system(size: 10, weight: .semibold))
                    Text("新建反馈").font(.system(size: 11, weight: .semibold))
                }
                .foregroundStyle(accent)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(accent.opacity(0.08))
                .clipShape(Capsule())
                .overlay(Capsule().stroke(accent.opacity(0.18), lineWidth: 1))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("新建反馈，开始新会话")
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .frame(maxWidth: .infinity)
        .background(Color.white.opacity(0.04))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.white.opacity(0.06), lineWidth: 1))
    }

    private func dayPill(for iso: String) -> some View {
        Text(dayLabel(iso)).font(.system(size: 9, weight: .medium)).foregroundStyle(Color(red: 0.322, green: 0.408, blue: 0.369)).padding(.horizontal, 10).padding(.vertical, 4).background(Color.white.opacity(0.035)).clipShape(Capsule()).overlay(Capsule().stroke(Color.white.opacity(0.05), lineWidth: 1)).frame(maxWidth: .infinity)
    }

    @ViewBuilder private func messageRow(_ message: FBMessage) -> some View {
        let mine = message.sender == "user"
        let hasText = !message.body.isEmpty
        let hasAttachment = !message.attachmentUrl.isEmpty
        if let issue = message.decryptIssue {
            // E-04 / E-05：解不开的密文不伪装成普通气泡，也不展示占位串或密文，只给琥珀系统提示条。
            decryptNotice(issue)
        } else if mine {
            HStack(alignment: .top, spacing: 0) {
                Spacer(minLength: 46)
                VStack(alignment: .trailing, spacing: 6) {
                    if hasText { userBubble(message) }
                    if hasAttachment { attachmentView(message, mine: true) }
                }
            }
        } else {
            HStack(alignment: .top, spacing: 0) {
                adminBubble(message)
                Spacer(minLength: 46)
            }
        }
    }

    private func decryptNotice(_ issue: FBDecryptIssue) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "lock.open").font(.system(size: 12, weight: .semibold))
            Text(appText(issue == .missingKey ? "端到端加密消息 · 本机缺少会话密钥，无法解密" : "无法解密这条消息 · 密钥不匹配或内容已损坏"))
                .font(.system(size: 10.5, weight: .medium))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(Color(red: 0.82, green: 0.733, blue: 0.471))   // #D1BB78
        .padding(.horizontal, 11).padding(.vertical, 7)
        .background(Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.07))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.14), lineWidth: 1))
        .frame(maxWidth: .infinity, alignment: .center)
    }

    private func userBubble(_ message: FBMessage) -> some View {
        Text(message.body)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(userInk)
            .lineSpacing(4)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 13).padding(.top, 10).padding(.bottom, 20)
            .background(LinearGradient(colors: [Color(red: 0.369, green: 0.925, blue: 0.714), Color(red: 0.192, green: 0.847, blue: 0.596)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .clipShape(FBBubbleShape(small: .bottomTrailing))
            .overlay(alignment: .bottomTrailing) {
                Text(timeLabel(message.createdAt)).font(.system(size: 8)).foregroundStyle(Color(red: 0.039, green: 0.275, blue: 0.208).opacity(0.62)).padding(.trailing, 11).padding(.bottom, 6)
            }
    }

    private func adminBubble(_ message: FBMessage) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("M").font(.system(size: 9, weight: .heavy)).foregroundStyle(.white).frame(width: 20, height: 20).background(LinearGradient(colors: [Color(red: 0.498, green: 0.447, blue: 0.957), Color(red: 0.655, green: 0.6, blue: 1)], startPoint: .topLeading, endPoint: .bottomTrailing)).clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                Text("MyVPN 管理员").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color(red: 0.49, green: 0.631, blue: 0.561))
            }
            if !message.body.isEmpty {
                Text(message.body).font(.system(size: 13)).foregroundStyle(Color(red: 0.843, green: 0.902, blue: 0.875)).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
            }
            if !message.attachmentUrl.isEmpty {
                attachmentView(message, mine: false)
            }
        }
        .padding(.horizontal, 13).padding(.top, 11).padding(.bottom, 20)
        .background(LinearGradient(colors: [Color(red: 0.094, green: 0.133, blue: 0.122), Color(red: 0.067, green: 0.102, blue: 0.09)], startPoint: .topLeading, endPoint: .bottomTrailing))
        .clipShape(FBBubbleShape(small: .bottomLeading))
        .overlay(FBBubbleShape(small: .bottomLeading).stroke(line, lineWidth: 1))
        .overlay(alignment: .bottomTrailing) {
            Text(timeLabel(message.createdAt)).font(.system(size: 8)).foregroundStyle(Color(red: 0.49, green: 0.631, blue: 0.561).opacity(0.55)).padding(.trailing, 11).padding(.bottom, 6)
        }
    }

    @ViewBuilder private func attachmentView(_ message: FBMessage, mine: Bool) -> some View {
        if message.attachmentEncrypted {
            // E2EE 加密附件：OSS 上只有密文；取回后用线程密钥解密 MVFB 得到原始字节再显示。
            encryptedAttachmentView(message, mine: mine)
        } else if let url = attachmentURL(message.attachmentUrl) {
            if message.attachmentType == "image" || message.attachmentType == "video" {
                // 明文图片/视频：下载一次写入受控持久缓存，之后从本地 Data/fileURL 展示，不再重复下载。
                plainCachedAttachmentView(message, mine: mine, remoteURL: url)
            } else {
                Link(destination: url) {
                    plainFileChip(icon: "paperclip", label: appText("附件：") + message.attachmentName, mine: mine)
                }
            }
        }
    }

    @ViewBuilder private func plainCachedAttachmentView(_ message: FBMessage, mine: Bool, remoteURL: URL) -> some View {
        Group {
            switch attachmentStates[message.id] {
            case .ready(let info)?:
                if message.attachmentType == "video", let fileURL = info.fileURL {
                    FBVideoThumbnailView(url: fileURL, title: info.name) {
                        mediaPreview = FBMediaPreviewItem(source: .localVideo(fileURL), title: info.name)
                    }
                } else if message.attachmentType == "image", let image = UIImage(data: info.data) {
                    Image(uiImage: image)
                        .resizable().scaledToFit().frame(maxWidth: 230, maxHeight: 205)
                        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(mine ? accent.opacity(0.16) : Color.white.opacity(0.08), lineWidth: 1))
                        .shadow(color: Color.black.opacity(0.22), radius: 9, x: 0, y: 6)
                        .contentShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                        .onTapGesture { mediaPreview = FBMediaPreviewItem(source: .imageData(info.data), title: info.name) }
                        .accessibilityLabel("查看图片")
                } else {
                    plainAttachmentFailureCard(
                        message,
                        text: appText(message.attachmentType == "video" ? "视频预览加载失败，点击重试" : "图片加载失败，点击重试")
                    )
                }
            case .failedDownload(let text)?, .failedDecrypt(let text)?:
                plainAttachmentFailureCard(message, text: appText(text))
            default:
                plainAttachmentLoadingPlaceholder(message)
            }
        }
        .task(id: "fb-plain-\(message.id)-\(attachmentRetryTokens[message.id] ?? 0)") {
            await loadPlainAttachmentIfNeeded(message, remoteURL: remoteURL)
        }
    }

    @ViewBuilder private func plainAttachmentLoadingPlaceholder(_ message: FBMessage) -> some View {
        if message.attachmentType == "video" {
            ZStack {
                Color(red: 0.07, green: 0.10, blue: 0.09)
                VStack(spacing: 6) {
                    ProgressView().tint(accent.opacity(0.75))
                    Text("正在加载视频…").font(.system(size: 10)).foregroundStyle(muted)
                }
            }
            .frame(width: 230, height: 150)
            .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(line, lineWidth: 1))
            .accessibilityLabel("视频加载中")
        } else {
            ZStack {
                RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Color.white.opacity(0.04))
                ProgressView().tint(accent.opacity(0.65)).scaleEffect(0.8)
            }
            .frame(width: 170, height: 110)
            .accessibilityLabel("图片加载中")
        }
    }

    private func plainAttachmentFailureCard(_ message: FBMessage, text: String) -> some View {
        Button {
            attachmentStates[message.id] = nil
            attachmentRetryTokens[message.id, default: 0] += 1
        } label: {
            VStack(spacing: 6) {
                Image(systemName: message.attachmentType == "video" ? "video.slash" : "photo.badge.exclamationmark")
                    .font(.system(size: 22, weight: .medium))
                    .foregroundStyle(Color(red: 1, green: 0.6, blue: 0.6))
                Text(text)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color(red: 1, green: 0.71, blue: 0.71))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                HStack(spacing: 4) {
                    Image(systemName: "arrow.clockwise").font(.system(size: 10, weight: .semibold))
                    Text("重试").font(.system(size: 11, weight: .semibold))
                }
                .foregroundStyle(accent)
                .padding(.horizontal, 12).padding(.vertical, 5)
                .background(Color.white.opacity(0.07), in: Capsule())
            }
            .frame(width: 230, height: 150)
            .background(Color(red: 0.07, green: 0.10, blue: 0.09))
            .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(text)
    }

    /// 明文图片/视频：优先内存/磁盘持久缓存，未命中才下载一次并写 FeedbackCache（nonce 固定 "plain"）。
    private func loadPlainAttachmentIfNeeded(_ message: FBMessage, remoteURL: URL) async {
        if case .some(.ready) = attachmentStates[message.id] { return }
        if case .some(.failedDecrypt) = attachmentStates[message.id] { return }
        if let cached = FBAttachmentMemoryCache.get(message) {
            attachmentStates[message.id] = .ready(cached)
            return
        }
        let threadId = activeThread?.id ?? 0
        if let disk = FeedbackCache.loadAttachment(threadId: threadId, messageId: message.id, nonce: "plain") {
            let info = FBPlainAttachment(
                name: disk.name,
                mime: disk.mime,
                type: disk.type,
                data: disk.data,
                fileURL: disk.type == "video" || disk.type == "file" ? disk.fileURL : nil
            )
            FBAttachmentMemoryCache.put(message, info)
            attachmentStates[message.id] = .ready(info)
            return
        }
        guard !RuntimeEnvironment.productionNetworkDisabled else {
            attachmentStates[message.id] = .failedDownload("附件下载失败，点击重试")
            return
        }
        attachmentStates[message.id] = .loading
        var request = URLRequest(url: remoteURL)
        request.timeoutInterval = 90
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode), !data.isEmpty else {
                guard activeThread?.id == threadId else { return }
                attachmentStates[message.id] = .failedDownload("附件下载失败，点击重试")
                return
            }
            let type = message.attachmentType
            let fallbackMime = type == "image" ? "image/jpeg" : "video/mp4"
            let rawMime = (http.value(forHTTPHeaderField: "Content-Type") ?? "").split(separator: ";").first.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let finalMime = rawMime.isEmpty ? fallbackMime : rawMime
            let fallbackName = type == "video" ? "video.mp4" : "image.jpg"
            let displayName = message.attachmentName.isEmpty ? fallbackName : message.attachmentName
            if let saved = FeedbackCache.saveAttachment(threadId: threadId, messageId: message.id, nonce: "plain", name: displayName, mime: finalMime, type: type, data: data) {
                guard activeThread?.id == threadId else { return }
                let info = FBPlainAttachment(name: saved.name, mime: saved.mime, type: saved.type, data: saved.data, fileURL: type == "image" ? nil : saved.fileURL)
                FBAttachmentMemoryCache.put(message, info)
                attachmentStates[message.id] = .ready(info)
            } else {
                guard activeThread?.id == threadId else { return }
                attachmentStates[message.id] = .failedDownload("附件下载失败，点击重试")
            }
        } catch {
            guard activeThread?.id == threadId else { return }
            attachmentStates[message.id] = .failedDownload("附件下载失败，点击重试")
        }
    }

    private func plainFileChip(icon: String, label: String, mine: Bool) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon).font(.system(size: 12, weight: .semibold))
            Text(label).font(.system(size: 11, weight: .semibold)).lineLimit(1).truncationMode(.middle)
        }
        .foregroundStyle(mine ? userInk : accent)
        .padding(.horizontal, 11).padding(.vertical, 8)
        .background(mine ? AnyShapeStyle(LinearGradient(colors: [Color(red: 0.369, green: 0.925, blue: 0.714), Color(red: 0.192, green: 0.847, blue: 0.596)], startPoint: .topLeading, endPoint: .bottomTrailing)) : AnyShapeStyle(card))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(line, lineWidth: 1))
    }

    /// 附件地址兼容两种形态：OSS 直传返回绝对签名 GET URL；旧本地附件仍是后端相对路径。
    private func attachmentURL(_ raw: String) -> URL? {
        if raw.hasPrefix("http://") || raw.hasPrefix("https://") { return URL(string: raw) }
        return URL(string: FBServiceBase + raw)
    }

    /// C-11e：图片加载失败卡（圆角 12、#0D1412 底、line 描边、#FF9999 图标与文案），整卡可点重试。
    private func imageFailureCard(_ message: FBMessage) -> some View {
        Button { imageRetryTokens[message.id, default: 0] += 1 } label: {
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.triangle").font(.system(size: 14, weight: .medium))
                Text("图片加载失败，点击重试").font(.system(size: 11, weight: .medium))
            }
            .foregroundStyle(Color(red: 1, green: 0.6, blue: 0.6))
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(card)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("图片加载失败，点击重试")
    }

    // MARK: - E2EE 加密附件（MVFB v1 + AES-256-GCM，docs/OSS_DIRECT_UPLOAD.md v2）

    @ViewBuilder private func encryptedAttachmentView(_ message: FBMessage, mine: Bool) -> some View {
        Group {
            switch attachmentStates[message.id] {
            case .ready(let info)?:
                decryptedAttachmentReady(info, mine: mine)
            case .failedDecrypt(let text)?:
                encryptedAttachmentFailure(message, text: text, retry: false)
            case .failedDownload(let text)?:
                encryptedAttachmentFailure(message, text: text, retry: true)
            default:
                encryptedAttachmentPlaceholder(message)
            }
        }
        .task(id: "fb-enc-\(message.id)-\(attachmentRetryTokens[message.id] ?? 0)") {
            await loadEncryptedAttachmentIfNeeded(message)
        }
    }

    @ViewBuilder private func encryptedAttachmentPlaceholder(_ message: FBMessage) -> some View {
        if message.attachmentType == "image" {
            ZStack {
                RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Color.white.opacity(0.04))
                VStack(spacing: 6) {
                    ProgressView().tint(accent.opacity(0.65)).scaleEffect(0.8)
                    Text("正在解密附件…").font(.system(size: 10)).foregroundStyle(muted)
                }
            }
            .frame(width: 170, height: 110)
            .accessibilityLabel("正在解密附件")
        } else {
            HStack(spacing: 6) {
                ProgressView().tint(accent.opacity(0.65)).scaleEffect(0.6).frame(width: 14, height: 14)
                Text("正在解密附件…").font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(muted)
            .padding(.horizontal, 11).padding(.vertical, 8)
            .background(card)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(line, lineWidth: 1))
        }
    }

    @ViewBuilder private func decryptedAttachmentReady(_ info: FBPlainAttachment, mine: Bool) -> some View {
        if info.type == "image", let image = UIImage(data: info.data) {
            Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: 230, maxHeight: 205).clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous)).overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(mine ? accent.opacity(0.16) : Color.white.opacity(0.08), lineWidth: 1)).shadow(color: Color.black.opacity(0.22), radius: 9, x: 0, y: 6)
                .contentShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .onTapGesture { mediaPreview = FBMediaPreviewItem(source: .imageData(info.data), title: info.name) }
                .accessibilityLabel("查看加密图片")
        } else if info.type == "image" {
            encryptedAttachmentFailureText("无法解密附件", retry: false)
        } else if info.type == "video", let url = info.fileURL {
            // E2EE 视频：解密后持久缓存的本地文件直接显示内联首帧缩略图，点击进入全屏播放。
            FBVideoThumbnailView(url: url, title: info.name) {
                mediaPreview = FBMediaPreviewItem(source: .localVideo(url), title: info.name)
            }
        } else if let url = info.fileURL {
            // 文件：解密后的原始字节在临时目录，用系统分享面板打开/保存；显示名来自加密头。
            ShareLink(item: url) { encryptedFileChip(info) }
            .buttonStyle(.plain)
            .accessibilityLabel("加密附件：\(info.name)")
        } else {
            encryptedAttachmentFailureText("无法解密附件", retry: false)
        }
    }

    private func encryptedFileChip(_ info: FBPlainAttachment) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "paperclip").font(.system(size: 12, weight: .semibold))
            Text(appText("附件：") + info.name).font(.system(size: 11, weight: .semibold)).lineLimit(1).truncationMode(.middle)
        }
        .foregroundStyle(accent)
        .padding(.horizontal, 11).padding(.vertical, 8)
        .background(card)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(line, lineWidth: 1))
    }

    private func encryptedAttachmentFailureText(_ text: String, retry: Bool) -> some View {
        HStack(spacing: 6) {
            Image(systemName: retry ? "arrow.clockwise" : "lock.slash").font(.system(size: 13, weight: .medium))
            Text(appText(text)).font(.system(size: 11, weight: .medium)).multilineTextAlignment(.leading)
        }
        .foregroundStyle(retry ? Color(red: 1, green: 0.6, blue: 0.6) : Color(red: 0.82, green: 0.733, blue: 0.471))
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(card)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(line, lineWidth: 1))
    }

    @ViewBuilder private func encryptedAttachmentFailure(_ message: FBMessage, text: String, retry: Bool) -> some View {
        if retry {
            Button {
                attachmentStates[message.id] = nil
                attachmentRetryTokens[message.id, default: 0] += 1
            } label: {
                encryptedAttachmentFailureText(text, retry: true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(text)
        } else {
            encryptedAttachmentFailureText(text, retry: false)
        }
    }

    private func loadEncryptedAttachmentIfNeeded(_ message: FBMessage) async {
        if case .some(.ready) = attachmentStates[message.id] { return }
        if case .some(.failedDecrypt) = attachmentStates[message.id] { return }
        // 内存缓存命中：本次进程内之前已解密过同一附件（同一 message.id + nonce），不再下载/解密。
        if let cached = FBAttachmentMemoryCache.get(message) {
            attachmentStates[message.id] = .ready(cached)
            return
        }
        let threadId = activeThread?.id ?? 0
        // 受控持久缓存命中（重启 App/切会话后仍有效）：直接读本地明文缓存，不再下载/解密。
        if let disk = FeedbackCache.loadAttachment(threadId: threadId, messageId: message.id, nonce: message.attachmentNonce) {
            let info = FBPlainAttachment(
                name: disk.name,
                mime: disk.mime,
                type: disk.type,
                data: disk.data,
                fileURL: disk.type == "video" || disk.type == "file" ? disk.fileURL : nil
            )
            FBAttachmentMemoryCache.put(message, info)
            attachmentStates[message.id] = .ready(info)
            return
        }
        attachmentStates[message.id] = .loading
        do {
            let info = try await fetchAndDecryptAttachment(message, threadId: threadId)
            guard activeThread?.id == threadId else { return }
            FBAttachmentMemoryCache.put(message, info)
            attachmentStates[message.id] = .ready(info)
        } catch let error as FBAttachmentError {
            guard activeThread?.id == threadId else { return }
            switch error {
            case .download:
                attachmentStates[message.id] = .failedDownload("附件下载失败，点击重试")
            case .decrypt(let text):
                attachmentStates[message.id] = .failedDecrypt(text)
            }
        } catch {
            guard activeThread?.id == threadId else { return }
            attachmentStates[message.id] = .failedDownload("附件下载失败，点击重试")
        }
    }

    private func fetchAndDecryptAttachment(_ message: FBMessage, threadId: Int) async throws -> FBPlainAttachment {
        guard !RuntimeEnvironment.productionNetworkDisabled else { throw FBAttachmentError.download }
        guard let url = attachmentURL(message.attachmentUrl) else { throw FBAttachmentError.download }
        guard !message.attachmentNonce.isEmpty else { throw FBAttachmentError.decrypt("无法解密附件") }
        var request = URLRequest(url: url)
        request.timeoutInterval = 90
        let result: (Data, URLResponse)
        do { result = try await URLSession.shared.data(for: request) } catch { throw FBAttachmentError.download }
        guard let http = result.1 as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw FBAttachmentError.download }
        guard FBKeychain.load(id: threadId) != nil else { throw FBAttachmentError.decrypt("无法解密附件 · 本机缺少会话密钥") }
        guard let bundle = FBAES.openData(result.0, nonce: message.attachmentNonce, threadId: threadId) else { throw FBAttachmentError.decrypt("无法解密附件") }
        guard let info = FBArchive.unpack(bundle) else { throw FBAttachmentError.decrypt("无法解密附件") }
        if !message.attachmentType.isEmpty, info.type != message.attachmentType { throw FBAttachmentError.decrypt("无法解密附件") }
        var stored = info
        // 受控持久明文缓存（App 私有 Application Support/FeedbackCache/attachments/thread-<id>/att-<hash>.*）：
        // 首次解密后落盘，后续进入/切会话/重启直接读取；文件名仅线程/消息/nonce 哈希，不含原文名。
        if let cached = FeedbackCache.saveAttachment(
            threadId: threadId, messageId: message.id, nonce: message.attachmentNonce,
            name: info.name, mime: info.mime, type: info.type, data: info.data
        ) {
            stored.fileURL = info.type == "image" ? nil : cached.fileURL
        } else if info.type != "image" {
            // 极端兜底：私有缓存写失败时仍允许本次通过系统分享面板查看（不进入持久缓存）。
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("feedback-decrypted/\(threadId)/\(message.id)", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let target = dir.appendingPathComponent(FBArchive.sanitizeName(info.name))
            do { try info.data.write(to: target, options: .atomic); stored.fileURL = target } catch { stored.fileURL = nil }
        }
        return stored
    }

    private func diagnosticSummary(_ thread: FBThread) -> String {
        var parts: [String] = []
        if !thread.deviceModel.isEmpty { parts.append(thread.deviceModel) }
        if !thread.appVersion.isEmpty { parts.append("iOS \(thread.appVersion)") }
        let raw = thread.lastError.trimmingCharacters(in: .whitespacesAndNewlines)
        let short = raw.count > 60 ? String(raw.prefix(60)) + "…" : raw
        parts.append(appText("最近错误：") + (short.isEmpty ? appText("无") : short))
        return parts.joined(separator: " · ")
    }

    private func chatDiagnostics(_ thread: FBThread) -> some View {
        HStack(spacing: 9) {
            Image(systemName: "waveform.path.ecg").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color(red: 0.722, green: 0.765, blue: 1)).frame(width: 27, height: 27).background(Color(red: 0.455, green: 0.498, blue: 1).opacity(0.16)).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text("已附带诊断信息").font(.system(size: 10, weight: .bold)).foregroundStyle(Color(red: 0.863, green: 0.898, blue: 1))
                Text(diagnosticSummary(thread)).font(.system(size: 10)).foregroundStyle(Color(red: 0.667, green: 0.722, blue: 0.851)).lineSpacing(2).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 11).padding(.vertical, 10)
        .background(Color(red: 0.349, green: 0.404, blue: 1).opacity(0.09))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color(red: 0.506, green: 0.553, blue: 1).opacity(0.15), lineWidth: 1))
    }

    private func permissionSummary(_ thread: FBThread) -> String {
        // 顺序与用词以 DESIGN_SPEC v1.1 §14.4 真值表为准：图片 → 视频 → 文件。
        var allowed: [String] = []
        if thread.filePermissionImage { allowed.append("图片") }
        if thread.filePermissionVideo { allowed.append("视频") }
        if thread.filePermissionFile { allowed.append("文件") }
        if allowed.isEmpty { return appText("管理员尚未开放附件 · 当前仅支持文字消息") }
        if allowed.count == 3 { return appText("管理员已允许发送图片、视频和文件") }
        if allowed == ["图片"] {
            return thread.filePermissionFile ? appText("管理员已允许发送图片") : appText("管理员已允许发送图片 · 文件发送未开启")
        }
        if allowed == ["图片", "文件"] { return appTextFormat("管理员已允许发送图片和文件（≤%lldMB）", thread.fileMaxMB) }
        if allowed == ["文件"] { return appTextFormat("管理员已允许发送文件（≤%lldMB） · 图片发送未开启", thread.fileMaxMB) }
        let names = allowed.map { appText($0) }.joined(separator: appText("、"))
        return appText("管理员已允许发送") + names
    }

    private func permissionNote(_ thread: FBThread) -> some View {
        Text(permissionSummary(thread)).font(.system(size: 9, weight: .medium)).foregroundStyle(Color(red: 0.82, green: 0.733, blue: 0.471)).multilineTextAlignment(.center).padding(.horizontal, 10).padding(.vertical, 5).background(Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.07)).clipShape(Capsule()).overlay(Capsule().stroke(Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.16), lineWidth: 1))
    }

    private var hasDecryptIssue: Bool {
        messages.contains { $0.decryptIssue != nil }
    }

    private func serverEncryptionNote(_ thread: FBThread) -> String {
        if let reason = demoPlainReason, !reason.isEmpty { return appTextFormat("未启用端到端加密：%@", appText(reason)) }
        if let reason = UserDefaults.standard.string(forKey: "feedback.plainReason.\(thread.id)"), !reason.isEmpty {
            return appTextFormat("未启用端到端加密：%@", appText(reason))
        }
        return appText("未启用端到端加密 · 消息由服务器加密存储")
    }

    /// 普通（服务器加密）会话不再只显示附件权限，而是明确告诉用户本条会话没有端到端加密及已知原因。
    private func serverEncryptionPill(_ thread: FBThread) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "lock.open.fill").font(.system(size: 8, weight: .semibold))
            Text(serverEncryptionNote(thread)).font(.system(size: 9, weight: .medium)).multilineTextAlignment(.center)
        }
        .foregroundStyle(Color(red: 0.82, green: 0.733, blue: 0.471))
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.06))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.14), lineWidth: 1))
    }

    private func composerRightNote(_ thread: FBThread) -> String {
        if thread.encryptionMode == "e2ee" { return appText("端到端加密已启用") }
        // §14.4 右下状态行：E2EE → 加密；全关/仅图片 → 文件权限未开启；其余 → 可发送{图片/视频/文件}。
        var allowed: [String] = []
        if thread.filePermissionImage { allowed.append("图片") }
        if thread.filePermissionVideo { allowed.append("视频") }
        if thread.filePermissionFile { allowed.append("文件") }
        if allowed.isEmpty || (!thread.filePermissionFile && !thread.filePermissionVideo) { return appText("文件权限未开启") }
        return appText("可发送") + allowed.map { appText($0) }.joined(separator: "/")
    }

    private var socketStatusText: String {
        if socketConnected { return appText("WebSocket 已连接") }
        if socketConnecting { return appText("正在连接…") }
        return appText("连接已断开，正在重连…")
    }

    private var socketStatusColor: Color {
        if socketConnected { return Color(red: 0.302, green: 0.388, blue: 0.345) }   // #4D6358
        if socketConnecting { return muted }                                           // #8FA39B
        return Color(red: 0.878, green: 0.702, blue: 0.416)                            // #E0B36A
    }

    private func composer(_ thread: FBThread) -> some View {
        // closed：输入框/工具/发送全部禁用，仅保留只读展示；不发送 typing、不发起 presign/发送（WS 保持连接以便接收重开事件）。
        let closed = thread.status == "closed"
        return VStack(spacing: 0) {
            if !attachments.isEmpty && !closed {
                HStack(spacing: 6) {
                    Image(systemName: "paperclip").font(.system(size: 11, weight: .semibold))
                    if sending && uploadingAttachment {
                        ProgressView().tint(accent).scaleEffect(0.6).frame(width: 14, height: 14)
                    }
            Text(attachmentName.isEmpty ? appText("已选择附件") : attachmentName).font(.system(size: 11, weight: .semibold)).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 6)
                    if sending && uploadingAttachment {
                        Text("上传中…").font(.system(size: 11, weight: .semibold))
                    } else {
                        Button { clearAttachments() } label: {
                            Text("移除").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color(red: 1, green: 0.6, blue: 0.6))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .foregroundStyle(accent)
                .padding(.horizontal, 10).padding(.vertical, 7)
                .background(accent.opacity(0.07))
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).stroke(accent.opacity(0.14), lineWidth: 1))
                .padding(.horizontal, 14).padding(.bottom, 7)
            }
            HStack(alignment: .bottom, spacing: 6) {
            TextField("", text: $reply, prompt: Text(closed ? appText("会话已结束") : appText("输入消息…")).foregroundColor(Color(red: 0.38, green: 0.47, blue: 0.427)), axis: .vertical)
                    .lineLimit(1...4)
                    .font(.system(size: 13))
                    .foregroundStyle(textPrimary)
                    .tint(accent)
                    .focused($replyFocused)
                    .submitLabel(.send)
                    .onSubmit { replyFocused = false; sendMessage(thread) }
                    .onChange(of: reply) { value in
                        if !closed { sendSocket(["type": "typing", "threadId": thread.id, "isTyping": !value.isEmpty]) }
                    }
                    .disabled(sending || closed)
                    .opacity(closed ? 0.55 : 1)
                    .padding(.leading, 6).padding(.vertical, 7)
                imageTool(thread).disabled(sending || closed)
                videoTool(thread).disabled(sending || closed)
                fileTool(thread).disabled(sending || closed)
                sendButton(thread)
            }
            .padding(.leading, 10).padding(.trailing, 7).padding(.vertical, 6)
            .background(Color(red: 0.059, green: 0.09, blue: 0.078))
            .clipShape(RoundedRectangle(cornerRadius: 19, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 19, style: .continuous).stroke(replyFocused ? accent.opacity(0.40) : lineBright, lineWidth: 1))
            .shadow(color: Color.black.opacity(0.2), radius: 12, x: 0, y: 6)
            .padding(.horizontal, 14)
            HStack(spacing: 4) {
            Text(closed ? appText("会话已结束") : socketStatusText).foregroundStyle(closed ? muted : socketStatusColor)
                Spacer()
                Text(composerRightNote(thread)).foregroundStyle(Color(red: 0.302, green: 0.388, blue: 0.345))
            }
            .font(.system(size: 9)).padding(.horizontal, 18).padding(.top, 7).padding(.bottom, 8)
        }
        .padding(.top, 6)
        .background(LinearGradient(colors: [bg.opacity(0), bg.opacity(0.92), bg], startPoint: .top, endPoint: .bottom).ignoresSafeArea(edges: .bottom))
    }

    private func toolIcon(_ name: String, enabled: Bool) -> some View {
        Image(systemName: name).font(.system(size: 15, weight: .semibold)).foregroundStyle(enabled ? Color(red: 0.396, green: 0.851, blue: 0.69) : Color(red: 0.275, green: 0.353, blue: 0.318)).frame(width: 31, height: 31).background(enabled ? accent.opacity(0.09) : Color.white.opacity(0.035)).clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
    }

    @ViewBuilder private func imageTool(_ thread: FBThread) -> some View {
        // 附件入口只看服务端权限位：E2EE 会话同样开放，发送时自动改为「加密后直传 OSS」（v2）。
        if thread.status == "closed" {
            toolIcon("photo", enabled: false).accessibilityLabel("发送图片（会话已结束）")
        } else if thread.filePermissionImage {
            PhotosPicker(selection: $photoItem, matching: .images) { toolIcon("photo", enabled: true) }
                .buttonStyle(.plain)
                .accessibilityLabel("发送图片")
                .onChange(of: photoItem) { item in loadPhoto(item) }
        } else {
            Button { showToolUnavailable("image", thread) } label: { toolIcon("photo", enabled: false) }
                .buttonStyle(.plain)
                .accessibilityLabel("发送图片（未开启）")
        }
    }

    @ViewBuilder private func fileTool(_ thread: FBThread) -> some View {
        if thread.status == "closed" {
            toolIcon("paperclip", enabled: false).accessibilityLabel("添加文件（会话已结束）")
        } else if thread.filePermissionFile {
            Button { replyFocused = false; showFileImporter = true } label: { toolIcon("paperclip", enabled: true) }
                .buttonStyle(.plain)
                .accessibilityLabel("添加文件")
        } else {
            Button { showToolUnavailable("file", thread) } label: { toolIcon("paperclip", enabled: false) }
                .buttonStyle(.plain)
                .accessibilityLabel("添加文件（未开启）")
        }
    }

    private func showToolUnavailable(_ kind: String, _ thread: FBThread) {
        replyFocused = false
        let message: String
        // E2EE 会话已支持加密附件；工具置灰只表示管理员尚未开放对应权限位。
        switch kind {
        case "image": message = appText("管理员尚未开放图片发送权限")
        case "video": message = appText("管理员尚未开放视频发送权限")
        default: message = appText("管理员尚未开放文件发送权限")
        }
        toolHint = message
        Task {
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if toolHint == message { toolHint = nil }
        }
    }

    /// 点击未开放的工具时的红色提示条：约 4 秒自动消失，也可手动关闭；不发送任何请求（§14.2.3 / §14.4）。
    private func toolHintBar(_ message: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 12)).foregroundStyle(Color(red: 1, green: 0.545, blue: 0.545))
            Text(message).font(.system(size: 12, weight: .medium)).foregroundStyle(Color(red: 1, green: 0.71, blue: 0.71)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 6)
            Button { toolHint = nil } label: {
                Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color(red: 1, green: 0.71, blue: 0.71)).frame(width: 28, height: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("关闭提示")
        }
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(Color(red: 1, green: 0.42, blue: 0.42).opacity(0.08))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color(red: 1, green: 0.451, blue: 0.451).opacity(0.18), lineWidth: 1))
        .padding(.horizontal, 14).padding(.bottom, 6)
    }

    /// 视频权限开启时才出现视频入口；默认关闭时保持审批稿里的「图片 + 附件」两个工具位。
    @ViewBuilder private func videoTool(_ thread: FBThread) -> some View {
        if thread.status == "closed" {
            if thread.filePermissionVideo {
                toolIcon("video", enabled: false).accessibilityLabel("发送视频（会话已结束）")
            }
        } else if thread.filePermissionVideo {
            PhotosPicker(selection: $videoItem, matching: .videos) { toolIcon("video", enabled: true) }
                .buttonStyle(.plain)
                .accessibilityLabel("发送视频")
                .onChange(of: videoItem) { item in loadVideo(item) }
        }
    }

    private func sendButton(_ thread: FBThread) -> some View {
        // §14.4 / C-15：仅在线（WS 已连接）且非空、非发送中才可发送；连接中/断开保留草稿与附件。
        // C-17：会话已结束（closed）时不可发送。
        let canSend = thread.status != "closed" && !sending && socketConnected && !(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && attachments.isEmpty)
        return Button { replyFocused = false; sendMessage(thread) } label: {
            Group {
                if sending {
                    ProgressView().tint(userInk).scaleEffect(0.7)
                } else {
                    Image(systemName: "paperplane.fill").font(.system(size: 13, weight: .bold))
                }
            }
            .foregroundStyle(userInk).frame(width: 33, height: 33)
            .background(LinearGradient(colors: [Color(red: 0.396, green: 0.937, blue: 0.737), Color(red: 0.161, green: 0.788, blue: 0.561)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .opacity(canSend ? 1 : 0.45)
        .accessibilityLabel("发送消息")
    }

    // MARK: - 会话列表

    private func reloadThreadList() async {
        guard !isDemoMode else { return }
        threadsLoading = true
        defer { threadsLoading = false }
        // 刷新线程列表时执行统一清理（按后台 feedbackClientCacheDays）。
        FeedbackCache.pruneExpired()
        do {
            let knownBefore = Set(threads.map(\.id))
            let fresh = try await FBService.threads()
            let freshIDs = Set(fresh.map(\.id))
            // 列表只返回 updated_at DESC 前 100 条：缺失不等于删除；仅当候选 thread 的单会话详情确认 400「反馈会话不存在」才删本地文本+附件。
            // 返回 200（仍存在只是超出前 100）或无法确认（网络错误/5xx）一律保留缓存；closed 未清理的会话已在 fresh 列表，同样保留。
            let confirmedDeleted = await FBService.pruneMissingThreads(knownIDs: knownBefore, freshIDs: freshIDs)
            if !confirmedDeleted.isEmpty { FBAttachmentMemoryCache.removeAll() }
            threads = fresh
            if let active = activeThread, confirmedDeleted.contains(active.id) {
                // 当前正在查看的会话已被服务端清理：立即丢弃界面/内存中的缓存内容，回到新建反馈，绝不再展示已删会话。
                activeThread = nil
                messages = []
                attachmentStates = [:]
                attachmentRetryTokens = [:]
                clearAttachments()
                reply = ""
                toolHint = nil
                showNew = true
            }
            threadListError = nil
        } catch {
            threadListError = fbReadableError(error)
        }
        FeedbackCache.pruneExpired()
    }

    private func refreshThreads() {
        guard !isDemoMode else { return }
        Task { await reloadThreadList() }
    }

    private var threadListSheet: some View {
        ZStack {
            screenBackground
            VStack(spacing: 0) {
                threadListHeader
                if threadsLoading && threads.isEmpty {
                    VStack(spacing: 10) {
                        ProgressView().tint(accent)
                        Text("正在加载会话…").font(.system(size: 12)).foregroundStyle(muted)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if threads.isEmpty {
                    threadListEmpty
                } else {
                    ScrollView {
                        LazyVStack(spacing: 10) {
                            if let err = threadListError {
                                errorBanner(err)
                            }
                            ForEach(threads, id: \.id) { item in
                                threadRow(item)
                            }
                        }
                        .padding(.horizontal, 16).padding(.top, 2).padding(.bottom, 14)
                    }
                    .refreshable { await reloadThreadList() }
                }
                threadListFooter
            }
        }
        .preferredColorScheme(.dark)
    }

    private var threadListHeader: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text("我的反馈").font(.system(size: 17, weight: .bold)).foregroundStyle(textPrimary)
                Text(threads.isEmpty ? appText("反馈会话会显示在这里") : appTextFormat("共 %lld 个会话 · 点按切换", threads.count))
                    .font(.system(size: 10, weight: .medium)).foregroundStyle(muted)
            }
            Spacer(minLength: 6)
            if threadsLoading {
                ProgressView().tint(accent).scaleEffect(0.7).frame(width: 18, height: 18)
            }
            sheetCircleButton("arrow.clockwise", label: "刷新会话列表") { refreshThreads() }
            sheetCircleButton("xmark", label: "关闭会话列表") { showThreadList = false }
        }
        .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)
    }

    private func sheetCircleButton(_ systemName: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(red: 0.84, green: 0.90, blue: 0.875))
                .frame(width: 30, height: 30)
                .background(Color.white.opacity(0.055)).clipShape(Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.075), lineWidth: 1))
                .frame(width: 40, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var threadListEmpty: some View {
        VStack(spacing: 12) {
            Image(systemName: "bubble.left.and.bubble.right").font(.system(size: 30)).foregroundStyle(accent.opacity(0.8))
            Text("还没有反馈会话").font(.system(size: 14, weight: .semibold)).foregroundStyle(textPrimary)
            Text("提交问题后，管理员的回复会出现在这里").font(.system(size: 12)).foregroundStyle(muted).multilineTextAlignment(.center)
            if let err = threadListError {
                errorBanner(err).padding(.horizontal, 24)
            }
            Button("重新加载") { refreshThreads() }.font(.system(size: 12, weight: .semibold)).foregroundStyle(accent).buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.horizontal, 20)
    }

    private var threadListFooter: some View {
        Button { showThreadList = false; startNewFeedback() } label: {
            HStack(spacing: 7) {
                Image(systemName: "square.and.pencil").font(.system(size: 13, weight: .bold))
                Text("新建反馈").font(.system(size: 14, weight: .bold))
            }
            .foregroundStyle(userInk).frame(maxWidth: .infinity).frame(height: 48)
            .background(LinearGradient(colors: [Color(red: 0.396, green: 0.937, blue: 0.737), Color(red: 0.196, green: 0.851, blue: 0.612), Color(red: 0.141, green: 0.765, blue: 0.553)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 10)
        .background(LinearGradient(colors: [bg.opacity(0), bg.opacity(0.96), bg], startPoint: .top, endPoint: .bottom).ignoresSafeArea(edges: .bottom))
    }

    private func threadBadge(encrypted: Bool) -> some View {
        let tint: Color = encrypted ? Color(red: 0.494, green: 0.949, blue: 0.769) : Color(red: 0.82, green: 0.733, blue: 0.471)
        let fill: Color = encrypted ? accent.opacity(0.08) : Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.07)
        let stroke: Color = encrypted ? accent.opacity(0.18) : Color(red: 0.933, green: 0.745, blue: 0.361).opacity(0.16)
        return HStack(spacing: 3) {
            Image(systemName: encrypted ? "lock.fill" : "lock.open.fill").font(.system(size: 7, weight: .bold))
            Text(appText(encrypted ? "端到端加密" : "未启用端到端加密")).font(.system(size: 9, weight: .semibold))
        }
        .foregroundStyle(tint)
        .padding(.horizontal, 6).padding(.vertical, 2.5)
        .background(fill)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(stroke, lineWidth: 1))
        .fixedSize()
    }

    /// 会话列表：已结束（closed）会话的只读状态徽章。
    private func closedBadge() -> some View {
        HStack(spacing: 3) {
            Image(systemName: "checkmark.circle.fill").font(.system(size: 8, weight: .semibold))
            Text("已结束").font(.system(size: 9, weight: .semibold))
        }
        .foregroundStyle(Color(red: 0.663, green: 0.737, blue: 0.702))
        .padding(.horizontal, 6).padding(.vertical, 2.5)
        .background(Color.white.opacity(0.06))
        .clipShape(Capsule())
        .overlay(Capsule().stroke(Color.white.opacity(0.10), lineWidth: 1))
        .fixedSize()
    }

    private func threadRow(_ item: FBThread) -> some View {
        let current = !showNew && activeThread?.id == item.id
        let encrypted = item.encryptionMode == "e2ee"
        let when = item.lastMessageAt.isEmpty ? item.updatedAt : item.lastMessageAt
        let preview = threadPreview(item)
        return Button {
            replyFocused = false
            showThreadList = false
            if activeThread?.id != item.id || showNew {
                Task { await openThread(item.id) }
            }
        } label: {
            HStack(alignment: .top, spacing: 11) {
                Image(systemName: iconName(for: item.categoryName))
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(current ? userInk : accent)
                    .frame(width: 36, height: 36)
                    .background(current ? AnyShapeStyle(LinearGradient(colors: [Color(red: 0.369, green: 0.925, blue: 0.714), Color(red: 0.192, green: 0.847, blue: 0.596)], startPoint: .topLeading, endPoint: .bottomTrailing)) : AnyShapeStyle(accent.opacity(0.10)))
                    .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        Text(LocalizedStringKey(item.categoryName)).font(.system(size: 14, weight: .semibold)).foregroundStyle(textPrimary).lineLimit(1)
                        threadBadge(encrypted: encrypted)
                        if item.status == "closed" { closedBadge() }
                        Spacer(minLength: 4)
                        Text(listTimeLabel(when)).font(.system(size: 10)).foregroundStyle(dim).fixedSize()
                    }
                    Text(preview).font(.system(size: 12)).foregroundStyle(muted).lineLimit(1).truncationMode(.tail)
                    HStack(spacing: 6) {
                        Text("\(item.deviceModel) · iOS \(item.appVersion)").font(.system(size: 10)).foregroundStyle(dim).lineLimit(1)
                        Spacer(minLength: 4)
                        if item.unreadUser > 0 {
                            HStack(spacing: 4) {
                                Circle().fill(accent).frame(width: 5, height: 5).shadow(color: accent.opacity(0.8), radius: 3)
                                Text("\(item.unreadUser) 条未读").font(.system(size: 10, weight: .medium)).foregroundStyle(accent)
                            }
                            .fixedSize()
                        }
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(threadRowBackground(current: current))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(current ? accent.opacity(0.35) : line, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func threadRowBackground(current: Bool) -> LinearGradient {
        let colors: [Color] = current
            ? [accent.opacity(0.13), Color(red: 0.043, green: 0.071, blue: 0.063).opacity(0.95)]
            : [Color(red: 0.082, green: 0.125, blue: 0.11).opacity(0.92), Color(red: 0.043, green: 0.071, blue: 0.063).opacity(0.95)]
        return LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    private func threadPreview(_ item: FBThread) -> String {
        if item.encryptionMode == "e2ee" { return appText("[加密消息]") }
        let raw = item.lastMessage.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
        var content = raw
        switch item.lastMessageType {
        case "image": content = raw.isEmpty ? appText("[图片]") : appText("[图片] ") + raw
        case "video": content = raw.isEmpty ? appText("[视频]") : appText("[视频] ") + raw
        case "file": content = raw.isEmpty ? appText("[附件]") : appText("[附件] ") + raw
        default: break
        }
        if content.isEmpty { return appText("暂无消息") }
        return (item.lastMessageSender == "admin" ? appText("管理员：") : appText("我：")) + content
    }

    /// OSS 直传的 kind 归类：image / video / 其它一律 file（与后端 presign 的权限位和大小上限口径一致）。
    private func uploadKind(for mime: String) -> String {
        let lower = mime.lowercased()
        if lower.hasPrefix("image/") { return "image" }
        if lower.hasPrefix("video/") { return "video" }
        return "file"
    }

    private static var listDayFormatter: DateFormatter {
        let f = DateFormatter()
        if appIsEnglish() { f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "MMM d" }
        else { f.locale = Locale(identifier: "zh_CN"); f.dateFormat = "M月d日" }
        return f
    }
    private static var listYearFormatter: DateFormatter {
        let f = DateFormatter()
        if appIsEnglish() { f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "MMM d, yyyy" }
        else { f.locale = Locale(identifier: "zh_CN"); f.dateFormat = "yyyy年M月d日" }
        return f
    }

    private func listTimeLabel(_ iso: String) -> String {
        guard let date = parseDate(iso) else { return "" }
        let cal = Calendar.current
        if cal.isDateInToday(date) { return Self.clockFormatter.string(from: date) }
        if cal.isDateInYesterday(date) { return appText("昨天") }
        if cal.isDate(date, equalTo: Date(), toGranularity: .year) { return Self.listDayFormatter.string(from: date) }
        return Self.listYearFormatter.string(from: date)
    }

    // MARK: - 时间

    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f
    }()
    private static let isoPlain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime]; return f
    }()
    private static var clockFormatter: DateFormatter {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "HH:mm"; return f
    }
    private static var dayFormatter: DateFormatter {
        let f = DateFormatter()
        if appIsEnglish() { f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "MMM d HH:mm" }
        else { f.locale = Locale(identifier: "zh_CN"); f.dateFormat = "M月d日 HH:mm" }
        return f
    }
    private static var fullFormatter: DateFormatter {
        let f = DateFormatter()
        if appIsEnglish() { f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "MMM d, yyyy HH:mm" }
        else { f.locale = Locale(identifier: "zh_CN"); f.dateFormat = "yyyy年M月d日 HH:mm" }
        return f
    }

    private func parseDate(_ iso: String) -> Date? {
        Self.isoFractional.date(from: iso) ?? Self.isoPlain.date(from: iso)
    }

    private func timeLabel(_ iso: String) -> String {
        // 解析失败时隐藏时间（不再显示 "—" 假时间占位）。
        guard let date = parseDate(iso) else { return "" }
        return Self.clockFormatter.string(from: date)
    }

    private func dayLabel(_ iso: String) -> String {
        guard let date = parseDate(iso) else { return "" }
        let cal = Calendar.current
        if cal.isDateInToday(date) { return appText("今天") + " " + Self.clockFormatter.string(from: date) }
        if cal.isDateInYesterday(date) { return appText("昨天") + " " + Self.clockFormatter.string(from: date) }
        if cal.isDate(date, equalTo: Date(), toGranularity: .year) { return Self.dayFormatter.string(from: date) }
        return Self.fullFormatter.string(from: date)
    }

    // MARK: - 诊断报告

    private var nodeNameForDiagnostics: String {
        let value = UserDefaults.standard.string(forKey: "vpn.lastNodeName") ?? ""
        return value.isEmpty ? appText("未选择") : value
    }

    private var lastErrorForDiagnostics: String {
        let value = (AppGroup.defaults.string(forKey: "vpn.lastError") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty ? appText("无") : value
    }

    private func diagRow(_ title: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(LocalizedStringKey(title)).font(.system(size: 12)).foregroundStyle(muted)
            Spacer(minLength: 12)
            Text(value.isEmpty ? appText("无") : value).font(.system(size: 12, weight: .medium)).foregroundStyle(textPrimary).multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 11)
    }

    private var diagnosticsSheet: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("诊断报告").font(.system(size: 18, weight: .bold)).foregroundStyle(textPrimary)
                    Spacer()
                    Button("完成") { showDiagnostics = false }.font(.system(size: 13, weight: .semibold)).foregroundStyle(accent).buttonStyle(.plain)
                }
                Text("提交反馈时会自动附带以下信息，仅用于问题排查。").font(.system(size: 12)).foregroundStyle(muted).lineSpacing(3)
                VStack(spacing: 0) {
                    diagRow("设备型号", DeviceHeartbeat.modelIdentifier())
                    Divider().overlay(line)
                    diagRow("App 版本", FBService.appVersion)
                    Divider().overlay(line)
                    diagRow("当前节点", nodeNameForDiagnostics)
                    Divider().overlay(line)
                    diagRow("最近连接错误", lastErrorForDiagnostics)
                }
                .padding(.horizontal, 14).padding(.vertical, 4)
                .background(card)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(line, lineWidth: 1))
                HStack(alignment: .top, spacing: 7) {
                    Image(systemName: "lock").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color(red: 0.416, green: 0.663, blue: 0.569)).padding(.top, 2)
                    Text("不会上传浏览记录、定位或其他相册图片。").font(.system(size: 10)).foregroundStyle(dim).lineSpacing(2)
                }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(bg.ignoresSafeArea())
        .preferredColorScheme(.dark)
    }

    // MARK: - 数据流

    private func initialLoad() async {
        slowLoading = false
#if DEBUG
        // UI 测试专用：用确定性数据渲染会话页并截图，不访问后端、不发送任何消息。
        // 任何 UI 测试/演示启动都不访问真实后端：显式演示模式按环境变量，未指定时默认渲染新建表单演示数据。
        if isUITestingBypass() {
            let demo = ProcessInfo.processInfo.environment["MYVPN_UITEST_FEEDBACK_DEMO"] ?? ""
            loadFeedbackDemo(mode: demo.isEmpty ? "form" : demo)
            return
        }
#endif
        // 进入反馈页先按后台 feedbackClientCacheDays 清理过期文本/附件缓存（0=永久保留）。
        FeedbackCache.pruneExpired()
        // 1) 本地磁盘缓存优先：立即展示上次会话内容（E2EE 仍是密文，用 Keychain 线程密钥在本机解密），不等网络。
        var hasCache = false
        if let cachedTypes = FBService.cachedTypes(), !cachedTypes.isEmpty {
            types = cachedTypes
            if categoryId == 0 { categoryId = cachedTypes.first?.id ?? 0 }
            hasCache = true
        }
        if let cachedThreads = FBService.cachedThreads() {
            hasCache = true
            threads = cachedThreads
            let targetId = initialThreadId > 0 ? initialThreadId : cachedThreads.first?.id
            if let targetId {
                if !showCachedThread(targetId), let cachedThread = cachedThreads.first(where: { $0.id == targetId }) {
                    activeThread = cachedThread
                    messages = []
                    showNew = false
                }
            } else {
                // 缓存明确记录“没有会话”（例如刚注册的新用户）：直接进新建表单。
                showNew = true
                activeThread = nil
                messages = []
            }
        }
        if hasCache {
            didLoad = true
            errorMessage = nil
        }
        // 2) 后台静默刷新：成功则替换为最新并落盘；有缓存时失败不打扰用户（保留缓存内容）。
        do {
            let freshTypes = try await FBService.types()
            types = freshTypes
            if categoryId == 0 || !freshTypes.contains(where: { $0.id == categoryId }) {
                categoryId = freshTypes.first?.id ?? 0
            }
        } catch {
            if !hasCache { errorMessage = fbReadableError(error) }
        }
        do {
            let freshThreads = try await FBService.threads()
            let previouslyKnownIDs = Set(threads.map(\.id))
            let freshThreadIDs = Set(freshThreads.map(\.id))
            // 对「本地缓存有但 fresh 列表没进前 100」的 thread 逐条查会话详情：仅确认 400 VALIDATION_ERROR「反馈会话不存在」才删除；
            // 200（仍存在，只是超出 100 条）/网络错误/5xx 一律保留缓存文本+附件。绝不依据 /unread 或 closed 状态删缓存。
            let confirmedDeleted = await FBService.pruneMissingThreads(knownIDs: previouslyKnownIDs, freshIDs: freshThreadIDs)
            if !confirmedDeleted.isEmpty { FBAttachmentMemoryCache.removeAll() }
            let displayedCachedID = activeThread?.id
            if let displayedCachedID, confirmedDeleted.contains(displayedCachedID) {
                // 服务端已清理的会话：不能再让缓存内容留在界面；回到最新会话或新建反馈。
                activeThread = nil
                messages = []
                attachmentStates = [:]
                attachmentRetryTokens = [:]
                clearAttachments()
                reply = ""
                toolHint = nil
            }
            threads = freshThreads
            if let displayedCachedID, !confirmedDeleted.contains(displayedCachedID), !freshThreadIDs.contains(displayedCachedID) {
                // 旧会话只是排到前 100 之外但详情仍 200：保留当前缓存展示并静默刷新详情。
                await openThread(displayedCachedID, silentFailure: true)
            } else if initialThreadId > 0, !confirmedDeleted.contains(initialThreadId) {
                await openThread(initialThreadId, silentFailure: hasCache && displayedCachedID == initialThreadId)
            } else if let first = freshThreads.first {
                await openThread(first.id, silentFailure: hasCache && displayedCachedID == first.id)
            } else {
                showNew = true
                activeThread = nil
                messages = []
            }
        } catch {
            if !hasCache { errorMessage = fbReadableError(error) }
        }
        didLoad = true
        await refreshE2EEStatus()
        // 按后台 client-config.feedback.feedbackClientCacheDays 清理过期本地缓存（0=永久保留）。
        FeedbackCache.pruneExpired()
    }

    private func refreshE2EEStatus() async {
        guard !isDemoMode else { return }
        do {
            let admins = try await FBService.adminE2EEKeys()
            e2eeKeyCount = admins.count
            if admins.isEmpty {
                e2eeStatusError = nil
            } else if admins.contains(where: { RSA.publicKey(fromJWK: $0.publicKey) == nil }) {
                // 公钥存在但无法解析：如实告知，不能当作「已启用端到端加密」。
                e2eeStatusError = FBError.adminKeyInvalid.localizedDescription
            } else {
                e2eeStatusError = nil
            }
        } catch {
            e2eeKeyCount = 0
            e2eeStatusError = fbReadableError(error)
        }
        e2eeChecked = true
    }

#if DEBUG
    /// 只在 Debug + `-uiTesting` + `MYVPN_UITEST_FEEDBACK_DEMO` 同时满足时生效；Release 编译为空。
    /// mode: "server" 普通会话 / "e2ee" 加密会话 / "e2ee-issue" 加密会话但本机解不开部分消息 / "form" 新建表单（加密状态为已启用）
    ///       / "closed" 普通会话·已结束 / "closed-e2ee" E2EE 会话·已结束（权限都开着，用于验证关闭后工具仍全部只读）。
    private func loadFeedbackDemo(mode: String) {
        isDemoMode = true
        let e2ee = mode == "e2ee" || mode == "e2ee-issue" || mode == "closed-e2ee"
        let closed = mode == "closed" || mode == "closed-e2ee"
        let videoDemo = mode == "video"
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let now = Date()
        let t0 = formatter.string(from: now.addingTimeInterval(-360))
        let t1 = formatter.string(from: now.addingTimeInterval(-300))
        let t2 = formatter.string(from: now.addingTimeInterval(-240))
        types = [
            FBType(id: 1, name: "连接失败"),
            FBType(id: 2, name: "速度慢"),
            FBType(id: 3, name: "节点不可用"),
            FBType(id: 4, name: "通知问题"),
            FBType(id: 5, name: "其他")
        ]
        categoryId = 1
        if mode == "form" {
            threads = []
            activeThread = nil
            messages = []
            showNew = true
            errorMessage = nil
            socketConnected = false
            socketConnecting = false
            e2eeChecked = true
            e2eeKeyCount = 1
            e2eeStatusError = nil
            demoPlainReason = nil
            didLoad = true
            return
        }
        let thread = FBThread(
            id: 1024, categoryName: "连接失败", deviceModel: "iPhone Air", appVersion: FBService.appVersion,
            platform: "ios", nodeName: "US-Reality", filePermissionImage: true, filePermissionFile: closed && e2ee,
            filePermissionVideo: closed && e2ee, fileMaxMB: 5, videoMaxMB: 30, lastError: "节点握手超时",
            encryptionMode: e2ee ? "e2ee" : "server", createdAt: t0,
            updatedAt: t2,
            lastMessage: closed ? "只有 US-Reality 连不上，其他节点可以。截图给你看。" : "看到了，日志显示节点握手超时，我们已经处理。已为你打开图片发送权限，可以继续补充截图。",
            lastMessageSender: closed ? "user" : "admin", lastMessageAt: t2, lastMessageType: "", unreadUser: closed ? 0 : 1,
            status: closed ? "closed" : "pending"
        )
        threads = [thread]
        activeThread = thread
        messages = [
            FBMessage(id: 1, sender: "admin", body: "你好，已收到你的反馈。是只有这个节点失败，还是所有节点都连接不上？", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t0, userReadAt: nil, ciphertext: "", nonce: ""),
            FBMessage(id: 2, sender: "user", body: "只有 US-Reality 连不上，其他节点可以。截图给你看。", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t1, userReadAt: nil, ciphertext: "", nonce: ""),
            FBMessage(id: 3, sender: "admin", body: "看到了，日志显示节点握手超时，我们已经处理。已为你打开图片发送权限，可以继续补充截图。", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t2, userReadAt: nil, ciphertext: "", nonce: "")
        ]
        if mode == "e2ee-issue" {
            messages = [
                FBMessage(id: 11, sender: "admin", body: "好的，我来帮你排查。", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t0, userReadAt: nil, ciphertext: "", nonce: ""),
                FBMessage(id: 12, sender: "admin", body: "", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t1, userReadAt: nil, ciphertext: "ZGVtby1jaXBoZXJ0ZXh0", nonce: "ZGVtby1ub25jZQ==", decryptIssue: .missingKey),
                FBMessage(id: 13, sender: "user", body: "", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t2, userReadAt: nil, ciphertext: "ZGVtby1jaXBoZXJ0ZXh0", nonce: "ZGVtby1ub25jZQ==", decryptIssue: .mismatch)
            ]
        }
        if videoDemo {
            // 内联视频缩略图 + 全屏播放演示：管理员与用户消息各一条视频，使用 App 内置样例 mp4（不访问网络）。
            messages = [
                FBMessage(id: 31, sender: "admin", body: "这是管理员发送的视频：", attachmentUrl: "", attachmentName: "", attachmentType: "", createdAt: t0, userReadAt: nil, ciphertext: "", nonce: ""),
                FBMessage(id: 32, sender: "admin", body: "", attachmentUrl: "https://example.invalid/demo-video.mp4", attachmentName: "demo-video.mp4", attachmentType: "video", createdAt: t1, userReadAt: nil, ciphertext: "", nonce: ""),
                FBMessage(id: 33, sender: "user", body: "", attachmentUrl: "https://example.invalid/demo-video-user.mp4", attachmentName: "demo-video-user.mp4", attachmentType: "video", createdAt: t2, userReadAt: nil, ciphertext: "", nonce: "")
            ]
            if let videoURL = Bundle.main.url(forResource: "demo-video", withExtension: "mp4"),
               let videoData = try? Data(contentsOf: videoURL) {
                attachmentStates[32] = .ready(FBPlainAttachment(name: "demo-video.mp4", mime: "video/mp4", type: "video", data: videoData, fileURL: videoURL))
                attachmentStates[33] = .ready(FBPlainAttachment(name: "demo-video-user.mp4", mime: "video/mp4", type: "video", data: videoData, fileURL: videoURL))
            }
        }
        if closed { messages = Array(messages.prefix(2)) }
        showNew = false
        errorMessage = nil
        socketConnected = true
        socketConnecting = false
        e2eeChecked = true
        e2eeKeyCount = e2ee ? 1 : 0
        e2eeStatusError = nil
        demoPlainReason = e2ee ? nil : "管理员尚未配置加密密钥"
        didLoad = true
    }
#endif

    private func startNewFeedback() {
        replyFocused = false
        stopSocket()
        showNew = true
        activeThread = nil
        messages = []
        errorMessage = nil
        toolHint = nil
        draft = ""
        reply = ""
        contact = ""
        demoPlainReason = nil
        attachmentStates = [:]
        attachmentRetryTokens = [:]
        clearAttachments()
        if !isDemoMode {
            e2eeChecked = false
            Task { await refreshE2EEStatus() }
        }
    }

    private func openThread(_ id: Int, silentFailure: Bool = false) async {
        if activeThread?.id != id {
            reply = ""
            toolHint = nil
            attachmentStates = [:]
            attachmentRetryTokens = [:]
            clearAttachments()
        }
        errorMessage = nil
        let ok = await loadThread(id, silent: silentFailure)
        if ok { connectSocket(threadId: id) }
        didLoad = true
    }

    /// 缓存命中的会话：解析线程详情 + 本机解密 E2EE 文本，立即填充界面。
    private func showCachedThread(_ id: Int) -> Bool {
        guard let (thread, items) = FBService.cachedThreadDetail(id) else { return false }
        applyThread(thread, items: items, threadId: id)
        errorMessage = nil
        return true
    }

    private func applyThread(_ thread: FBThread, items: [FBMessage], threadId: Int) {
        let plain = items.map { item -> FBMessage in
            guard !item.ciphertext.isEmpty else { return item }
            let opened = FBAES.open(item, threadId: threadId)
            return FBMessage(id: item.id, sender: item.sender, body: opened.text, attachmentUrl: item.attachmentUrl, attachmentName: item.attachmentName, attachmentType: item.attachmentType, createdAt: item.createdAt, userReadAt: item.userReadAt, ciphertext: item.ciphertext, nonce: item.nonce, attachmentNonce: item.attachmentNonce, attachmentEncrypted: item.attachmentEncrypted, decryptIssue: opened.issue)
        }
        activeThread = thread
        messages = plain
        showNew = false
    }

    @discardableResult private func loadThread(_ id: Int, silent: Bool = false) async -> Bool {
        do {
            let (thread, items) = try await FBService.threadDetail(id)
            applyThread(thread, items: items, threadId: id)
            errorMessage = nil
            return true
        } catch {
            if !silent { errorMessage = fbReadableError(error) }
            return false
        }
    }

    private func clearAttachments() {
        attachments = []
        attachmentName = ""
        attachmentMime = ""
        photoItem = nil
        videoItem = nil
    }

    /// 只有「管理员密钥可用 + 没有图片附件」才会直接走端到端加密。
    /// 其余情况必须先在表单上看到原因、并在提交时二次确认，绝不静默发送明文反馈。
    private func requestSubmit() {
        guard canSubmit else { return }
        if e2eeChecked {
            evaluateSubmit()
        } else {
            Task {
                await refreshE2EEStatus()
                evaluateSubmit()
            }
        }
    }

    private func evaluateSubmit() {
        guard canSubmit else { return }
        if e2eeChecked, e2eeStatusError == nil, e2eeKeyCount > 0, attachments.isEmpty {
            performSubmit(useE2EE: true, plainReason: "")
        } else {
            pendingPlainReason = plaintextReason()
            showPlaintextConfirm = true
        }
    }

    private func plaintextReason() -> String {
        if let error = e2eeStatusError { return error }
        if !e2eeChecked { return appText("尚未确认端到端加密配置") }
        if e2eeKeyCount == 0 { return appText("管理员尚未配置加密密钥") }
        if !attachments.isEmpty { return appText("图片附件不支持端到端加密") }
        return appText("端到端加密暂不可用")
    }

    private func performSubmit(useE2EE: Bool, plainReason: String) {
        guard categoryId > 0, !sending else { return }
        let note = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !note.isEmpty else { return }
        let contactValue = contact.trimmingCharacters(in: .whitespacesAndNewlines)
        let image = attachments.first
        sending = true
        Task {
            do {
                var id = 0
                if useE2EE {
                    guard image == nil else { throw FBError.attachmentsDisabled }
                    guard FBKeychain.isWritable() else { throw FBError.keychainFailed }
                    let aes = SymmetricKey(size: .bits256)
                    id = try await FBService.createE2EE(categoryId: categoryId, description: note, contact: contactValue, aes: aes)
                    guard FBKeychain.save(id: id, key: aes.withUnsafeBytes { Data($0) }) else { throw FBError.keychainFailed }
                } else {
                    var attachmentKey: String? = nil
                    if let image {
                        // 附件直传 OSS（不经后端中转）：先申请预签名，再 PUT 原始字节；失败保留草稿、联系方式与已选图片。
                        uploadingAttachment = true
                        defer { uploadingAttachment = false }
                        attachmentKey = try await FBService.uploadAttachment(purpose: "thread", threadId: nil, kind: "image", filename: "image.jpg", mime: "image/jpeg", data: image)
                    }
                    id = try await FBService.create(categoryId: categoryId, description: note, contact: contactValue, attachmentKey: attachmentKey)
                    if !plainReason.isEmpty {
                        UserDefaults.standard.set(plainReason, forKey: "feedback.plainReason.\(id)")
                    }
                }
                draft = ""
                contact = ""
                demoPlainReason = nil
                clearAttachments()
                await openThread(id)
                refreshThreads()
            } catch let error as FBError {
            errorMessage = appText("提交失败：") + error.localizedDescription
                switch error {
                case .attachmentsDisabled, .keychainFailed, .uploadFailed:
                    break
                default:
                    await refreshE2EEStatus()
                }
            } catch {
            errorMessage = appText("提交失败：") + fbReadableError(error)
            }
            sending = false
        }
    }

    private func sendMessage(_ thread: FBThread) {
        let body = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !sending, !body.isEmpty || !attachments.isEmpty else { return }
        // C-17：已结束会话一律不发（不加密、不 presign、不 PUT、不发消息）。
        guard thread.status != "closed", activeThread?.status != "closed" else {
            errorMessage = appText("会话已结束，如有新问题请新建反馈")
            return
        }
        guard socketConnected else {
            // C-16：离线时不发请求、不清草稿，只提示；重连成功后按钮自动恢复。
            errorMessage = appText("连接已断开，正在重连…请稍候再发送")
            return
        }
        sending = true
        let imageData = attachments.first
        let name = attachmentName
        let mime = attachmentMime
        Task {
            do {
                if thread.encryptionMode == "e2ee" {
                    // E2EE：文本与附件都用线程密钥 AES-256-GCM 加密。附件先封成 MVFB v1（名字/MIME/类型/大小 + 原始字节），
                    // 再把密文直传 OSS；OSS 只拿到密文，文件名与原 MIME 不出本机。
                    var textCipher: String? = nil
                    var textNonce: String? = nil
                    if !body.isEmpty {
                        let (cipher, nonce) = try FBAES.encrypt(body, threadId: thread.id)
                        textCipher = cipher
                        textNonce = nonce
                    }
                    var attachmentKey: String? = nil
                    var attachmentNonce: String? = nil
                    var attachmentType: String? = nil
                    if let imageData {
                        let kind = uploadKind(for: mime)
                        let rawMime = mime.isEmpty ? defaultMime(kind: kind) : mime.lowercased()
                        let rawName = name.isEmpty ? defaultFileName(kind: kind) : name
                        uploadingAttachment = true
                        defer { uploadingAttachment = false }
                        let bundle = try FBArchive.pack(name: rawName, mime: rawMime, type: kind, payload: imageData)
                        let sealed = try FBAES.sealData(bundle, threadId: thread.id)
                        // presign 的 size = 最终 PUT 的密文字节数；mime 固定 application/octet-stream；filename 只是占位（真实名字在加密头里）。
                        let key = try await FBService.uploadAttachment(purpose: "message", threadId: thread.id, kind: kind, filename: "encrypted.bin", mime: "application/octet-stream", data: sealed.cipher)
                        attachmentKey = key
                        attachmentNonce = sealed.nonce
                        attachmentType = kind
                    }
                    try await FBService.sendEncrypted(threadId: thread.id, deviceId: FBService.deviceId, ciphertext: textCipher, nonce: textNonce, attachmentKey: attachmentKey, attachmentNonce: attachmentNonce, attachmentType: attachmentType)
                } else {
                    var attachmentKey: String? = nil
                    if let imageData {
                        // 附件直传 OSS：按 MIME 归类 image / video / file；失败保留草稿与待发附件，不产生乐观气泡。
                        let kind = uploadKind(for: mime)
                        let safeMime = mime.isEmpty ? "application/octet-stream" : mime
                        let safeName = name.isEmpty ? "attachment" : name
                        uploadingAttachment = true
                        defer { uploadingAttachment = false }
                        attachmentKey = try await FBService.uploadAttachment(purpose: "message", threadId: thread.id, kind: kind, filename: safeName, mime: safeMime, data: imageData)
                    }
                    try await FBService.send(threadId: thread.id, body: body, attachmentKey: attachmentKey)
                }
                reply = ""
                clearAttachments()
                replyFocused = false
                sendSocket(["type": "typing", "threadId": thread.id, "isTyping": false])
                await loadThread(thread.id)
            } catch let error as FBError {
                if case .threadClosed = error {
                    // 服务端已判定会话结束（WS 事件可能晚到/漏收）：立即切只读、收起错误横幅并同步列表；不重试、不回落明文。
                    replyFocused = false
                    applyThreadStatusEvent(threadId: thread.id, status: "closed")
                    errorMessage = nil
                    refreshThreads()
                } else {
            errorMessage = appText("发送失败：") + fbReadableError(error)
                }
            } catch {
            errorMessage = appText("发送失败：") + fbReadableError(error)
            }
            sending = false
        }
    }

    private func defaultMime(kind: String) -> String {
        switch kind {
        case "image": return "image/jpeg"
        case "video": return "video/quicktime"
        default: return "application/octet-stream"
        }
    }

    private func defaultFileName(kind: String) -> String {
        switch kind {
        case "image": return "photo.jpg"
        case "video": return "video.mov"
        default: return "attachment.bin"
        }
    }

    private func loadPhoto(_ item: PhotosPickerItem?) {
        guard let item else { return }
        Task {
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else {
                    errorMessage = appText("无法读取所选图片，请重新选择")
                    return
                }
                guard let prepared = prepareImage(data) else {
                    errorMessage = appText("图片压缩后仍超过 3MB，请重新选择")
                    return
                }
                attachments = [prepared]
                attachmentName = "image.jpg"
                attachmentMime = "image/jpeg"
                videoItem = nil
                errorMessage = nil
            } catch {
                errorMessage = appText("读取图片失败，请重试")
            }
        }
    }

    private func loadVideo(_ item: PhotosPickerItem?) {
        guard let item else { return }
        let limitMB = activeThread?.videoMaxMB ?? 30
        Task {
            do {
                guard let data = try await item.loadTransferable(type: Data.self), !data.isEmpty else {
                    errorMessage = appText("无法读取所选视频，请重新选择")
                    return
                }
                guard data.count <= limitMB * 1024 * 1024 else {
                    errorMessage = appTextFormat("视频不能超过 %lldMB", limitMB)
                    return
                }
                let type = item.supportedContentTypes.first(where: { $0.conforms(to: .movie) && $0.preferredMIMEType != nil })
                let rawMime = type?.preferredMIMEType ?? "video/quicktime"
                let ext: String
                let mime: String
                if rawMime == "video/mp4" {
                    ext = "mp4"; mime = "video/mp4"
                } else if rawMime == "video/webm" {
                    ext = "webm"; mime = "video/webm"
                } else {
                    // 服务端只把 mp4 / quicktime / webm 识别为视频，其余相册视频按 QuickTime 归类。
                    ext = "mov"; mime = "video/quicktime"
                }
                attachments = [data]
                attachmentName = "video.\(ext)"
                attachmentMime = mime
                photoItem = nil
                errorMessage = nil
            } catch {
                errorMessage = appText("读取视频失败，请重试")
            }
        }
    }

    private func handleFileImport(_ result: Result<URL, Error>) {
        guard let thread = activeThread else { return }
        guard case .success(let url) = result else {
            errorMessage = appText("选择文件失败，请重试")
            return
        }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let ext = url.pathExtension.lowercased()
        let type = UTType(filenameExtension: ext)
        let resourceSize = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        let name = url.lastPathComponent
        do {
            // 文件选择器选到的图片（含 HEIC 等）：重编码为 JPEG（≤3MB，同时剥离 EXIF），与相册选图一致。
            if let type, type.conforms(to: .image) {
                guard resourceSize <= 40 * 1024 * 1024 else {
                    errorMessage = appText("图片过大，请选择 3MB 以内的 JPG / PNG / WebP")
                    return
                }
                let data = try readCoordinatedFile(url)
                guard let prepared = prepareImage(data) else {
                    errorMessage = appText("图片压缩后仍超过 3MB，请重新选择")
                    return
                }
                attachments = [prepared]
                attachmentName = "image.jpg"
                attachmentMime = "image/jpeg"
                photoItem = nil
                videoItem = nil
                errorMessage = nil
                return
            }
            // 视频：按后端允许的 MP4 / MOV / WebM 归类（其余保持原 MIME，由 presign 返回可读拒绝原因）。
            if let type, type.conforms(to: .movie) {
                guard resourceSize <= thread.videoMaxMB * 1024 * 1024 else {
                    errorMessage = appTextFormat("视频不能超过 %lldMB", thread.videoMaxMB)
                    return
                }
                let data = try readCoordinatedFile(url)
                guard data.count <= thread.videoMaxMB * 1024 * 1024 else {
                    errorMessage = appTextFormat("视频不能超过 %lldMB", thread.videoMaxMB)
                    return
                }
                attachments = [data]
                attachmentName = name.isEmpty ? "video.mov" : name
                if ext == "mp4" { attachmentMime = "video/mp4" }
                else if ext == "mov" { attachmentMime = "video/quicktime" }
                else if ext == "webm" { attachmentMime = "video/webm" }
                else { attachmentMime = type.preferredMIMEType ?? "video/quicktime" }
            } else {
                let limit = thread.fileMaxMB * 1024 * 1024
                guard resourceSize <= limit else {
                    errorMessage = appTextFormat("文件不能超过 %lldMB", thread.fileMaxMB)
                    return
                }
                let data = try readCoordinatedFile(url)
                guard !data.isEmpty else {
                    errorMessage = appText("文件内容为空，请重新选择")
                    return
                }
                guard data.count <= limit else {
                    errorMessage = appTextFormat("文件不能超过 %lldMB", thread.fileMaxMB)
                    return
                }
                attachments = [data]
                attachmentName = name.isEmpty ? "attachment" : name
                attachmentMime = type?.preferredMIMEType ?? "application/octet-stream"
            }
            photoItem = nil
            videoItem = nil
            errorMessage = nil
        } catch {
            errorMessage = appText("读取文件失败，请重试")
        }
    }

    /// 通过 NSFileCoordinator 读取文件选择器返回的安全作用域 URL（Files/iCloud/第三方提供者直接 Data(contentsOf:) 可能失败）。
    private func readCoordinatedFile(_ url: URL) throws -> Data {
        var coordinatorError: NSError?
        var readError: Error?
        var result: Data?
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(readingItemAt: url, options: [], error: &coordinatorError) { coordinatedURL in
            do {
                result = try Data(contentsOf: coordinatedURL, options: [.mappedIfSafe])
            } catch {
                readError = error
            }
        }
        if let result { return result }
        if let readError { throw readError }
        if let coordinatorError { throw coordinatorError }
        throw CocoaError(.fileReadUnknown)
    }

    // MARK: - WebSocket

    private func connectSocket(threadId: Int) {
        guard !RuntimeEnvironment.isUITesting else { return }
        stopSocket()
        let generation = socketGeneration
        socketConnecting = true
        Task {
            do {
                let ticket = try await FBService.ticket()
                guard socketGeneration == generation else { return }
                guard !ticket.isEmpty else {
                    socketConnecting = false
                    scheduleSocketReconnect(threadId: threadId, generation: generation)
                    return
                }
                let base = ServiceEndpoint.backendBase
                    .replacingOccurrences(of: "https://", with: "wss://")
                    .replacingOccurrences(of: "http://", with: "ws://")
                guard let encoded = ticket.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed), let url = URL(string: base + "/ws/feedback?ticket=" + encoded) else {
                    socketConnecting = false
                    return
                }
                let task = URLSession.shared.webSocketTask(with: url)
                socket = task
                task.resume()
                Task {
                    while socketGeneration == generation {
                        sendRaw(task, ["type": "presence", "threadId": threadId, "inChat": true])
                        try? await Task.sleep(nanoseconds: 5_000_000_000)
                    }
                }
                Task { await receiveLoop(task, generation: generation, threadId: threadId) }
            } catch {
                if socketGeneration == generation {
                    socketConnected = false
                    socketConnecting = false
                    scheduleSocketReconnect(threadId: threadId, generation: generation)
                }
            }
        }
    }

    private func scheduleSocketReconnect(threadId: Int, generation: UUID) {
        Task {
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard socketGeneration == generation else { return }
            connectSocket(threadId: threadId)
        }
    }

    private func stopSocket() {
        socketGeneration = UUID()
        socketConnected = false
        socketConnecting = false
        socket?.cancel(with: .normalClosure, reason: nil)
        socket = nil
    }

    private func receiveLoop(_ task: URLSessionWebSocketTask, generation: UUID, threadId: Int) async {
        while socketGeneration == generation {
            do {
                let message = try await task.receive()
                guard socketGeneration == generation else { break }
                let data: Data? = {
                    if case .string(let text) = message { return text.data(using: .utf8) }
                    if case .data(let payload) = message { return payload }
                    return nil
                }()
                guard let data, let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                let type = root["type"] as? String ?? ""
                if type == "connected" {
                    socketConnected = true
                    socketConnecting = false
                    // 断线期间可能错过 thread.closed / reopened 事件：重连后补拉一次当前会话与列表状态。
                    if let currentId = activeThread?.id, !showNew {
                        await loadThread(currentId)
                    }
                    refreshThreads()
                    continue
                }
                if type == "pong" { continue }
                // 会话结束 / 重开（C-17）：即时切换只读态，再用服务端详情与列表校准。
                if ["thread.closed", "thread.reopened", "thread.reopen", "thread.status"].contains(type) {
                    let eventThreadId = (root["threadId"] as? NSNumber)?.intValue ?? (((root["thread"] as? [String: Any])?["id"]) as? NSNumber)?.intValue
                    var newStatus = root["status"] as? String
                    if newStatus == nil { newStatus = (root["thread"] as? [String: Any])?["status"] as? String }
                    if newStatus == nil {
                        if type == "thread.closed" { newStatus = "closed" }
                        else if type == "thread.reopened" || type == "thread.reopen" { newStatus = "open" }
                    }
                    if let eventThreadId, let status = newStatus, !status.isEmpty {
                        applyThreadStatusEvent(threadId: eventThreadId, status: status)
                        if eventThreadId == activeThread?.id, !showNew {
                            await loadThread(eventThreadId)
                        }
                        refreshThreads()
                    }
                    continue
                }
                if ["message.new", "thread.read", "thread.permissions", "thread.e2ee"].contains(type), let eventThreadId = (root["threadId"] as? NSNumber)?.intValue {
                    // 只刷新当前正在查看的会话，避免别的会话事件把界面切走。
                    if eventThreadId == activeThread?.id, !showNew {
                        await loadThread(eventThreadId)
                    }
                }
            } catch {
                break
            }
        }
        if socketGeneration == generation {
            socketConnected = false
            socketConnecting = false
            scheduleSocketReconnect(threadId: threadId, generation: generation)
        }
    }

    /// 把 WS 会话状态事件落到当前会话与列表缓存：closed 立即切只读（清待发附件/焦点/工具提示），其它状态恢复可写。
    private func applyThreadStatusEvent(threadId: Int, status: String) {
        if var active = activeThread, active.id == threadId {
            active.status = status
            activeThread = active
            if status == "closed" {
                replyFocused = false
                toolHint = nil
                errorMessage = nil
                clearAttachments()
            }
        }
        if let index = threads.firstIndex(where: { $0.id == threadId }) {
            threads[index].status = status
        }
    }

    /// 用户自行结束会话：POST /api/feedback/threads/:id/close {deviceId}。
    /// 成功（含幂等 changed=false）后按服务端返回的 thread 切只读并刷新列表；403 USER_CLOSE_DISABLED 隐藏按钮并提示；409 THREAD_CLOSED 直接按已结束处理。
    private func endThread(_ thread: FBThread) async {
        guard !closingThread, thread.status != "closed" else { return }
        replyFocused = false
        toolHint = nil
        if isDemoMode {
            // UI 测试演示：不访问后端，直接在本地切到已结束态用于截图/交互验证。
            applyThreadStatusEvent(threadId: thread.id, status: "closed")
            return
        }
        closingThread = true
        defer { closingThread = false }
        do {
            let updated = try await FBService.closeThread(id: thread.id)
            if var active = activeThread, active.id == thread.id {
                if let updated { active = updated } else { active.status = "closed" }
                activeThread = active
            }
            if let index = threads.firstIndex(where: { $0.id == thread.id }) {
                if let updated { threads[index] = updated } else { threads[index].status = "closed" }
            }
            errorMessage = nil
            clearAttachments()
            refreshThreads()
        } catch let error as FBError {
            switch error {
            case .userCloseDisabled(let message):
                userCloseEnabled = false
                errorMessage = message
            case .threadClosed(_):
                applyThreadStatusEvent(threadId: thread.id, status: "closed")
                errorMessage = nil
                refreshThreads()
            default:
                errorMessage = appText("结束会话失败：") + fbReadableError(error)
            }
        } catch {
            errorMessage = appText("结束会话失败：") + fbReadableError(error)
        }
    }

    private func sendSocket(_ payload: [String: Any]) {
        guard let task = socket else { return }
        sendRaw(task, payload)
    }

    private func sendRaw(_ task: URLSessionWebSocketTask, _ payload: [String: Any]) {
        if let data = try? JSONSerialization.data(withJSONObject: payload), let text = String(data: data, encoding: .utf8) {
            task.send(.string(text)) { _ in }
        }
    }
}

/// 气泡圆角：三个角 16pt，靠己方底部的一角收小到 5pt（用户右下 / 管理员左下）。
private struct FBBubbleShape: Shape {
    enum SmallCorner: Equatable { case bottomLeading, bottomTrailing }
    let small: SmallCorner

    func path(in rect: CGRect) -> Path {
        if #available(iOS 17.0, *) {
            return UnevenRoundedRectangle(
                topLeadingRadius: 16,
                bottomLeadingRadius: small == .bottomLeading ? 5 : 16,
                bottomTrailingRadius: small == .bottomTrailing ? 5 : 16,
                topTrailingRadius: 16,
                style: .continuous
            ).path(in: rect)
        }
        return RoundedRectangle(cornerRadius: 16, style: .continuous).path(in: rect)
    }
}

/// 相册选图统一转成 JPEG 并压到 3MB 以内：服务端只接受 JPG / PNG / WebP，
/// 而 iOS 相册常见 HEIC，直接原样上传会导致后台无法预览。
private func prepareImage(_ data: Data) -> Data? {
    guard let image = UIImage(data: data) else { return nil }
    let limit = 3 * 1024 * 1024
    var candidate = image
    let longest = max(image.size.width, image.size.height)
    if longest > 2048 {
        let scale = 2048 / longest
        let target = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        candidate = UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }
    let qualities: [CGFloat] = [0.86, 0.76, 0.66, 0.56, 0.46, 0.36]
    for quality in qualities {
        if let jpeg = candidate.jpegData(compressionQuality: quality), jpeg.count <= limit { return jpeg }
    }
    return nil
}
