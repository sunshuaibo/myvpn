import Darwin
import Foundation

/// 累计流量快照
public struct TrafficCounters: Codable, Hashable, Sendable {
    public var received: UInt64
    public var sent: UInt64
    public var timestamp: Date

    public init(received: UInt64 = 0, sent: UInt64 = 0, timestamp: Date = Date()) {
        self.received = received
        self.sent = sent
        self.timestamp = timestamp
    }

    /// 实时速率（字节/秒）
    public func rate(comparedTo previous: TrafficCounters?) -> (up: Double, down: Double) {
        guard let previous else { return (0, 0) }
        let interval = timestamp.timeIntervalSince(previous.timestamp)
        guard interval > 0.05 else { return (0, 0) }
        // 计数器回绕或重置时返回 0，避免出现负值
        let sentDelta = sent >= previous.sent ? sent - previous.sent : 0
        let receivedDelta = received >= previous.received ? received - previous.received : 0
        return (Double(sentDelta) / interval, Double(receivedDelta) / interval)
    }
}

/// 从系统接口统计读取隧道流量。
/// 隧道扩展与主 App 都能读；扩展负责周期性写入 App Group，主 App 只负责展示。
public enum TrafficStats {

    /// 累计所有 utun 接口的收发字节
    public static func current() -> TrafficCounters {
        var counters = TrafficCounters()
        var pointer: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&pointer) == 0, let first = pointer else {
            return counters
        }
        defer { freeifaddrs(pointer) }

        var cursor: UnsafeMutablePointer<ifaddrs>? = first
        while let entry = cursor {
            defer { cursor = entry.pointee.ifa_next }

            let flags = Int32(bitPattern: entry.pointee.ifa_flags)
            guard flags & IFF_UP == IFF_UP else { continue }

            let name = String(cString: entry.pointee.ifa_name)
            guard name.hasPrefix("utun") else { continue }

            guard let address = entry.pointee.ifa_addr,
                  Int32(address.pointee.sa_family) == AF_LINK,
                  let data = entry.pointee.ifa_data
            else { continue }

            let interfaceData = data.assumingMemoryBound(to: if_data.self).pointee
            counters.received &+= UInt64(interfaceData.ifi_ibytes)
            counters.sent &+= UInt64(interfaceData.ifi_obytes)
        }
        return counters
    }

    public static func save(_ counters: TrafficCounters, defaults: UserDefaults = AppGroup.defaults) {
        guard let data = try? JSONEncoder().encode(counters) else { return }
        defaults.set(data, forKey: AppGroup.Key.traffic)
    }

    public static func load(defaults: UserDefaults = AppGroup.defaults) -> TrafficCounters? {
        guard let data = defaults.data(forKey: AppGroup.Key.traffic) else { return nil }
        return try? JSONDecoder().decode(TrafficCounters.self, from: data)
    }

    /// 人类可读的字节数
    public static func format(_ bytes: Double) -> String {
        let units = ["B", "KB", "MB", "GB", "TB"]
        var value = bytes
        var index = 0
        while value >= 1024, index < units.count - 1 {
            value /= 1024
            index += 1
        }
        if index == 0 {
            return String(format: "%.0f %@", value, units[index])
        }
        return String(format: "%.2f %@", value, units[index])
    }

    /// 人类可读的速率
    public static func formatRate(_ bytesPerSecond: Double) -> String {
        format(bytesPerSecond) + "/s"
    }
}
