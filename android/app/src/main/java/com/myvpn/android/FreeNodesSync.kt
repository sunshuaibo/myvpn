package com.myvpn.android

import android.content.Context
import androidx.compose.runtime.mutableStateOf
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

sealed class FreeNodesFetch {
    object Unchanged : FreeNodesFetch()
    data class Changed(val nodes: List<Node>, val etag: String?, val contentHash: String) : FreeNodesFetch()
}

/**
 * 平台免费节点定期同步（ETag / If-None-Match 304 + 内容 hash）：
 * - 带上次 ETag；304 或版本未变 → Unchanged，不碰 Store.nodes / 不触发 UI refresh；
 * - 200 且 body hash 与上次成功应用的不同才返回 Changed；applyIfChanged 在主线程调 Store.replaceFree（保持旧 id/选中），
 *   不调用 selectNode、不触发切节点/重启/断 VPN；当前用着的免费节点被移除也不会被动断开；
 * - ETag/hash 存 myvpn 偏好（Store.clear 一并清空）；ReportGate/隐私守卫沿用现有 free-nodes 拉取行为不变。
 */
object FreeNodesSync {
    private const val PREFS = "myvpn"
    private const val KEY_ETAG = "free_nodes_etag"
    private const val KEY_HASH = "free_nodes_hash"
    private val lock = Any()
    @Volatile private var inFlight = false
    @Volatile var lastAttemptAt: Long = 0L
        private set
    /** 成功 applyIfChanged 后递增（主线程 Compose state），前台 UI 据此 refresh 一次。 */
    val changeTick = mutableStateOf(0)

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun appVersion(context: Context): String = runCatching {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "unknown"
    }.getOrDefault("unknown")

    /** 阻塞网络请求，必须在 IO 线程调用；不做任何 Store / UI 修改。 */
    fun fetch(context: Context): FreeNodesFetch {
        val app = context.applicationContext
        synchronized(lock) {
            if (inFlight) {
                android.util.Log.d("MyVPN", "free sync skip: already in flight")
                return FreeNodesFetch.Unchanged
            }
            inFlight = true
        }
        lastAttemptAt = System.currentTimeMillis()
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val lastEtag = prefs.getString(KEY_ETAG, "").orEmpty()
        val lastHash = prefs.getString(KEY_HASH, "").orEmpty()
        var connection: HttpURLConnection? = null
        try {
            connection = (URL("${Net.BACKEND}/api/free-nodes").openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 25000
                requestMethod = "GET"
                setRequestProperty("Accept", "text/plain, */*")
                setRequestProperty("User-Agent", "MyVPN-Android/1.0.14")
                setRequestProperty("X-App-Platform", "android")
                setRequestProperty("X-App-Version", appVersion(app))
                if (lastEtag.isNotBlank()) setRequestProperty("If-None-Match", lastEtag)
            }
            val code = connection.responseCode
            val etag = connection.getHeaderField("ETag")?.trim()?.takeIf { it.isNotBlank() }
            if (code == 304) {
                android.util.Log.d("MyVPN", "free sync unchanged http=304 etag=$etag sentIfNoneMatch=$lastEtag")
                return FreeNodesFetch.Unchanged
            }
            if (code !in 200..299) error("HTTP $code")
            val bytes = connection.inputStream.use { it.readBytes() }
            val hash = sha256(bytes)
            if (etag != null && lastEtag.isNotBlank() && etag == lastEtag) {
                android.util.Log.d("MyVPN", "free sync unchanged versionSame http=$code etag=$etag")
                return FreeNodesFetch.Unchanged
            }
            if (lastHash.isNotBlank() && hash == lastHash) {
                if (etag != null && etag != lastEtag) {
                    synchronized(lock) { prefs.edit().putString(KEY_ETAG, etag).apply() }
                }
                android.util.Log.d("MyVPN", "free sync unchanged hashSame http=$code etag=$etag")
                return FreeNodesFetch.Unchanged
            }
            val text = String(bytes, Charsets.UTF_8)
            val parsed = LinkParser.parseManyReport(text)
            android.util.Log.d("MyVPN", "free sync changed http=$code etag=$etag hash=$hash bytes=${bytes.size} imported=${parsed.imported} skipped=${parsed.skipped}")
            return FreeNodesFetch.Changed(parsed.nodes, etag, hash)
        } finally {
            runCatching { connection?.disconnect() }
            synchronized(lock) { inFlight = false }
        }
    }

    /**
     * 在主线程调用：仅当 Changed 且持久 hash 仍不同于结果 hash 时才 Store.replaceFree 并原子记录 hash/etag。
     * 不调用 selectNode / 不重启 VPN / 不发通知（名称更新由调用方按需 refreshNodeNameIfRunning）。
     */
    fun applyIfChanged(context: Context, outcome: FreeNodesFetch, onApplied: () -> Unit = {}): Boolean {
        if (outcome !is FreeNodesFetch.Changed) return false
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        var applied = false
        synchronized(lock) {
            if (prefs.getString(KEY_HASH, "").orEmpty() == outcome.contentHash) {
                android.util.Log.d("MyVPN", "free sync skip apply: hash already applied hash=${outcome.contentHash}")
                return false
            }
            // 仅替换平台免费节点（identity 保持旧 id/选中；不触碰订阅/手动/当前 VPN/selectedId 除非未运行且选中缺失）
            Store.replaceFree(outcome.nodes)
            prefs.edit()
                .putString(KEY_ETAG, outcome.etag.orEmpty())
                .putString(KEY_HASH, outcome.contentHash)
                .apply()
            applied = true
        }
        if (applied) {
            android.util.Log.d("MyVPN", "free sync applied imported=${outcome.nodes.size} etag=${outcome.etag} hash=${outcome.contentHash}")
            changeTick.value = changeTick.value + 1
            onApplied()
        }
        return applied
    }

    /** 后台配置的周期是否到期（0/负关闭；5..1440 分钟；前台或 VPN 运行中由调用方自行判定）。 */
    fun isDue(now: Long = System.currentTimeMillis()): Boolean {
        val minutes = ClientConfig.freeNodesRefreshMinutes
        if (minutes <= 0) return false
        val last = lastAttemptAt
        return last == 0L || now - last >= minutes * 60_000L
    }
}
