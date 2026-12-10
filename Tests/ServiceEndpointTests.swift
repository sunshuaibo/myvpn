import XCTest

final class ServiceEndpointTests: XCTestCase {

    func testNormalizeBase() {
        XCTAssertEqual(ServiceEndpoint.normalizedBase("vpn.example.com/vpn/"), "https://vpn.example.com/vpn")
        XCTAssertEqual(ServiceEndpoint.normalizedBase("https://vpn.example.com/vpn/api/"), "https://vpn.example.com/vpn")
        XCTAssertNil(ServiceEndpoint.normalizedBase("ftp://vpn.example.com/vpn"))
    }

    func testDefaultUpdateServerIsDeveloperEndpoint() {
        XCTAssertEqual(ServiceEndpoint.normalizedBase(ServiceEndpoint.defaultUpdateServer),
                       "https://vpn.sunshuaibo.online/vpn")
    }
}
