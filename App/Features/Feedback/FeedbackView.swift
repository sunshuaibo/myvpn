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
struct FBMessage: Identifiable {
    let id: Int
    let sender: String
    let body: String
    let attachmentUrl: String
    let attachmentName: String
    let attachmentType: String
    let createdAt: String
    let userReadAt: String?
    let ciphertext: String
    let nonce: String
}
struct FBThread {
    let id: Int
    let categoryName: String
    let deviceModel: String
    let filePermissionImage: Bool
    let filePermissionFile: Bool
    let filePermissionVideo: Bool
    let fileMaxMB: Int
    let videoMaxMB: Int
    let lastError: String
    let encryptionMode: String
}


enum FBError: Error { case noAdminKey, cryptoFailed, attachmentsDisabled }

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
    private static func query(_ id: Int) -> [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "thread-\(id)"] }
    static func save(id: Int, key: Data) {
        var q = query(id); q[kSecValueData as String] = key; q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemDelete(query(id) as CFDictionary); SecItemAdd(q as CFDictionary, nil)
    }
    static func load(id: Int) -> Data? {
        var q = query(id); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }
}

enum FBAES {
    static func encrypt(_ text: String, threadId: Int) throws -> (String, String) {
        guard let raw = FBKeychain.load(id: threadId), let key = try? SymmetricKey(data: raw) else { throw FBError.cryptoFailed }
        let box = try AES.GCM.seal(Data(text.utf8), using: key)
        return ((box.ciphertext + box.tag).base64EncodedString(), Data(box.nonce).base64EncodedString())
    }
    static func decrypt(_ message: FBMessage, threadId: Int) -> String {
        guard let raw = FBKeychain.load(id: threadId), let key = try? SymmetricKey(data: raw),
              let nonceData = Data(base64Encoded: message.nonce), let all = Data(base64Encoded: message.ciphertext), all.count >= 16 else { return "[端到端加密消息，本机密钥不可用]" }
        do {
            let nonce = try AES.GCM.Nonce(data: nonceData)
            let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: all.dropLast(16), tag: all.suffix(16))
            return String(decoding: try AES.GCM.open(box, using: key), as: UTF8.self)
        } catch { return "[无法解密该消息]" }
    }
}

enum FBService {
    private static let base = ServiceEndpoint.backendBase
    static var deviceId: String { DeviceHeartbeat.deviceID() }

    static func json(_ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> [String: Any] {
        guard let url = URL(string: base + path) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 20
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw URLError(.badServerResponse) }
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    static func types() async throws -> [FBType] {
        let root = try await json("/api/feedback/types")
        return (root["items"] as? [[String: Any]] ?? []).compactMap { item in
            guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
            return FBType(id: id, name: item["name"] as? String ?? "其他")
        }
    }

    static func threads() async throws -> [FBThread] {
        let root = try await json("/api/feedback/threads?deviceId=" + q(deviceId))
        return (root["items"] as? [[String: Any]] ?? []).compactMap(parseThread(from:))
    }

    static func threadDetail(_ id: Int) async throws -> (FBThread, [FBMessage]) {
        let root = try await json("/api/feedback/threads/\(id)?deviceId=" + q(deviceId))
        guard let raw = root["thread"] as? [String: Any], let thread = parseThread(from: raw) else { throw URLError(.cannotParseResponse) }
        let messages = (root["messages"] as? [[String: Any]] ?? []).compactMap(message(from:))
        return (thread, messages)
    }

    static func ticket() async throws -> String {
        let root = try await json("/api/feedback/ws-ticket", method: "POST", body: ["deviceId": deviceId])
        return root["ticket"] as? String ?? ""
    }

    static func create(categoryId: Int, description: String, contact: String, image: Data?) async throws -> Int {
        var fields: [(String, String)] = [
            ("deviceId", deviceId), ("categoryId", String(categoryId)), ("description", description), ("contact", contact),
            ("platform", "ios"), ("appVersion", appVersion), ("deviceModel", DeviceHeartbeat.modelIdentifier()),
            ("nodeName", UserDefaults.standard.string(forKey: "vpn.lastNodeName") ?? ""), ("lastError", AppGroup.defaults.string(forKey: "vpn.lastError") ?? "")
        ]
        let root = try await multipart(path: "/api/feedback/threads", fields: &fields, file: image.map { ($0, "image.jpg", "image/jpeg") })
        guard let thread = root["thread"] as? [String: Any], let id = (thread["id"] as? NSNumber)?.intValue else { throw URLError(.cannotParseResponse) }
        return id
    }

    static func send(threadId: Int, body: String, attachment: Data?, filename: String?, mime: String) async throws {
        if let attachment {
            var fields: [(String, String)] = [("deviceId", deviceId), ("body", body)]
            _ = try await multipart(path: "/api/feedback/threads/\(threadId)/messages", fields: &fields, file: (attachment, filename ?? "attachment", mime))
        } else {
            _ = try await json("/api/feedback/threads/\(threadId)/messages", method: "POST", body: ["deviceId": deviceId, "body": body])
        }
    }

    static func markRead(_ id: Int) async {
        _ = try? await json("/api/feedback/threads/\(id)/read", method: "POST", body: ["deviceId": deviceId])
    }

    static func adminE2EEKeys() async throws -> [(Int, String)] {
        let root = try await json("/api/feedback/e2ee/keys")
        return (root["items"] as? [[String: Any]] ?? []).compactMap { item in
            guard let id = (item["id"] as? NSNumber)?.intValue, let key = item["publicKey"] as? String else { return nil }
            return (id, key)
        }
    }

    static func createE2EE(categoryId: Int, description: String, contact: String, aes: SymmetricKey) async throws -> Int {
        let admins = try await adminE2EEKeys()
        guard !admins.isEmpty else { throw FBError.noAdminKey }
        var envelopes: [[String: Any]] = []
        for (id, pub) in admins {
            guard let publicKey = RSA.publicKey(fromJWK: pub), let cipher = SecKeyCreateEncryptedData(publicKey, .rsaEncryptionOAEPSHA256, aes.withUnsafeBytes { Data($0) } as CFData, nil) as Data? else { continue }
            envelopes.append(["adminKeyId": id, "ephemeralKey": "rsa-oaep-256", "nonce": Data((0..<12).map { _ in UInt8.random(in: 0...255) }).base64EncodedString(), "ciphertext": cipher.base64EncodedString()])
        }
        let box = try AES.GCM.seal(Data(description.utf8), using: aes)
        let payload: [String: Any] = ["deviceId": deviceId, "categoryId": categoryId, "contact": contact, "platform": "ios", "appVersion": appVersion, "deviceModel": DeviceHeartbeat.modelIdentifier(), "envelopes": envelopes, "ciphertext": (box.ciphertext + box.tag).base64EncodedString(), "nonce": Data(box.nonce).base64EncodedString()]
        let root = try await json("/api/feedback/threads/e2ee", method: "POST", body: payload)
        guard let thread = root["thread"] as? [String: Any], let id = (thread["id"] as? NSNumber)?.intValue else { throw URLError(.cannotParseResponse) }
        return id
    }

    static func enableE2EE(threadId: Int, aes: SymmetricKey, deviceId: String) async throws {
        let admins = try await adminE2EEKeys()
        guard !admins.isEmpty else { throw FBError.noAdminKey }
        var envelopes: [[String: Any]] = []
        for (id, pub) in admins {
            guard let publicKey = RSA.publicKey(fromJWK: pub) else { continue }
            var error: Unmanaged<CFError>?
            guard let cipher = SecKeyCreateEncryptedData(publicKey, .rsaEncryptionOAEPSHA256, aes.withUnsafeBytes { Data($0) } as CFData, &error) as Data? else { throw FBError.cryptoFailed }
            envelopes.append(["adminKeyId": id, "ephemeralKey": "rsa-oaep-256", "nonce": Data((0..<12).map { _ in UInt8.random(in: 0...255) }).base64EncodedString(), "ciphertext": cipher.base64EncodedString()])
        }
        _ = try await json("/api/feedback/threads/\(threadId)/e2ee", method: "POST", body: ["deviceId": deviceId, "envelopes": envelopes])
    }

    static func sendEncrypted(threadId: Int, deviceId: String, ciphertext: String, nonce: String) async throws {
        _ = try await json("/api/feedback/threads/\(threadId)/messages", method: "POST", body: ["deviceId": deviceId, "ciphertext": ciphertext, "nonce": nonce])
    }

    private static var appVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.39" }
    private static func q(_ value: String) -> String { value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "" }
    private static func parseThread(from item: [String: Any]) -> FBThread? {
        guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
        return FBThread(id: id, categoryName: item["categoryName"] as? String ?? "其他", deviceModel: item["deviceModel"] as? String ?? "iPhone",
                        filePermissionImage: item["filePermissionImage"] as? Bool ?? false, filePermissionFile: item["filePermissionFile"] as? Bool ?? false,
                        filePermissionVideo: item["filePermissionVideo"] as? Bool ?? false, fileMaxMB: (item["fileMaxMB"] as? NSNumber)?.intValue ?? 5,
                        videoMaxMB: (item["videoMaxMB"] as? NSNumber)?.intValue ?? 30, lastError: item["lastError"] as? String ?? "", encryptionMode: item["encryptionMode"] as? String ?? "server")
    }
    private static func message(from item: [String: Any]) -> FBMessage? {
        guard let id = (item["id"] as? NSNumber)?.intValue else { return nil }
        return FBMessage(id: id, sender: item["sender"] as? String ?? "user", body: item["body"] as? String ?? "",
                         attachmentUrl: item["attachmentUrl"] as? String ?? "", attachmentName: item["attachmentName"] as? String ?? "",
                         attachmentType: item["attachmentType"] as? String ?? "", createdAt: item["createdAt"] as? String ?? "",
                         userReadAt: item["userReadAt"] as? String, ciphertext: item["ciphertext"] as? String ?? "", nonce: item["nonce"] as? String ?? "")
    }

    private static func multipart(path: String, fields: inout [(String, String)], file: (Data, String, String)?) async throws -> [String: Any] {
        guard let url = URL(string: base + path) else { throw URLError(.badURL) }
        let boundary = "----MyVPNBoundary\(UUID().uuidString)"
        var body = Data()
        func append(_ string: String) { body.append(string.data(using: .utf8)!) }
        for (key, value) in fields {
            append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n")
        }
        if let (data, filename, mime) = file {
            append("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\nContent-Type: \(mime)\r\n\r\n")
            body.append(data); append("\r\n")
        }
        append("--\(boundary)--\r\n")
        var request = URLRequest(url: url); request.httpMethod = "POST"; request.timeoutInterval = 60
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw URLError(.badServerResponse) }
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
}

@MainActor
struct FeedbackView: View {
    var initialThreadId: Int = 0
    @State private var types: [FBType] = []
    @State private var threads: [FBThread] = []
    @State private var activeThread: FBThread?
    @State private var messages: [FBMessage] = []
    @State private var showNew = false
    @State private var reply = ""
    @State private var categoryId = 0
    @State private var contact = ""
    @State private var errorMessage: String?
    @State private var sending = false
    @State private var attachments: [Data] = []
    @State private var attachmentName = ""
    @State private var attachmentMime = ""
    @State private var photoItem: PhotosPickerItem?
    @State private var showFileImporter = false
    @State private var socket: URLSessionWebSocketTask?
    @State private var socketGeneration = UUID()

    var body: some View {
        Group {
            if showNew { newForm } else if let thread = activeThread { chat(thread) } else { startView }
        }
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle("问题反馈")
        .navigationBarTitleDisplayMode(.inline)
        .task { await initialLoad() }
        .onDisappear { stopSocket() }
    }

    private var startView: some View {
        VStack(spacing: 16) {
            Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 42)).foregroundStyle(Theme.accent)
            Text("遇到问题了吗？").font(.headline)
            Text("提交问题后会带上设备与连接诊断信息，管理员回复会实时通知你。").font(.footnote).foregroundStyle(Theme.textSecondary).multilineTextAlignment(.center).padding(.horizontal, 36)
            Button("新建问题反馈") { showNew = true }.buttonStyle(.borderedProminent).tint(Theme.accent)
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var newForm: some View {
        Form {
            Section("问题类型") {
                Picker("类型", selection: $categoryId) {
                    ForEach(types) { type in Text(type.name).tag(type.id) }
                }.pickerStyle(.menu)
            }
            Section("问题描述") {
                TextEditor(text: $reply).frame(minHeight: 110).onChange(of: reply) { value in if value.count > 500 { reply = String(value.prefix(500)) } }
                TextField("联系方式（可选）", text: $contact)
            }
            Section("图片（可选，单张 ≤ 3MB）") {
                PhotosPicker(selection: $photoItem, matching: .images) { Label(attachments.isEmpty ? "选择一张图片" : "已选择图片 · 点击更换", systemImage: "photo") }
                    .onChange(of: photoItem) { item in
                        Task { if let data = try? await item?.loadTransferable(type: Data.self) { if let prepared = prepareImage(data) { attachments = [prepared]; attachmentName = "image.jpg"; attachmentMime = "image/jpeg" } else { errorMessage = "图片压缩后仍超过 3MB，请重新选择" } } }
                    }
                if !attachments.isEmpty { Button("移除图片", role: .destructive) { attachments = []; photoItem = nil } }
            }
            if let errorMessage { Text(errorMessage).foregroundStyle(.red).font(.footnote) }
            Section {
                Text("管理员配置加密密钥后，新反馈将自动启用端到端加密；加密会话暂不支持附件。").font(.caption).foregroundStyle(Theme.textSecondary)
                Button(sending ? "提交中…" : "提交反馈") { submitNew() }.disabled(sending || reply.trimmingCharacters(in: .whitespaces).isEmpty || types.isEmpty)
            }
        }.scrollDismissesKeyboard(.interactively)
    }

    private func chat(_ thread: FBThread) -> some View {
        VStack(spacing: 0) {
            HStack {
                Text("\(thread.categoryName) · \(thread.deviceModel)").font(.footnote.weight(.semibold))
                if thread.encryptionMode == "e2ee" { Text("🔒 端到端加密").font(.caption2).foregroundStyle(Theme.accent) }
                Spacer()
                Button("新建反馈") { showNew = true; activeThread = nil; messages = [] }.font(.footnote)
            }.padding(.horizontal, 16).padding(.vertical, 8)
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(messages) { message in
                        messageRow(message)
                    }
                }.padding(12)
            }.scrollDismissesKeyboard(.interactively)
            HStack(spacing: 8) {
                if thread.filePermissionImage {
                    PhotosPicker(selection: $photoItem, matching: .images) { Image(systemName: "photo") }.onChange(of: photoItem) { item in
                        Task { if let data = try? await item?.loadTransferable(type: Data.self), let prepared = prepareImage(data) { attachments = [prepared]; attachmentName = "image.jpg"; attachmentMime = "image/jpeg" } }
                    }
                }
                if thread.filePermissionFile {
                    Button { showFileImporter = true } label: { Image(systemName: "paperclip") }.fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.item]) { result in
                        if case .success(let url) = result { let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }; if let data = try? Data(contentsOf: url) { let limit = thread.fileMaxMB * 1024 * 1024; if data.count > limit { errorMessage = "文件不能超过 \(thread.fileMaxMB)MB" } else { attachments = [data]; attachmentName = url.lastPathComponent; attachmentMime = "application/octet-stream" } } }
                    }
                }
                TextField("输入消息…", text: $reply, axis: .vertical).lineLimit(1...4).textFieldStyle(.roundedBorder)
                    .onChange(of: reply) { value in sendSocket(["type": "typing", "threadId": thread.id, "isTyping": !value.isEmpty]) }
                Button { sendMessage(thread) } label: { Image(systemName: "arrow.up.circle.fill").font(.title2) }.disabled(sending || (reply.trimmingCharacters(in: .whitespaces).isEmpty && attachments.isEmpty))
            }.padding(10).background(Theme.surface)
            if let errorMessage { Text(errorMessage).foregroundStyle(.red).font(.caption).padding(.bottom, 4) }
        }
    }

    @ViewBuilder private func messageRow(_ message: FBMessage) -> some View {
        let mine = message.sender == "user"
        VStack(alignment: mine ? .trailing : .leading, spacing: 3) {
            VStack(alignment: .leading, spacing: 5) {
                if !message.body.isEmpty { Text(message.body).font(.subheadline).foregroundStyle(mine ? Color.black : Theme.textPrimary) }
                if !message.attachmentUrl.isEmpty, let url = URL(string: FBServiceBase + message.attachmentUrl) {
                    if message.attachmentType == "image" {
                        AsyncImage(url: url) { phase in
                            if let image = phase.image { image.resizable().scaledToFit().frame(maxWidth: 220).clipShape(RoundedRectangle(cornerRadius: 12)) }
                            else if phase.error != nil { Text("图片加载失败").font(.caption) }
                            else { ProgressView().frame(width: 160, height: 100) }
                        }
                    } else { Link((message.attachmentType == "video" ? "视频：" : "附件：") + message.attachmentName, destination: url).font(.caption) }
                }
            }.padding(mine ? 0 : 10).background(mine ? Color.clear : Theme.surface).clipShape(RoundedRectangle(cornerRadius: 14))
            Text((mine ? "我" : "管理员") + " · " + String(message.createdAt.prefix(16)).replacingOccurrences(of: "T", with: " ")).font(.caption2).foregroundStyle(Theme.textSecondary)
        }.frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }

    private var FBServiceBase: String { ServiceEndpoint.backendBase }

    private func initialLoad() async {
        do {
            types = try await FBService.types()
            if categoryId == 0 { categoryId = types.first?.id ?? 0 }
            threads = try await FBService.threads()
            if initialThreadId > 0 { await openThread(initialThreadId) }
            else if let first = threads.first { await openThread(first.id) }
            else { showNew = true }
        } catch { errorMessage = error.localizedDescription }
    }

    private func openThread(_ id: Int) async {
        do {
            let (thread, items) = try await FBService.threadDetail(id)
            let plain = items.map { item -> FBMessage in
                guard !item.ciphertext.isEmpty else { return item }
                return FBMessage(id: item.id, sender: item.sender, body: FBAES.decrypt(item, threadId: id), attachmentUrl: item.attachmentUrl, attachmentName: item.attachmentName, attachmentType: item.attachmentType, createdAt: item.createdAt, userReadAt: item.userReadAt, ciphertext: item.ciphertext, nonce: item.nonce)
            }
            activeThread = thread; messages = plain; showNew = false; errorMessage = nil
            await FBService.markRead(id)
            connectSocket(threadId: id)
        } catch { errorMessage = error.localizedDescription }
    }

    private func imageOrNilForE2EE() -> Data? { attachments.first }

    private func submitNew() {
        guard categoryId > 0 else { return }
        sending = true
        Task {
            do {
                var id = 0
                let admins = try await FBService.adminE2EEKeys()
                if attachments.isEmpty && !admins.isEmpty, let aes = try? SymmetricKey(size: .bits256) {
                    id = try await FBService.createE2EE(categoryId: categoryId, description: reply, contact: contact, aes: aes)
                    FBKeychain.save(id: id, key: aes.withUnsafeBytes { Data($0) })
                } else {
                    id = try await FBService.create(categoryId: categoryId, description: reply, contact: contact, image: attachments.first)
                }
                reply = ""; contact = ""; attachments = []; await openThread(id)
            }
            catch { errorMessage = error.localizedDescription }
            sending = false
        }
    }

    private func sendMessage(_ thread: FBThread) {
        let body = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        sending = true
        Task {
            do {
                if thread.encryptionMode == "e2ee" {
                    if !attachments.isEmpty { throw FBError.attachmentsDisabled }
                    let (cipher, nonce) = try FBAES.encrypt(body, threadId: thread.id)
                    try await FBService.sendEncrypted(threadId: thread.id, deviceId: FBService.deviceId, ciphertext: cipher, nonce: nonce)
                } else {
                    try await FBService.send(threadId: thread.id, body: body, attachment: attachments.first, filename: attachmentName, mime: attachmentMime)
                }
                reply = ""; attachments = []; photoItem = nil; sendSocket(["type": "typing", "threadId": thread.id, "isTyping": false])
                await openThread(thread.id)
            } catch { errorMessage = error.localizedDescription }
            sending = false
        }
    }

    private func connectSocket(threadId: Int) {
        stopSocket()
        let generation = UUID(); socketGeneration = generation
        Task {
            do {
                let ticket = try await FBService.ticket()
                guard let url = URL(string: ServiceEndpoint.backendBase.replacingOccurrences(of: "https://", with: "wss://") + "/ws/feedback?ticket=" + (ticket.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "")) else { return }
                let task = URLSession.shared.webSocketTask(with: url); socket = task; task.resume()
                Task {
                    while socketGeneration == generation, let task = socket {
                        sendRaw(task, ["type": "presence", "threadId": threadId, "inChat": true])
                        try? await Task.sleep(nanoseconds: 5_000_000_000)
                    }
                }
                Task { await receiveLoop(task, generation: generation) }
            } catch { }
        }
    }

    private func stopSocket() {
        socket?.cancel(with: .normalClosure, reason: nil); socket = nil
    }

    private func receiveLoop(_ task: URLSessionWebSocketTask, generation: UUID) async {
        while socketGeneration == generation {
            do {
                let message = try await task.receive()
                let data: Data? = { if case .string(let text) = message { return text.data(using: .utf8) } else if case .data(let data) = message { return data }; return nil }()
                guard let data, let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                let type = root["type"] as? String ?? ""
                if ["message.new", "thread.read", "thread.permissions"].contains(type) {
                    if let threadId = (root["threadId"] as? NSNumber)?.intValue { await openThread(threadId) }
                }
            } catch { break }
        }
    }

    private func sendSocket(_ payload: [String: Any]) { guard let task = socket else { return }; sendRaw(task, payload) }
    private func sendRaw(_ task: URLSessionWebSocketTask, _ payload: [String: Any]) {
        if let data = try? JSONSerialization.data(withJSONObject: payload), let text = String(data: data, encoding: .utf8) { task.send(.string(text)) { _ in } }
    }
}

private func prepareImage(_ data: Data) -> Data? {
    if data.count <= 3 * 1024 * 1024 { return data }
    guard let image = UIImage(data: data) else { return nil }
    for quality in stride(from: 0.88, through: 0.45, by: -0.1) {
        if let compressed = image.jpegData(compressionQuality: quality), compressed.count <= 3 * 1024 * 1024 { return compressed }
    }
    return nil
}
