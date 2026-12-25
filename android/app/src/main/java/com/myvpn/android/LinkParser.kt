package com.myvpn.android

import android.util.Base64
import org.json.JSONObject
import org.yaml.snakeyaml.Yaml
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

object LinkParser {
    fun parseMany(blob: String): List<Node> {
        val trimmed = blob.trim()
        if (trimmed.contains("\nproxies:") || trimmed.startsWith("proxies:")) {
            return parseClash(trimmed)
        }
        val text = decodeBase64IfNeeded(trimmed)
        return text.lineSequence().map { it.trim() }.filter { it.contains("://") }.mapNotNull(::parseLine).toList()
    }

    fun parseLine(raw: String): Node? {
        val line = raw.trim()
        val sep = line.indexOf("://")
        if (sep <= 0) return null
        val scheme = line.substring(0, sep).lowercase()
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
        return when (scheme) {
            "vless" -> Node(
                name = name, proto = Proto.VLESS, server = host, port = port, uuid = userinfo,
                flow = q["flow"] ?: if ((q["security"] ?: "") == "reality") "xtls-rprx-vision" else null,
                network = q["type"] ?: "tcp", tls = (q["security"] ?: "none") in listOf("tls", "reality"),
                sni = q["sni"] ?: q["peer"] ?: q["host"], fingerprint = q["fp"],
                allowInsecure = q["allowinsecure"] == "1" || q["insecure"] == "1",
                reality = q["security"] == "reality", publicKey = q["pbk"], shortId = q["sid"],
                path = q["path"], host = q["host"], serviceName = q["servicename"]
            )
            "trojan" -> Node(
                name = name, proto = Proto.TROJAN, server = host, port = port, password = userinfo,
                network = q["type"] ?: "tcp", tls = true, sni = q["sni"] ?: q["peer"] ?: q["host"],
                fingerprint = q["fp"], allowInsecure = q["allowinsecure"] == "1" || q["insecure"] == "1",
                path = q["path"], host = q["host"], serviceName = q["servicename"]
            )
            "hysteria2", "hy2" -> Node(
                name = name, proto = Proto.HY2, server = host, port = port, password = userinfo,
                tls = true, sni = q["sni"] ?: q["peer"],
                allowInsecure = q["insecure"] == "1" || q["allowinsecure"] == "1",
                obfs = q["obfs"], obfsPassword = q["obfs-password"]
            )
            "ss" -> {
                val creds = if (!userinfo.contains(':')) decode(userinfo) else userinfo
                val method = creds.substringBefore(':'); val password = creds.substringAfter(':', "")
                if (method.isBlank() || password.isBlank()) null else Node(
                    name = name, proto = Proto.SS, server = host, port = port,
                    password = password, method = method, tls = false
                )
            }
            else -> null
        }
    }

    private fun parseVMess(raw: String, line: String): Node? = runCatching {
        val payload = raw.substringBefore('#')
        val o = JSONObject(decode(payload))
        val host = o.getString("add")
        val port = o.optString("port", "443").toInt()
        Node(
            name = o.optString("ps").ifBlank { "$host:$port" }, proto = Proto.VMESS,
            server = host, port = port, uuid = o.getString("id"),
            network = o.optString("net", "tcp"), tls = o.optString("tls") == "tls",
            sni = o.optString("sni").ifBlank { null }, fingerprint = o.optString("fp").ifBlank { null },
            path = o.optString("path").ifBlank { null }, host = o.optString("host").ifBlank { null },
            serviceName = if (o.optString("net") == "grpc") o.optString("path") else null,
            alterId = o.optString("aid", "0").toIntOrNull() ?: 0,
            vmessSecurity = o.optString("scy", "auto")
        )
    }.getOrNull()

    @Suppress("UNCHECKED_CAST")
    private fun parseClash(text: String): List<Node> = runCatching {
        val root = Yaml().load<Map<String, Any?>>(text) ?: return emptyList()
        val proxies = root["proxies"] as? List<Map<String, Any?>> ?: return emptyList()
        proxies.mapNotNull(::clashNode)
    }.getOrDefault(emptyList())

    private fun clashNode(m: Map<String, Any?>): Node? {
        fun s(vararg keys: String): String? {
            for (k in keys) m[k]?.let { return it.toString() }
            return null
        }
        fun b(key: String): Boolean = when (val v = m[key]) {
            is Boolean -> v
            is Number -> v.toInt() != 0
            is String -> v == "true" || v == "1"
            else -> false
        }
        fun map(key: String): Map<String, Any?>? = m[key] as? Map<String, Any?>
        val type = s("type")?.lowercase() ?: return null
        val server = s("server") ?: return null
        val port = s("port")?.toIntOrNull() ?: return null
        val name = s("name") ?: "$server:$port"
        val network = s("network") ?: "tcp"
        val ws = map("ws-opts"); val grpc = map("grpc-opts"); val reality = map("reality-opts")
        val wsPath = ws?.get("path")?.toString()
        val headers = ws?.get("headers") as? Map<String, Any?>
        val wsHost = headers?.get("Host")?.toString() ?: headers?.get("host")?.toString()
        val common = Node(
            name = name, proto = Proto.VLESS, server = server, port = port,
            network = network, tls = b("tls") || type == "trojan" || type == "hysteria2",
            sni = s("servername", "sni", "server-name"), fingerprint = s("client-fingerprint"),
            allowInsecure = b("skip-cert-verify"), path = wsPath, host = wsHost,
            serviceName = grpc?.get("grpc-service-name")?.toString()
        )
        return when (type) {
            "vless" -> common.copy(
                proto = Proto.VLESS, uuid = s("uuid"), flow = s("flow"),
                reality = reality != null, publicKey = reality?.get("public-key")?.toString(),
                shortId = reality?.get("short-id")?.toString()
            )
            "vmess" -> common.copy(
                proto = Proto.VMESS, uuid = s("uuid"), alterId = s("alterId", "alter-id", "aid")?.toIntOrNull() ?: 0,
                vmessSecurity = s("cipher", "security") ?: "auto"
            )
            "trojan" -> common.copy(proto = Proto.TROJAN, password = s("password"), tls = true)
            "ss" -> common.copy(proto = Proto.SS, password = s("password"), method = s("cipher"), tls = false)
            "hysteria2", "hy2" -> common.copy(
                proto = Proto.HY2, password = s("password", "auth"), tls = true,
                obfs = s("obfs"), obfsPassword = s("obfs-password")
            )
            else -> null
        }?.takeIf { it.valid }
    }

    private fun decodeBase64IfNeeded(text: String): String {
        if (text.contains("://")) return text
        val decoded = decode(text)
        return if (decoded.contains("://")) decoded else text
    }

    private fun decode(value: String): String = runCatching {
        String(Base64.decode(value, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING), StandardCharsets.UTF_8)
    }.getOrElse {
        runCatching {
            String(Base64.decode(value, Base64.DEFAULT), StandardCharsets.UTF_8)
        }.getOrDefault(value)
    }
}
