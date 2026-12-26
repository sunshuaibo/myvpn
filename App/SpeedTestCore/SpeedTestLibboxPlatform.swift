import Foundation
import Libbox
import Network

/// App 进程内临时测速核心的最小平台接口：只运行 mixed 本地入站 + 代理出站，不创建 TUN、不接管系统流量。
final class SpeedTestLibboxPlatform: NSObject, LibboxPlatformInterfaceProtocol, LibboxCommandServerHandlerProtocol {

    private var pathMonitor: NWPathMonitor?
    private var lastNetworkPath: String?

    private func unsupported(_ message: String) -> NSError {
        NSError(domain: "MyVPNSpeedTestCore", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    func openTun(_: LibboxTunOptionsProtocol?, ret0_: UnsafeMutablePointer<Int32>?) throws {
        throw unsupported("临时测速核心不启用 TUN")
    }

    func usePlatformAutoDetectControl() -> Bool { false }
    func autoDetectControl(_: Int32) throws {}
    func underNetworkExtension() -> Bool { false }
    func includeAllNetworks() -> Bool { false }
    func clearDNSCache() {}

    func findConnectionOwner(_: Int32,
                             sourceAddress _: String?,
                             sourcePort _: Int32,
                             destinationAddress _: String?,
                             destinationPort _: Int32) throws -> LibboxConnectionOwner {
        throw unsupported("findConnectionOwner 不可用")
    }

    func writeLog(_ message: String?) {
        if let message { NSLog("[SpeedTestCore] %@", message) }
    }

    func writeDebugMessage(_: String?) {}

    func startDefaultInterfaceMonitor(_ listener: LibboxInterfaceUpdateListenerProtocol?) throws {
        guard let listener else { return }
        let monitor = NWPathMonitor()
        pathMonitor = monitor
        monitor.pathUpdateHandler = { [weak self] path in
            self?.handlePathUpdate(listener, path)
        }
        monitor.start(queue: DispatchQueue.global(qos: .utility))
    }

    private func handlePathUpdate(_ listener: LibboxInterfaceUpdateListenerProtocol, _ path: NWPath) {
        let description = describe(path)
        listener.updateNetworkPath(description)
        if description == lastNetworkPath { return }
        lastNetworkPath = description
        guard path.status != .unsatisfied, let primary = path.availableInterfaces.first else {
            listener.updateDefaultInterface("", interfaceIndex: -1, isExpensive: false, isConstrained: false)
            return
        }
        listener.updateDefaultInterface(primary.name, interfaceIndex: Int32(primary.index), isExpensive: path.isExpensive, isConstrained: path.isConstrained)
    }

    private func describe(_ path: NWPath) -> String {
        var parts: [String] = []
        switch path.status {
        case .satisfied: parts.append("satisfied")
        case .unsatisfied: parts.append("unsatisfied")
        case .requiresConnection: parts.append("requiresConnection")
        @unknown default: parts.append("unknown")
        }
        if !path.availableInterfaces.isEmpty {
            parts.append("interfaces=" + path.availableInterfaces.map { "\($0.name)#\($0.index)" }.joined(separator: ","))
        }
        if path.supportsIPv4 { parts.append("ipv4") }
        if path.supportsIPv6 { parts.append("ipv6") }
        return parts.joined(separator: " ")
    }

    func closeDefaultInterfaceMonitor(_: LibboxInterfaceUpdateListenerProtocol?) throws {
        pathMonitor?.cancel()
        pathMonitor = nil
        lastNetworkPath = nil
    }

    final class EmptyInterfaceIterator: NSObject, LibboxNetworkInterfaceIteratorProtocol {
        func hasNext() -> Bool { false }
        func next() -> LibboxNetworkInterface? { nil }
    }

    func getInterfaces() throws -> LibboxNetworkInterfaceIteratorProtocol {
        EmptyInterfaceIterator()
    }

    func readWIFIState() -> LibboxWIFIState? { nil }
    func readWIFISSID() -> String? { nil }
    func serviceStop() throws {}
    func serviceReload() throws {}
    func getSystemProxyStatus() throws -> LibboxSystemProxyStatus { LibboxSystemProxyStatus() }
    func setSystemProxyEnabled(_: Bool) throws {}
    func triggerNativeCrash() throws {}
    func connectSSHAgent(_: UnsafeMutablePointer<Int32>?) throws {}
    func send(_: LibboxNotification?) throws {}
    func cancelNotification(_: String?, typeID _: Int32) throws {}
    func startNeighborMonitor(_: LibboxNeighborUpdateListenerProtocol?) throws {}
    func closeNeighborMonitor(_: LibboxNeighborUpdateListenerProtocol?) throws {}
    func registerMyInterface(_: String?) {}
    func localDNSTransport() -> (any LibboxLocalDNSTransportProtocol)? { nil }
    func systemCertificates() -> (any LibboxStringIteratorProtocol)? { nil }
    func usePlatformShell() -> Bool { false }
    func checkPlatformShell() throws {}

    func openShellSession(_: LibboxPlatformUser?,
                          command _: String?,
                          environ _: (any LibboxStringIteratorProtocol)?,
                          term _: String?,
                          rows _: Int32,
                          cols _: Int32) throws -> any LibboxShellSessionProtocol {
        throw unsupported("未启用 Shell")
    }

    func readSystemSSHHostKey(_: NSErrorPointer) -> String { "" }
    func lookupSFTPServer(_: NSErrorPointer) -> String { "" }
    func tailscaleHostname() -> String { "" }
    func usePlatformBridge() -> Bool { false }

    func createBridge(_: LibboxBridgeOptions?) throws -> any LibboxBridgeSessionProtocol {
        throw unsupported("未启用 Bridge")
    }

    func usePlatformAutoRedirect() -> Bool { false }

    func lookupUser(_: String?) throws -> LibboxPlatformUser {
        throw unsupported("未启用用户查询")
    }

    func reset() {
        pathMonitor?.cancel()
        pathMonitor = nil
        lastNetworkPath = nil
    }
}
