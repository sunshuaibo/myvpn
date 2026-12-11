import XCTest

@MainActor
final class UpdateServiceTests: XCTestCase {

    func testSemanticVersionComparison() {
        XCTAssertTrue(UpdateService.isNewer("1.0.1", than: "1.0.0"))
        XCTAssertTrue(UpdateService.isNewer("1.1", than: "1.0.9"))
        XCTAssertTrue(UpdateService.isNewer("2.0.0-beta", than: "1.9.9"))
        XCTAssertFalse(UpdateService.isNewer("1.0.0", than: "1.0.0"))
        XCTAssertFalse(UpdateService.isNewer("1.0.0", than: "1.0.1"))
    }

    func testShouldOfferOnlyNewerPackageOrUnappliedConfig() {
        func metadata(_ version: String, kind: String) -> PatchMetadata {
            PatchMetadata(
                version: version,
                url: "/vpn/api/patches/1/download",
                sha256: "",
                size: nil,
                notes: "",
                channel: "stable",
                kind: kind,
                minAppVersion: nil
            )
        }

        XCTAssertFalse(UpdateService.shouldOffer(metadata("1.0.2", kind: "ipa"),
                                                 currentVersion: "1.0.2",
                                                 lastAppliedConfig: ""))
        XCTAssertFalse(UpdateService.shouldOffer(metadata("1.0.1", kind: "ipa"),
                                                 currentVersion: "1.0.2",
                                                 lastAppliedConfig: ""))
        XCTAssertTrue(UpdateService.shouldOffer(metadata("1.0.3", kind: "ipa"),
                                                currentVersion: "1.0.2",
                                                lastAppliedConfig: ""))
        XCTAssertTrue(UpdateService.shouldOffer(metadata("1.0.2-config", kind: "config"),
                                                currentVersion: "1.0.2",
                                                lastAppliedConfig: ""))
        XCTAssertFalse(UpdateService.shouldOffer(metadata("1.0.2-config", kind: "config"),
                                                 currentVersion: "1.0.2",
                                                 lastAppliedConfig: "1.0.2-config"))
    }

    func testParseWrappedPatchMetadata() throws {
        let json = #"{"patch":{"version":"1.2.0","url":"/vpn/api/patches/7/download","sha256":"ABCD","size":1024,"notes":"修复 DNS","channel":"stable","kind":"config","minAppVersion":"1.0.0"}}"#
        let metadata = try UpdateService.parseMetadata(Data(json.utf8))
        XCTAssertEqual(metadata.version, "1.2.0")
        XCTAssertEqual(metadata.url, "/vpn/api/patches/7/download")
        XCTAssertEqual(metadata.sha256, "abcd")
        XCTAssertEqual(metadata.size, 1024)
        XCTAssertEqual(metadata.notes, "修复 DNS")
        XCTAssertTrue(metadata.isConfig)
    }

    func testParseGitHubRelease() throws {
        let json = #"""
        {
          "tag_name": "v1.0.14",
          "name": "MyVPN 1.0.14",
          "body": "修复内容",
          "assets": [
            {"name":"notes.txt","browser_download_url":"https://example.com/notes.txt","size":12,"digest":null},
            {"name":"MyVPN-1.0.14-unsigned.ipa","browser_download_url":"https://github.com/example/releases/download/v1.0.14/MyVPN.ipa","size":12345,"digest":"sha256:abcdef"}
          ]
        }
        """#
        let metadata = try UpdateService.parseGitHubRelease(Data(json.utf8))
        XCTAssertEqual(metadata.version, "1.0.14")
        XCTAssertEqual(metadata.url, "https://github.com/example/releases/download/v1.0.14/MyVPN.ipa")
        XCTAssertEqual(metadata.sha256, "abcdef")
        XCTAssertEqual(metadata.size, 12345)
        XCTAssertEqual(metadata.notes, "修复内容")
        XCTAssertEqual(metadata.kind, "ipa")
        XCTAssertFalse(metadata.isConfig)
    }

    func testMetadataRejectsMissingFields() {
        XCTAssertThrowsError(try UpdateService.parseMetadata(Data(#"{"version":"1.0.1"}"#.utf8)))
        XCTAssertThrowsError(try UpdateService.parseMetadata(Data(#"{"url":"/x"}"#.utf8)))
        XCTAssertThrowsError(try UpdateService.parseMetadata(Data("not-json".utf8)))
    }

    func testDownloadURLResolution() throws {
        let metadata = PatchMetadata(
            version: "1.0.1",
            url: "/vpn/api/patches/1/download",
            sha256: "",
            size: nil,
            notes: "",
            channel: "stable",
            kind: "config",
            minAppVersion: nil
        )
        let url = try UpdateService.downloadURL(for: metadata, server: "http://example.com/vpn/")
        XCTAssertEqual(url.absoluteString, "http://example.com/vpn/api/patches/1/download")
    }

    func testNormalizeServerRejectsInvalidInput() {
        XCTAssertThrowsError(try UpdateService.normalizedBase("example.com"))
        XCTAssertThrowsError(try UpdateService.normalizedBase("file:///tmp/a"))
        XCTAssertEqual(
            try UpdateService.normalizedBase(" https://example.com/vpn/ "),
            "https://example.com/vpn"
        )
    }

    func testSHA256KnownValue() {
        XCTAssertEqual(
            UpdateService.sha256Hex(Data("abc".utf8)),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
    }

    func testApplyConfigWhitelistAndIgnoreUnknownFields() {
        let suite = "test.update.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = ConfigStore(defaults: defaults)

        let changes = UpdateService.applyConfig([
            "version": "1.0.1",
            "settings": [
                "routingMode": "global",
                "subscriptionURL": "http://example.com/vpn/s/token",
                "advanced": [
                    "dohURL": "https://1.0.0.1/dns-query",
                    "enableIPv6": true,
                    "bypassPrivateNetwork": false,
                ],
                "unexpected": "must-not-be-applied",
            ],
        ], to: store)

        XCTAssertEqual(changes, 5)
        XCTAssertEqual(store.settings.routingMode, .global)
        XCTAssertEqual(store.settings.subscriptionURL, "http://example.com/vpn/s/token")
        XCTAssertEqual(store.settings.advanced.dohURL, "https://1.0.0.1/dns-query")
        XCTAssertTrue(store.settings.advanced.enableIPv6)
        XCTAssertFalse(store.settings.advanced.bypassPrivateNetwork)
    }

    func testApplyEmptyConfigReturnsZeroChanges() {
        let suite = "test.update.empty.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = ConfigStore(defaults: defaults)
        XCTAssertEqual(UpdateService.applyConfig(["unknown": true], to: store), 0)
    }
}
