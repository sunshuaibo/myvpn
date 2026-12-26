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
    private var socketPathToClean: String?

    static func tag(index: Int, node: ProxyNode) -> String {
        "node-\(index)-\(node.id.uuidString)"
    }

    func start(nodes: [ProxyNode]) async throws -> Endpoints {
        stop()
        var lastError: Error?
        for attempt in 1...2 {
            do {
                return try await startAttempt(nodes: nodes, attempt: attempt)
            } catch {
                if Task.isCancelled { break }
                lastError = error
                recordStartFailure(error)
                stop()
            }
        }
        throw lastError ?? NSError(domain: "MyVPNSpeedTestCore", code: 7, userInfo: [NSLocalizedDescriptionKey: "测速核心启动已取消"])
    }

    private func startAttempt(nodes: [ProxyNode], attempt: Int) async throws -> Endpoints {
        stop()
        let base = Int.random(in: 22000...40000)
        inboundPort = base
        clashPort = base + 1
        // iOS unix domain socket sun_path 上限 104 字节：Libbox 命令服务器固定使用 <basePath>/command.sock (13 字节)，
        // 因此 basePath 必须 <= 90 字节。App 自己的 tmp 目录 (/private/var/mobile/Containers/Data/Application/<UUID>/tmp)
        // 约 88 字节，完整 socket 约 101 字节，满足限制；绝不能用更长的 AppGroup/SpeedTestCore 子目录。
        // 只去尾部斜杠，必须保留前导 "/" 作为绝对路径（trimmingCharacters 会连前导斜杠一起删掉，
        // 导致 createDirectory 相对当前工作目录失败 NSCocoaError 513）。
        var tmpPath = NSTemporaryDirectory()
        while tmpPath.count > 1 && tmpPath.hasSuffix("/") { tmpPath.removeLast() }
        let rawTmpPath = tmpPath
        let absoluteSocket = tmpPath + "/command.sock"
        let socketLength = absoluteSocket.utf8.count
        var basePath = tmpPath
        var workingPath = tmpPath + "/w"
        if socketLength >= 104 {
            // 极少数环境 tmp 仍过长：chdir 到短 tmp 后用相对路径，使 unix socket 实际只传 "./command.sock"。
            guard FileManager.default.changeCurrentDirectoryPath(tmpPath) else {
                throw NSError(domain: "MyVPNSpeedTestCore", code: 5, userInfo: [NSLocalizedDescriptionKey: "无法进入测速临时目录"])
            }
            basePath = "."
            workingPath = "w"
        }
        try FileManager.default.createDirectory(atPath: workingPath, withIntermediateDirectories: true)
        let effectiveSocketLength = (basePath as NSString).appendingPathComponent("command.sock").utf8.count
        socketPathToClean = (basePath as NSString).appendingPathComponent("command.sock")
        let diagnostic = "attempt=\(attempt) base=\(basePath) tmp=\(rawTmpPath) socketLen=\(effectiveSocketLength) tmpSocketLen=\(socketLength) inbound=\(inboundPort) clash=\(clashPort)"
        AppGroup.defaults.set(diagnostic, forKey: "vpn.speedTestCore.lastStart")
        NSLog("[SpeedTestCore] %@", diagnostic)
        guard effectiveSocketLength < 104 else {
            throw NSError(domain: "MyVPNSpeedTestCore", code: 6, userInfo: [NSLocalizedDescriptionKey: "测速核心 socket 路径过长（\(effectiveSocketLength)≥104）"])
        }

        let setupOptions = LibboxSetupOptions()
        setupOptions.basePath = basePath
        setupOptions.workingPath = workingPath
        setupOptions.tempPath = rawTmpPath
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
        let deadline = Date().addingTimeInterval(3)
        var ready = false
        while Date() < deadline {
            if Task.isCancelled { break }
            if await isClashReady() { ready = true; break }
            try? await Task.sleep(nanoseconds: 120_000_000)
        }
        guard ready else {
            AppGroup.defaults.set(diagnostic + " ready=0 error=clash_api not ready within 3s", forKey: "vpn.speedTestCore.lastStart")
            stop()
            throw NSError(domain: "MyVPNSpeedTestCore", code: 3, userInfo: [NSLocalizedDescriptionKey: "测速核心在 3 秒内未就绪（Clash API /proxies 无响应）"])
        }
        // Clash API 就绪不代表 mixed 入站已监听：再对 127.0.0.1:inboundPort 做真实 TCP 自检。
        let mixedReady = await probeTCP(port: inboundPort, timeout: 1.5)
        let finalDiagnostic = diagnostic + " mixed=\(inboundPort) mixedReady=\(mixedReady ? 1 : 0) ready=1"
        AppGroup.defaults.set(finalDiagnostic, forKey: "vpn.speedTestCore.lastStart")
        NSLog("[SpeedTestCore] %@", finalDiagnostic)
        guard mixedReady else {
            throw NSError(domain: "MyVPNSpeedTestCore", code: 8, userInfo: [NSLocalizedDescriptionKey: "mixed 入站未监听（127.0.0.1:\(inboundPort) 连接失败）"])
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
        if let path = socketPathToClean {
            try? FileManager.default.removeItem(atPath: path)
            socketPathToClean = nil
        }
    }

    /// 启动/切换/API 失败时把完整错误摘要写入诊断记录，供行内「查看详情」与节点页「测速诊断」查看。
    func recordStartFailure(_ error: Error) {
        let previous = AppGroup.defaults.string(forKey: "vpn.speedTestCore.lastStart") ?? "base=unknown"
        let line = previous + " error=" + error.localizedDescription
        AppGroup.defaults.set(line, forKey: "vpn.speedTestCore.lastStart")
        NSLog("[SpeedTestCore] failure: %@", line)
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

    /// 对本地 mixed 入站端口做真实 TCP 连接自检，区分「Clash API 已起但入站没监听」。
    private func probeTCP(port: Int, timeout: TimeInterval) async -> Bool {
        guard let nwPort = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { return false }
        return await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            let connection = NWConnection(host: "127.0.0.1", port: nwPort, using: .tcp)
            let lock = NSLock()
            var finished = false
            func finish(_ ok: Bool) {
                lock.lock()
                if finished { lock.unlock(); return }
                finished = true
                lock.unlock()
                connection.stateUpdateHandler = nil
                connection.cancel()
                continuation.resume(returning: ok)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: finish(true)
                case .failed, .cancelled, .waiting: finish(false)
                default: break
                }
            }
            connection.start(queue: DispatchQueue.global(qos: .utility))
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout) { finish(false) }
        }
    }
}
