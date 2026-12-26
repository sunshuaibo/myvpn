package com.myvpn.android

import android.content.Context
import android.os.Build
import android.provider.Settings
import java.net.HttpURLConnection
import java.security.MessageDigest
import java.net.URL
import java.util.UUID

/** 匿名设备心跳：区分软件在线与 VPN 连接在线；不关联账号或访问记录。 */
object DeviceHeartbeat {
    private const val PREFS = "myvpn_device"
    private const val KEY = "device_id"

    @Volatile private var appForeground = false
    @Volatile private var appLoopRunning = false
    private var lastVpnAt = 0L
    private var lastUploadTotal = 0L
    private var lastDownloadTotal = 0L
    private var lastTrafficUpload = 0L
    private var lastTrafficDownload = 0L

    fun isAppForeground(): Boolean = appForeground

    private fun fingerprint(): String {
        val raw = listOf(
            Build.MANUFACTURER, Build.MODEL, Build.BOARD, Build.HARDWARE,
            Build.FINGERPRINT, Build.VERSION.SDK_INT.toString()
        ).joinToString("|")
        return MessageDigest.getInstance("SHA-256")
            .digest(raw.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
            .take(64)
    }

    @Synchronized
    fun deviceId(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val existing = prefs.getString(KEY, null)
        if (!existing.isNullOrEmpty()) return existing
        val androidId = runCatching {
            android.provider.Settings.Secure.getString(context.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
        }.getOrNull()
        val id = if (!androidId.isNullOrBlank()) {
            val digest = MessageDigest.getInstance("SHA-256")
                .digest("$androidId|${context.packageName}".toByteArray(Charsets.UTF_8))
            "android-" + digest.joinToString("") { "%02x".format(it) }.take(40)
        } else {
            UUID.randomUUID().toString()
        }
        prefs.edit().putString(KEY, id).commit()
        return id
    }

    @Synchronized
    fun setAppForeground(context: Context, active: Boolean) {
        appForeground = active
        if (!active) {
            // App 退后台（onPause）：立即显式上报 appForeground=false + appExplicitOff=true（服务端立即清 last_app_at，不再等 onlineTimeout）；
            // vpnConnected 仍取真实 VpnState.running.value —— 绝不误报 VPN 断开；后台 VPN 心跳线程继续按间隔报 true。
            send(context.applicationContext, appForeground = false, vpnConnected = VpnState.running.value, appExplicitOff = true)
            return
        }
        // task-17：debug/测试包指向远端(生产)后端时不上报设备心跳，也不启动前台心跳循环，避免污染生产设备列表
        if (ReportGate.suppresses(context, "device-heartbeat-loop")) return
        // 回前台立即补发一次普通心跳（appForeground=true，带真实 VpnState.running.value；不再携带 appExplicitOff，服务端重新记录 last_app_at）
        send(context, appForeground = true, vpnConnected = VpnState.running.value)
        if (appLoopRunning) return
        appLoopRunning = true
        val app = context.applicationContext
        kotlin.concurrent.thread(name = "myvpn-app-heartbeat") {
            try {
                while (appForeground) {
                    val seconds = ClientConfig.appHeartbeatIntervalSeconds.coerceIn(15, 3600)
                    try { Thread.sleep(seconds * 1000L) } catch (_: InterruptedException) { break }
                    if (appForeground) send(app, appForeground = true, vpnConnected = VpnState.running.value)
                }
            } finally {
                appLoopRunning = false
            }
        }
    }

    fun updateTraffic(uploadTotal: Long, downloadTotal: Long) {
        synchronized(this) {
            lastUploadTotal = uploadTotal
            lastDownloadTotal = downloadTotal
        }
    }

    fun send(
        context: Context,
        appForeground: Boolean = false,
        vpnConnected: Boolean = false,
        vpnExplicitOff: Boolean = false,
        appExplicitOff: Boolean = false,
    ) {
        if (!ClientConfig.privacyDeviceHeartbeatEnabled) return
        // task-17：debug/测试包指向远端(生产)后端时跳过设备心跳（mock 构建仍按 Net.BACKEND 打到本地 mock）
        if (ReportGate.suppresses(context, "device-heartbeat")) return
        // 兜底：只要 VPN 仍真实运行（VpnState.running=true），任何调用方（后台 Worker/Activity 重建/默认参数）都不能把 vpnConnected 报成 false；
        // 真正断开时 stopVpn() 先把 VpnState.running 置 false 再显式上报 false，因此不会阻止离线通知。
        // vpnExplicitOff=true 只允许来自真实断开（stopVpn 已先置 running=false），此时强制 vpnConnected=false 以配合服务端立即清 last_vpn_at。
        // 已连接节点/分流切换的重启窗口（VpnState.switching）内旧核心已静默停止、新核心正在启动：不要误报离线。
        val connected = if (vpnExplicitOff) false else (vpnConnected || VpnState.running.value || VpnState.switching)
        val app = context.applicationContext
        android.util.Log.d("MyVPN", "heartbeat appForeground=$appForeground vpnConnected=$connected vpnExplicitOff=$vpnExplicitOff appExplicitOff=$appExplicitOff vpnRunning=${VpnState.running.value}")
        kotlin.concurrent.thread(name = "myvpn-device-heartbeat") {
            runCatching {
                val version = app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "unknown"
                val node = if (connected) Store.selected() else null
                val now = System.currentTimeMillis()
                var uploadDelta = 0L
                var downloadDelta = 0L
                val sessionSeconds = synchronized(this) {
                    if (!connected) 0L else {
                        val delta = if (lastVpnAt == 0L) 0L else (now - lastVpnAt) / 1000L
                        lastVpnAt = now
                        uploadDelta = (lastUploadTotal - lastTrafficUpload).coerceAtLeast(0)
                        downloadDelta = (lastDownloadTotal - lastTrafficDownload).coerceAtLeast(0)
                        lastTrafficUpload = lastUploadTotal
                        lastTrafficDownload = lastDownloadTotal
                        delta.coerceAtLeast(0)
                    }
                }
                val deviceName = runCatching {
                    Settings.Global.getString(app.contentResolver, Settings.Global.DEVICE_NAME)
                }.getOrNull() ?: ""
                val payload = org.json.JSONObject()
                    .put("deviceId", deviceId(app))
                    .put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                    .put("deviceName", deviceName)
                    .put("fingerprint", fingerprint())
                    .put("platform", "android")
                    .put("appVersion", version)
                    .put("appForeground", appForeground)
                    .put("vpnConnected", connected)
                    .put("sessionSeconds", sessionSeconds)
                    .put("uploadBytes", uploadDelta)
                    .put("downloadBytes", downloadDelta)
                if (node != null) {
                    payload.put("nodeKey", "${node.server}:${node.port}")
                    payload.put("nodeName", node.name)
                }
                // 可选显式离线标记（仅在明确事件时携带；普通心跳不带，避免服务端误清）：
                // vpnExplicitOff=true 仅由 stopVpn() 真正断开时发送；appExplicitOff=true 仅由 onPause 退后台时发送。
                if (vpnExplicitOff) payload.put("vpnExplicitOff", true)
                if (appExplicitOff) payload.put("appExplicitOff", true)
                val body = payload.toString().toByteArray(Charsets.UTF_8)
                val connection = (URL("${Net.BACKEND}/api/telemetry/device").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8000; readTimeout = 8000
                    requestMethod = "POST"; doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("User-Agent", "MyVPN-Android/$version")
                }
                try {
                    connection.outputStream.use { it.write(body) }
                    connection.responseCode
                } finally {
                    connection.disconnect()
                }
            }
        }
    }
}
