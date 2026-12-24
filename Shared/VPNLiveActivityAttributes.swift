import Foundation
#if canImport(ActivityKit)
import ActivityKit

public struct VPNLiveActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var nodeName: String
        public var connected: Bool
        public var startedAt: Date

        public init(nodeName: String, connected: Bool = true, startedAt: Date = Date()) {
            self.nodeName = nodeName
            self.connected = connected
            self.startedAt = startedAt
        }
    }

    public var nodeName: String

    public init(nodeName: String) {
        self.nodeName = nodeName
    }
}
#endif
