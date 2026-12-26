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
 * 只做全局域名聚合，不保存单条访问历史；按天存在本地并附带本机匿名 deviceId 上报后台用于设备归属统计。
 * 幂等：发送前把不可变批次快照(day,batchId,items)原子落盘；重试只重发原快照，确认(ok&&!ignored)后从实时累计扣除快照值，保留新增 delta。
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
            writeAtomic(file, root)
        }
    }

    fun flush(context: Context, force: Boolean = false) {
        // 隐私开关关闭时绝不上报（包括 stop()/周期 flush 触发的强制 flush）；本地未上报数据/快照保留，重新开启后才继续上报
        if (!ClientConfig.privacyDomainStatsEnabled) return
        // task-17：debug/测试包指向远端(生产)后端时不上报域名流量统计（mock 构建仍按 Net.BACKEND 打到本地 mock）
        if (ReportGate.suppresses(context, "domain-stats")) return
        val now = System.currentTimeMillis()
        if (!force && now - lastFlush < 45_000) return
        lastFlush = now
        val deviceId = DeviceHeartbeat.deviceId(context)
        synchronized(lock) {
            val file = File(context.filesDir, FILENAME)
            // 本轮已失败/被 202 ignored 的 day：本轮后续循环不再重复发，保留 pending 原快照下次再试
            val blocked = mutableSetOf<String>()
            var rounds = 0
            // 每轮：冻结新快照→发送待发快照→确认(accepted/duplicate)后扣减；若确认后 days 还有 delta（如旧 pending 期间新增的流量），下一轮用新 batchId 发送新快照
            while (rounds++ < 32) {
                val root = read(file)
                val days = root.optJSONObject("days") ?: JSONObject().also { root.put("days", it) }
                val pending = root.optJSONObject("pendingSnapshots") ?: JSONObject().also { root.put("pendingSnapshots", it) }
                var dirty = false
                // 升级兼容 1.0.55 的 pendingBatches:{day:uuid}：用当前 days 冻结为不可变快照并沿用该 batchId（一次性迁移）
                root.optJSONObject("pendingBatches")?.let { legacy ->
                    for (legacyDay in legacy.keys().asSequence().toList()) {
                        val oldBatch = legacy.optString(legacyDay)
                        val hosts = days.optJSONObject(legacyDay)
                        if (oldBatch.isNotBlank() && hosts != null && hosts.length() > 0 && pending.optJSONObject(legacyDay) == null) {
                            pending.put(legacyDay, JSONObject().put("day", legacyDay).put("batchId", oldBatch).put("items", snapshotItems(hosts)))
                        }
                    }
                    root.remove("pendingBatches")
                    dirty = true
                }
                for (day in pending.keys().asSequence().toList()) {
                    val snap = pending.optJSONObject(day)
                    val items = snap?.optJSONArray("items")
                    if (snap == null || snap.optString("batchId").isBlank() || items == null || items.length() == 0) {
                        pending.remove(day); dirty = true
                    }
                }
                // 冻结不可变批次快照：发送前把当前 days[day] 的累计值完整复制进 pendingSnapshots[day].items；
                // 之后 record() 只改 days，不碰 pending 快照；重试只重发快照原 items，绝不读取 days 的最新累计。
                for (day in days.keys().asSequence().toList()) {
                    val hosts = days.optJSONObject(day) ?: continue
                    if (hosts.length() == 0) { days.remove(day); dirty = true; continue }
                    if (pending.has(day)) continue
                    val batchId = UUID.randomUUID().toString()
                    val items = snapshotItems(hosts)
                    pending.put(day, JSONObject().put("day", day).put("batchId", batchId).put("items", items))
                    android.util.Log.d("MyVPN", "domain-stats snapshot frozen day=$day batchId=$batchId items=${items.length()}")
                    dirty = true
                }
                // tmp + fsync + rename 原子持久化：任何网络请求之前，pending 快照已落盘（进程被杀/重试也不会改变快照）
                if (dirty) writeAtomic(file, root)
                val toSend = pending.keys().asSequence().toList().filter { it !in blocked }
                if (toSend.isEmpty()) break
                var confirmedAny = false
                for (day in toSend) {
                    val snapshot = pending.optJSONObject(day) ?: continue
                    val batchId = snapshot.optString("batchId")
                    val items = snapshot.optJSONArray("items") ?: continue
                    // 只用冻结快照内容构造请求（同 batchId 重试 = 同 items 原快照）
                    val payload = JSONObject()
                        .put("day", snapshot.optString("day").ifBlank { day })
                        .put("deviceId", deviceId)
                        .put("batchId", batchId)
                        .put("items", items)
                    android.util.Log.d("MyVPN", "domain-stats payload day=$day deviceId=$deviceId hasDeviceId=${payload.optString("deviceId").isNotBlank()} batchId=$batchId items=${items.length()}")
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
                            val text = runCatching { connection.inputStream.bufferedReader().use { it.readText() } }.getOrNull().orEmpty()
                            val resp = runCatching { JSONObject(text) }.getOrNull()
                            val ok = resp?.optBoolean("ok", false) == true
                            val ignored = resp?.optBoolean("ignored", false) == true
                            val duplicate = resp?.optBoolean("duplicate", false) == true
                            if (ok && !ignored) {
                                // accepted 或 duplicate：只确认这一份冻结快照；从实时 days 扣除快照原值，发送期间/之后新增的流量保留为新的 delta
                                val snapshotDay = snapshot.optString("day").ifBlank { day }
                                subtractConfirmed(days, snapshotDay, items)
                                pending.remove(day)
                                writeAtomic(file, root)
                                confirmedAny = true
                                android.util.Log.d("MyVPN", "domain-stats confirmed day=$snapshotDay batchId=$batchId duplicate=$duplicate http=$code remainingHosts=${days.optJSONObject(snapshotDay)?.length() ?: 0}")
                            } else {
                                // 202 {ok:true,ignored:true}（服务端隐私开关关闭）或 2xx 但未明确 ok/accepted：不得删除/扣减本地，保留原快照
                                blocked.add(day)
                                android.util.Log.w("MyVPN", "domain-stats not-confirmed day=$day batchId=$batchId http=$code ok=$ok ignored=$ignored; keep pending snapshot")
                            }
                        } else {
                            blocked.add(day)
                            android.util.Log.w("MyVPN", "domain-stats retry-later day=$day batchId=$batchId http=$code; keep pending snapshot")
                        }
                    } catch (e: Throwable) {
                        blocked.add(day)
                        android.util.Log.w("MyVPN", "domain-stats retry-later day=$day batchId=$batchId error=${e.message}; keep pending snapshot")
                    } finally {
                        connection.disconnect()
                    }
                }
                if (!confirmedAny) break
            }
        }
    }

    private fun snapshotItems(hosts: JSONObject): org.json.JSONArray {
        val items = org.json.JSONArray()
        hosts.keys().forEach { host ->
            val item = hosts.optJSONObject(host) ?: return@forEach
            items.put(JSONObject()
                .put("host", host)
                .put("upload", item.optLong("upload", 0))
                .put("download", item.optLong("download", 0))
                .put("requests", item.optLong("requests", 0)))
        }
        return items
    }

    /** 确认快照后从实时累计 days 扣除快照原值（保留确认前后新增的同 host 增量/新 host）；快照本身不被修改。 */
    private fun subtractConfirmed(days: JSONObject, day: String, items: org.json.JSONArray) {
        val hosts = days.optJSONObject(day) ?: return
        for (i in 0 until items.length()) {
            val snapItem = items.optJSONObject(i) ?: continue
            val host = snapItem.optString("host")
            if (host.isBlank()) continue
            val current = hosts.optJSONObject(host) ?: continue
            val up = (current.optLong("upload", 0) - snapItem.optLong("upload", 0)).coerceAtLeast(0)
            val down = (current.optLong("download", 0) - snapItem.optLong("download", 0)).coerceAtLeast(0)
            val req = (current.optLong("requests", 0) - snapItem.optLong("requests", 0)).coerceAtLeast(0)
            if (up == 0L && down == 0L && req == 0L) hosts.remove(host)
            else current.put("upload", up).put("download", down).put("requests", req)
        }
        if (hosts.length() == 0) days.remove(day)
    }

    /** tmp + fsync + rename 原子写（与 record 共用，避免半写文件/掉电后快照或累计值损坏）。 */
    private fun writeAtomic(file: File, root: JSONObject) {
        val bytes = root.toString().toByteArray(Charsets.UTF_8)
        val tmp = File(file.parentFile, file.name + ".tmp")
        try {
            java.io.FileOutputStream(tmp).use { it.write(bytes); it.fd.sync() }
            if (!tmp.renameTo(file)) {
                java.io.FileOutputStream(file).use { it.write(bytes); it.fd.sync() }
                runCatching { tmp.delete() }
            }
        } catch (e: Throwable) {
            runCatching { tmp.delete() }
            throw e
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
