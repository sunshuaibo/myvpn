package com.myvpn.android

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** 应用内更新的实时下载阶段。 */
enum class UpdatePhase { IDLE, PREPARING, DOWNLOADING, VERIFYING, INSTALLING, FAILED }

/**
 * 应用内更新下载状态（全局单例 StateFlow，离开设置页/重组后仍可读到当前进度）：
 * progress 0..100；-1 表示总大小未知（不定进度）；speedBytesPerSec 为 250ms 采样平滑后的实时速度。
 */
data class UpdateDownloadState(
    val phase: UpdatePhase = UpdatePhase.IDLE,
    val version: String = "",
    val progress: Int = 0,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val speedBytesPerSec: Long = 0L,
    val error: String? = null,
)

/** 应用内下载 APK：200–500ms 级 StateFlow 进度 + 800ms 通知栏进度，完成后通过 FileProvider 拉起系统安装器。 */
object UpdateInstaller {
    private const val PREFS = "myvpn_update"
    private const val PENDING_URL = "pending_url"
    private const val PENDING_VERSION = "pending_version"
    private const val DOWNLOAD_ID = 1004
    private const val STATE_REFRESH_MS = 250L
    private const val NOTIFY_REFRESH_MS = 800L
    private val downloading = AtomicBoolean(false)
    private val _state = MutableStateFlow(UpdateDownloadState())
    val state: StateFlow<UpdateDownloadState> = _state.asStateFlow()

    @Volatile private var lastUrl: String? = null
    @Volatile private var lastVersion: String? = null

    fun reset() {
        if (!downloading.get()) _state.value = UpdateDownloadState()
    }

    /** 重新开始最近一次（或待授权的）下载；用于失败重试 / 权限页返回后的继续。 */
    fun retry(context: Context) {
        val app = context.applicationContext
        if (downloading.get()) return
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val url = lastUrl ?: prefs.getString(PENDING_URL, null) ?: return
        val version = lastVersion ?: prefs.getString(PENDING_VERSION, "latest") ?: "latest"
        start(app, url, version)
    }

    fun start(context: Context, url: String, version: String) {
        val app = context.applicationContext
        lastUrl = url; lastVersion = version
        L.syncLanguage(app)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !app.packageManager.canRequestPackageInstalls()
        ) {
            // 未授予「安装未知应用」：保存待下载地址，状态置为准备中（等待授权）；授权页返回后 resumePending 自动续下
            app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(PENDING_URL, url)
                .putString(PENDING_VERSION, version)
                .apply()
            _state.value = UpdateDownloadState(phase = UpdatePhase.PREPARING, version = version)
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${app.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { app.startActivity(intent) }
            return
        }
        if (!downloading.compareAndSet(false, true)) return
        _state.value = UpdateDownloadState(phase = UpdatePhase.PREPARING, version = version)
        kotlin.concurrent.thread(name = "myvpn-apk-download") {
            var partialFile: File? = null
            var lastUiAt = 0L
            var lastUiBytes = 0L
            var smoothedSpeed = 0.0
            try {
                val dir = File(app.filesDir, "updates").apply { mkdirs() }
                val file = File(dir, "myvpn-$version.apk")
                partialFile = file
                val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20000
                    readTimeout = 60000
                    instanceFollowRedirects = true
                    setRequestProperty("User-Agent", "MyVPN-Android/$version")
                    setRequestProperty("Accept", "application/octet-stream")
                }
                val code = connection.responseCode
                if (code !in 200..299) error(L.t("服务器返回错误（HTTP $code）", "The server returned an error (HTTP $code)"))
                val total = connection.contentLengthLong
                _state.value = UpdateDownloadState(
                    phase = UpdatePhase.DOWNLOADING, version = version, progress = if (total > 0) 0 else -1,
                    downloadedBytes = 0L, totalBytes = if (total > 0) total else 0L, speedBytesPerSec = 0L,
                )
                showProgress(app, -1)
                lastUiAt = System.currentTimeMillis(); lastUiBytes = 0L; smoothedSpeed = 0.0
                connection.inputStream.use { input ->
                    file.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var readTotal = 0L
                        var lastNotify = 0L
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            readTotal += read
                            val now = System.currentTimeMillis()
                            // 需求：App 内进度 200–500ms 级刷新（不等 800ms 通知栏节拍）
                            val elapsedUi = now - lastUiAt
                            if (lastUiAt == 0L || elapsedUi >= STATE_REFRESH_MS) {
                                val deltaBytes = (readTotal - lastUiBytes).coerceAtLeast(0L)
                                val instant = if (elapsedUi > 0) deltaBytes * 1000.0 / elapsedUi else 0.0
                                smoothedSpeed = if (smoothedSpeed <= 0.0) instant else smoothedSpeed * 0.55 + instant * 0.45
                                val percent = if (total > 0) ((readTotal * 100) / total).toInt().coerceIn(0, 100) else -1
                                _state.value = UpdateDownloadState(
                                    phase = UpdatePhase.DOWNLOADING, version = version, progress = percent,
                                    downloadedBytes = readTotal, totalBytes = if (total > 0) total else 0L,
                                    speedBytesPerSec = smoothedSpeed.toLong().coerceAtLeast(0L),
                                )
                                lastUiAt = now; lastUiBytes = readTotal
                            }
                            if (now - lastNotify >= NOTIFY_REFRESH_MS) {
                                lastNotify = now
                                val percent = if (total > 0) ((readTotal * 100) / total).toInt().coerceIn(0, 100) else -1
                                showProgress(app, percent)
                            }
                        }
                        // 下载流结束：先进入校验阶段（100%）
                        val finalPercent = 100
                        _state.value = UpdateDownloadState(
                            phase = UpdatePhase.VERIFYING, version = version, progress = finalPercent,
                            downloadedBytes = readTotal, totalBytes = if (total > 0) total else readTotal, speedBytesPerSec = 0L,
                        )
                        showProgress(app, 100)
                    }
                }
                connection.disconnect()
                // 校验：文件存在、非空，且总大小已知时与 Content-Length 一致
                if (!file.exists() || file.length() <= 0L || (total > 0 && file.length() != total)) {
                    error(L.t("下载的更新包不完整，请重试", "The downloaded update package is incomplete. Please try again."))
                }
                _state.value = UpdateDownloadState(
                    phase = UpdatePhase.INSTALLING, version = version, progress = 100,
                    downloadedBytes = file.length(), totalBytes = if (total > 0) total else file.length(), speedBytesPerSec = 0L,
                )
                getNotificationManager(app).cancel(DOWNLOAD_ID)
                launchInstaller(app, file)
            } catch (error: Throwable) {
                getNotificationManager(app).cancel(DOWNLOAD_ID)
                runCatching { partialFile?.delete() }
                val msg = updateErrorMessage(error)
                _state.value = UpdateDownloadState(
                    phase = UpdatePhase.FAILED, version = version,
                    progress = _state.value.progress, downloadedBytes = _state.value.downloadedBytes,
                    totalBytes = _state.value.totalBytes, speedBytesPerSec = 0L, error = msg,
                )
                Notifications.post(
                    app,
                    Notifications.UPDATE_ID,
                    Notifications.CHANNEL_UPDATE,
                    L.t("MyVPN 更新下载失败", "MyVPN update download failed"),
                    msg,
                )
            } finally {
                downloading.set(false)
            }
        }
    }

    /** 用户从“未知来源安装”设置页返回后自动继续下载。 */
    fun resumePending(context: Context) {
        val app = context.applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !app.packageManager.canRequestPackageInstalls()
        ) return
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val url = prefs.getString(PENDING_URL, null) ?: return
        val version = prefs.getString(PENDING_VERSION, "latest") ?: "latest"
        prefs.edit().remove(PENDING_URL).remove(PENDING_VERSION).apply()
        start(app, url, version)
    }

    private fun updateErrorMessage(error: Throwable): String {
        val raw = error.message?.trim().orEmpty()
        return when {
            error is java.net.UnknownHostException || error is java.net.ConnectException || error is java.net.NoRouteToHostException ->
                L.t("网络不可用，请检查连接后重试", "Network unavailable. Check your connection and try again.")
            error is java.net.SocketTimeoutException || raw.contains("timed out", true) || raw.contains("timeout", true) ->
                L.t("下载超时，请检查网络后重试", "The download timed out. Check your connection and try again.")
            error is java.io.IOException || raw.contains("unexpected end", true) || raw.contains("connection reset", true) ->
                L.t("网络连接中断，请检查网络后重试", "The connection was interrupted. Check your connection and try again.")
            raw.isNotEmpty() -> raw
            else -> L.t("下载失败，请重试", "Download failed. Please try again.")
        }
    }

    private fun showProgress(context: Context, percent: Int) {
        L.syncLanguage(context)
        val builder = NotificationCompat.Builder(context, Notifications.CHANNEL_UPDATE)
            .setSmallIcon(R.drawable.appicon)
            .setContentTitle(L.t("MyVPN 正在下载更新", "Downloading MyVPN update"))
            .setContentText(if (percent >= 0) L.t("已完成 $percent%", "$percent% complete") else L.t("正在下载…", "Downloading…"))
            .setProgress(100, percent.coerceAtLeast(0), percent < 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
        getNotificationManager(context).notify(DOWNLOAD_ID, builder.build())
    }

    private fun launchInstaller(context: Context, file: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    private fun getNotificationManager(context: Context) =
        context.getSystemService(NotificationManager::class.java)
}
