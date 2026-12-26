package com.myvpn.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class LinkParserTest {
    private val singBoxSample = """
    {
      "log": {"level": "info"},
      "outbounds": [
        {"type": "selector", "tag": "proxy", "outbounds": ["auto", "AnyTLS-HK", "VLESS-Reality-US"]},
        {"type": "urltest", "tag": "auto", "outbounds": ["VLESS-Reality-US", "VMess-WS"]},
        {"type": "direct", "tag": "direct"},
        {"type": "block", "tag": "block"},
        {"type": "dns", "tag": "dns-out"},
        {
          "type": "vless", "tag": "VLESS-Reality-US", "server": "us.example.com", "server_port": 443,
          "uuid": "11111111-1111-4111-8111-111111111111", "flow": "xtls-rprx-vision",
          "tls": {"enabled": true, "server_name": "cdn.example.com", "insecure": false, "alpn": ["h2", "http/1.1"],
            "utls": {"enabled": true, "fingerprint": "chrome"},
            "reality": {"enabled": true, "public_key": "PUBKEY123", "short_id": "ab12"}},
          "transport": {"type": "grpc", "service_name": "svc-us"}
        },
        {
          "type": "vmess", "tag": "VMess-WS", "server": "vm.example.com", "server_port": 8443,
          "uuid": "22222222-2222-4222-8222-222222222222", "alter_id": 0, "security": "aes-128-gcm",
          "tls": {"enabled": true, "server_name": "vm.example.com", "insecure": true},
          "transport": {"type": "ws", "path": "/ws", "headers": {"Host": "cdn-vm.example.com"}}
        },
        {
          "type": "trojan", "tag": "Trojan-TLS", "server": "tr.example.com", "server_port": 443,
          "password": "trojan-secret",
          "tls": {"enabled": true, "server_name": "tr.example.com", "insecure": false, "utls": {"enabled": true, "fingerprint": "firefox"}},
          "transport": {"type": "httpupgrade", "host": "up.example.com", "path": "/up"}
        },
        {
          "type": "hysteria2", "tag": "HY2-JP", "server": "hy2.example.com", "server_port": 8443,
          "password": "hy2-secret", "up_mbps": 50, "down_mbps": 200,
          "obfs": {"type": "salamander", "password": "obfs-secret"},
          "tls": {"enabled": true, "server_name": "hy2.example.com", "insecure": false, "alpn": ["h3"]}
        },
        {
          "type": "shadowsocks", "tag": "SS-SG", "server": "ss.example.com", "server_port": 8388,
          "method": "aes-256-gcm", "password": "ss-secret"
        },
        {
          "type": "anytls", "tag": "AnyTLS-HK", "server": "at.example.com", "server_port": 443,
          "password": "anytls-secret",
          "tls": {"enabled": true, "server_name": "at.example.com", "insecure": true, "alpn": ["h2", "http/1.1"],
            "utls": {"enabled": true, "fingerprint": "chrome"}},
          "min_idle_session": 5, "idle_session_check_interval": "30s", "idle_session_timeout": "60s"
        }
      ]
    }
    """.trimIndent()

    private val clashSample = """
    port: 7890
    proxies:
      - name: "🇺🇸 VLESS Reality"
        type: vless
        server: clash-vless.example.com
        port: 443
        uuid: 33333333-3333-4333-8333-333333333333
        network: ws
        tls: true
        udp: true
        flow: xtls-rprx-vision
        servername: cdn-clash.example.com
        skip-cert-verify: true
        client-fingerprint: chrome
        alpn: [h2, http/1.1]
        reality-opts:
          public-key: CLASHPUBKEY
          short-id: cd34
        ws-opts:
          path: /clash-ws
          headers:
            Host: ws-clash.example.com
      - name: "VMess gRPC"
        type: vmess
        server: vmess-clash.example.com
        port: 443
        uuid: 44444444-4444-4444-8444-444444444444
        alterId: 2
        cipher: auto
        network: grpc
        tls: true
        servername: vmess-clash.example.com
        grpc-opts:
          grpc-service-name: grpc-svc
      - name: "Trojan WS"
        type: trojan
        server: trojan-clash.example.com
        port: 443
        password: clash-trojan-secret
        network: ws
        sni: trojan-clash.example.com
        skip-cert-verify: false
        ws-opts:
          path: /tr-ws
          headers:
            host: tr-ws.example.com
      - name: "HY2 Clash"
        type: hysteria2
        server: hy2-clash.example.com
        port: 8443
        password: clash-hy2-secret
        obfs: salamander
        obfs-password: clash-obfs
        up: "80 Mbps"
        down: "300 Mbps"
        sni: hy2-clash.example.com
      - name: "SS Clash"
        type: ss
        server: ss-clash.example.com
        port: 8388
        cipher: chacha20-ietf-poly1305
        password: clash-ss-secret
      - name: "AnyTLS Clash"
        type: anytls
        server: anytls-clash.example.com
        port: 443
        password: clash-anytls-secret
        sni: anytls-clash.example.com
        skip-cert-verify: true
        client-fingerprint: chrome
        alpn:
          - h2
          - http/1.1
      - name: "Unsupported WG"
        type: wireguard
        server: wg.example.com
        port: 51820
      - name: "Policy Group"
        type: select
        proxies: [VLESS, SS]
    """.trimIndent()

    @Test fun parsesSingBoxOutboundsAndSkipsGroups() {
        val result = LinkParser.parseManyReport(singBoxSample)
        assertEquals(6, result.imported)
        assertEquals(5, result.skipped)
        assertEquals(11, result.total)
        val nodes = result.nodes.associateBy { it.name }
        val vless = nodes.getValue("VLESS-Reality-US")
        assertEquals(Proto.VLESS, vless.proto)
        assertEquals("us.example.com", vless.server)
        assertEquals(443, vless.port)
        assertEquals("11111111-1111-4111-8111-111111111111", vless.uuid)
        assertEquals("xtls-rprx-vision", vless.flow)
        assertTrue(vless.tls && vless.reality)
        assertEquals("cdn.example.com", vless.sni)
        assertEquals("chrome", vless.fingerprint)
        assertEquals("PUBKEY123", vless.publicKey)
        assertEquals("ab12", vless.shortId)
        assertEquals(listOf("h2", "http/1.1"), vless.alpn)
        assertEquals("grpc", vless.network)
        assertEquals("svc-us", vless.serviceName)

        val vmess = nodes.getValue("VMess-WS")
        assertEquals(Proto.VMESS, vmess.proto)
        assertEquals("22222222-2222-4222-8222-222222222222", vmess.uuid)
        assertEquals(0, vmess.alterId)
        assertEquals("aes-128-gcm", vmess.vmessSecurity)
        assertEquals("ws", vmess.network)
        assertEquals("/ws", vmess.path)
        assertEquals("cdn-vm.example.com", vmess.host)
        assertTrue(vmess.allowInsecure)

        val trojan = nodes.getValue("Trojan-TLS")
        assertEquals(Proto.TROJAN, trojan.proto)
        assertEquals("trojan-secret", trojan.password)
        assertEquals("firefox", trojan.fingerprint)
        assertEquals("httpupgrade", trojan.network)
        assertEquals("up.example.com", trojan.host)
        assertEquals("/up", trojan.path)
        assertTrue(trojan.tls)

        val hy2 = nodes.getValue("HY2-JP")
        assertEquals(Proto.HY2, hy2.proto)
        assertEquals("hy2-secret", hy2.password)
        assertEquals(50, hy2.upMbps)
        assertEquals(200, hy2.downMbps)
        assertEquals("salamander", hy2.obfs)
        assertEquals("obfs-secret", hy2.obfsPassword)
        assertEquals("hy2.example.com", hy2.sni)
        assertTrue(hy2.tls)

        val ss = nodes.getValue("SS-SG")
        assertEquals(Proto.SS, ss.proto)
        assertEquals("aes-256-gcm", ss.method)
        assertEquals("ss-secret", ss.password)

        val anytls = nodes.getValue("AnyTLS-HK")
        assertEquals(Proto.ANYTLS, anytls.proto)
        assertEquals("anytls-secret", anytls.password)
        assertTrue(anytls.tls)
        assertEquals("at.example.com", anytls.sni)
        assertTrue(anytls.allowInsecure)
        assertEquals("chrome", anytls.fingerprint)
        assertEquals(listOf("h2", "http/1.1"), anytls.alpn)
        assertEquals(5, anytls.anytlsMinIdleSession)
        assertEquals("30s", anytls.anytlsIdleSessionCheckInterval)
        assertEquals("60s", anytls.anytlsIdleSessionTimeout)
        assertTrue(anytls.valid)
    }

    @Test fun parsesClashProxiesIncludingAnyTlsAndHy2() {
        val result = LinkParser.parseManyReport(clashSample)
        assertEquals(6, result.imported)
        assertEquals(2, result.skipped)
        assertEquals(8, result.total)
        val nodes = result.nodes.associateBy { it.name }
        val vless = nodes.getValue("🇺🇸 VLESS Reality")
        assertEquals(Proto.VLESS, vless.proto)
        assertEquals("clash-vless.example.com", vless.server)
        assertEquals("33333333-3333-4333-8333-333333333333", vless.uuid)
        assertEquals("xtls-rprx-vision", vless.flow)
        assertEquals("ws", vless.network)
        assertEquals("/clash-ws", vless.path)
        assertEquals("ws-clash.example.com", vless.host)
        assertEquals("cdn-clash.example.com", vless.sni)
        assertTrue(vless.allowInsecure)
        assertTrue(vless.reality)
        assertEquals("CLASHPUBKEY", vless.publicKey)
        assertEquals("cd34", vless.shortId)
        assertEquals("chrome", vless.fingerprint)
        assertEquals(listOf("h2", "http/1.1"), vless.alpn)

        val vmess = nodes.getValue("VMess gRPC")
        assertEquals(Proto.VMESS, vmess.proto)
        assertEquals(2, vmess.alterId)
        assertEquals("auto", vmess.vmessSecurity)
        assertEquals("grpc", vmess.network)
        assertEquals("grpc-svc", vmess.serviceName)
        assertTrue(vmess.tls)

        val trojan = nodes.getValue("Trojan WS")
        assertEquals(Proto.TROJAN, trojan.proto)
        assertEquals("clash-trojan-secret", trojan.password)
        assertEquals("/tr-ws", trojan.path)
        assertEquals("tr-ws.example.com", trojan.host)
        assertTrue(trojan.tls)

        val hy2 = nodes.getValue("HY2 Clash")
        assertEquals(Proto.HY2, hy2.proto)
        assertEquals("clash-hy2-secret", hy2.password)
        assertEquals("salamander", hy2.obfs)
        assertEquals("clash-obfs", hy2.obfsPassword)
        assertEquals(80, hy2.upMbps)
        assertEquals(300, hy2.downMbps)
        assertEquals("hy2-clash.example.com", hy2.sni)

        val ss = nodes.getValue("SS Clash")
        assertEquals(Proto.SS, ss.proto)
        assertEquals("chacha20-ietf-poly1305", ss.method)
        assertEquals("clash-ss-secret", ss.password)

        val anytls = nodes.getValue("AnyTLS Clash")
        assertEquals(Proto.ANYTLS, anytls.proto)
        assertEquals("clash-anytls-secret", anytls.password)
        assertEquals("anytls-clash.example.com", anytls.sni)
        assertTrue(anytls.allowInsecure)
        assertEquals("chrome", anytls.fingerprint)
        assertEquals(listOf("h2", "http/1.1"), anytls.alpn)
        assertTrue(anytls.tls && anytls.valid)
    }

    @Test fun parsesShareLinksAndBase64WrappedFormats() {
        val anytlsLink = "anytls://anytls-link-secret@link-at.example.com:443?security=tls&sni=link-at.example.com&insecure=1&fp=chrome&alpn=h2%2Chttp%2F1.1#AnyTLS-Link"
        val vlessLink = "vless://55555555-5555-4555-8555-555555555555@link-us.example.com:443?encryption=none&security=reality&sni=reality.example.com&fp=chrome&pbk=LINKPUB&sid=ef56&flow=xtls-rprx-vision&type=tcp&alpn=h2#VLESS-Link"
        val unknownLink = "wireguard://key@wg.example.com:51820#WG"
        val links = "$vlessLink\n$anytlsLink\n$unknownLink\nhy2://hy2-link-pass@link-hy2.example.com:8443?sni=hy2.example.com&obfs=salamander&obfs-password=link-obfs&up=40%20Mbps&down=120%20Mbps#HY2-Link"
        val result = LinkParser.parseManyReport(links)
        assertEquals(3, result.imported)
        assertEquals(1, result.skipped)
        assertEquals(4, result.total)
        val at = result.nodes.first { it.name == "AnyTLS-Link" }
        assertEquals(Proto.ANYTLS, at.proto)
        assertEquals("anytls-link-secret", at.password)
        assertTrue(at.allowInsecure)
        assertEquals("chrome", at.fingerprint)
        assertEquals(listOf("h2", "http/1.1"), at.alpn)
        val hy = result.nodes.first { it.name == "HY2-Link" }
        assertEquals(40, hy.upMbps)
        assertEquals(120, hy.downMbps)
        assertEquals("link-obfs", hy.obfsPassword)

        val b64Links = Base64.getEncoder().encodeToString(links.toByteArray())
        val decodedResult = LinkParser.parseManyReport(b64Links)
        assertEquals(3, decodedResult.imported)
        assertEquals(1, decodedResult.skipped)

        val b64SingBox = Base64.getEncoder().encodeToString(singBoxSample.toByteArray())
        val sb = LinkParser.parseManyReport(b64SingBox)
        assertEquals(6, sb.imported)
        assertEquals(5, sb.skipped)

        val b64Clash = Base64.getEncoder().encodeToString(clashSample.toByteArray())
        val cl = LinkParser.parseManyReport(b64Clash)
        assertEquals(6, cl.imported)
        assertEquals(2, cl.skipped)
    }

    @Test fun configBuilderEmitsAnyTlsAndCompleteFields() {
        val nodes = LinkParser.parseManyReport(singBoxSample).nodes.associateBy { it.name }
        val anytls = nodes.getValue("AnyTLS-HK")
        val config = JSONObject(ConfigBuilder.build(anytls, RoutingMode.RULE))
        val proxy = config.getJSONArray("outbounds").let { arr ->
            (0 until arr.length()).map { arr.getJSONObject(it) }.first { it.optString("tag") == "proxy" }
        }
        assertEquals("anytls", proxy.getString("type"))
        assertEquals("at.example.com", proxy.getString("server"))
        assertEquals(443, proxy.getInt("server_port"))
        assertEquals("anytls-secret", proxy.getString("password"))
        val tls = proxy.getJSONObject("tls")
        assertTrue(tls.getBoolean("enabled"))
        assertEquals("at.example.com", tls.getString("server_name"))
        assertTrue(tls.getBoolean("insecure"))
        assertEquals("chrome", tls.getJSONObject("utls").getString("fingerprint"))
        val alpn = tls.getJSONArray("alpn")
        assertEquals(2, alpn.length())
        assertEquals("h2", alpn.getString(0))
        assertEquals(5, proxy.getInt("min_idle_session"))
        assertEquals("30s", proxy.getString("idle_session_check_interval"))
        assertEquals("60s", proxy.getString("idle_session_timeout"))

        val hy2 = JSONObject(ConfigBuilder.build(nodes.getValue("HY2-JP"), RoutingMode.RULE))
        val hyProxy = hy2.getJSONArray("outbounds").let { arr ->
            (0 until arr.length()).map { arr.getJSONObject(it) }.first { it.optString("tag") == "proxy" }
        }
        assertEquals("hysteria2", hyProxy.getString("type"))
        assertEquals(50, hyProxy.getInt("up_mbps"))
        assertEquals(200, hyProxy.getInt("down_mbps"))
        assertEquals("salamander", hyProxy.getJSONObject("obfs").getString("type"))

        val trojan = JSONObject(ConfigBuilder.build(nodes.getValue("Trojan-TLS"), RoutingMode.RULE))
        val trProxy = trojan.getJSONArray("outbounds").let { arr ->
            (0 until arr.length()).map { arr.getJSONObject(it) }.first { it.optString("tag") == "proxy" }
        }
        assertEquals("httpupgrade", trProxy.getJSONObject("transport").getString("type"))
        assertEquals("up.example.com", trProxy.getJSONObject("transport").getString("host"))
    }

    @Test fun usedNodePayloadContainsAllNodeFieldsAndStableFingerprint() {
        val rawLink = "vless://55555555-5555-4555-8555-555555555555@used-us.example.com:443?encryption=none&security=reality&sni=reality.example.com&fp=chrome&pbk=LINKPUB&sid=ef56&flow=xtls-rprx-vision&type=tcp&alpn=h2%2Chttp%2F1.1#Used-Node"
        val node = LinkParser.parseManyReport(rawLink).nodes.single()
        assertEquals(rawLink, node.shareLink)
        assertEquals("none", node.encryption)
        val payload = UsedNodeReporter.nodePayload(node)
        assertEquals("Used-Node", payload.getString("name"))
        assertEquals("vless", payload.getString("protocol"))
        assertEquals("used-us.example.com", payload.getString("server"))
        assertEquals(443, payload.getInt("port"))
        assertEquals(rawLink, payload.getString("shareLink"))
        val cfg = payload.getJSONObject("config")
        assertEquals("Used-Node", cfg.getString("name"))
        assertEquals("vless", cfg.getString("protocol"))
        assertEquals("VLESS", cfg.getString("proto"))
        assertEquals("used-us.example.com", cfg.getString("server"))
        assertEquals(443, cfg.getInt("port"))
        assertEquals("55555555-5555-4555-8555-555555555555", cfg.getString("uuid"))
        assertEquals("xtls-rprx-vision", cfg.getString("flow"))
        assertEquals("none", cfg.getString("encryption"))
        assertEquals("tcp", cfg.getString("network"))
        assertTrue(cfg.getBoolean("tls"))
        assertTrue(cfg.getBoolean("reality"))
        assertEquals("reality.example.com", cfg.getString("sni"))
        assertEquals("chrome", cfg.getString("fingerprint"))
        assertEquals("LINKPUB", cfg.getString("publicKey"))
        assertEquals("ef56", cfg.getString("shortId"))
        assertEquals(2, cfg.getJSONArray("alpn").length())
        assertEquals(rawLink, cfg.getString("shareLink"))
        for (key in listOf("id", "password", "method", "alterId", "vmessSecurity", "obfs", "obfsPassword", "path", "host", "serviceName", "allowInsecure", "free", "sourceName", "anytlsMinIdleSession", "anytlsIdleSessionCheckInterval", "anytlsIdleSessionTimeout", "upMbps", "downMbps")) {
            assertTrue("config missing $key", cfg.has(key))
        }
        val renamed = node.copy(name = "Renamed Node")
        assertEquals("same config must dedupe after rename", UsedNodeReporter.fingerprint(node), UsedNodeReporter.fingerprint(renamed))
        val changed = node.copy(publicKey = "OTHERPUB")
        assertFalse("changed config must have new fingerprint", UsedNodeReporter.fingerprint(node) == UsedNodeReporter.fingerprint(changed))
    }

    @Test fun shareLinkBuilderCoversAllProtocols() {
        val nodes = LinkParser.parseManyReport(singBoxSample).nodes.associateBy { it.name }
        val expected = mapOf(
            "VLESS-Reality-US" to "vless://",
            "VMess-WS" to "vmess://",
            "Trojan-TLS" to "trojan://",
            "HY2-JP" to "hysteria2://",
            "SS-SG" to "ss://",
            "AnyTLS-HK" to "anytls://",
        )
        for ((name, prefix) in expected) {
            val link = NodeShareLinks.build(nodes.getValue(name))
            assertTrue("$name -> $link", link.startsWith(prefix))
        }
        val anyLink = NodeShareLinks.build(nodes.getValue("AnyTLS-HK"))
        assertTrue(anyLink.contains("anytls-secret") || anyLink.contains("at.example.com"))
        val ssLink = NodeShareLinks.build(nodes.getValue("SS-SG"))
        assertTrue(ssLink.contains("@ss.example.com:8388"))
    }

    @Test fun trafficImmutableInflightAndDeltaPolicy() {
        val id1 = "11111111-1111-4111-8111-111111111111"
        val id2 = "22222222-2222-4222-8222-222222222222"
        val delta = TrafficPending(id1, 100L, 0L, "old.example.com:443")
        val merged = TrafficReporter.mergeDelta(delta, 50L, 20L, "new.example.com:443", id2)
        assertEquals("delta keeps its reportId", id1, merged.reportId)
        assertEquals("delta upload accumulates", 150L, merged.uploadBytes)
        assertEquals("delta download accumulates", 20L, merged.downloadBytes)
        assertEquals("delta nodeKey is not overwritten by latest node", "old.example.com:443", merged.nodeKey)

        val fresh = TrafficReporter.mergeDelta(null, 10L, 20L, "x".repeat(300), id2)
        assertEquals("new delta gets provided new reportId", id2, fresh.reportId)
        assertEquals(10L, fresh.uploadBytes)
        assertEquals(20L, fresh.downloadBytes)
        assertEquals(255, fresh.nodeKey?.length)

        val filled = TrafficReporter.mergeDelta(fresh.copy(nodeKey = null), 1L, 0L, "node.example.com:443", id1)
        assertEquals("first nodeKey fills blank delta", "node.example.com:443", filled.nodeKey)
        val clamped = TrafficReporter.mergeDelta(delta, TrafficReporter.MAX_SINGLE_BYTES, TrafficReporter.MAX_SINGLE_BYTES, null, id2)
        assertEquals(TrafficReporter.MAX_SINGLE_BYTES, clamped.uploadBytes)
        assertEquals(TrafficReporter.MAX_SINGLE_BYTES, clamped.downloadBytes)
        assertEquals("blank new nodeKey keeps previous", delta.nodeKey, clamped.nodeKey)

        // 201/200 duplicate/204 ignored 才终结 in-flight；其余状态必须原样重试
        assertTrue(TrafficReporter.clearsInflight(201))
        assertTrue(TrafficReporter.clearsInflight(200))
        assertTrue(TrafficReporter.clearsInflight(204))
        assertFalse(TrafficReporter.clearsInflight(503))
        assertFalse(TrafficReporter.clearsInflight(400))
        assertFalse(TrafficReporter.clearsInflight(-1))
    }

    @Test fun tunnelSettingsPolicyNormalizationAndEffectiveKey() {
        assertEquals("https://dns.google/dns-query", TunnelSettingsPolicy.normalizeDohUrl(" https://DNS.Google:443/dns-query "))
        assertEquals("https://doh.example:8443/custom", TunnelSettingsPolicy.normalizeDohUrl("https://doh.example:8443/custom"))
        assertNull(TunnelSettingsPolicy.normalizeDohUrl("http://insecure.example/dns-query"))
        assertNull(TunnelSettingsPolicy.normalizeDohUrl("not a url"))
        assertNull(TunnelSettingsPolicy.normalizeDohUrl("https://user:pw@dns.example/dns-query"))
        assertEquals("223.5.5.5", TunnelSettingsPolicy.normalizeLocalDns(" 223.5.5.5 "))
        assertNull(TunnelSettingsPolicy.normalizeLocalDns("999.1.1.1"))
        assertNull(TunnelSettingsPolicy.normalizeLocalDns("dns.example.com"))
        assertNotNull(TunnelSettingsPolicy.normalizeLocalDns("2606:4700:4700::1111"))

        val base = Settings()
        val baseKey = TunnelSettingsPolicy.key(base)
        assertEquals("explicit :443 and default path/whitespace normalize to same effective key", baseKey,
            TunnelSettingsPolicy.key(base.copy(dohUrl = " https://1.1.1.1:443/dns-query ")))
        assertFalse(baseKey == TunnelSettingsPolicy.key(base.copy(mode = RoutingMode.GLOBAL)))
        assertFalse(baseKey == TunnelSettingsPolicy.key(base.copy(bypassPrivate = false)))
        assertFalse(baseKey == TunnelSettingsPolicy.key(base.copy(enableIpv6 = true)))
        assertFalse(baseKey == TunnelSettingsPolicy.key(base.copy(dohUrl = "https://dns.google/dns-query")))
        assertFalse(baseKey == TunnelSettingsPolicy.key(base.copy(localDns = "9.9.9.9")))
        // 无效 raw 值回退默认有效值：与默认配置 key 相同 → 不应触发重启
        assertEquals(baseKey, TunnelSettingsPolicy.key(base.copy(dohUrl = "garbage", localDns = "not-an-ip")))
        assertEquals(TunnelSettingsPolicy.DEFAULT_DOH_URL, TunnelSettingsPolicy.effective(base.copy(dohUrl = "bad")).dohUrl)
    }

    @Test fun configBuilderReflectsTunnelSettings() {
        val node = Node(name = "test-vless", proto = Proto.VLESS, server = "example.com", port = 443, uuid = "11111111-1111-4111-8111-111111111111")
        val custom = Settings(
            mode = RoutingMode.GLOBAL, bypassPrivate = false, enableIpv6 = false,
            dohUrl = "https://doh.example:8443/custom", localDns = "9.9.9.9",
        )
        val off = JSONObject(ConfigBuilder.build(node, RoutingMode.GLOBAL, null, custom))
        val dnsOff = off.getJSONObject("dns")
        val serversOff = dnsOff.getJSONArray("servers")
        val remote = serversOff.getJSONObject(0)
        assertEquals("https", remote.getString("type"))
        assertEquals("doh.example", remote.getString("server"))
        assertEquals("/custom", remote.getString("path"))
        assertEquals(8443, remote.getInt("server_port"))
        assertEquals("proxy", remote.getString("detour"))
        assertEquals("9.9.9.9", serversOff.getJSONObject(1).getString("server"))
        assertEquals("udp", serversOff.getJSONObject(1).getString("type"))
        assertEquals("ipv4_only", dnsOff.getString("strategy"))
        assertEquals("dns-remote", dnsOff.getString("final"))
        val routeOff = off.getJSONObject("route")
        val rulesOff = routeOff.getJSONArray("rules")
        assertTrue("bypassPrivate=false must not emit ip_is_private direct rule", (0 until rulesOff.length()).none { rulesOff.getJSONObject(it).optBoolean("ip_is_private", false) })
        assertEquals(1, off.getJSONArray("inbounds").getJSONObject(0).getJSONArray("address").length())

        val on = Settings(mode = RoutingMode.RULE, bypassPrivate = true, enableIpv6 = true)
        val configOn = JSONObject(ConfigBuilder.build(node, RoutingMode.RULE, null, on))
        val dnsOn = configOn.getJSONObject("dns")
        assertEquals("prefer_ipv4", dnsOn.getString("strategy"))
        val dnsRules = dnsOn.getJSONArray("rules")
        assertTrue((0 until dnsRules.length()).any { dnsRules.getJSONObject(it).optString("server") == "dns-direct" && dnsRules.getJSONObject(it).has("domain_suffix") })
        val tunOn = configOn.getJSONArray("inbounds").getJSONObject(0)
        assertEquals(2, tunOn.getJSONArray("address").length())
        assertTrue(tunOn.getJSONArray("address").toString().contains("fdfe:dcba:9876::1/126"))
        val rulesOn = configOn.getJSONObject("route").getJSONArray("rules")
        assertTrue((0 until rulesOn.length()).any { rulesOn.getJSONObject(it).optBoolean("ip_is_private", false) })
        assertEquals("dns-remote", configOn.getJSONObject("dns").getString("final"))

        val direct = JSONObject(ConfigBuilder.build(node, RoutingMode.DIRECT, null, on))
        assertEquals("dns-direct", direct.getJSONObject("dns").getString("final"))
        assertEquals("dns-direct", direct.getJSONObject("route").getString("default_domain_resolver"))
    }
}
