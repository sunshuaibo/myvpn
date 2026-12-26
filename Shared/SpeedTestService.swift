import Foundation

public enum ThroughputOutcome: Equatable, Sendable {
    case success(Double) // Mbps
    case timeout
    case failed
    case httpError(Int)
    case unsupported(String)
    case cancelled

    public var mbps: Double? {
        if case .success(let value) = self { return value }
        return nil
    }
}

/// 真实吞吐量测速：通过系统当前 VPN 隧道路由（libbox 已把流量转发到当前连接节点）访问后台配置的测速端点。
/// 仅对当前已连接节点有效（未连接/其它节点由 UI 提示「请先连接该节点」——App 内临时启动第二个 libbox 核心不可行）。
public enum SpeedTestService {

    public static func mbps(bytes: Int, seconds: TimeInterval) -> Double? {
        guard bytes > 0, seconds > 0 else { return nil }
        return Double(bytes) * 8 / seconds / 1_000_000
    }

    public static func measureDownload(config: SpeedTestConfig = .current, proxyPort: Int? = nil) async -> ThroughputOutcome {
        guard config.enabled else { return .unsupported("后台已关闭测速") }
        guard let url = URL(string: config.downloadUrl), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else {
            return .unsupported("测速下载地址无效")
        }
        let probe = DownloadProbe(url: url, duration: TimeInterval(config.durationSeconds), maxBytes: config.maxBytes, proxyPort: proxyPort)
        return await probe.run()
    }

    public static func measureUpload(config: SpeedTestConfig = .current, proxyPort: Int? = nil) async -> ThroughputOutcome {
        guard config.enabled else { return .unsupported("后台已关闭测速") }
        guard let url = URL(string: config.uploadUrl), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else {
            return .unsupported("测速上传地址无效")
        }
        let duration = TimeInterval(config.durationSeconds)
        // 上传体限制在 8MB 内，避免占满内存/流量；真实上传经 VPN 当前节点。
        let bodySize = max(min(config.maxBytes, 8 * 1024 * 1024), 1024)
        let body = Data(repeating: 0x61, count: bodySize)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: duration)
        request.httpMethod = "POST"
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        let start = Date()
        let session: URLSession
        if let proxyPort {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.connectionProxyDictionary = proxyDictionary(port: proxyPort)
            session = URLSession(configuration: configuration)
        } else {
            session = URLSession.shared
        }
        do {
            let (_, response) = try await session.upload(for: request, from: body)
            if proxyPort != nil { session.finishTasksAndInvalidate() }
            guard let http = response as? HTTPURLResponse else { return .failed }
            guard (200..<300).contains(http.statusCode) else { return .httpError(http.statusCode) }
            let elapsed = max(Date().timeIntervalSince(start), 0.001)
            return mbps(bytes: body.count, seconds: elapsed).map { .success($0) } ?? .failed
        } catch is CancellationError {
            if proxyPort != nil { session.invalidateAndCancel() }
            return .cancelled
        } catch let error as URLError {
            if proxyPort != nil { session.invalidateAndCancel() }
            if error.code == .cancelled { return .cancelled }
            if error.code == .timedOut { return .timeout }
            return .failed
        } catch {
            if proxyPort != nil { session.invalidateAndCancel() }
            return .failed
        }
    }

    /// URLSession 经本地 mixed 入站（HTTP 代理）出站，支持 HTTPS CONNECT。
    static func proxyDictionary(port: Int) -> [AnyHashable: Any] {
        let host = "127.0.0.1"
        return [
            "HTTPEnable": 1, "HTTPProxy": host, "HTTPPort": port,
            "HTTPSEnable": 1, "HTTPSProxy": host, "HTTPSPort": port,
        ]
    }

    public static func measureThroughput(config: SpeedTestConfig = .current, proxyPort: Int? = nil) async -> (download: ThroughputOutcome, upload: ThroughputOutcome) {
        let download = await measureDownload(config: config, proxyPort: proxyPort)
        if Task.isCancelled { return (download, .cancelled) }
        let upload = await measureUpload(config: config, proxyPort: proxyPort)
        return (download, upload)
    }
}

private final class DownloadProbe: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    let url: URL
    let duration: TimeInterval
    let maxBytes: Int
    let proxyPort: Int?
    private var continuation: CheckedContinuation<ThroughputOutcome, Never>?
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var timer: DispatchWorkItem?
    private let lock = NSLock()
    private var finished = false
    private var bytes = 0
    private var start = Date()

    init(url: URL, duration: TimeInterval, maxBytes: Int, proxyPort: Int?) {
        self.url = url
        self.duration = max(duration, 0.5)
        self.maxBytes = max(maxBytes, 1024)
        self.proxyPort = proxyPort
    }

    func run() async -> ThroughputOutcome {
        await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<ThroughputOutcome, Never>) in
                lock.lock()
                self.continuation = continuation
                lock.unlock()
                let configuration = URLSessionConfiguration.ephemeral
                configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
                configuration.timeoutIntervalForRequest = duration + 5
                if let proxyPort {
                    configuration.connectionProxyDictionary = SpeedTestService.proxyDictionary(port: proxyPort)
                }
                let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
                self.session = session
                var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: duration + 5)
                request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
                lock.lock()
                start = Date()
                bytes = 0
                lock.unlock()
                let task = session.dataTask(with: request)
                self.task = task
                task.resume()
                let work = DispatchWorkItem { [weak self] in self?.onTimer() }
                timer = work
                DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + duration, execute: work)
            }
        } onCancel: { [weak self] in
            self?.finish(.cancelled)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        bytes += data.count
        let reachedCap = bytes >= maxBytes
        let isFinished = finished
        lock.unlock()
        if !isFinished && reachedCap { completeWithBytes() }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            finish(.httpError(http.statusCode))
            completionHandler(.cancel)
        } else {
            completionHandler(.allow)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let received = bytes
        lock.unlock()
        if let error {
            if received > 0 {
                completeWithBytes()
            } else if let urlError = error as? URLError, urlError.code == .timedOut {
                finish(.timeout)
            } else {
                finish(.failed)
            }
        } else {
            completeWithBytes()
        }
    }

    private func onTimer() {
        lock.lock()
        let received = bytes
        lock.unlock()
        if received > 0 { completeWithBytes() } else { finish(.timeout) }
    }

    private func completeWithBytes() {
        lock.lock()
        let received = bytes
        let elapsed = max(Date().timeIntervalSince(start), 0.001)
        lock.unlock()
        if let value = SpeedTestService.mbps(bytes: received, seconds: elapsed) {
            finish(.success(value))
        } else {
            finish(.failed)
        }
    }

    private func finish(_ outcome: ThroughputOutcome) {
        lock.lock()
        if finished {
            lock.unlock()
            return
        }
        finished = true
        let continuation = self.continuation
        self.continuation = nil
        lock.unlock()
        timer?.cancel()
        timer = nil
        task?.cancel()
        task = nil
        session?.invalidateAndCancel()
        session = nil
        continuation?.resume(returning: outcome)
    }
}
