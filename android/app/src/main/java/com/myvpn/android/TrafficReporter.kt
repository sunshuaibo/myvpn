package com.myvpn.android

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/** 一次待上报的实时流量增量；网络失败重试期间 reportId 保持不变。 */
data class TrafficPending(
    val reportId: String,
    val uploadBytes: Long,
    val downloadBytes: Long,
    val nodeKey: String? = null,
)

/**
 * VPN 运行期间独立实时流量增量上报：
 * - 数据源为 libbox status 的累计上下行字节，转成自上次采集后的增量并并入持久 pending；
 * - 仅在配置 trafficReportEnabled && trafficReportIntervalSeconds>0 且到期时 POST /api/telemetry/traffic；
 * - pending 存 SharedPreferences（同步 commit），失败/异常/非 2xx 保留同一 reportId 与累计字节，下次重试；
 * - 2xx（201 新建 / 200 duplicate / 204 ignored）视为本次已确认：只扣减本次发送的字节；请求期间新产生的增量
 *   保留并换发新 reportId，等下一周期上报（新流量不丢不重）；
 * - DeviceHeartbeat 的 uploadBytes/downloadBytes 固定 0（本类独占流量增量上报，避免双计）。
 */
object TrafficReporter {
    private const val PREFS = "myvpn_traffic_report"
    private const val KEY_PENDING = "pending_json"
    private const val KEY_LAST_ATTEMPT = "last_attempt_at"
    const val MAX_SINGLE_BYTES: Long = 10L * 1024L * 1024L * 1024L
    private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private val lock = Any()
    @Volatile private var inFlight = false
    private var hasTotals = false
    private var lastUploadTotal = 0L
    private var lastDownloadTotal = 0L

    /** 新一轮 VPN 核心启动时复位累计基线（libbox status totals 从 0 开始）；pending 持久保持不变。 */
    fun resetTrafficBaseline() {
        synchronized(lock) {
            hasTotals = false
            lastUploadTotal = 0L
            lastDownloadTotal = 0L
        }
    }

    /** 纯合并逻辑：已有 pending 必须沿用原 reportId；新流量累加并 clamp 0..10GiB；nodeKey 非空时更新并截断 255。 */
    fun mergePending(existing: TrafficPending?, deltaUpload: Long, deltaDownload: Long, nodeKey: String?, newReportId: String = UUID.randomUUID().toString()): TrafficPending {
        val base = existing ?: TrafficPending(newReportId, 0L, 0L, null)
        val upload = (base.uploadBytes.coerceAtLeast(0L) + deltaUpload.coerceAtLeast(0L)).coerceAtMost(MAX_SINGLE_BYTES)
        val download = (base.downloadBytes.coerceAtLeast(0L) + deltaDownload.coerceAtLeast(0L)).coerceAtMost(MAX_SINGLE_BYTES)
        val nk = if (!nodeKey.isNullOrBlank()) nodeKey.trim().take(255) else base.nodeKey
        return base.copy(uploadBytes = upload, downloadBytes = download, nodeKey = nk)
    }

    /** 2xx 成功后只清除本次发送量；期间新产生的增量换新 reportId 留下周期上报；无剩余返回 null。 */
    fun leftoverAfterSuccess(current: TrafficPending?, sent: TrafficPending, newReportId: String = UUID.randomUUID().toString()): TrafficPending? {
        if (current == null || current.reportId != sent.reportId) return null
        val up = (current.uploadBytes - sent.uploadBytes).coerceAtLeast(0L)
        val down = (current.downloadBytes - sent.downloadBytes).coerceAtLeast(0L)
        if (up == 0L && down == 0L) return null
        return current.copy(reportId = newReportId, uploadBytes = up, downloadBytes = down)
    }

    /** libbox status 累计值更新 → 计算自上次采集后的增量并持久并入 pending（VPN 运行期间持续调用）。 */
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
            val existing = loadPending(prefs)
            val node = MyVpnService.currentRunningNode()
            val nodeKey = node?.let { "${it.server}:${it.port}".take(255) }
            val merged = mergePending(existing, deltaUp, deltaDown, nodeKey)
            savePending(prefs, merged)
            android.util.Log.d("MyVPN", "traffic report accumulated +upload=$deltaUp +download=$deltaDown pendingUpload=${merged.uploadBytes} pendingDownload=${merged.downloadBytes} reportId=${merged.reportId} hasNodeKey=${!merged.nodeKey.isNullOrBlank()}")
        }
    }

    /** 前台服务线程每秒调用：按动态配置 interval 判断到期并发送 pending；不满足开关/间隔则直接返回。 */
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
        val sent: TrafficPending = synchronized(lock) {
            if (inFlight) return
            val p = loadPending(prefs) ?: return
            if (p.uploadBytes <= 0L && p.downloadBytes <= 0L) return
            inFlight = true
            p
        }
        prefs.edit().putLong(KEY_LAST_ATTEMPT, now).commit()
        var connection: HttpURLConnection? = null
        try {
            val payload = JSONObject()
                .put("deviceId", DeviceHeartbeat.deviceId(app))
                .put("reportId", sent.reportId)
                .put("uploadBytes", sent.uploadBytes)
                .put("downloadBytes", sent.downloadBytes)
            if (!sent.nodeKey.isNullOrBlank()) payload.put("nodeKey", sent.nodeKey)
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
            if (code in 200..299) {
                synchronized(lock) {
                    val current = loadPending(prefs)
                    val sentBytes = "${sent.uploadBytes}/${sent.downloadBytes}"
                    if (current == null) {
                        android.util.Log.d("MyVPN", "traffic report ok http=$code reportId=${sent.reportId} sent=$sentBytes pendingAlreadyEmpty=true")
                    } else if (current.reportId != sent.reportId) {
                        android.util.Log.d("MyVPN", "traffic report ok http=$code reportId=${sent.reportId} sent=$sentBytes keptNewPendingReport=${current.reportId}")
                    } else {
                        val leftover = leftoverAfterSuccess(current, sent)
                        if (leftover == null) {
                            clearPending(prefs)
                            android.util.Log.d("MyVPN", "traffic report ok http=$code reportId=${sent.reportId} sent=$sentBytes pendingCleared=true")
                        } else {
                            savePending(prefs, leftover)
                            android.util.Log.d("MyVPN", "traffic report ok http=$code reportId=${sent.reportId} sent=$sentBytes carriedOver=${leftover.uploadBytes}/${leftover.downloadBytes} nextReportId=${leftover.reportId}")
                        }
                    }
                }
            } else {
                android.util.Log.w("MyVPN", "traffic report failed http=$code reportId=${sent.reportId} keepPending=${sent.uploadBytes}/${sent.downloadBytes} body=${responseText.take(160)}")
            }
        } catch (e: Throwable) {
            android.util.Log.w("MyVPN", "traffic report failed error=${e.message} reportId=${sent.reportId} keepPending=${sent.uploadBytes}/${sent.downloadBytes}")
        } finally {
            runCatching { connection?.disconnect() }
            inFlight = false
        }
    }

    private fun isUuid(value: String): Boolean = UUID_RE.matches(value)

    private fun loadPending(prefs: SharedPreferences): TrafficPending? {
        val text = prefs.getString(KEY_PENDING, null) ?: return null
        val o = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val rawId = o.optString("reportId", "").trim()
        val reportId = if (isUuid(rawId)) rawId.lowercase() else UUID.randomUUID().toString()
        val upload = o.optLong("uploadBytes", 0L).coerceIn(0L, MAX_SINGLE_BYTES)
        val download = o.optLong("downloadBytes", 0L).coerceIn(0L, MAX_SINGLE_BYTES)
        val nodeKey = o.optString("nodeKey", "").trim().takeIf { it.isNotEmpty() }?.take(255)
        return TrafficPending(reportId, upload, download, nodeKey)
    }

    private fun savePending(prefs: SharedPreferences, pending: TrafficPending) {
        val o = JSONObject()
            .put("reportId", pending.reportId)
            .put("uploadBytes", pending.uploadBytes)
            .put("downloadBytes", pending.downloadBytes)
        if (!pending.nodeKey.isNullOrBlank()) o.put("nodeKey", pending.nodeKey)
        prefs.edit().putString(KEY_PENDING, o.toString()).commit()
    }

    private fun clearPending(prefs: SharedPreferences) {
        prefs.edit().remove(KEY_PENDING).commit()
    }
}
