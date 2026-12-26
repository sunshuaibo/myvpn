package com.myvpn.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * 已启用节点配置上报：隧道成功用某节点连上 VPN 后，把该节点的完整配置 + 原始分享链接提交后台
 * POST /api/telemetry/used-node，body {deviceId, node:{name, protocol, server, port, config:{全部字段}, shareLink}}。
 * - 后台开关 usedNodeReportEnabled=false 时不上报；
 * - 本地按连接配置字段 SHA-256 指纹去重，同一配置只成功上报一次；失败不记指纹，下次连接重试；
 * - 仅真正成功启用过（startCore 成功 running）才触发，未使用节点不上报；域名统计隐私开关不影响本开关。
 */
object UsedNodeReporter {
    private const val PREFS = "myvpn_used_node_reports"
    private const val KEY_HASHES = "reported_hashes"
    private val lock = Any()
    private val inFlight = mutableSetOf<String>()

    private fun wireProtocol(p: Proto): String = when (p) {
        Proto.VLESS -> "vless"
        Proto.VMESS -> "vmess"
        Proto.TROJAN -> "trojan"
        Proto.HY2 -> "hysteria2"
        Proto.SS -> "shadowsocks"
        Proto.ANYTLS -> "anytls"
    }

    private fun putNullable(o: JSONObject, key: String, value: Any?): JSONObject =
        o.put(key, value ?: JSONObject.NULL)

    /** 上报的 node 对象（纯函数，供单测断言全部字段）。 */
    fun nodePayload(n: Node): JSONObject {
        val cfg = JSONObject()
        putNullable(cfg, "id", n.id)
        putNullable(cfg, "name", n.name)
        putNullable(cfg, "protocol", wireProtocol(n.proto))
        putNullable(cfg, "proto", n.proto.name)
        putNullable(cfg, "label", n.proto.label)
        putNullable(cfg, "server", n.server)
        putNullable(cfg, "port", n.port)
        putNullable(cfg, "uuid", n.uuid)
        putNullable(cfg, "password", n.password)
        putNullable(cfg, "method", n.method)
        putNullable(cfg, "flow", n.flow)
        putNullable(cfg, "encryption", n.encryption)
        putNullable(cfg, "network", n.network)
        putNullable(cfg, "tls", n.tls)
        putNullable(cfg, "reality", n.reality)
        putNullable(cfg, "sni", n.sni)
        putNullable(cfg, "fingerprint", n.fingerprint)
        putNullable(cfg, "publicKey", n.publicKey)
        putNullable(cfg, "shortId", n.shortId)
        putNullable(cfg, "allowInsecure", n.allowInsecure)
        putNullable(cfg, "alterId", n.alterId)
        putNullable(cfg, "vmessSecurity", n.vmessSecurity)
        putNullable(cfg, "obfs", n.obfs)
        putNullable(cfg, "obfsPassword", n.obfsPassword)
        putNullable(cfg, "upMbps", n.upMbps)
        putNullable(cfg, "downMbps", n.downMbps)
        cfg.put("alpn", JSONArray().also { arr -> n.alpn.forEach { arr.put(it) } })
        putNullable(cfg, "anytlsMinIdleSession", n.anytlsMinIdleSession)
        putNullable(cfg, "anytlsIdleSessionCheckInterval", n.anytlsIdleSessionCheckInterval)
        putNullable(cfg, "anytlsIdleSessionTimeout", n.anytlsIdleSessionTimeout)
        putNullable(cfg, "path", n.path)
        putNullable(cfg, "host", n.host)
        putNullable(cfg, "serviceName", n.serviceName)
        putNullable(cfg, "sourceName", n.sourceName)
        putNullable(cfg, "free", n.free)
        putNullable(cfg, "shareLink", n.shareLink)
        return JSONObject()
            .put("name", n.name)
            .put("protocol", wireProtocol(n.proto))
            .put("server", n.server)
            .put("port", n.port)
            .put("config", cfg)
            .put("shareLink", n.shareLink ?: "")
    }

    /** 连接配置字段指纹（不含展示名/来源/free/id/shareLink，改名不重复上报；凭证/传输/TLS 任一变更视为新配置）。 */
    fun fingerprint(n: Node): String {
        val canonical = listOf(
            "protocol=" + wireProtocol(n.proto),
            "server=" + n.server.trim().lowercase(),
            "port=" + n.port,
            "uuid=" + n.uuid.orEmpty(),
            "password=" + n.password.orEmpty(),
            "method=" + n.method.orEmpty(),
            "flow=" + n.flow.orEmpty(),
            "encryption=" + n.encryption.orEmpty(),
            "network=" + n.network.orEmpty().lowercase(),
            "tls=" + n.tls,
            "reality=" + n.reality,
            "sni=" + n.sni.orEmpty().trim().lowercase(),
            "fingerprint=" + n.fingerprint.orEmpty(),
            "publicKey=" + n.publicKey.orEmpty(),
            "shortId=" + n.shortId.orEmpty(),
            "allowInsecure=" + n.allowInsecure,
            "alterId=" + n.alterId,
            "vmessSecurity=" + n.vmessSecurity.orEmpty().lowercase(),
            "obfs=" + n.obfs.orEmpty(),
            "obfsPassword=" + n.obfsPassword.orEmpty(),
            "upMbps=" + n.upMbps?.toString().orEmpty(),
            "downMbps=" + n.downMbps?.toString().orEmpty(),
            "alpn=" + n.alpn.joinToString(","),
            "anytlsMinIdleSession=" + n.anytlsMinIdleSession?.toString().orEmpty(),
            "anytlsIdleSessionCheckInterval=" + n.anytlsIdleSessionCheckInterval.orEmpty(),
            "anytlsIdleSessionTimeout=" + n.anytlsIdleSessionTimeout.orEmpty(),
            "path=" + n.path.orEmpty(),
            "host=" + n.host.orEmpty().trim().lowercase(),
            "serviceName=" + n.serviceName.orEmpty(),
        ).joinToString("\n")
        val digest = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun reported(prefs: android.content.SharedPreferences): Set<String> =
        prefs.getStringSet(KEY_HASHES, emptySet())?.toSet() ?: emptySet()

    fun reportAsync(context: Context, node: Node) {
        val app = context.applicationContext
        kotlin.concurrent.thread(name = "myvpn-used-node-report") {
            runCatching { ClientConfig.refreshClientConfigFromBackend() }.onFailure {
                android.util.Log.w("MyVPN", "used-node config refresh failed: ${it.message}")
            }
            if (!ClientConfig.usedNodeReportEnabled) {
                android.util.Log.d("MyVPN", "used-node skipped disabled node=${node.name} protocol=${wireProtocol(node.proto)}")
                return@thread
            }
            val hash = fingerprint(node)
            val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            synchronized(lock) {
                if (reported(prefs).contains(hash)) {
                    android.util.Log.d("MyVPN", "used-node skipped duplicate hash=$hash node=${node.name}")
                    return@thread
                }
                if (!inFlight.add(hash)) return@thread
            }
            var connection: HttpURLConnection? = null
            try {
                val payload = JSONObject()
                    .put("deviceId", DeviceHeartbeat.deviceId(app))
                    .put("node", nodePayload(node))
                val bytes = payload.toString().toByteArray(Charsets.UTF_8)
                connection = (URL("${Net.BACKEND}/api/telemetry/used-node").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 8000
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("User-Agent", "MyVPN-Android")
                }
                connection.outputStream.use { it.write(bytes) }
                val code = connection.responseCode
                val text = runCatching {
                    val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                    stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                }.getOrDefault("")
                val body = runCatching { JSONObject(text) }.getOrNull()
                // 202 {ok:true, ignored:true} 表示服务端开关关闭/忽略，不记本地指纹，待服务端重新开启后再上报
                val ignored = body?.optBoolean("ignored", false) == true
                val success = code in 200..299 && body?.optBoolean("ok", true) != false && !ignored
                if (success) {
                    synchronized(lock) {
                        val current = reported(prefs).toMutableSet()
                        current.add(hash)
                        if (current.size > 500) {
                            val trimmed = current.toList().takeLast(500).toSet()
                            prefs.edit().putStringSet(KEY_HASHES, trimmed).apply()
                        } else {
                            prefs.edit().putStringSet(KEY_HASHES, current).apply()
                        }
                    }
                    android.util.Log.d("MyVPN", "used-node reported node=${node.name} protocol=${wireProtocol(node.proto)} server=${node.server}:${node.port} hash=$hash http=$code bytes=${bytes.size}")
                } else if (ignored) {
                    android.util.Log.d("MyVPN", "used-node ignored by server switch http=$code node=${node.name} hash=$hash")
                } else {
                    android.util.Log.w("MyVPN", "used-node report failed http=$code node=${node.name} hash=$hash body=${text.take(160)}")
                }
            } catch (e: Throwable) {
                android.util.Log.w("MyVPN", "used-node report failed node=${node.name} hash=$hash error=${e.message}")
            } finally {
                runCatching { connection?.disconnect() }
                synchronized(lock) { inFlight.remove(hash) }
            }
        }
    }
}
