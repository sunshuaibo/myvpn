import Foundation
#if canImport(ActivityKit)
import ActivityKit

public struct VPNLiveActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var nodeName: String
        public var connected: Bool
        public var startedAt: Date
        public var uploadRate: Double
        public var downloadRate: Double

        public init(nodeName: String, connected: Bool = true, startedAt: Date = Date(), uploadRate: Double = 0, downloadRate: Double = 0) {
            self.nodeName = nodeName
            self.connected = connected
            self.startedAt = startedAt
            self.uploadRate = uploadRate
            self.downloadRate = downloadRate
        }
    }

    public var nodeName: String

    public init(nodeName: String) {
        self.nodeName = nodeName
    }
}
#endif
