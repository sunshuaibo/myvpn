import Foundation
import Network

/// 节点延迟测速：TCP 三次握手耗时（毫秒）。不建立业务连接，不触发代理认证。
public enum LatencyTester {

    public struct Result: Sendable {
        public let nodeID: UUID
        public let milliseconds: Int?
        public var isTimeout: Bool { milliseconds == nil }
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

    /// 单节点测速
    public static func measure(host: String, port: Int, timeout: TimeInterval = 5,
                               requiredInterface: NWInterface? = nil) async -> Int? {
        guard let nwPort = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { return nil }
        let start = DispatchTime.now().uptimeNanoseconds
        let parameters = NWParameters.tcp
        if let requiredInterface {
            parameters.requiredInterface = requiredInterface
        }

        return await withCheckedContinuation { (continuation: CheckedContinuation<Int?, Never>) in
            let connection = NWConnection(
                host: NWEndpoint.Host(host),
                port: nwPort,
                using: parameters
            )
            let lock = NSLock()
            var finished = false

            func finish(_ value: Int?) {
                lock.lock()
                if finished {
                    lock.unlock()
                    return
                }
                finished = true
                lock.unlock()
                connection.stateUpdateHandler = nil
                connection.cancel()
                continuation.resume(returning: value)
            }

            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    let elapsed = DispatchTime.now().uptimeNanoseconds - start
                    finish(Int(elapsed / 1_000_000))
                case .failed, .cancelled:
                    finish(nil)
                default:
                    break
                }
            }
            connection.start(queue: DispatchQueue.global(qos: .utility))

            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout) {
                finish(nil)
            }
        }
    }

    /// 并发测速所有节点
    public static func measureAll(_ nodes: [ProxyNode],
                                  concurrency: Int = 8,
                                  timeout: TimeInterval = 5) async -> [UUID: Int?] {
        guard !nodes.isEmpty else { return [:] }
        var results: [UUID: Int?] = [:]
        let limit = max(1, concurrency)
        let interface = await physicalInterface()

        await withTaskGroup(of: (UUID, Int?).self) { group in
            var iterator = nodes.makeIterator()
            var inFlight = 0

            while inFlight < limit, let node = iterator.next() {
                let id = node.id
                let host = node.server
                let port = node.port
                group.addTask {
                    (id, await measure(host: host, port: port, timeout: timeout,
                                       requiredInterface: interface))
                }
                inFlight += 1
            }

            while let finished = await group.next() {
                results[finished.0] = finished.1
                if let node = iterator.next() {
                    let id = node.id
                    let host = node.server
                    let port = node.port
                    group.addTask {
                        (id, await measure(host: host, port: port, timeout: timeout,
                                           requiredInterface: interface))
                    }
                }
            }
        }
        return results
    }
}
