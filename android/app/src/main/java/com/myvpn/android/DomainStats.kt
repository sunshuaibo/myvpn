package com.myvpn.android

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * 只做全局域名聚合，不保存用户/设备信息，也不保存单条访问历史。
 * 数据按天存在本地，批量上报后台；batchId 仅用于服务端去重。
 */
object DomainStats {
    private const val FILENAME = "domain-stats.json"
    private const val KEEP_DAYS = 7
    private val lock = Any()
    @Volatile private var lastFlush = 0L
    @Volatile private var polling = false
    private val snapshots = mutableMapOf<String, Snap>()
    private data class Snap(val host: String, val upload: Long, val download: Long)

    fun start(context: Context) {
        if (polling) return
        polling = true
        kotlin.concurrent.thread(name = "myvpn-domain-poll") {
            while (polling) {
                runCatching { poll(context) }
                if (polling && System.currentTimeMillis() - lastFlush > 60_000) flush(context)
                try { Thread.sleep(5_000) } catch (_: InterruptedException) { break }
            }
        }
    }

    fun stop(context: Context) {
        polling = false
        snapshots.clear()
        kotlin.concurrent.thread { flush(context, force = true) }
    }

    private fun poll(context: Context) {
        if (!ClientConfig.privacyDomainStatsEnabled) return
        val connection = (URL("http://127.0.0.1:19090/connections").openConnection() as HttpURLConnection).apply {
            connectTimeout = 2000; readTimeout = 3000; requestMethod = "GET"
            setRequestProperty("Authorization", "Bearer myvpn-local")
        }
        val text = try {
            if (connection.responseCode !in 200..299) return
            connection.inputStream.bufferedReader().use { it.readText() }
        } finally { connection.disconnect() }
        val root = JSONObject(text)
        val connections = root.optJSONArray("connections") ?: return
        val next = mutableMapOf<String, Snap>()
        for (i in 0 until connections.length()) {
            val item = connections.optJSONObject(i) ?: continue
            val id = item.optString("id"); if (id.isBlank()) continue
            if (!usesProxyNode(item)) continue
            val meta = item.optJSONObject("metadata") ?: JSONObject()
            val raw = meta.optString("host").ifBlank { "ip:" + meta.optString("destinationIP") }
            val host = normalize(raw) ?: continue
            val upload = item.optLong("upload", 0)
            val download = item.optLong("download", 0)
            val previous = snapshots[id]
            val up = (upload - (previous?.upload ?: 0)).coerceAtLeast(0)
            val down = (download - (previous?.download ?: 0)).coerceAtLeast(0)
            if (up > 0 || down > 0 || previous == null) {
                record(context, host, up, down, previous == null)
            }
            next[id] = Snap(host, upload, download)
        }
        snapshots.clear(); snapshots.putAll(next)
    }

    fun record(context: Context, host: String?, upload: Long, download: Long, newRequest: Boolean) {
        val normalized = normalize(host) ?: return
        if (normalized == "vpn.sunshuaibo.online" || normalized == "api.github.com") return
        if (upload <= 0 && download <= 0 && !newRequest) return
        synchronized(lock) {
            val file = File(context.filesDir, FILENAME)
            val root = read(file)
            val day = today()
            val days = root.optJSONObject("days") ?: JSONObject().also { root.put("days", it) }
            val hosts = days.optJSONObject(day) ?: JSONObject().also { days.put(day, it) }
            val item = hosts.optJSONObject(normalized) ?: JSONObject().also { hosts.put(normalized, it) }
            item.put("upload", item.optLong("upload", 0) + upload.coerceAtLeast(0))
            item.put("download", item.optLong("download", 0) + download.coerceAtLeast(0))
            item.put("requests", item.optLong("requests", 0) + if (newRequest) 1 else 0)
            trim(days)
            root.put("days", days)
            file.writeText(root.toString(), Charsets.UTF_8)
        }
    }

    fun flush(context: Context, force: Boolean = false) {
        // 隐私开关关闭时绝不上报（包括 stop()/周期 flush 触发的强制 flush）；本地未上报数据保留，重新开启后才继续上报
        if (!ClientConfig.privacyDomainStatsEnabled) return
        // task-17：debug/测试包指向远端(生产)后端时不上报域名流量统计（mock 构建仍按 Net.BACKEND 打到本地 mock）
        if (ReportGate.suppresses(context, "domain-stats")) return
        val now = System.currentTimeMillis()
        if (!force && now - lastFlush < 45_000) return
        lastFlush = now
        val deviceId = DeviceHeartbeat.deviceId(context)
        synchronized(lock) {
            val file = File(context.filesDir, FILENAME)
            val root = read(file)
            val days = root.optJSONObject("days") ?: return
            // 重试幂等：每个 day 的 batchId 在首次发送前落盘到本地 pendingBatches，失败/进程重启后沿用同一 batchId；成功(2xx)才移除该 day 与其 batchId。
            val pending = root.optJSONObject("pendingBatches") ?: JSONObject().also { root.put("pendingBatches", it) }
            val dayNames = days.keys().asSequence().toList()
            for (stale in pending.keys().asSequence().toList()) {
                if ((days.optJSONObject(stale)?.length() ?: 0) == 0) pending.remove(stale)
            }
            for (day in dayNames) {
                val hosts = days.optJSONObject(day) ?: continue
                if (hosts.length() == 0) { pending.remove(day); continue }
                if (pending.optString(day).isBlank()) pending.put(day, UUID.randomUUID().toString())
            }
            // 先持久化待重试 batchId，再开始任何网络请求（请求前崩溃也不会换新 batchId）
            file.writeText(root.toString(), Charsets.UTF_8)
            for (day in dayNames) {
                val hosts = days.optJSONObject(day) ?: continue
                if (hosts.length() == 0) { days.remove(day); continue }
                val items = org.json.JSONArray()
                hosts.keys().forEach { host ->
                    val item = hosts.optJSONObject(host) ?: return@forEach
                    items.put(JSONObject()
                        .put("host", host)
                        .put("upload", item.optLong("upload", 0))
                        .put("download", item.optLong("download", 0))
                        .put("requests", item.optLong("requests", 0)))
                }
                val batchId = pending.optString(day).takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString().also { pending.put(day, it) }
                val payload = JSONObject()
                    .put("day", day)
                    .put("deviceId", deviceId)
                    .put("batchId", batchId)
                    .put("items", items)
                android.util.Log.d("MyVPN", "domain-stats payload day=$day deviceId=$deviceId hasDeviceId=${payload.optString("deviceId").isNotBlank()} batchId=${payload.optString("batchId")} items=${items.length()}")
                val body = payload.toString().toByteArray(Charsets.UTF_8)
                val connection = (URL("${Net.BACKEND}/api/telemetry/domains").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000; readTimeout = 8000
                    requestMethod = "POST"; doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("User-Agent", "MyVPN-Android")
                }
                try {
                    connection.outputStream.use { it.write(body) }
                    val code = connection.responseCode
                    if (code in 200..299) {
                        days.remove(day); pending.remove(day)
                        // 每批成功立即落盘：后续批次失败/进程被杀不会重发已成功的 day/batchId
                        file.writeText(root.toString(), Charsets.UTF_8)
                    }
                } catch (_: Throwable) {
                    // 保留本地数据与同一 pending batchId，下次连接或启动时重试
                } finally {
                    connection.disconnect()
                }
            }
            file.writeText(root.toString(), Charsets.UTF_8)
        }
    }

    private fun read(file: File): JSONObject {
        return try {
            if (file.exists()) JSONObject(file.readText(Charsets.UTF_8)) else JSONObject()
        } catch (_: Throwable) {
            JSONObject()
        }
    }

    private fun usesProxyNode(item: JSONObject): Boolean {
        val chains = item.optJSONArray("chains") ?: return false
        val direct = setOf("DIRECT", "REJECT", "REJECT-DROP", "PASS", "BLOCK", "COMPATIBLE")
        for (i in 0 until chains.length()) {
            if (chains.optString(i).uppercase(Locale.ROOT) !in direct) return true
        }
        return false
    }

    private fun normalize(raw: String?): String? {
        var host = raw?.trim()?.lowercase() ?: return null
        if (host.isEmpty()) return null
        host = host.removePrefix("http://").removePrefix("https://").substringBefore('/').substringBefore('?')
        host = host.substringBefore('%')
        if (host.startsWith("ip:")) {
            val ip = host.removePrefix("ip:").trim('[', ']').take(253)
            return if (ip.isEmpty()) null else "ip:$ip"
        }
        if (host.startsWith("[")) host = host.substringAfter('[').substringBefore(']')
        else if (host.count { it == ':' } == 1) host = host.substringBefore(':')
        host = host.trimEnd('.')
        if (host.isEmpty() || host == "localhost" || host == "::1") return null
        return host.take(253)
    }

    private fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    private fun trim(days: JSONObject) {
        val names = days.keys().asSequence().toList().sorted()
        if (names.size <= KEEP_DAYS) return
        names.dropLast(KEEP_DAYS).forEach { days.remove(it) }
    }
}
