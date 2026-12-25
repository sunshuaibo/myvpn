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
    @FocusState private var replyFocused: Bool
    private let bg = Color(red: 0.02, green: 0.035, blue: 0.03)
    private let card = Color(red: 0.055, green: 0.09, blue: 0.08)
    private let line = Color.white.opacity(0.10)
    private let accent = Color(red: 0.23, green: 0.89, blue: 0.64)
    private let muted = Color(red: 0.55, green: 0.65, blue: 0.61)

    var body: some View {
        ZStack {
            RadialGradient(colors: [Color(red: 0.05, green: 0.24, blue: 0.18).opacity(0.42), bg], center: .topTrailing, startRadius: 10, endRadius: 460).ignoresSafeArea()
            VStack(spacing: 0) {
                topBar
                if showNew { newForm } else if let thread = activeThread { chat(thread) } else { startView }
            }
        }
        .preferredColorScheme(.dark)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("完成") { replyFocused = false }.foregroundStyle(accent) } }
        .task { await initialLoad() }
        .onDisappear { replyFocused = false; stopSocket() }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            Button { replyFocused = false; if showNew || activeThread != nil { showNew = false; activeThread = nil; Task { await initialLoad() } } else { dismissPage() } } label: {
                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color(red: 0.86, green: 0.96, blue: 0.92)).frame(width: 38, height: 38).background(Color.white.opacity(0.06)).clipShape(Circle())
            }
            Text("问题反馈").font(.system(size: 18, weight: .bold)).foregroundStyle(.white)
            Spacer()
            if let thread = activeThread, thread.encryptionMode == "e2ee" {
                Label("端到端加密", systemImage: "lock.fill").font(.system(size: 10, weight: .semibold)).foregroundStyle(accent).padding(.horizontal, 9).padding(.vertical, 5).background(accent.opacity(0.10)).clipShape(Capsule()).overlay(Capsule().stroke(accent.opacity(0.2), lineWidth: 1))
            } else if !showNew {
                Button("新建反馈") { replyFocused = false; showNew = true; activeThread = nil; messages = [] }.font(.system(size: 12, weight: .semibold)).foregroundStyle(accent)
            }
        }.padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 8)
    }

    private var startView: some View {
        VStack(spacing: 14) {
            Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 38)).foregroundStyle(accent)
            Text("遇到问题了吗？").font(.headline).foregroundStyle(.white)
            Text("选一个问题类型，简单描述一下。我们会带上必要的连接诊断信息，帮你尽快排查。").font(.footnote).foregroundStyle(muted).multilineTextAlignment(.center).padding(.horizontal, 32)
            Button("新建问题反馈") { showNew = true }.font(.subheadline.weight(.semibold)).foregroundStyle(Color.black).padding(.horizontal, 20).frame(height: 44).background(accent).clipShape(RoundedRectangle(cornerRadius: 14))
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var newForm: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("遇到什么问题了吗？").font(.system(size: 26, weight: .heavy)).foregroundStyle(.white)
                Text("选一个问题类型，简单描述一下。我们会带上必要的连接诊断信息。").font(.footnote).foregroundStyle(muted).lineSpacing(3)
                if let errorMessage { Text(errorMessage).font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55)) }
                glassCard {
                    VStack(alignment: .leading, spacing: 10) {
                        sectionTitle("问题类型", hint: "必选")
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 92), spacing: 8)], spacing: 8) {
                            ForEach(types) { type in
                                Button { categoryId = type.id } label: { Text(type.name).font(.system(size: 12, weight: categoryId == type.id ? .bold : .medium)).foregroundStyle(categoryId == type.id ? Color.black : muted).frame(maxWidth: .infinity).frame(height: 34).background(categoryId == type.id ? accent : Color.white.opacity(0.035)).clipShape(RoundedRectangle(cornerRadius: 11)).overlay(RoundedRectangle(cornerRadius: 11).stroke(categoryId == type.id ? Color.clear : line, lineWidth: 1)) }
                            }
                        }.onAppear { if categoryId == 0 { categoryId = types.first?.id ?? 0 } }
                    }
                }
                glassCard {
                    VStack(alignment: .leading, spacing: 0) {
                        TextEditor(text: $reply).font(.system(size: 14)).scrollContentBackground(.hidden).background(Color.clear).frame(minHeight: 120).foregroundStyle(.white).overlay(alignment: .topLeading) { if reply.isEmpty { Text("请描述一下具体现象，例如：什么时候开始、操作了什么、有没有错误提示……").font(.footnote).foregroundStyle(muted).padding(.top, 8).padding(.leading, 5).allowsHitTesting(false) } }
                        Divider().overlay(line)
                        HStack { Text("已输入 \(reply.count) 字").font(.system(size: 10)).foregroundStyle(muted); Spacer(); Text("最多 500 字").font(.system(size: 10)).foregroundStyle(muted) }.padding(.top, 7)
                    }
                }
                glassCard { HStack(spacing: 8) { Image(systemName: "envelope").foregroundStyle(muted); TextField("联系方式", text: $contact).foregroundStyle(.white); Text("选填").font(.caption2).foregroundStyle(muted) } }
                glassCard {
                    VStack(alignment: .leading, spacing: 10) {
                        sectionTitle("图片附件", hint: "单张，可选")
                        PhotosPicker(selection: $photoItem, matching: .images) { HStack(spacing: 10) { Image(systemName: attachments.isEmpty ? "plus" : "photo").foregroundStyle(accent); Text(attachments.isEmpty ? "添加一张图片" : "已选择图片 · 点击更换").font(.system(size: 13, weight: .semibold)).foregroundStyle(.white); Spacer(); Text("JPG / PNG / WebP\n≤ 3MB").font(.system(size: 10)).foregroundStyle(muted).multilineTextAlignment(.trailing) }.padding(12).frame(maxWidth: .infinity).background(Color.white.opacity(0.035)).clipShape(RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(line, lineWidth: 1)) }
                        .onChange(of: photoItem) { item in Task { if let data = try? await item?.loadTransferable(type: Data.self) { if let prepared = prepareImage(data) { attachments = [prepared]; attachmentName = "image.jpg"; attachmentMime = "image/jpeg" } else { errorMessage = "图片压缩后仍超过 3MB，请重新选择" } } } }
                        if !attachments.isEmpty { Button("移除图片") { attachments = []; photoItem = nil }.font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55)) }
                    }
                }
                HStack(spacing: 10) { Image(systemName: "waveform.path.ecg").foregroundStyle(Color(red: 0.65, green: 0.72, blue: 1)); VStack(alignment: .leading, spacing: 3) { Text("附带诊断信息").font(.system(size: 12, weight: .semibold)).foregroundStyle(.white); Text("设备型号、App 版本、当前节点、最近连接错误").font(.system(size: 10)).foregroundStyle(muted) }; Spacer(); Text("自动附带").font(.system(size: 9, weight: .semibold)).foregroundStyle(accent).padding(.horizontal, 7).padding(.vertical, 4).background(accent.opacity(0.09)).clipShape(Capsule()) }.padding(12).background(card.opacity(0.85)).clipShape(RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(line, lineWidth: 1))
                Label("不会上传浏览记录、定位或其他相册图片。", systemImage: "lock").font(.system(size: 10)).foregroundStyle(muted).padding(.horizontal, 3)
                Button { submitNew() } label: { HStack(spacing: 7) { Image(systemName: "paperplane.fill"); Text(sending ? "提交中…" : "提交反馈") }.font(.system(size: 15, weight: .bold)).foregroundStyle(Color.black).frame(maxWidth: .infinity, minHeight: 52).background(LinearGradient(colors: [Color(red: 0.42, green: 0.95, blue: 0.76), Color(red: 0.18, green: 0.82, blue: 0.60)], startPoint: .topLeading, endPoint: .bottomTrailing)).clipShape(RoundedRectangle(cornerRadius: 16)) }.disabled(sending || reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || categoryId == 0).opacity((sending || reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || categoryId == 0) ? 0.5 : 1)
                Text("提交后我们会尽快查看 · MyVPN 支持").font(.system(size: 9)).foregroundStyle(muted).frame(maxWidth: .infinity)
                if let errorMessage { Text(errorMessage).font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55)) }
            }.padding(.horizontal, 16).padding(.bottom, 24)
        }.scrollDismissesKeyboard(.interactively)
    }

    private func glassCard<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content().padding(14).frame(maxWidth: .infinity, alignment: .leading).background(LinearGradient(colors: [Color(red: 0.075, green: 0.12, blue: 0.105), card.opacity(0.95)], startPoint: .topLeading, endPoint: .bottomTrailing)).clipShape(RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).stroke(line, lineWidth: 1))
    }

    private func sectionTitle(_ title: String, hint: String) -> some View {
        HStack { HStack(spacing: 7) { Circle().fill(accent).frame(width: 6, height: 6); Text(title).font(.system(size: 12, weight: .bold)).foregroundStyle(.white) }; Spacer(); Text(hint).font(.system(size: 10)).foregroundStyle(muted) }
    }

    private func chat(_ thread: FBThread) -> some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) { Text("\(thread.categoryName) · \(thread.deviceModel)").font(.system(size: 12, weight: .semibold)).foregroundStyle(.white); Text("管理员在线 · 实时会话").font(.system(size: 9)).foregroundStyle(muted) }
                Spacer()
                if thread.encryptionMode == "e2ee" { Label("端到端加密", systemImage: "lock.fill").font(.system(size: 9, weight: .semibold)).foregroundStyle(accent).padding(.horizontal, 8).padding(.vertical, 4).background(accent.opacity(0.09)).clipShape(Capsule()) }
            }.padding(.horizontal, 16).padding(.bottom, 8)
            ScrollView {
                LazyVStack(spacing: 10) {
                    if thread.encryptionMode == "e2ee" { Label("端到端加密 · 仅你和管理员可读", systemImage: "lock.fill").font(.system(size: 9, weight: .semibold)).foregroundStyle(accent).padding(.horizontal, 10).padding(.vertical, 5).background(accent.opacity(0.08)).clipShape(Capsule()).overlay(Capsule().stroke(accent.opacity(0.18), lineWidth: 1)).padding(.vertical, 2) }
                    ForEach(messages) { messageRow($0) }
                }.padding(.horizontal, 12).padding(.vertical, 10)
            }.scrollDismissesKeyboard(.immediately).onTapGesture { replyFocused = false }
            if let errorMessage { Text(errorMessage).font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55)).padding(.horizontal, 14).padding(.vertical, 4) }
            VStack(spacing: 6) {
                if !attachments.isEmpty { HStack { Label(attachmentName, systemImage: "paperclip").font(.caption).foregroundStyle(accent); Spacer(); Button("移除") { attachments = []; photoItem = nil }.font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55)) }.padding(.horizontal, 4) }
                HStack(spacing: 7) {
                    if thread.filePermissionImage && thread.encryptionMode != "e2ee" { PhotosPicker(selection: $photoItem, matching: .images) { Image(systemName: "photo").font(.system(size: 15, weight: .semibold)).foregroundStyle(accent).frame(width: 34, height: 34).background(accent.opacity(0.08)).clipShape(RoundedRectangle(cornerRadius: 11)) }.onChange(of: photoItem) { item in Task { if let data = try? await item?.loadTransferable(type: Data.self), let prepared = prepareImage(data) { attachments = [prepared]; attachmentName = "image.jpg"; attachmentMime = "image/jpeg" } } } }
                    if thread.filePermissionFile && thread.encryptionMode != "e2ee" { Button { showFileImporter = true } label: { Image(systemName: "paperclip").font(.system(size: 15, weight: .semibold)).foregroundStyle(accent).frame(width: 34, height: 34).background(accent.opacity(0.08)).clipShape(RoundedRectangle(cornerRadius: 11)) }.fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.item]) { result in if case .success(let url) = result { let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }; if let data = try? Data(contentsOf: url) { let limit = thread.fileMaxMB * 1024 * 1024; if data.count > limit { errorMessage = "文件不能超过 \(thread.fileMaxMB)MB" } else { attachments = [data]; attachmentName = url.lastPathComponent; attachmentMime = "application/octet-stream" } } } } }
                    TextField("输入消息…", text: $reply, axis: .vertical).lineLimit(1...4).font(.system(size: 13)).foregroundStyle(.white).focused($replyFocused).submitLabel(.send).onSubmit { replyFocused = false; sendMessage(thread) }.onChange(of: reply) { value in sendSocket(["type": "typing", "threadId": thread.id, "isTyping": !value.isEmpty]) }.padding(.horizontal, 12).padding(.vertical, 10).background(Color(red: 0.04, green: 0.065, blue: 0.055)).clipShape(RoundedRectangle(cornerRadius: 16)).overlay(RoundedRectangle(cornerRadius: 16).stroke(line, lineWidth: 1))
                    Button { sendMessage(thread) } label: { Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(Color(red: 0.02, green: 0.12, blue: 0.08)).frame(width: 36, height: 36).background(accent).clipShape(RoundedRectangle(cornerRadius: 12)) }.disabled(sending || (reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && attachments.isEmpty))
                }
                HStack { Text("WebSocket 已连接").font(.system(size: 9)).foregroundStyle(muted); Spacer(); Text(thread.encryptionMode == "e2ee" ? "端到端加密已启用" : "未开启端到端加密").font(.system(size: 9)).foregroundStyle(muted) }.padding(.horizontal, 4)
            }.padding(.horizontal, 12).padding(.top, 9).padding(.bottom, 10).background(LinearGradient(colors: [Color.black.opacity(0.1), bg], startPoint: .top, endPoint: .bottom))
        }
    }

    @ViewBuilder private func messageRow(_ message: FBMessage) -> some View {
        let mine = message.sender == "user"
        VStack(alignment: mine ? .trailing : .leading, spacing: 3) {
            VStack(alignment: .leading, spacing: 5) {
                if !mine { Label("MyVPN 管理员", systemImage: "person.crop.circle.fill").font(.system(size: 9, weight: .semibold)).foregroundStyle(muted) }
                if !message.body.isEmpty { Text(message.body).font(.system(size: 13)).foregroundStyle(mine ? Color(red: 0.02, green: 0.10, blue: 0.07) : Color(red: 0.89, green: 0.95, blue: 0.92)).lineSpacing(3) }
                if !message.attachmentUrl.isEmpty, let url = URL(string: FBServiceBase + message.attachmentUrl) {
                    if message.attachmentType == "image" {
                        AsyncImage(url: url) { phase in
                            if let image = phase.image { image.resizable().scaledToFit().frame(maxWidth: 230).clipShape(RoundedRectangle(cornerRadius: 12)) }
                            else if phase.error != nil { Text("图片加载失败").font(.caption).foregroundStyle(Color(red: 1, green: 0.55, blue: 0.55)) }
                            else { ProgressView().tint(accent).frame(width: 160, height: 90) }
                        }
                    } else { Link((message.attachmentType == "video" ? "视频：" : "附件：") + message.attachmentName, destination: url).font(.caption).foregroundStyle(mine ? Color.black : accent) }
                }
                if mine { Text(String(message.createdAt.prefix(16)).replacingOccurrences(of: "T", with: " ")).font(.system(size: 8)).foregroundStyle(Color(red: 0.04, green: 0.25, blue: 0.18).opacity(0.75)).frame(maxWidth: .infinity, alignment: .trailing) }
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(mine ? AnyShapeStyle(LinearGradient(colors: [Color(red: 0.40, green: 0.94, blue: 0.73), Color(red: 0.20, green: 0.85, blue: 0.63)], startPoint: .topLeading, endPoint: .bottomTrailing)) : AnyShapeStyle(LinearGradient(colors: [Color(red: 0.09, green: 0.145, blue: 0.125), Color(red: 0.055, green: 0.095, blue: 0.08)], startPoint: .topLeading, endPoint: .bottomTrailing)))
            .clipShape(RoundedRectangle(cornerRadius: 17))
            .overlay(RoundedRectangle(cornerRadius: 17).stroke(mine ? Color.clear : line, lineWidth: 1))
            if !mine { Text("管理员 · " + String(message.createdAt.prefix(16)).replacingOccurrences(of: "T", with: " ")).font(.system(size: 9)).foregroundStyle(muted).padding(.horizontal, 4) }
        }.frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }

    private var FBServiceBase: String { ServiceEndpoint.backendBase }

    private func dismissPage() {
        if let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap({ $0.windows }).first(where: { $0.isKeyWindow }), let nav = window.rootViewController?.findNavigationController() { nav.popViewController(animated: true) } else { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
    }

    private func initialLoad() async {
        do {
            types = try await FBService.types(); if categoryId == 0 { categoryId = types.first?.id ?? 0 }
            threads = try await FBService.threads()
            if initialThreadId > 0 { await openThread(initialThreadId) } else if let first = threads.first { await openThread(first.id) } else { showNew = true }
        } catch { errorMessage = error.localizedDescription }
    }

    private func openThread(_ id: Int) async {
        do {
            let (thread, items) = try await FBService.threadDetail(id)
            let plain = items.map { item -> FBMessage in guard !item.ciphertext.isEmpty else { return item }; return FBMessage(id: item.id, sender: item.sender, body: FBAES.decrypt(item, threadId: id), attachmentUrl: item.attachmentUrl, attachmentName: item.attachmentName, attachmentType: item.attachmentType, createdAt: item.createdAt, userReadAt: item.userReadAt, ciphertext: item.ciphertext, nonce: item.nonce) }
            activeThread = thread; messages = plain; showNew = false; errorMessage = nil; await FBService.markRead(id); connectSocket(threadId: id)
        } catch { errorMessage = error.localizedDescription }
    }

    private func submitNew() {
        guard categoryId > 0 else { return }; sending = true
        Task {
            do {
                var id = 0
                let admins = try await FBService.adminE2EEKeys()
                if attachments.isEmpty && !admins.isEmpty, let aes = try? SymmetricKey(size: .bits256) { id = try await FBService.createE2EE(categoryId: categoryId, description: reply, contact: contact, aes: aes); FBKeychain.save(id: id, key: aes.withUnsafeBytes { Data($0) }) } else { id = try await FBService.create(categoryId: categoryId, description: reply, contact: contact, image: attachments.first) }
                reply = ""; contact = ""; attachments = []; await openThread(id)
            } catch { errorMessage = error.localizedDescription }; sending = false
        }
    }

    private func sendMessage(_ thread: FBThread) {
        let body = reply.trimmingCharacters(in: .whitespacesAndNewlines); sending = true
        Task {
            do {
                if thread.encryptionMode == "e2ee" { if !attachments.isEmpty { throw FBError.attachmentsDisabled }; let (cipher, nonce) = try FBAES.encrypt(body, threadId: thread.id); try await FBService.sendEncrypted(threadId: thread.id, deviceId: FBService.deviceId, ciphertext: cipher, nonce: nonce) } else { try await FBService.send(threadId: thread.id, body: body, attachment: attachments.first, filename: attachmentName, mime: attachmentMime) }
                reply = ""; attachments = []; photoItem = nil; replyFocused = false; sendSocket(["type": "typing", "threadId": thread.id, "isTyping": false]); await openThread(thread.id)
            } catch { errorMessage = error.localizedDescription }; sending = false
        }
    }

    private func connectSocket(threadId: Int) {
        stopSocket(); let generation = UUID(); socketGeneration = generation
        Task {
            do { let ticket = try await FBService.ticket(); guard let url = URL(string: ServiceEndpoint.backendBase.replacingOccurrences(of: "https://", with: "wss://") + "/ws/feedback?ticket=" + (ticket.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "")) else { return }; let task = URLSession.shared.webSocketTask(with: url); socket = task; task.resume(); Task { while socketGeneration == generation, let task = socket { sendRaw(task, ["type": "presence", "threadId": threadId, "inChat": true]); try? await Task.sleep(nanoseconds: 5_000_000_000) } }; Task { await receiveLoop(task, generation: generation) } } catch { }
    }

    private func stopSocket() { socket?.cancel(with: .normalClosure, reason: nil); socket = nil }

    private func receiveLoop(_ task: URLSessionWebSocketTask, generation: UUID) async {
        while socketGeneration == generation {
            do { let message = try await task.receive(); let data: Data? = { if case .string(let text) = message { return text.data(using: .utf8) } else if case .data(let data) = message { return data }; return nil }(); guard let data, let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }; let type = root["type"] as? String ?? ""; if ["message.new", "thread.read", "thread.permissions"].contains(type) { if let threadId = (root["threadId"] as? NSNumber)?.intValue { await openThread(threadId) } } } catch { break }
        }
    }

    private func sendSocket(_ payload: [String: Any]) { guard let task = socket else { return }; sendRaw(task, payload) }
    private func sendRaw(_ task: URLSessionWebSocketTask, _ payload: [String: Any]) { if let data = try? JSONSerialization.data(withJSONObject: payload), let text = String(data: data, encoding: .utf8) { task.send(.string(text)) { _ in } } }
}

private extension UIViewController {
    func findNavigationController() -> UINavigationController? {
        if let nav = self as? UINavigationController { return nav }
        if let nav = presentedViewController?.findNavigationController() { return nav }
        return parent?.findNavigationController()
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
