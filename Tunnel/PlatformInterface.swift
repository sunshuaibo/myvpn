import Foundation
import Libbox
import Network
import NetworkExtension
import os

/// 桥接 Libbox 与 iOS 系统网络栈。
///
/// 说明：`LibboxPlatformInterfaceProtocol` 与 `LibboxCommandServerHandlerProtocol` 的
/// required 方法随 sing-box 版本变化。本文件按 sing-box v1.14.8 生成的 Libbox.xcframework 实现。
/// 如果升级 Libbox 后编译报「does not conform」，按 Xcode 报错补齐对应方法即可，
/// 方法体照抄同类方法的空实现。
final class PlatformInterface: NSObject, LibboxPlatformInterfaceProtocol, LibboxCommandServerHandlerProtocol {

    private let logger = Logger(subsystem: "com.yourname.myvpn", category: "PlatformInterface")
    private weak var tunnel: PacketTunnelProvider?
    private var networkSettings: NEPacketTunnelNetworkSettings?
    private var pathMonitor: NWPathMonitor?
    private var lastNetworkPath: String?

    init(_ tunnel: PacketTunnelProvider) {
        self.tunnel = tunnel
        super.init()
    }

    // MARK: - TUN

    func openTun(_ options: LibboxTunOptionsProtocol?, ret0_: UnsafeMutablePointer<Int32>?) throws {
        tunnel?.trace("openTun 进入")
        guard let options else {
            throw TunnelError.config("Libbox 未提供 tun 选项")
        }
        guard let ret0_ else {
            throw TunnelError.config("Libbox 未提供 tun 返回值指针")
        }
        guard let tunnel else {
            throw TunnelError.config("隧道已释放")
        }
        tunnel.trace("openTun: mtu=\(options.getMTU()) autoRoute=\(options.getAutoRoute())")

        let settings = NEPacketTunnelNetworkSettings(tunnelRemoteAddress: "127.0.0.1")
        settings.mtu = NSNumber(value: options.getMTU())

        // IPv4 地址
        var ipv4Addresses: [String] = []
        var ipv4Masks: [String] = []
        if let iterator = options.getInet4Address() {
            while iterator.hasNext() {
                guard let prefix = iterator.next() else { break }
                ipv4Addresses.append(prefix.address())
                ipv4Masks.append(prefix.mask())
            }
        }

        // IPv6 地址
        var ipv6Addresses: [String] = []
        var ipv6Prefixes: [NSNumber] = []
        if let iterator = options.getInet6Address() {
            while iterator.hasNext() {
                guard let prefix = iterator.next() else { break }
                ipv6Addresses.append(prefix.address())
                ipv6Prefixes.append(NSNumber(value: prefix.prefix()))
            }
        }

        if options.getAutoRoute() {
            // DNS
            var dnsSettings: NEDNSSettings?
            if let mode = options.getDNSMode(), mode.value != LibboxDNSModeDisabled {
                if let iterator = try? options.getDNSServerAddress() {
                    var servers: [String] = []
                    while iterator.hasNext() {
                        servers.append(iterator.next())
                    }
                    if !servers.isEmpty {
                        dnsSettings = NEDNSSettings(servers: servers)
                        dnsSettings?.matchDomains = [""]
                    }
                }
            }

            // IPv4 路由
            if !ipv4Addresses.isEmpty {
                let ipv4 = NEIPv4Settings(addresses: ipv4Addresses, subnetMasks: ipv4Masks)
                var routes: [NEIPv4Route] = []
                var hasExplicitRoute = false
                if let iterator = options.getInet4RouteAddress() {
                    while iterator.hasNext() {
                        guard let prefix = iterator.next() else { break }
                        routes.append(NEIPv4Route(destinationAddress: prefix.address(),
                                                  subnetMask: prefix.mask()))
                        hasExplicitRoute = true
                    }
                }
                if !hasExplicitRoute {
                    routes.append(NEIPv4Route.default())
                }
                ipv4.includedRoutes = routes

                var excluded: [NEIPv4Route] = []
                if let iterator = options.getInet4RouteExcludeAddress() {
                    while iterator.hasNext() {
                        guard let prefix = iterator.next() else { break }
                        excluded.append(NEIPv4Route(destinationAddress: prefix.address(),
                                                    subnetMask: prefix.mask()))
                    }
                }
                if !excluded.isEmpty {
                    ipv4.excludedRoutes = excluded
                }
                settings.ipv4Settings = ipv4
            }

            // IPv6 路由
            if !ipv6Addresses.isEmpty {
                let ipv6 = NEIPv6Settings(addresses: ipv6Addresses, networkPrefixLengths: ipv6Prefixes)
                var routes: [NEIPv6Route] = []
                var hasExplicitRoute = false
                if let iterator = options.getInet6RouteAddress() {
                    while iterator.hasNext() {
                        guard let prefix = iterator.next() else { break }
                        routes.append(NEIPv6Route(destinationAddress: prefix.address(),
                                                  networkPrefixLength: NSNumber(value: prefix.prefix())))
                        hasExplicitRoute = true
                    }
                }
                if !hasExplicitRoute {
                    routes.append(NEIPv6Route.default())
                }
                ipv6.includedRoutes = routes

                var excluded: [NEIPv6Route] = []
                if let iterator = options.getInet6RouteExcludeAddress() {
                    while iterator.hasNext() {
                        guard let prefix = iterator.next() else { break }
                        excluded.append(NEIPv6Route(destinationAddress: prefix.address(),
                                                    networkPrefixLength: NSNumber(value: prefix.prefix())))
                    }
                }
                if !excluded.isEmpty {
                    ipv6.excludedRoutes = excluded
                }
                settings.ipv6Settings = ipv6
            }

            settings.dnsSettings = dnsSettings
        }

        networkSettings = settings
        tunnel.trace("openTun: 应用设置 v4=\(ipv4Addresses) v6=\(ipv6Addresses) dns=\(settings.dnsSettings?.servers ?? [])")

        let semaphore = DispatchSemaphore(value: 0)
        var applyError: Error?
        tunnel.setTunnelNetworkSettings(settings) { error in
            applyError = error
            semaphore.signal()
        }
        semaphore.wait()
        if let applyError {
            tunnel.trace("openTun: setTunnelNetworkSettings 失败 \(applyError.localizedDescription)")
            throw applyError
        }
        tunnel.trace("openTun: 设置已生效")

        // iOS 的 packetFlow 底层 fd 可通过 KVC 取得（官方客户端的做法）
        if let descriptor = tunnel.packetFlow.value(forKeyPath: "socket.fileDescriptor") as? Int32 {
            tunnel.trace("openTun: fd(KVC)=\(descriptor)")
            ret0_.pointee = descriptor
            return
        }
        let fallback = LibboxGetTunnelFileDescriptor()
        if fallback != -1 {
            tunnel.trace("openTun: fd(Libbox)=\(fallback)")
            ret0_.pointee = fallback
            return
        }
        tunnel.trace("openTun: 拿不到 fd")
        throw TunnelError.config("无法获取 tun 文件描述符")
    }

    // MARK: - 平台能力

    func usePlatformAutoDetectControl() -> Bool { false }

    func autoDetectControl(_: Int32) throws {}

    func underNetworkExtension() -> Bool { true }

    func includeAllNetworks() -> Bool { false }

    func clearDNSCache() {}

    func findConnectionOwner(_: Int32,
                             sourceAddress _: String?,
                             sourcePort _: Int32,
                             destinationAddress _: String?,
                             destinationPort _: Int32) throws -> LibboxConnectionOwner {
        throw TunnelError.config("findConnectionOwner 在 iOS 上不可用")
    }

    func writeLog(_ message: String?) {
        guard let message else { return }
        logger.info("\(message, privacy: .public)")
    }

    func writeDebugMessage(_ message: String?) {
        guard let message else { return }
        logger.debug("\(message, privacy: .public)")
    }

    // MARK: - 网络接口监控

    func startDefaultInterfaceMonitor(_ listener: LibboxInterfaceUpdateListenerProtocol?) throws {
        guard let listener else { return }
        let monitor = NWPathMonitor()
        pathMonitor = monitor
        let semaphore = DispatchSemaphore(value: 0)
        var signaled = false

        monitor.pathUpdateHandler = { [weak self] path in
            self?.handlePathUpdate(listener, path)
            if !signaled {
                signaled = true
                semaphore.signal()
            }
        }
        monitor.start(queue: DispatchQueue.global(qos: .utility))
        semaphore.wait()
    }

    private func handlePathUpdate(_ listener: LibboxInterfaceUpdateListenerProtocol, _ path: Network.NWPath) {
        let description = describe(path)
        listener.updateNetworkPath(description)
        if description == lastNetworkPath {
            return
        }
        lastNetworkPath = description

        guard path.status != .unsatisfied, let primary = path.availableInterfaces.first else {
            listener.updateDefaultInterface("", interfaceIndex: -1, isExpensive: false, isConstrained: false)
            return
        }
        listener.updateDefaultInterface(
            primary.name,
            interfaceIndex: Int32(primary.index),
            isExpensive: path.isExpensive,
            isConstrained: path.isConstrained
        )
    }

    private func describe(_ path: Network.NWPath) -> String {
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
        if path.isExpensive { parts.append("expensive") }
        if path.isConstrained { parts.append("constrained") }
        return parts.joined(separator: " ")
    }

    func closeDefaultInterfaceMonitor(_: LibboxInterfaceUpdateListenerProtocol?) throws {
        pathMonitor?.cancel()
        pathMonitor = nil
        lastNetworkPath = nil
    }

    func getInterfaces() throws -> LibboxNetworkInterfaceIteratorProtocol {
        guard let monitor = pathMonitor else {
            return NetworkInterfaceIterator([])
        }
        let path = monitor.currentPath
        guard path.status != .unsatisfied else {
            return NetworkInterfaceIterator([])
        }
        var interfaces: [LibboxNetworkInterface] = []
        for item in path.availableInterfaces {
            let interface = LibboxNetworkInterface()
            interface.name = item.name
            interface.index = Int32(item.index)
            switch item.type {
            case .wifi: interface.type = LibboxInterfaceTypeWIFI
            case .cellular: interface.type = LibboxInterfaceTypeCellular
            case .wiredEthernet: interface.type = LibboxInterfaceTypeEthernet
            default: interface.type = LibboxInterfaceTypeOther
            }
            interfaces.append(interface)
        }
        return NetworkInterfaceIterator(interfaces)
    }

    final class NetworkInterfaceIterator: NSObject, LibboxNetworkInterfaceIteratorProtocol {
        private var iterator: IndexingIterator<[LibboxNetworkInterface]>
        private var current: LibboxNetworkInterface?

        init(_ items: [LibboxNetworkInterface]) {
            iterator = items.makeIterator()
        }

        func hasNext() -> Bool {
            current = iterator.next()
            return current != nil
        }

        func next() -> LibboxNetworkInterface? {
            current
        }
    }

    // MARK: - Wi-Fi（iOS 无 entitlement 时不可用）

    func readWIFIState() -> LibboxWIFIState? { nil }

    func readWIFISSID() -> String? { nil }

    // MARK: - 命令服务器回调

    func serviceStop() throws {}

    func serviceReload() throws {
        tunnel?.requestReload()
    }

    func getSystemProxyStatus() throws -> LibboxSystemProxyStatus {
        LibboxSystemProxyStatus()
    }

    func setSystemProxyEnabled(_: Bool) throws {}

    func triggerNativeCrash() throws {
        // 仅用于调试的入口，正式包不崩溃，避免用户侧闪退
    }

    func connectSSHAgent(_: UnsafeMutablePointer<Int32>?) throws {
        throw TunnelError.config("未启用 SSH 远程控制")
    }

    func send(_: LibboxNotification?) throws {}

    func cancelNotification(_: String?, typeID _: Int32) throws {}

    func startNeighborMonitor(_: LibboxNeighborUpdateListenerProtocol?) throws {}

    func closeNeighborMonitor(_: LibboxNeighborUpdateListenerProtocol?) throws {}

    func registerMyInterface(_: String?) {}

    func localDNSTransport() -> (any LibboxLocalDNSTransportProtocol)? { nil }

    func systemCertificates() -> (any LibboxStringIteratorProtocol)? { nil }

    // MARK: - Shell / Bridge / Tailscale（iOS 客户端不启用）

    func usePlatformShell() -> Bool { false }

    func checkPlatformShell() throws {}

    func openShellSession(_: LibboxPlatformUser?,
                          command _: String?,
                          environ _: (any LibboxStringIteratorProtocol)?,
                          term _: String?,
                          rows _: Int32,
                          cols _: Int32) throws -> any LibboxShellSessionProtocol {
        throw TunnelError.config("未启用平台 Shell")
    }

    func readSystemSSHHostKey(_: NSErrorPointer) -> String { "" }

    func lookupSFTPServer(_: NSErrorPointer) -> String { "" }

    func tailscaleHostname() -> String { "" }

    func usePlatformBridge() -> Bool { false }

    func createBridge(_: LibboxBridgeOptions?) throws -> any LibboxBridgeSessionProtocol {
        throw TunnelError.config("未启用 Bridge")
    }

    func usePlatformAutoRedirect() -> Bool { false }

    func lookupUser(_: String?) throws -> LibboxPlatformUser {
        throw TunnelError.config("未启用用户查询")
    }

    // MARK: - 复位

    func reset() {
        pathMonitor?.cancel()
        pathMonitor = nil
        lastNetworkPath = nil
        networkSettings = nil
    }
}
