package com.myvpn.android

import org.json.JSONObject
import java.net.URLEncoder
import java.util.Base64

/** 长按菜单「复制分享链接」：原始 shareLink 优先，无原始链接（sing-box JSON/Clash YAML/手动）时按当前 Node 配置生成标准分享链接。 */
object NodeShareLinks {
    private fun enc(v: String): String = runCatching { URLEncoder.encode(v, "UTF-8").replace("+", "%20") }.getOrDefault(v)
    private fun hostPort(n: Node): String = (if (n.server.contains(':')) "[${n.server}]" else n.server) + ":" + n.port
    private fun query(vararg pairs: Pair<String, String?>): String =
        pairs.mapNotNull { (k, v) -> v?.takeIf { it.isNotBlank() }?.let { "$k=${enc(it)}" } }.joinToString("&")
    private fun tlsMode(n: Node): String = if (n.reality) "reality" else if (n.tls) "tls" else "none"
    private fun transportQuery(n: Node): Array<Pair<String, String?>> = arrayOf(
        "type" to (n.network ?: "tcp").lowercase(),
        "path" to n.path,
        "host" to n.host,
        "serviceName" to n.serviceName,
    )

    fun build(n: Node): String = runCatching {
        when (n.proto) {
            Proto.VLESS -> {
                val q = query(
                    "encryption" to (n.encryption ?: "none"), "security" to tlsMode(n), "sni" to (n.sni ?: n.host),
                    "fp" to n.fingerprint, "pbk" to n.publicKey, "sid" to n.shortId, "flow" to n.flow,
                    *transportQuery(n), "alpn" to n.alpn.takeIf { it.isNotEmpty() }?.joinToString(","),
                )
                "vless://${enc(n.uuid.orEmpty())}@${hostPort(n)}?$q#${enc(n.name)}"
            }
            Proto.VMESS -> {
                val o = JSONObject()
                    .put("v", "2").put("ps", n.name).put("add", n.server).put("port", n.port.toString())
                    .put("id", n.uuid.orEmpty()).put("aid", n.alterId.toString()).put("scy", n.vmessSecurity)
                    .put("net", (n.network ?: "tcp").lowercase()).put("type", "none")
                    .put("host", n.host.orEmpty()).put("path", if ((n.network ?: "").lowercase() == "grpc") (n.serviceName ?: n.path ?: "") else n.path.orEmpty())
                    .put("tls", if (n.tls) "tls" else "").put("sni", n.sni.orEmpty())
                    .put("alpn", n.alpn.joinToString(","))
                val b64 = Base64.getUrlEncoder().withoutPadding().encodeToString(o.toString().toByteArray(Charsets.UTF_8))
                "vmess://$b64"
            }
            Proto.TROJAN -> {
                val q = query(
                    "security" to tlsMode(n), "sni" to n.sni, "fp" to n.fingerprint, "pbk" to n.publicKey, "sid" to n.shortId,
                    *transportQuery(n), "alpn" to n.alpn.takeIf { it.isNotEmpty() }?.joinToString(","),
                    "allowInsecure" to if (n.allowInsecure) "1" else null,
                )
                "trojan://${enc(n.password.orEmpty())}@${hostPort(n)}?$q#${enc(n.name)}"
            }
            Proto.HY2 -> {
                val q = query(
                    "sni" to n.sni, "insecure" to if (n.allowInsecure) "1" else null,
                    "obfs" to n.obfs, "obfs-password" to n.obfsPassword,
                    "up" to n.upMbps?.let { "$it Mbps" }, "down" to n.downMbps?.let { "$it Mbps" },
                    "alpn" to n.alpn.takeIf { it.isNotEmpty() }?.joinToString(","),
                )
                "hysteria2://${enc(n.password.orEmpty())}@${hostPort(n)}?$q#${enc(n.name)}"
            }
            Proto.SS -> {
                val creds = Base64.getUrlEncoder().withoutPadding().encodeToString("${n.method.orEmpty()}:${n.password.orEmpty()}".toByteArray(Charsets.UTF_8))
                "ss://$creds@${hostPort(n)}#${enc(n.name)}"
            }
            Proto.ANYTLS -> {
                val q = query(
                    "security" to tlsMode(n), "sni" to n.sni, "insecure" to if (n.allowInsecure) "1" else null,
                    "fp" to n.fingerprint, "pbk" to n.publicKey, "sid" to n.shortId,
                    "alpn" to n.alpn.takeIf { it.isNotEmpty() }?.joinToString(","),
                    "min-idle-session" to n.anytlsMinIdleSession?.toString(),
                    "idle-session-check-interval" to n.anytlsIdleSessionCheckInterval,
                    "idle-session-timeout" to n.anytlsIdleSessionTimeout,
                )
                "anytls://${enc(n.password.orEmpty())}@${hostPort(n)}?$q#${enc(n.name)}"
            }
        }
    }.getOrDefault("")
}
