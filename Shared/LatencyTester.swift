import Foundation
import Network
import Security

/// 节点延迟测速：
/// - TCP 类协议（vless / vmess / trojan / shadowsocks / anytls）：TCP 三次握手延迟；
/// - hysteria2（UDP/QUIC）：不能用 TCP SYN，改为 Network.framework 的真实 QUIC/TLS 握手（默认 ALPN h3），
///   仅完成加密握手计时，不发送任何密码/流量；证书校验在测速探测中放行以免自签证书误判为不可用。
public enum LatencyTester {

    public enum Outcome: Equatable, Sendable {
        case success(Int)
        case timeout
        case failed
        case unsupported

        public var milliseconds: Int? {
            if case .success(let value) = self { return value }
            return nil
        }
    }

    public enum ProbeKind: Equatable, Sendable {
        case tcp
        case quic
    }

    /// 按协议选择真实探测方式：hysteria2 为 UDP/QUIC，其余当前协议均为 TCP。
    public static func probeKind(for proto: ProxyProtocol) -> ProbeKind {
        switch proto {
        case .hysteria2: return .quic
        case .vless, .vmess, .trojan, .shadowsocks, .anytls: return .tcp
        }
    }

    public struct Result: Sendable {
        public let nodeID: UUID
        public let milliseconds: Int?
        public let outcome: Outcome
        public var isTimeout: Bool { outcome == .timeout }
    }

    /// 选择当前物理网络接口，避免连接 VPN 时测速走隧道、由节点服务器转发。
    private static func physicalInterface() async -> NWInterface? {
        let monitor = NWPathMonitor()
        let queue = DispatchQueue(label: "MyVPN.LatencyTester.Path")
        monitor.start(queue: queue)
        try? await Task.sleep(nanoseconds: 300_000_000)
        let interfaces = monitor.currentPath.availableInterfaces
        monitor.cancel()
        return interfaces.first(where: { $0.type == .wifi })
            ?? interfaces.first(where: { $0.type == .cellular })
            ?? interfaces.first(where: { $0.type == .wiredEthernet })
    }

    /// 错误归类：连接被拒绝/DNS/证书等 → 连接失败；ETIMEDOUT/主机不可达/网络不可达 → 超时/不可达。
    public static func classify(error: NWError) -> Outcome {
        switch error {
        case .posix(let code):
            switch code {
            case .ETIMEDOUT, .EHOSTUNREACH, .ENETUNREACH:
                return .timeout
            default:
                return .failed
            }
        case .dns, .tls:
            return .failed
        @unknown default:
            return .failed
        }
    }

    /// 单节点测速（按协议自动选 TCP / QUIC）。
    public static func measureNode(_ node: ProxyNode,
                                   timeout: TimeInterval = 5,
                                   requiredInterface: NWInterface? = nil) async -> Outcome {
        switch probeKind(for: node.proto) {
        case .tcp:
            return await tcpProbe(host: node.server, port: node.port, timeout: timeout, requiredInterface: requiredInterface)
        case .quic:
            return await quicProbe(node: node, timeout: timeout, requiredInterface: requiredInterface)
        }
    }

    /// 兼容旧调用：返回毫秒或 nil。
    public static func measure(host: String, port: Int, timeout: TimeInterval = 5,
                               requiredInterface: NWInterface? = nil) async -> Int? {
        let outcome = await tcpProbe(host: host, port: port, timeout: timeout, requiredInterface: requiredInterface)
        if case .success(let milliseconds) = outcome { return milliseconds }
        return nil
    }

    private static func tcpProbe(host: String, port: Int, timeout: TimeInterval,
                                 requiredInterface: NWInterface?) async -> Outcome {
        guard let nwPort = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { return .failed }
        let start = DispatchTime.now().uptimeNanoseconds
        let parameters = NWParameters.tcp
        if let requiredInterface { parameters.requiredInterface = requiredInterface }

        return await withCheckedContinuation { (continuation: CheckedContinuation<Outcome, Never>) in
            let connection = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: parameters)
            let lock = NSLock()
            var finished = false
            func finish(_ outcome: Outcome) {
                lock.lock()
                if finished {
                    lock.unlock()
                    return
                }
                finished = true
                lock.unlock()
                connection.stateUpdateHandler = nil
                connection.cancel()
                continuation.resume(returning: outcome)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    let elapsed = DispatchTime.now().uptimeNanoseconds - start
                    finish(.success(Int(elapsed / 1_000_000)))
                case .waiting(let error):
                    finish(classify(error: error))
                case .failed(let error):
                    finish(classify(error: error))
                case .cancelled:
                    finish(.failed)
                default:
                    break
                }
            }
            connection.start(queue: DispatchQueue.global(qos: .utility))
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout) {
                finish(.timeout)
            }
        }
    }

    /// hysteria2 QUIC 握手探测：真实 QUIC + TLS1.3 握手延迟，不发送认证/请求数据。
    @available(iOS 15.0, *)
    private static func quicProbe(node: ProxyNode, timeout: TimeInterval,
                                  requiredInterface: NWInterface?) async -> Outcome {
        guard let nwPort = NWEndpoint.Port(rawValue: UInt16(clamping: node.port)) else { return .failed }
        let start = DispatchTime.now().uptimeNanoseconds
        let alpn = (node.alpn?.isEmpty == false) ? node.alpn! : ["h3"]
        let options = NWProtocolQUIC.Options(alpn: alpn)
        options.direction = .bidirectional
        if let sni = node.sni, !sni.isEmpty {
            sec_protocol_options_set_tls_server_name(options.securityProtocolOptions, sni)
        }
        // 仅用于握手延迟探测，不发送凭据；Hysteria2 常用自签证书，放行证书校验避免误报连接失败。
        sec_protocol_options_set_verify_block(options.securityProtocolOptions, { _, _, complete in
            complete(true)
        }, DispatchQueue.global(qos: .utility))
        let parameters = NWParameters(quic: options)
        if let requiredInterface { parameters.requiredInterface = requiredInterface }

        return await withCheckedContinuation { (continuation: CheckedContinuation<Outcome, Never>) in
            let connection = NWConnection(host: NWEndpoint.Host(node.server), port: nwPort, using: parameters)
            let lock = NSLock()
            var finished = false
            func finish(_ outcome: Outcome) {
                lock.lock()
                if finished {
                    lock.unlock()
                    return
                }
                finished = true
                lock.unlock()
                connection.stateUpdateHandler = nil
                connection.cancel()
                continuation.resume(returning: outcome)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    let elapsed = DispatchTime.now().uptimeNanoseconds - start
                    finish(.success(Int(elapsed / 1_000_000)))
                case .waiting(let error):
                    finish(classify(error: error))
                case .failed(let error):
                    finish(classify(error: error))
                case .cancelled:
                    finish(.failed)
                default:
                    break
                }
            }
            connection.start(queue: DispatchQueue.global(qos: .utility))
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout) {
                finish(.timeout)
            }
        }
    }

    /// 并发测速所有节点（默认并发 8、单节点 5s 超时），每完成一个回调进度 done/total。
    public static func measureAll(_ nodes: [ProxyNode],
                                  concurrency: Int = 8,
                                  timeout: TimeInterval = 5,
                                  onProgress: (@MainActor (Int, Int) -> Void)? = nil) async -> [UUID: Outcome] {
        guard !nodes.isEmpty else {
            if let onProgress { await onProgress(0, 0) }
            return [:]
        }
        var results: [UUID: Outcome] = [:]
        let limit = max(1, concurrency)
        let interface = await physicalInterface()
        let total = nodes.count
        var completed = 0
        if let onProgress { await onProgress(0, total) }

        await withTaskGroup(of: (UUID, Outcome).self) { group in
            var iterator = nodes.makeIterator()
            var inFlight = 0

            while inFlight < limit, let node = iterator.next() {
                let id = node.id
                group.addTask {
                    (id, await measureNode(node, timeout: timeout, requiredInterface: interface))
                }
                inFlight += 1
            }

            while let finished = await group.next() {
                results[finished.0] = finished.1
                completed += 1
                if let onProgress { await onProgress(completed, total) }
                recordsOutcome(finished.1)
                if let node = iterator.next() {
                    let id = node.id
                    group.addTask {
                        (id, await measureNode(node, timeout: timeout, requiredInterface: interface))
                    }
                }
            }
        }
        return results
    }

    /// 兼容旧调用：返回 nodeID → 毫秒或 nil（旧 UI 用）。
    public static func measureAllLegacy(_ nodes: [ProxyNode],
                                        concurrency: Int = 8,
                                        timeout: TimeInterval = 5) async -> [UUID: Int?] {
        let outcomes = await measureAll(nodes, concurrency: concurrency, timeout: timeout)
        return outcomes.mapValues { $0.milliseconds }
    }

    /// 仅用于统计/诊断的可选钩子（默认空实现；不记录节点地址或凭据）。
    private static func recordsOutcome(_ outcome: Outcome) {
        _ = outcome
    }
}
