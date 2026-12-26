package com.myvpn.android

import org.json.JSONArray
import org.json.JSONObject

object ConfigBuilder {
    private val china = listOf(
        "qq.com", "weixin.com", "baidu.com", "bdstatic.com", "taobao.com", "tmall.com", "alicdn.com",
        "alipay.com", "aliyun.com", "jd.com", "bilibili.com", "hdslb.com", "zhihu.com", "zhimg.com",
        "weibo.com", "weibo.cn", "sina.com.cn", "163.com", "126.net", "iqiyi.com", "youku.com",
        "douyin.com", "bytedance.com", "xiaohongshu.com", "meituan.com", "ctrip.com", "12306.cn",
        "gov.cn", "edu.cn", "com.cn", "net.cn", "org.cn", "cn", "gitee.com", "csdn.net"
    )

    fun build(node: Node, mode: RoutingMode, logPath: String? = null, settings: Settings = Settings(mode = mode)): String {
        require(node.valid) { "节点配置不完整" }
        val eff = TunnelSettingsPolicy.effective(settings.copy(mode = mode))
        val doh = TunnelSettingsPolicy.parseDohEndpoint(eff.dohUrl)
        val root = JSONObject()
        val log = JSONObject().put("level", "debug").put("timestamp", true)
        if (!logPath.isNullOrBlank()) log.put("output", logPath)
        root.put("log", log)

        val dns = JSONObject()
        val servers = JSONArray()
        val remote = JSONObject().put("type", "https").put("tag", "dns-remote")
            .put("server", doh.host).put("path", doh.path)
        doh.port?.let { remote.put("server_port", it) }
        if (mode != RoutingMode.DIRECT) remote.put("detour", "proxy")
        servers.put(remote)
        servers.put(JSONObject().put("type", "udp").put("tag", "dns-direct").put("server", eff.localDns))
        val dnsRules = JSONArray()
        if (mode == RoutingMode.RULE) {
            dnsRules.put(JSONObject().put("domain_suffix", JSONArray(china)).put("server", "dns-direct"))
        }
        dnsRules.put(JSONObject().put("domain", JSONArray().put("vpn.sunshuaibo.online")).put("server", "dns-direct"))
        dns.put("servers", servers)
        dns.put("rules", dnsRules)
        dns.put("final", if (mode == RoutingMode.DIRECT) "dns-direct" else "dns-remote")
        dns.put("strategy", if (eff.enableIpv6) "prefer_ipv4" else "ipv4_only")
        root.put("dns", dns)

        val addresses = JSONArray().put("172.19.0.1/30")
        if (eff.enableIpv6) addresses.put("fdfe:dcba:9876::1/126")
        val tun = JSONObject()
            .put("type", "tun").put("tag", "tun-in")
            .put("address", addresses)
            .put("mtu", 1400).put("auto_route", true).put("strict_route", false)
            .put("stack", "gvisor")
        root.put("inbounds", JSONArray().put(tun))

        val outbounds = JSONArray()
        outbounds.put(proxyOutbound(node))
        outbounds.put(JSONObject().put("type", "direct").put("tag", "direct"))
        outbounds.put(JSONObject().put("type", "block").put("tag", "block"))
        root.put("outbounds", outbounds)

        val route = JSONObject()
        val rules = JSONArray()
        rules.put(JSONObject().put("action", "sniff"))
        rules.put(JSONObject().put("protocol", "dns").put("action", "hijack-dns"))
        rules.put(JSONObject().put("domain", JSONArray().put("vpn.sunshuaibo.online")).put("outbound", "direct"))
        if (eff.bypassPrivate) rules.put(JSONObject().put("ip_is_private", true).put("outbound", "direct"))
        if (mode == RoutingMode.RULE) {
            rules.put(JSONObject().put("domain_suffix", JSONArray(china)).put("outbound", "direct"))
        }
        route.put("rules", rules)
        route.put("final", if (mode == RoutingMode.DIRECT) "direct" else "proxy")
        route.put("auto_detect_interface", true)
        route.put("default_domain_resolver", if (mode == RoutingMode.DIRECT) "dns-direct" else "dns-remote")
        root.put("route", route)
        root.put("experimental", JSONObject()
            .put("cache_file", JSONObject().put("enabled", true))
            .put("clash_api", JSONObject()
                .put("external_controller", "127.0.0.1:19090")
                .put("secret", "myvpn-local")))
        return root.toString(2)
    }

    /**
     * 批量测速专用无 TUN 入站临时核心配置：包含所有待测节点出站（tag t0..tN），
     * 仅开启独立 Clash API（127.0.0.1:19091）供 URLTest/delay 接口对每个节点做真实协议测速。
     */
    fun buildSpeedTest(nodes: List<Node>): String {
        require(nodes.isNotEmpty()) { "没有可测速的节点" }
        val root = JSONObject()
        root.put("log", JSONObject().put("level", "error").put("timestamp", false))
        val dns = JSONObject()
        val servers = JSONArray()
        servers.put(JSONObject().put("type", "local").put("tag", "dns-local"))
        dns.put("servers", servers)
        dns.put("final", "dns-local")
        dns.put("strategy", "ipv4_only")
        root.put("dns", dns)
        val inbounds = JSONArray()
        val outbounds = JSONArray()
        val rules = JSONArray()
        nodes.forEachIndexed { index, node ->
            require(node.valid) { "节点配置不完整: ${node.name}" }
            outbounds.put(proxyOutbound(node).put("tag", "t$index"))
            // 每节点独立本地 mixed 入站（HTTP/SOCKS）→ 路由规则定向到该节点；吞吐量测试走真实代理链路，互不串节点。
            val inboundTag = "speed-in-$index"
            inbounds.put(
                JSONObject()
                    .put("type", "mixed").put("tag", inboundTag)
                    .put("listen", "127.0.0.1").put("listen_port", NodeSpeedTest.INBOUND_PORT_BASE + index)
            )
            rules.put(JSONObject().put("inbound", JSONArray().put(inboundTag)).put("outbound", "t$index"))
        }
        outbounds.put(JSONObject().put("type", "direct").put("tag", "direct"))
        root.put("inbounds", inbounds)
        root.put("outbounds", outbounds)
        val route = JSONObject()
            .put("rules", rules)
            .put("final", "direct")
            .put("auto_detect_interface", true)
            .put("default_domain_resolver", "dns-local")
        root.put("route", route)
        root.put(
            "experimental",
            JSONObject()
                .put("cache_file", JSONObject().put("enabled", false))
                .put(
                    "clash_api",
                    JSONObject()
                        .put("external_controller", "127.0.0.1:${NodeSpeedTest.CLASH_PORT}")
                        .put("secret", NodeSpeedTest.CLASH_SECRET)
                )
        )
        return root.toString(2)
    }

    private fun proxyOutbound(n: Node): JSONObject = when (n.proto) {
        Proto.VLESS -> JSONObject()
            .put("type", "vless").put("tag", "proxy").put("server", n.server).put("server_port", n.port)
            .put("uuid", n.uuid).put("packet_encoding", "xudp")
            .also { o ->
                n.flow?.takeIf { it.isNotBlank() && (n.network ?: "tcp") == "tcp" }?.let { o.put("flow", it) }
                tls(n)?.let { o.put("tls", it) }
                transport(n)?.let { o.put("transport", it) }
            }
        Proto.VMESS -> JSONObject()
            .put("type", "vmess").put("tag", "proxy").put("server", n.server).put("server_port", n.port)
            .put("uuid", n.uuid).put("security", n.vmessSecurity).put("alter_id", n.alterId)
            .also { o -> tls(n)?.let { o.put("tls", it) }; transport(n)?.let { o.put("transport", it) } }
        Proto.TROJAN -> JSONObject()
            .put("type", "trojan").put("tag", "proxy").put("server", n.server).put("server_port", n.port)
            .put("password", n.password)
            .also { o -> tls(n.copy(tls = true))?.let { o.put("tls", it) }; transport(n)?.let { o.put("transport", it) } }
        Proto.HY2 -> JSONObject()
            .put("type", "hysteria2").put("tag", "proxy").put("server", n.server).put("server_port", n.port)
            .put("password", n.password)
            .also { o ->
                tls(n.copy(tls = true))?.let { o.put("tls", it) }
                n.upMbps?.takeIf { it > 0 }?.let { o.put("up_mbps", it) }
                n.downMbps?.takeIf { it > 0 }?.let { o.put("down_mbps", it) }
                if (!n.obfs.isNullOrBlank()) o.put("obfs", JSONObject().put("type", n.obfs).put("password", n.obfsPassword ?: ""))
            }
        Proto.SS -> JSONObject()
            .put("type", "shadowsocks").put("tag", "proxy").put("server", n.server).put("server_port", n.port)
            .put("method", n.method).put("password", n.password)
        Proto.ANYTLS -> JSONObject()
            .put("type", "anytls").put("tag", "proxy").put("server", n.server).put("server_port", n.port)
            .put("password", n.password)
            .also { o ->
                tls(n.copy(tls = true))?.let { o.put("tls", it) }
                n.anytlsMinIdleSession?.let { o.put("min_idle_session", it) }
                n.anytlsIdleSessionCheckInterval?.takeIf { it.isNotBlank() }?.let { o.put("idle_session_check_interval", it) }
                n.anytlsIdleSessionTimeout?.takeIf { it.isNotBlank() }?.let { o.put("idle_session_timeout", it) }
            }
    }

    private fun tls(n: Node): JSONObject? {
        if (!n.tls && !n.reality) return null
        val tls = JSONObject().put("enabled", true)
        n.sni?.let { tls.put("server_name", it) }
        if (n.allowInsecure) tls.put("insecure", true)
        if (n.alpn.isNotEmpty()) tls.put("alpn", JSONArray().also { arr -> n.alpn.forEach { arr.put(it) } })
        n.fingerprint?.takeIf { it.isNotBlank() }?.let {
            tls.put("utls", JSONObject().put("enabled", true).put("fingerprint", it))
        }
        if (n.reality) {
            val reality = JSONObject().put("enabled", true)
            n.publicKey?.let { reality.put("public_key", it) }
            n.shortId?.let { reality.put("short_id", it) }
            tls.put("reality", reality)
        }
        return tls
    }

    private fun transport(n: Node): JSONObject? = when ((n.network ?: "tcp").lowercase()) {
        "ws" -> JSONObject().put("type", "ws").also {
            n.path?.let { p -> it.put("path", p) }
            n.host?.let { h -> it.put("headers", JSONObject().put("Host", h)) }
        }
        "grpc" -> JSONObject().put("type", "grpc").put("service_name", n.serviceName ?: n.path ?: "")
        "http", "h2" -> JSONObject().put("type", "http").also {
            n.host?.let { h -> it.put("host", JSONArray().put(h)) }
            n.path?.let { p -> it.put("path", p) }
        }
        "httpupgrade" -> JSONObject().put("type", "httpupgrade").also {
            n.path?.let { p -> it.put("path", p) }
            n.host?.let { h -> it.put("host", h) }
        }
        else -> null
    }
}
