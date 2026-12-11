import XCTest

final class ServiceEndpointTests: XCTestCase {

    func testNormalizeBase() {
        XCTAssertEqual(ServiceEndpoint.normalizedBase("vpn.example.com/vpn/"), "https://vpn.example.com/vpn")
        XCTAssertEqual(ServiceEndpoint.normalizedBase("https://vpn.example.com/vpn/api/"), "https://vpn.example.com/vpn")
        XCTAssertNil(ServiceEndpoint.normalizedBase("ftp://vpn.example.com/vpn"))
    }

    func testDefaultUpdateServerIsGitHubReleaseAPI() {
        XCTAssertEqual(ServiceEndpoint.defaultUpdateServer,
                       "https://api.github.com/repos/sunshuaibo/myvpn/releases/latest")
        XCTAssertTrue(ServiceEndpoint.defaultUpdateServer.hasPrefix("https://"))
        XCTAssertEqual(ServiceEndpoint.freeNodesBase,
                       "https://vpn.sunshuaibo.online/vpn")
    }
}
