import Foundation
import Libbox
import Network

/// App 进程内的临时 sing-box/libbox 测速核心（不创建 TUN、不改系统 VPN）：
/// 所有待测节点生成独立 outbounds，selector 组名为 "proxy"，本地 mixed 入站 + Clash API。
/// 通过 Clash API 切换节点，再用 URLSession 经 127.0.0.1:mixedPort 跑真实吞吐量；测完 stop() 释放。
@MainActor
final class LibboxSpeedTestCore {
    static let shared = LibboxSpeedTestCore()

    struct Endpoints: Sendable {
        let inboundPort: Int
        let clashPort: Int
        let secret: String
    }

    private var server: LibboxCommandServer?
    private var platform: SpeedTestLibboxPlatform?
    private(set) var running = false
    private(set) var inboundPort = 0
    private(set) var clashPort = 0
    private let secret = UUID().uuidString

    static func tag(index: Int, node: ProxyNode) -> String {
        "node-\(index)-\(node.id.uuidString)"
    }

    func start(nodes: [ProxyNode]) async throws -> Endpoints {
        stop()
        let base = Int.random(in: 22000...40000)
        inboundPort = base
        clashPort = base + 1
        let basePath = AppGroup.sharedDirectory.appendingPathComponent("SpeedTestCore", isDirectory: true)
        let workingPath = basePath.appendingPathComponent("Working", isDirectory: true)
        try FileManager.default.createDirectory(at: workingPath, withIntermediateDirectories: true)

        let setupOptions = LibboxSetupOptions()
        setupOptions.basePath = basePath.path
        setupOptions.workingPath = workingPath.path
        setupOptions.tempPath = NSTemporaryDirectory()
        setupOptions.logMaxLines = 100
        setupOptions.debug = false
        setupOptions.crashReportSource = "SpeedTestCore"
        setupOptions.appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        setupOptions.appMarketingVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        setupOptions.oomKillerEnabled = false
        setupOptions.powerReportEnabled = false
        var setupError: NSError?
        _ = LibboxSetup(setupOptions, &setupError)
        if let setupError { throw setupError }

        let config = try SingBoxConfigBuilder.buildSpeedTestConfig(nodes: nodes, inboundPort: inboundPort, clashPort: clashPort, secret: secret)
        let platform = SpeedTestLibboxPlatform()
        var serverError: NSError?
        let server = LibboxNewCommandServer(platform, platform, &serverError)
        if let serverError { throw serverError }
        guard let server else {
            throw NSError(domain: "MyVPNSpeedTestCore", code: 2, userInfo: [NSLocalizedDescriptionKey: "测速核心命令服务器为空"])
        }
        do {
            try server.start()
            try server.startOrReloadService(config, options: LibboxOverrideOptions())
        } catch {
            try? server.closeService()
            server.close()
            throw error
        }
        self.platform = platform
        self.server = server
        running = true

        // 等待 Clash API 就绪（服务可能在后台异步绑定端口）。
        let deadline = Date().addingTimeInterval(5)
        var ready = false
        while Date() < deadline {
            if Task.isCancelled { break }
            if await isClashReady() { ready = true; break }
            try? await Task.sleep(nanoseconds: 120_000_000)
        }
        guard ready else {
            stop()
            throw NSError(domain: "MyVPNSpeedTestCore", code: 3, userInfo: [NSLocalizedDescriptionKey: "测速核心启动超时"])
        }
        return Endpoints(inboundPort: inboundPort, clashPort: clashPort, secret: secret)
    }

    func stop() {
        if let server {
            try? server.closeService()
            server.close()
        }
        server = nil
        platform = nil
        running = false
    }

    /// 切换 selector 组的当前出站。
    func select(tag: String) async throws {
        let url = URL(string: "http://127.0.0.1:\(clashPort)/proxies/proxy")!
        var request = URLRequest(url: url, timeoutInterval: 5)
        request.httpMethod = "PUT"
        request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["name": tag])
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw NSError(domain: "MyVPNSpeedTestCore", code: 4, userInfo: [NSLocalizedDescriptionKey: "切换测速节点失败"])
        }
    }

    /// 通过 Clash API 对单个出站做 URLTest（真实 HTTP 请求，涵盖所有协议）。
    func urlTest(tag: String, url testURL: String, timeoutMilliseconds: Int = 5000) async -> LatencyTester.Outcome {
        guard var components = URLComponents(string: "http://127.0.0.1:\(clashPort)/proxies/\(tag.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? tag)/delay") else {
            return .failed
        }
        components.queryItems = [URLQueryItem(name: "url", value: testURL), URLQueryItem(name: "timeout", value: String(timeoutMilliseconds))]
        guard let url = components.url else { return .failed }
        var request = URLRequest(url: url, timeoutInterval: Double(timeoutMilliseconds) / 1000 + 3)
        request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else { return .failed }
            if http.statusCode == 200,
               let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let delay = object["delay"] as? Int {
                return .success(delay)
            }
            if http.statusCode == 408 || http.statusCode == 504 { return .timeout }
            return .failed
        } catch let error as URLError {
            if error.code == .timedOut { return .timeout }
            return .failed
        } catch {
            return .failed
        }
    }

    private func isClashReady() async -> Bool {
        let url = URL(string: "http://127.0.0.1:\(clashPort)/proxies")!
        var request = URLRequest(url: url, timeoutInterval: 1)
        request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        do {
            let (_, response) = try await URLSession.shared.data(for: request)
            return (response as? HTTPURLResponse)?.statusCode == 200
        } catch {
            return false
        }
    }
}
