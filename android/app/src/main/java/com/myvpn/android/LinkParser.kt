package com.myvpn.android

import org.json.JSONArray
import org.json.JSONObject
import org.yaml.snakeyaml.Yaml
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.Base64
import java.util.Locale

/** parseManyReport 的结果：成功导入的节点 + 被跳过的条数（不支持的协议/策略组/无效项）。 */
data class LinkParseResult(val nodes: List<Node>, val skipped: Int, val total: Int = nodes.size + skipped) {
    val imported: Int get() = nodes.size
}

/**
 * 订阅/分享链接解析器：
 * - sing-box JSON（含 outbounds 数组）：仅取 vless/vmess/trojan/hysteria2/shadowsocks/anytls 节点，跳过 selector/urltest/direct/block/dns 等策略组与非节点；
 * - Clash YAML（proxies: 列表）：vless/vmess/trojan/hysteria2(hy2)/shadowsocks(ss)/anytls，完整映射 TLS/Reality/WS/gRPC/h2/HTTPUpgrade 等字段；
 * - 明文/Base64 分享链接：vless/vmess/trojan/hysteria2(hy2)/shadowsocks(ss)/anytls。
 * parseManyReport 返回成功数与跳过数，供上层提示「成功导入 N 个，跳过 M 条不支持的协议/策略组」。
 */
object LinkParser {
    private val SUPPORTED_TYPES = setOf("vless", "vmess", "trojan", "hysteria2", "hy2", "shadowsocks", "ss", "anytls")

    fun parseMany(blob: String): List<Node> = parseManyReport(blob).nodes

    fun parseManyReport(blob: String): LinkParseResult {
        val raw = blob.trim().removePrefix("\uFEFF")
        if (raw.isEmpty()) return LinkParseResult(emptyList(), 0, 0)
        val candidates = ArrayList<String>()
        candidates.add(raw)
        if (!raw.contains("://")) {
            val decoded = decodeBase64String(raw).trim()
            if (decoded.isNotEmpty() && decoded != raw) candidates.add(decoded)
        }
        for (text in candidates) {
            val trimmed = text.trim()
            if (trimmed.startsWith("{")) {
                val root = runCatching { JSONObject(trimmed) }.getOrNull()
                if (root?.optJSONArray("outbounds") != null) return parseSingBoxOutbounds(root)
            }
            if (trimmed.contains("proxies:") || trimmed.contains("Proxies:") || trimmed.contains("Proxy:")) {
                val root = runCatching { Yaml().load<Map<String, Any?>>(trimmed) }.getOrNull()
                @Suppress("UNCHECKED_CAST")
                val proxies = (root?.get("proxies") ?: root?.get("Proxy") ?: root?.get("Proxies")) as? List<*>
                if (proxies != null) return parseClashList(proxies)
            }
        }
        val text = decodeBase64IfNeeded(raw)
        val nodes = ArrayList<Node>()
        var skipped = 0
        var total = 0
        for (line in text.lineSequence()) {
            val t = line.trim()
            if (t.isEmpty() || t.startsWith("#")) continue
            if (!t.contains("://")) continue
            total++
            val n = parseLine(t)
            if (n != null) nodes.add(n) else skipped++
        }
        return LinkParseResult(nodes, skipped, total)
    }

    // ───────────────────────── sing-box JSON ─────────────────────────

    private fun parseSingBoxOutbounds(root: JSONObject): LinkParseResult {
        val arr = root.optJSONArray("outbounds") ?: return LinkParseResult(emptyList(), 0, 0)
        val nodes = ArrayList<Node>()
        var skipped = 0
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i)
            val node = o?.let { singBoxNode(it) }
            if (node != null) nodes.add(node) else skipped++
        }
        return LinkParseResult(nodes, skipped, arr.length())
    }

    private data class TlsFields(
        val enabled: Boolean, val sni: String?, val insecure: Boolean, val fingerprint: String?,
        val reality: Boolean, val publicKey: String?, val shortId: String?, val alpn: List<String>,
    )

    private data class TransportFields(val network: String, val path: String?, val host: String?, val serviceName: String?)

    private fun jstr(o: JSONObject?, vararg keys: String): String? {
        if (o == null) return null
        for (k in keys) {
            if (!o.has(k) || o.isNull(k)) continue
            val v = o.opt(k)?.toString()?.trim()
            if (!v.isNullOrEmpty() && v != "null") return v
        }
        return null
    }

    private fun jsonList(value: Any?): List<String> = when (value) {
        is JSONArray -> (0 until value.length()).mapNotNull { i -> value.optString(i).takeIf { it.isNotBlank() } }
        is Collection<*> -> value.mapNotNull { it?.toString()?.takeIf { s -> s.isNotBlank() } }
        is String -> value.split(',').map { it.trim() }.filter { it.isNotEmpty() }
        else -> emptyList()
    }

    private fun parseMbps(value: Any?): Int? = when (value) {
        is Number -> value.toInt().takeIf { it > 0 }
        is String -> Regex("(\\d+)").find(value.replace(",", ""))?.groupValues?.getOrNull(1)?.toIntOrNull()?.takeIf { it > 0 }
        else -> null
    }

    private fun parseSingBoxTls(tls: JSONObject?, force: Boolean): TlsFields {
        val utls = tls?.optJSONObject("utls")
        val realityObj = tls?.optJSONObject("reality")
        val realityOn = realityObj != null && (realityObj.optBoolean("enabled", false) || !jstr(realityObj, "public_key").isNullOrBlank()) && realityObj.optBoolean("enabled", true)
        val fingerprint = utls?.takeIf { it.optBoolean("enabled", true) }?.let { jstr(it, "fingerprint") }
        val enabled = force || tls?.optBoolean("enabled", false) == true || realityOn
        return TlsFields(
            enabled = enabled,
            sni = jstr(tls, "server_name"),
            insecure = tls?.optBoolean("insecure", false) == true,
            fingerprint = fingerprint,
            reality = realityOn,
            publicKey = jstr(realityObj, "public_key"),
            shortId = jstr(realityObj, "short_id"),
            alpn = jsonList(tls?.opt("alpn")),
        )
    }

    private fun singBoxTransport(o: JSONObject): TransportFields {
        val t = o.optJSONObject("transport") ?: return TransportFields("tcp", null, null, null)
        val type = jstr(t, "type")?.lowercase(Locale.ROOT) ?: "tcp"
        val headers = t.optJSONObject("headers")
        val host = jstr(t, "host") ?: jstr(headers, "Host", "host")
        val path = jstr(t, "path")
        val service = jstr(t, "service_name", "serviceName")
        return TransportFields(type, path, host, service)
    }

    private fun singBoxNode(o: JSONObject): Node? {
        val type = jstr(o, "type")?.lowercase(Locale.ROOT) ?: return null
        if (type !in SUPPORTED_TYPES) return null
        val server = jstr(o, "server") ?: return null
        val port = jstr(o, "server_port", "port")?.toIntOrNull() ?: return null
        if (port !in 1..65535) return null
        val name = jstr(o, "tag") ?: "$server:$port"
        val tlsObj = o.optJSONObject("tls")
        val forceTls = type in setOf("trojan", "hysteria2", "hy2", "anytls")
        val tls = parseSingBoxTls(tlsObj, forceTls)
        val tr = singBoxTransport(o)
        val node: Node = when (type) {
            "vless" -> {
                val uuid = jstr(o, "uuid") ?: return null
                Node(
                    name = name, proto = Proto.VLESS, server = server, port = port, uuid = uuid,
                    encryption = jstr(o, "encryption"),
                    flow = jstr(o, "flow") ?: if (tls.reality) "xtls-rprx-vision" else null,
                    network = tr.network, tls = tls.enabled || tls.reality, sni = tls.sni, fingerprint = tls.fingerprint,
                    allowInsecure = tls.insecure, reality = tls.reality, publicKey = tls.publicKey, shortId = tls.shortId,
                    alpn = tls.alpn, path = tr.path, host = tr.host, serviceName = tr.serviceName,
                )
            }
            "vmess" -> {
                val uuid = jstr(o, "uuid") ?: return null
                Node(
                    name = name, proto = Proto.VMESS, server = server, port = port, uuid = uuid,
                    alterId = jstr(o, "alter_id", "alterId")?.toIntOrNull() ?: 0,
                    vmessSecurity = jstr(o, "security", "cipher") ?: "auto",
                    network = tr.network, tls = tls.enabled || tls.reality, sni = tls.sni, fingerprint = tls.fingerprint,
                    allowInsecure = tls.insecure, alpn = tls.alpn, path = tr.path, host = tr.host, serviceName = tr.serviceName,
                )
            }
            "trojan" -> {
                val password = jstr(o, "password") ?: return null
                Node(
                    name = name, proto = Proto.TROJAN, server = server, port = port, password = password,
                    network = tr.network, tls = true, sni = tls.sni ?: tr.host, fingerprint = tls.fingerprint,
                    allowInsecure = tls.insecure, reality = tls.reality, publicKey = tls.publicKey, shortId = tls.shortId,
                    alpn = tls.alpn, path = tr.path, host = tr.host, serviceName = tr.serviceName,
                )
            }
            "hysteria2", "hy2" -> {
                val password = jstr(o, "password", "auth") ?: return null
                val obfsObj = o.optJSONObject("obfs")
                val obfs = jstr(obfsObj, "type") ?: jstr(o, "obfs")
                val obfsPwd = jstr(obfsObj, "password") ?: jstr(o, "obfs-password", "obfs_password")
                Node(
                    name = name, proto = Proto.HY2, server = server, port = port, password = password,
                    tls = true, sni = tls.sni, fingerprint = tls.fingerprint, allowInsecure = tls.insecure, alpn = tls.alpn,
                    obfs = obfs, obfsPassword = obfsPwd,
                    upMbps = parseMbps(o.opt("up_mbps") ?: o.opt("up")),
                    downMbps = parseMbps(o.opt("down_mbps") ?: o.opt("down")),
                )
            }
            "shadowsocks", "ss" -> {
                val method = jstr(o, "method", "cipher") ?: return null
                val password = jstr(o, "password") ?: return null
                Node(name = name, proto = Proto.SS, server = server, port = port, password = password, method = method, tls = false)
            }
            "anytls" -> {
                val password = jstr(o, "password") ?: return null
                Node(
                    name = name, proto = Proto.ANYTLS, server = server, port = port, password = password,
                    network = "tcp", tls = true, sni = tls.sni, fingerprint = tls.fingerprint, allowInsecure = tls.insecure,
                    reality = tls.reality, publicKey = tls.publicKey, shortId = tls.shortId, alpn = tls.alpn,
                    anytlsMinIdleSession = jstr(o, "min_idle_session")?.toIntOrNull(),
                    anytlsIdleSessionCheckInterval = jstr(o, "idle_session_check_interval"),
                    anytlsIdleSessionTimeout = jstr(o, "idle_session_timeout"),
                )
            }
            else -> return null
        }
        return node.takeIf { it.valid }
    }

    // ───────────────────────── Clash YAML ─────────────────────────

    private fun parseClashList(proxies: List<*>): LinkParseResult {
        val nodes = ArrayList<Node>()
        var skipped = 0
        for (item in proxies) {
            val m = item as? Map<*, *>
            val node = m?.let { clashNode(it) }
            if (node != null) nodes.add(node) else skipped++
        }
        return LinkParseResult(nodes, skipped, proxies.size)
    }

    private fun clashNode(m: Map<*, *>): Node? {
        fun s(vararg keys: String): String? {
            for (k in keys) {
                val v = m[k] ?: continue
                val text = v.toString().trim()
                if (text.isNotEmpty() && text != "null") return text
            }
            return null
        }
        fun any(key: String): Any? = m[key]
        fun b(key: String): Boolean = when (val v = m[key]) {
            is Boolean -> v
            is Number -> v.toInt() != 0
            is String -> v.equals("true", true) || v == "1"
            else -> false
        }
        fun map(key: String): Map<*, *>? = m[key] as? Map<*, *>

        val type = s("type")?.lowercase(Locale.ROOT) ?: return null
        if (type !in SUPPORTED_TYPES) return null
        val server = s("server") ?: return null
        val port = s("port")?.toIntOrNull() ?: return null
        if (port !in 1..65535) return null
        val name = s("name") ?: "$server:$port"
        val ws = map("ws-opts")
        val grpc = map("grpc-opts")
        val h2 = map("h2-opts")
        val http = map("http-opts")
        val reality = map("reality-opts")
        val network = s("network")?.lowercase(Locale.ROOT) ?: when {
            ws != null -> "ws"; grpc != null -> "grpc"; h2 != null -> "h2"; http != null -> "http"; else -> "tcp"
        }
        val wsHeaders = ws?.get("headers") as? Map<*, *>
        val httpHeaders = http?.get("headers") as? Map<*, *>
        val host = s("ws-host") ?: wsHeaders?.let { h ->
            val v = h["Host"] ?: h["host"]; v?.toString()?.takeIf { it.isNotBlank() }
        } ?: if (network == "h2") (h2?.get("host") as? List<*>)?.firstOrNull()?.toString()?.takeIf { it.isNotBlank() } else null
            ?: if (network == "http") (httpHeaders?.get("Host") ?: httpHeaders?.get("host"))?.toString()?.takeIf { it.isNotBlank() } else null
        val path = s("ws-path") ?: ws?.get("path")?.toString()?.takeIf { it.isNotBlank() }
            ?: if (network == "h2") h2?.get("path")?.toString()?.takeIf { it.isNotBlank() } else null
            ?: if (network == "http") http?.get("path")?.toString()?.takeIf { it.isNotBlank() } else null
        val service = s("grpc-service-name") ?: grpc?.get("grpc-service-name")?.toString()?.takeIf { it.isNotBlank() }
        val sni = s("servername", "sni", "server-name")
        val fingerprint = s("client-fingerprint")
        val realityOn = reality != null && reality.isNotEmpty() && reality.optBooleanCompat("enabled", true)
        val publicKey = s("public-key") ?: reality?.get("public-key")?.toString()?.takeIf { it.isNotBlank() } ?: reality?.get("public_key")?.toString()?.takeIf { it.isNotBlank() }
        val shortId = reality?.get("short-id")?.toString()?.takeIf { it.isNotBlank() } ?: reality?.get("short_id")?.toString()?.takeIf { it.isNotBlank() }
        val alpn = jsonList(any("alpn"))
        val common = Node(
            name = name, proto = Proto.VLESS, server = server, port = port,
            network = network, tls = b("tls") || realityOn, sni = sni, fingerprint = fingerprint,
            allowInsecure = b("skip-cert-verify"), reality = realityOn, publicKey = publicKey, shortId = shortId,
            alpn = alpn, path = path, host = host, serviceName = service,
        )
        val node: Node? = when (type) {
            "vless" -> {
                val uuid = s("uuid") ?: return null
                common.copy(proto = Proto.VLESS, uuid = uuid, flow = s("flow") ?: if (realityOn) "xtls-rprx-vision" else null, encryption = s("encryption"))
            }
            "vmess" -> {
                val uuid = s("uuid") ?: return null
                common.copy(proto = Proto.VMESS, uuid = uuid, alterId = s("alterId", "alter-id", "aid")?.toIntOrNull() ?: 0, vmessSecurity = s("cipher", "security") ?: "auto")
            }
            "trojan" -> {
                val password = s("password") ?: return null
                common.copy(proto = Proto.TROJAN, password = password, tls = true)
            }
            "hysteria2", "hy2" -> {
                val password = s("password", "auth") ?: return null
                common.copy(
                    proto = Proto.HY2, password = password, tls = true, obfs = s("obfs"), obfsPassword = s("obfs-password", "obfs_password"),
                    upMbps = parseMbps(any("up")), downMbps = parseMbps(any("down")),
                    network = "tcp", path = null, host = null, serviceName = null,
                )
            }
            "ss", "shadowsocks" -> {
                val method = s("cipher", "method") ?: return null
                val password = s("password") ?: return null
                Node(name = name, proto = Proto.SS, server = server, port = port, password = password, method = method, tls = false)
            }
            "anytls" -> {
                val password = s("password") ?: return null
                common.copy(
                    proto = Proto.ANYTLS, password = password, tls = true, network = "tcp", path = null, host = null, serviceName = null,
                    anytlsMinIdleSession = s("min-idle-session", "min_idle_session")?.toIntOrNull(),
                    anytlsIdleSessionCheckInterval = s("idle-session-check-interval", "idle_session_check_interval"),
                    anytlsIdleSessionTimeout = s("idle-session-timeout", "idle_session_timeout"),
                )
            }
            else -> null
        }
        return node?.takeIf { it.valid }
    }

    /** YAML reality-opts 可能是 Map<String,Any?> 或 enabled 布尔；有 public-key/short-id 即视为启用。 */
    private fun Map<*, *>.optBooleanCompat(key: String, default: Boolean): Boolean {
        val v = this[key] ?: return true
        return when (v) {
            is Boolean -> v
            is Number -> v.toInt() != 0
            is String -> v.equals("true", true) || v == "1"
            else -> default
        }
    }

    // ───────────────────────── 分享链接 ─────────────────────────

    fun parseLine(raw: String): Node? {
        val line = raw.trim()
        val sep = line.indexOf("://")
        if (sep <= 0) return null
        val scheme = line.substring(0, sep).lowercase(Locale.ROOT)
        var rest = line.substring(sep + 3)
        if (scheme == "vmess") return parseVMess(rest, line)
        var remark: String? = null
        rest.indexOf('#').takeIf { it >= 0 }?.let {
            remark = URLDecoder.decode(rest.substring(it + 1), "UTF-8")
            rest = rest.substring(0, it)
        }
        var query = rest.substringAfter('?', "")
        if (query.isNotEmpty()) rest = rest.substringBefore('?')
        val rawUser = URLDecoder.decode(rest.substringBeforeLast('@'), "UTF-8")
        val userinfo = if (scheme == "ss" && !rawUser.contains(':')) decode(rawUser) else rawUser
        val hostPort = rest.substringAfterLast('@')
        val host = if (hostPort.startsWith("[")) hostPort.substringAfter('[').substringBefore(']') else hostPort.substringBeforeLast(':')
        val port = hostPort.substringAfterLast(':').toIntOrNull() ?: 443
        val q = query.split('&').filter { it.contains('=') }.associate {
            val k = it.substringBefore('='); k to URLDecoder.decode(it.substringAfter('='), "UTF-8")
        }
        val name = remark?.ifBlank { null } ?: "$host:$port"
        val alpn = (q["alpn"] ?: "").split(',').map { it.trim() }.filter { it.isNotEmpty() }
        val insecure = q["allowinsecure"] == "1" || q["insecure"] == "1"
        val network = q["type"] ?: "tcp"
        return when (scheme) {
            "vless" -> Node(
                name = name, proto = Proto.VLESS, server = host, port = port, uuid = userinfo,
                encryption = q["encryption"],
                flow = q["flow"] ?: if ((q["security"] ?: "") == "reality") "xtls-rprx-vision" else null,
                network = network, tls = (q["security"] ?: "none") in listOf("tls", "reality"), sni = q["sni"] ?: q["peer"] ?: q["host"], fingerprint = q["fp"],
                allowInsecure = insecure, reality = q["security"] == "reality", publicKey = q["pbk"], shortId = q["sid"],
                path = q["path"], host = q["host"], serviceName = q["servicename"], alpn = alpn, shareLink = line,
            )
            "trojan" -> Node(
                name = name, proto = Proto.TROJAN, server = host, port = port, password = userinfo,
                network = network, tls = true, sni = q["sni"] ?: q["peer"] ?: q["host"],
                fingerprint = q["fp"], allowInsecure = insecure, reality = q["security"] == "reality", publicKey = q["pbk"], shortId = q["sid"],
                path = q["path"], host = q["host"], serviceName = q["servicename"], alpn = alpn, shareLink = line,
            )
            "hysteria2", "hy2" -> Node(
                name = name, proto = Proto.HY2, server = host, port = port, password = userinfo,
                tls = true, sni = q["sni"] ?: q["peer"], fingerprint = q["fp"], allowInsecure = insecure, alpn = alpn,
                obfs = q["obfs"], obfsPassword = q["obfs-password"], upMbps = parseMbps(q["up"]), downMbps = parseMbps(q["down"]),
                shareLink = line,
            )
            "ss" -> {
                val creds = if (!userinfo.contains(':')) decode(userinfo) else userinfo
                val method = creds.substringBefore(':'); val password = creds.substringAfter(':', "")
                if (method.isBlank() || password.isBlank()) null else Node(
                    name = name, proto = Proto.SS, server = host, port = port,
                    password = password, method = method, tls = false, shareLink = line
                )
            }
            "anytls" -> Node(
                name = name, proto = Proto.ANYTLS, server = host, port = port, password = userinfo,
                network = "tcp", tls = true, sni = q["sni"] ?: q["peer"] ?: q["servername"], fingerprint = q["fp"] ?: q["fingerprint"],
                allowInsecure = insecure, alpn = alpn, reality = q["security"] == "reality", publicKey = q["pbk"], shortId = q["sid"],
                shareLink = line,
            )
            else -> null
        }?.takeIf { it.valid }
    }

    private fun parseVMess(raw: String, line: String): Node? = runCatching {
        val payload = raw.substringBefore('#')
        val o = JSONObject(decode(payload))
        val host = o.getString("add")
        val port = o.optString("port", "443").toInt()
        val network = o.optString("net", "tcp").ifBlank { "tcp" }
        val tls = o.optString("tls") == "tls" || o.optString("tls") == "reality"
        val alpn = o.optString("alpn").split(',').map { it.trim() }.filter { it.isNotEmpty() }
        Node(
            name = o.optString("ps").ifBlank { "$host:$port" }, proto = Proto.VMESS,
            server = host, port = port, uuid = o.getString("id"),
            network = network, tls = tls,
            sni = o.optString("sni").ifBlank { null }, fingerprint = o.optString("fp").ifBlank { null },
            allowInsecure = o.optString("allowInsecure") == "1" || o.optString("insecure") == "1" || o.optString("skip-cert-verify") == "1",
            alpn = alpn,
            path = o.optString("path").ifBlank { null }, host = o.optString("host").ifBlank { null },
            serviceName = if (network == "grpc") o.optString("path").ifBlank { null } else null,
            alterId = o.optString("aid", "0").toIntOrNull() ?: 0,
            vmessSecurity = o.optString("scy", "auto").ifBlank { "auto" },
            shareLink = line
        )
    }.getOrNull()

    private fun decodeBase64String(value: String): String {
        val clean = value.trim().filterNot { it.isWhitespace() }
        if (clean.isEmpty()) return value
        val padded = clean + "=".repeat((4 - clean.length % 4) % 4)
        val bytes = runCatching { Base64.getUrlDecoder().decode(padded) }
            .recoverCatching { Base64.getDecoder().decode(padded) }
            .getOrNull() ?: return value
        return String(bytes, StandardCharsets.UTF_8)
    }

    private fun decodeBase64IfNeeded(text: String): String {
        if (text.contains("://")) return text
        val decoded = decodeBase64String(text)
        val trimmed = decoded.trimStart()
        return if (decoded.contains("://") || trimmed.startsWith("{") || decoded.contains("proxies:")) decoded else text
    }

    private fun decode(value: String): String = decodeBase64String(value)
}
