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

/** 应用内下载 APK，完成后通过 FileProvider 拉起系统安装器。 */
object UpdateInstaller {
    private const val PREFS = "myvpn_update"
    private const val PENDING_URL = "pending_url"
    private const val PENDING_VERSION = "pending_version"
    private const val DOWNLOAD_ID = 1004
    private val downloading = AtomicBoolean(false)

    fun start(context: Context, url: String, version: String) {
        val app = context.applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !app.packageManager.canRequestPackageInstalls()
        ) {
            app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(PENDING_URL, url)
                .putString(PENDING_VERSION, version)
                .apply()
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${app.packageName}")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { app.startActivity(intent) }
            return
        }
        if (!downloading.compareAndSet(false, true)) return
        kotlin.concurrent.thread(name = "myvpn-apk-download") {
            try {
                val dir = File(app.filesDir, "updates").apply { mkdirs() }
                val file = File(dir, "myvpn-$version.apk")
                val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20000
                    readTimeout = 60000
                    instanceFollowRedirects = true
                    setRequestProperty("User-Agent", "MyVPN-Android/$version")
                    setRequestProperty("Accept", "application/octet-stream")
                }
                val code = connection.responseCode
                if (code !in 200..299) error("HTTP $code")
                val total = connection.contentLengthLong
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
                            if (now - lastNotify > 800) {
                                lastNotify = now
                                val percent = if (total > 0) ((readTotal * 100) / total).toInt() else -1
                                showProgress(app, percent)
                            }
                        }
                    }
                }
                connection.disconnect()
                getNotificationManager(app).cancel(DOWNLOAD_ID)
                launchInstaller(app, file)
            } catch (error: Throwable) {
                getNotificationManager(app).cancel(DOWNLOAD_ID)
                Notifications.post(
                    app,
                    Notifications.UPDATE_ID,
                    Notifications.CHANNEL_UPDATE,
            L.t("MyVPN 更新下载失败", "MyVPN update download failed"),
            error.localizedMessage ?: L.t("请检查网络后重试", "Check your connection and try again.")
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
