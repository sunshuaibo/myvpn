package com.myvpn.android

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/** 一批流量增量；reportId/字节/nodeKey 在冻结为 in-flight 快照后不再改变。 */
data class TrafficPending(
    val reportId: String,
    val uploadBytes: Long,
    val downloadBytes: Long,
    val nodeKey: String? = null,
)

/**
 * VPN 运行期间独立实时流量增量上报（不可变 in-flight 快照模型）：
 * - libbox status 累计上下行字节 → 自上次采集后的增量，只并入「未冻结 delta」桶（delta_json，独立 reportId）；
 * - 到发送时机：若没有 in-flight，则把 delta 整批冻结为 inflight_json（含 reportId/字节/nodeKey 原值），
 *   清空 delta；若已有 in-flight，重试永远发送这份原始快照，绝不合并新流量/不更新 nodeKey；
 * - 冻结后新产生的流量只进入新的 delta 桶（新 reportId，独立字节/nodeKey），等当前快照有结论后下一周期才发送；
 * - 201/200（含其他 2xx）或 204：清掉本次 in-flight 快照；新 delta 不受影响，下周期用新 reportId 发送；
 *   204 为 ignored 终态，不重发该快照；
 * - 非 2xx/超时/网络错误：原样保留 in-flight 快照重试；delta 原样保留；
 * - inflight_json 在发送前同步 commit，强停/进程重启后仍可重试；设备心跳 uploadBytes/downloadBytes 固定 0。
 */
object TrafficReporter {
    private const val PREFS = "myvpn_traffic_report"
    private const val KEY_INFLIGHT = "inflight_json"
    private const val KEY_DELTA = "delta_json"
    private const val LEGACY_PENDING = "pending_json"
    private const val KEY_LAST_ATTEMPT = "last_attempt_at"
    const val MAX_SINGLE_BYTES: Long = 10L * 1024L * 1024L * 1024L
    private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private val lock = Any()
    @Volatile private var inFlight = false
    private var hasTotals = false
    private var lastUploadTotal = 0L
    private var lastDownloadTotal = 0L

    /** 新一轮 VPN 核心启动时复位累计基线（libbox status totals 从 0 开始）；inflight/delta 持久保持不变。 */
    fun resetTrafficBaseline() {
        synchronized(lock) {
            hasTotals = false
            lastUploadTotal = 0L
            lastDownloadTotal = 0L
        }
    }

    /**
     * 只对「未冻结 delta」合并新流量：已有 delta 必须沿用其 reportId 与 nodeKey（nodeKey 不被最新节点覆盖）；
     * 字节非负、每方向 clamp 0..10GiB；新 delta 才生成新 reportId 并记录传入 nodeKey（截断 255）。
     */
    fun mergeDelta(existing: TrafficPending?, deltaUpload: Long, deltaDownload: Long, nodeKey: String?, newReportId: String = UUID.randomUUID().toString()): TrafficPending {
        val base = existing ?: TrafficPending(newReportId, 0L, 0L, null)
        val upload = (base.uploadBytes.coerceAtLeast(0L) + deltaUpload.coerceAtLeast(0L)).coerceAtMost(MAX_SINGLE_BYTES)
        val download = (base.downloadBytes.coerceAtLeast(0L) + deltaDownload.coerceAtLeast(0L)).coerceAtMost(MAX_SINGLE_BYTES)
        val frozenNodeKey = base.nodeKey?.takeIf { it.isNotBlank() } ?: nodeKey?.trim()?.take(255)?.takeIf { it.isNotBlank() }
        return base.copy(uploadBytes = upload, downloadBytes = download, nodeKey = frozenNodeKey)
    }

    /** 2xx（含 201/200 duplicate/204 ignored）才终结并清除当前 in-flight 快照；其它状态原样重试。 */
    fun clearsInflight(statusCode: Int): Boolean = statusCode in 200..299

    /** libbox status 累计值更新 → 计算自上次采集后的增量并持久并入未冻结 delta（VPN 运行期间持续调用）。 */
    fun updateTraffic(context: Context, uploadTotal: Long, downloadTotal: Long) {
        val app = context.applicationContext
        synchronized(lock) {
            val up = uploadTotal.coerceAtLeast(0L)
            val down = downloadTotal.coerceAtLeast(0L)
            val deltaUp = when {
                !hasTotals -> up
                up >= lastUploadTotal -> up - lastUploadTotal
                else -> up // 新一轮核心计数重置：从 0 起计
            }
            val deltaDown = when {
                !hasTotals -> down
                down >= lastDownloadTotal -> down - lastDownloadTotal
                else -> down
            }
            hasTotals = true
            lastUploadTotal = up
            lastDownloadTotal = down
            if (deltaUp <= 0L && deltaDown <= 0L) return
            val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val inflight = loadPending(prefs, KEY_INFLIGHT)
            val existingDelta = loadDelta(prefs)
            val node = MyVpnService.currentRunningNode()
            val nodeKey = node?.let { "${it.server}:${it.port}".take(255) }
            val merged = mergeDelta(existingDelta, deltaUp, deltaDown, nodeKey)
            saveDelta(prefs, merged)
            android.util.Log.d("MyVPN", "traffic report accumulated +upload=$deltaUp +download=$deltaDown deltaReportId=${merged.reportId} deltaUpload=${merged.uploadBytes} deltaDownload=${merged.downloadBytes} hasNodeKey=${!merged.nodeKey.isNullOrBlank()} inflightPreserved=${inflight != null}")
        }
    }

    /** 前台服务线程每秒调用：按动态配置 interval 判断到期；优先原样重试 in-flight，没有才冻结当前 delta。 */
    fun reportTick(context: Context) {
        val app = context.applicationContext
        if (!ClientConfig.trafficReportEnabled) return
        val interval = ClientConfig.trafficReportIntervalSeconds
        if (interval <= 0) return
        if (ReportGate.suppresses(app, "traffic-report")) return
        if (inFlight) return
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val lastAttempt = prefs.getLong(KEY_LAST_ATTEMPT, 0L)
        if (lastAttempt > 0L && now - lastAttempt < interval * 1000L) return
        var frozenNow = false
        val snapshot: TrafficPending = synchronized(lock) {
            if (inFlight) return
            val existingInflight = loadPending(prefs, KEY_INFLIGHT)
            val chosen: TrafficPending
            if (existingInflight != null) {
                if (existingInflight.uploadBytes <= 0L && existingInflight.downloadBytes <= 0L) {
                    prefs.edit().remove(KEY_INFLIGHT).commit()
                    return
                }
                // 重试：永远发送持久化的原始快照，不读取/不合并 delta，也不改 nodeKey
                chosen = existingInflight
            } else {
                val delta = loadDelta(prefs) ?: return
                if (delta.uploadBytes <= 0L && delta.downloadBytes <= 0L) return
                // 冻结为不可变 in-flight 快照并原子清空 delta；之后新流量只进入新的 delta 桶
                freezeDeltaAsInflight(prefs, delta)
                chosen = delta
                frozenNow = true
            }
            inFlight = true
            chosen
        }
        prefs.edit().putLong(KEY_LAST_ATTEMPT, now).commit()
        if (frozenNow) {
            android.util.Log.d("MyVPN", "traffic report frozen reportId=${snapshot.reportId} upload=${snapshot.uploadBytes} download=${snapshot.downloadBytes} nodeKey=${snapshot.nodeKey.orEmpty()} hasNodeKey=${!snapshot.nodeKey.isNullOrBlank()}")
        }
        var connection: HttpURLConnection? = null
        try {
            val payload = JSONObject()
                .put("deviceId", DeviceHeartbeat.deviceId(app))
                .put("reportId", snapshot.reportId)
                .put("uploadBytes", snapshot.uploadBytes)
                .put("downloadBytes", snapshot.downloadBytes)
            if (!snapshot.nodeKey.isNullOrBlank()) payload.put("nodeKey", snapshot.nodeKey)
            val version = runCatching { app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "unknown" }.getOrDefault("unknown")
            val body = payload.toString().toByteArray(Charsets.UTF_8)
            connection = (URL("${Net.BACKEND}/api/telemetry/traffic").openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 8000
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("User-Agent", "MyVPN-Android/$version")
            }
            connection.outputStream.use { it.write(body) }
            val code = connection.responseCode
            val responseText = runCatching {
                val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            }.getOrDefault("")
            if (clearsInflight(code)) {
                synchronized(lock) {
                    val currentInflight = loadPending(prefs, KEY_INFLIGHT)
                    val delta = loadDelta(prefs)
                    val sameSnapshot = currentInflight != null && currentInflight.reportId == snapshot.reportId &&
                        currentInflight.uploadBytes == snapshot.uploadBytes && currentInflight.downloadBytes == snapshot.downloadBytes
                    if (sameSnapshot) {
                        // 只清冻结快照；delta 桶原封不动，下一周期用其自己的新 reportId 发送
                        prefs.edit().remove(KEY_INFLIGHT).commit()
                        val kind = if (code == 204) "ignored" else "ok"
                        android.util.Log.d("MyVPN", "traffic report $kind http=$code reportId=${snapshot.reportId} sent=${snapshot.uploadBytes}/${snapshot.downloadBytes} inflightCleared=true deltaPending=${delta?.uploadBytes ?: 0L}/${delta?.downloadBytes ?: 0L} deltaReportId=${delta?.reportId.orEmpty()}")
                    } else {
                        android.util.Log.d("MyVPN", "traffic report ok http=$code reportId=${snapshot.reportId} sent=${snapshot.uploadBytes}/${snapshot.downloadBytes} inflightAlreadyChanged=true")
                    }
                }
            } else {
                val delta = synchronized(lock) { loadDelta(prefs) }
                android.util.Log.w("MyVPN", "traffic report failed http=$code reportId=${snapshot.reportId} keepInflight=${snapshot.uploadBytes}/${snapshot.downloadBytes} keepInflightNodeKey=${snapshot.nodeKey.orEmpty()} deltaPending=${delta?.uploadBytes ?: 0L}/${delta?.downloadBytes ?: 0L} deltaReportId=${delta?.reportId.orEmpty()} body=${responseText.take(160)}")
            }
        } catch (e: Throwable) {
            val delta = synchronized(lock) { loadDelta(prefs) }
            android.util.Log.w("MyVPN", "traffic report failed error=${e.message} reportId=${snapshot.reportId} keepInflight=${snapshot.uploadBytes}/${snapshot.downloadBytes} keepInflightNodeKey=${snapshot.nodeKey.orEmpty()} deltaPending=${delta?.uploadBytes ?: 0L}/${delta?.downloadBytes ?: 0L} deltaReportId=${delta?.reportId.orEmpty()}")
        } finally {
            runCatching { connection?.disconnect() }
            inFlight = false
        }
    }

    private fun isUuid(value: String): Boolean = UUID_RE.matches(value)

    private fun loadPending(prefs: SharedPreferences, key: String): TrafficPending? {
        val text = prefs.getString(key, null) ?: return null
        val o = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val rawId = o.optString("reportId", "").trim()
        val reportId = if (isUuid(rawId)) rawId.lowercase() else UUID.randomUUID().toString()
        val upload = o.optLong("uploadBytes", 0L).coerceIn(0L, MAX_SINGLE_BYTES)
        val download = o.optLong("downloadBytes", 0L).coerceIn(0L, MAX_SINGLE_BYTES)
        val nodeKey = o.optString("nodeKey", "").trim().takeIf { it.isNotEmpty() }?.take(255)
        return TrafficPending(reportId, upload, download, nodeKey)
    }

    private fun loadDelta(prefs: SharedPreferences): TrafficPending? =
        loadPending(prefs, KEY_DELTA) ?: loadPending(prefs, LEGACY_PENDING)

    private fun pendingJson(pending: TrafficPending): String {
        val o = JSONObject()
            .put("reportId", pending.reportId)
            .put("uploadBytes", pending.uploadBytes)
            .put("downloadBytes", pending.downloadBytes)
        if (!pending.nodeKey.isNullOrBlank()) o.put("nodeKey", pending.nodeKey)
        return o.toString()
    }

    private fun saveDelta(prefs: SharedPreferences, pending: TrafficPending) {
        prefs.edit()
            .putString(KEY_DELTA, pendingJson(pending))
            .remove(LEGACY_PENDING)
            .commit()
    }

    private fun freezeDeltaAsInflight(prefs: SharedPreferences, delta: TrafficPending) {
        // 单次 commit 原子完成“写 in-flight 快照 + 清 delta”，避免崩溃窗口造成同批流量双份/丢失
        prefs.edit()
            .putString(KEY_INFLIGHT, pendingJson(delta))
            .remove(KEY_DELTA)
            .remove(LEGACY_PENDING)
            .commit()
    }
}
