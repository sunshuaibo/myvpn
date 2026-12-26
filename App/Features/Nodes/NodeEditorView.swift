import SwiftUI

/// 手动添加 / 编辑节点
@MainActor
struct NodeEditorView: View {
    @EnvironmentObject private var store: ConfigStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale

    @State private var draft: ProxyNode
    @State private var pasteLink = ""
    @State private var errorMessage: String?
    private let isNew: Bool

    init(node: ProxyNode?) {
        if let node {
            _draft = State(initialValue: node)
            isNew = false
        } else {
            _draft = State(initialValue: ProxyNode(
                name: "",
                proto: .vless,
                server: "",
                port: 443,
                flow: "xtls-rprx-vision",
                network: "tcp",
                tlsEnabled: true,
                fingerprint: "chrome",
                realityEnabled: true
            ))
            isNew = true
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        TextField("粘贴分享链接自动填充", text: $pasteLink)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("解析") { applyLink() }
                            .buttonStyle(.bordered)
                            .tint(Theme.accent)
                            .disabled(pasteLink.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                } footer: {
                    Text("支持 vless:// / vmess:// / trojan:// / hysteria2:// / ss:// / anytls://")
                }

                Section("基本信息") {
                    TextField("名称", text: $draft.name)
                    Picker("协议", selection: $draft.proto) {
                        ForEach(ProxyProtocol.allCases) { proto in
                            Text(proto.displayName).tag(proto)
                        }
                    }
                    TextField("服务器地址", text: $draft.server)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    HStack {
                        Text("端口")
                        Spacer()
                        TextField("443", value: $draft.port, format: .number)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 90)
                    }
                }

                protocolSection

                Section("TLS") {
                    if draft.proto == .vless || draft.proto == .vmess || draft.proto == .trojan {
                        Toggle("启用 TLS", isOn: $draft.tlsEnabled)
                    }
                    TextField("SNI（可为空）", text: Binding(
                        get: { draft.sni ?? "" },
                        set: { draft.sni = $0.isEmpty ? nil : $0 }
                    ))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                    if draft.proto == .vless {
                        Toggle("Reality", isOn: $draft.realityEnabled)
                        if draft.realityEnabled {
                            TextField("公钥 pbk", text: Binding(
                                get: { draft.publicKey ?? "" },
                                set: { draft.publicKey = $0.isEmpty ? nil : $0 }
                            ))
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            TextField("Short ID", text: Binding(
                                get: { draft.shortID ?? "" },
                                set: { draft.shortID = $0.isEmpty ? nil : $0 }
                            ))
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        }
                        TextField("uTLS 指纹（chrome / safari / firefox）", text: Binding(
                            get: { draft.fingerprint ?? "" },
                            set: { draft.fingerprint = $0.isEmpty ? nil : $0 }
                        ))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    }

                    if draft.proto == .anytls {
                        TextField("uTLS 指纹（chrome / safari / firefox）", text: Binding(
                            get: { draft.fingerprint ?? "" },
                            set: { draft.fingerprint = $0.isEmpty ? nil : $0 }
                        ))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        TextField("ALPN（逗号分隔，如 h2,http/1.1）", text: Binding(
                            get: { (draft.alpn ?? []).joined(separator: ",") },
                            set: { value in
                                let items = value.split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                                draft.alpn = items.isEmpty ? nil : items
                            }
                        ))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    }

                    Toggle("允许不安全证书", isOn: $draft.allowInsecure)
                }

                if draft.proto == .vless || draft.proto == .vmess || draft.proto == .trojan {
                    Section("传输") {
                        Picker("传输方式", selection: Binding(
                            get: { draft.network ?? "tcp" },
                            set: { draft.network = $0 }
                        )) {
                            Text("TCP").tag("tcp")
                            Text("WebSocket").tag("ws")
                            Text("gRPC").tag("grpc")
                        }
                        let network = draft.network ?? "tcp"
                        if network == "ws" {
                            TextField("路径 /path", text: Binding(
                                get: { draft.path ?? "" },
                                set: { draft.path = $0.isEmpty ? nil : $0 }
                            ))
                            TextField("Host 头", text: Binding(
                                get: { draft.host ?? "" },
                                set: { draft.host = $0.isEmpty ? nil : $0 }
                            ))
                        } else if network == "grpc" {
                            TextField("serviceName", text: Binding(
                                get: { draft.serviceName ?? "" },
                                set: { draft.serviceName = $0.isEmpty ? nil : $0 }
                            ))
                        }
                    }
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.danger)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .appScreenBackground()
            .listRowBackground(Theme.surface)
            .listRowSeparatorTint(Theme.divider)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(appLocalized(isNew ? "添加节点" : "编辑节点", locale: locale))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") { save() }
                        .disabled(draft.server.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("完成") { dismissKeyboard() }
                        .fontWeight(.semibold)
                }
            }
            .onChange(of: draft.proto) { newValue in
                if draft.port == 0 || draft.port == ProxyProtocol.vless.defaultPort {
                    draft.port = newValue.defaultPort
                }
                if newValue == .hysteria2 || newValue == .anytls {
                    draft.tlsEnabled = true
                    draft.realityEnabled = false
                }
            }
            .tint(Theme.accent)
        }
    }

    // MARK: - 协议专属字段

    @ViewBuilder
    private var protocolSection: some View {
        switch draft.proto {
        case .vless:
            Section("VLESS") {
                TextField("UUID", text: Binding(
                    get: { draft.uuid ?? "" },
                    set: { draft.uuid = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                TextField("flow（如 xtls-rprx-vision）", text: Binding(
                    get: { draft.flow ?? "" },
                    set: { draft.flow = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            }
        case .vmess:
            Section("VMess") {
                TextField("UUID", text: Binding(
                    get: { draft.uuid ?? "" },
                    set: { draft.uuid = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                HStack {
                    Text("alterId")
                    Spacer()
                    TextField("0", value: Binding(
                        get: { draft.alterId ?? 0 },
                        set: { draft.alterId = $0 }
                    ), format: .number)
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.trailing)
                    .frame(width: 80)
                }
                TextField("加密方式（auto / aes-128-gcm / chacha20-poly1305 / none）", text: Binding(
                    get: { draft.vmessSecurity ?? "auto" },
                    set: { draft.vmessSecurity = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            }
        case .trojan, .hysteria2, .anytls:
            Section(draft.proto.displayName) {
                TextField("密码", text: Binding(
                    get: { draft.password ?? "" },
                    set: { draft.password = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                if draft.proto == .hysteria2 {
                    TextField("混淆类型（如 salamander，可空）", text: Binding(
                        get: { draft.obfs ?? "" },
                        set: { draft.obfs = $0.isEmpty ? nil : $0 }
                    ))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    TextField("混淆密码", text: Binding(
                        get: { draft.obfsPassword ?? "" },
                        set: { draft.obfsPassword = $0.isEmpty ? nil : $0 }
                    ))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    TextField("上行 Mbps（可选）", value: Binding(
                        get: { draft.upMbps ?? 0 },
                        set: { draft.upMbps = $0 > 0 ? $0 : nil }
                    ), format: .number)
                    .keyboardType(.numberPad)
                    TextField("下行 Mbps（可选）", value: Binding(
                        get: { draft.downMbps ?? 0 },
                        set: { draft.downMbps = $0 > 0 ? $0 : nil }
                    ), format: .number)
                    .keyboardType(.numberPad)
                }
            }
        case .shadowsocks:
            Section("Shadowsocks") {
                TextField("加密方式（如 aes-256-gcm）", text: Binding(
                    get: { draft.method ?? "" },
                    set: { draft.method = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                TextField("密码", text: Binding(
                    get: { draft.password ?? "" },
                    set: { draft.password = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            }
        }
    }

    // MARK: - 行为

    private func applyLink() {
        let text = pasteLink.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let node = LinkParser.parse(text) else {
            errorMessage = "无法解析这条链接"
            return
        }
        draft = node
        if draft.name.isEmpty { draft.name = node.displayName }
        pasteLink = ""
        errorMessage = nil
    }

    private func save() {
        var node = draft
        node.name = node.name.trimmingCharacters(in: .whitespacesAndNewlines)
        if node.name.isEmpty { node.name = "\(node.server):\(node.port)" }
        node.server = node.server.trimmingCharacters(in: .whitespacesAndNewlines)

        guard node.isValid else {
            errorMessage = missingFieldHint(for: node)
            return
        }
        if isNew {
            store.add([node])
        } else {
            store.update(node)
        }
        dismiss()
    }

    private func missingFieldHint(for node: ProxyNode) -> String {
        switch node.proto {
        case .vless: return "请填写 UUID"
        case .vmess: return "请填写 UUID"
        case .trojan, .hysteria2, .anytls: return "请填写密码"
        case .shadowsocks: return "请填写加密方式和密码"
        }
    }
}
