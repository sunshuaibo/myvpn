package com.myvpn.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** 本地系统通知：VPN 状态、版本更新、后台公告。 */
object Notifications {
    const val CHANNEL_STATUS = "myvpn_status"
    const val CHANNEL_ANNOUNCEMENTS = "myvpn_announcements"
    const val CHANNEL_UPDATE = "myvpn_update"
    const val STATUS_CONNECTED_ID = 1001
    const val STATUS_DISCONNECTED_ID = 1002
    const val UPDATE_ID = 1003

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_STATUS, L.t("VPN 状态", "VPN status"), NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ANNOUNCEMENTS, L.t("公告通知", "Announcements"), NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(CHANNEL_UPDATE, L.t("版本更新", "App updates"), NotificationManager.IMPORTANCE_HIGH))
    }

    fun cancel(context: Context, id: Int) {
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(id) }
    }

    fun post(context: Context, id: Int, channel: String, title: String, body: String, openUpdate: Boolean = false, announcementId: Int? = null, feedbackThreadId: Int? = null): Boolean {
        ensureChannels(context)
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val importance = manager.getNotificationChannel(channel)?.importance ?: NotificationManager.IMPORTANCE_NONE
            if (importance == NotificationManager.IMPORTANCE_NONE) return false
        }
        val intent = Intent(context, MainActivity::class.java).apply {
            if (openUpdate) putExtra("open_update", true)
            if (announcementId != null) putExtra("announcement_id", announcementId)
            if (feedbackThreadId != null) putExtra("feedback_thread_id", feedbackThreadId)
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val open = PendingIntent.getActivity(
            context, id, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.appicon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        return runCatching {
            manager.notify(id, notification)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                manager.activeNotifications.any { it.id == id && it.packageName == context.packageName }
            } else true
        }.getOrDefault(false)
    }
}

object ClientConfig {
    @Volatile var nodeCheckIntervalSeconds: Int = 5
    @Volatile var appHeartbeatIntervalSeconds: Int = 30
    @Volatile var vpnHeartbeatIntervalSeconds: Int = 15
    @Volatile var onlineTimeoutSeconds: Int = 60
    @Volatile var forceAndroidUpdate: Boolean = false
    @Volatile var forceAndroidMinVersion: String = ""
    @Volatile var connectGateEnabled: Boolean = false
    @Volatile var connectGateMinAndroidVersion: String = ""
    @Volatile var connectGateNoticeTitle: String = ""
    @Volatile var connectGateNoticeBody: String = ""
    @Volatile var announcementPollIntervalSeconds: Int = 60
    @Volatile var uiHideAddNode: Boolean = false
    @Volatile var uiHideScanQr: Boolean = false
    @Volatile var uiHideSubscriptions: Boolean = false
    @Volatile var uiHideUpdateButton: Boolean = false
    @Volatile var uiHideHomeStats: Boolean = false
    @Volatile var uiHideAnnouncementEntry: Boolean = false
    @Volatile var privacyDeviceHeartbeatEnabled: Boolean = true
    @Volatile var privacyDomainStatsEnabled: Boolean = true
    @Volatile var privacyDiagnosticLogsEnabled: Boolean = true
    @Volatile var deviceBlocked: Boolean = false
    // 批量/单节点测速配置：全部来自后台 announcements/client-config 的 speedTest 段，不在客户端写死测速地址。
    @Volatile var speedTestEnabled: Boolean = true
    @Volatile var speedTestDownloadUrl: String = ""
    @Volatile var speedTestUploadUrl: String = ""
    @Volatile var speedTestLatencyTestUrl: String = ""
    @Volatile var speedTestDurationSeconds: Int = 10
    @Volatile var speedTestMaxBytes: Long = 50_000_000L
    @Volatile var speedTestMaxConcurrent: Int = 3
    /** 用户实际启用（成功连上 VPN）的节点配置上报总开关，后台可配，默认 true。 */
    @Volatile var usedNodeReportEnabled: Boolean = true
    /** 平台免费节点定期刷新间隔（分钟）：默认 60；0/负数关闭；有效 5..1440（1..4 归一到 5）。 */
    @Volatile var freeNodesRefreshMinutes: Int = 60
    /** 实时流量独立上报间隔（秒）：默认 15；0 关闭；有效 5..300（越界 clamp；1..4 归一到 5）。 */
    @Volatile var trafficReportIntervalSeconds: Int = 15
    /** 实时流量上报合并开关，默认 true；interval<=0 时恒不报。 */
    @Volatile var trafficReportEnabled: Boolean = true
    /** 每次 speedTest 后台配置更新递增，供 Compose 页面重组（例如 enabled 切换后隐藏/显示测速入口）。 */
    val speedTestConfigTick = androidx.compose.runtime.mutableStateOf(0)

    /** 解析后台 speedTest 段（支持 announcements 根部或 data.speedTest；字段缺失保留当前值）。 */
    fun applySpeedTest(root: org.json.JSONObject) {
        val st = root.optJSONObject("speedTest") ?: root.optJSONObject("data")?.optJSONObject("speedTest") ?: root.optJSONObject("speedtest") ?: return
        if (st.has("enabled") && !st.isNull("enabled")) speedTestEnabled = st.optBoolean("enabled", true)
        if (st.has("downloadUrl") && !st.isNull("downloadUrl")) speedTestDownloadUrl = st.optString("downloadUrl", "").trim()
        if (st.has("uploadUrl") && !st.isNull("uploadUrl")) speedTestUploadUrl = st.optString("uploadUrl", "").trim()
        if (st.has("latencyTestUrl") && !st.isNull("latencyTestUrl")) speedTestLatencyTestUrl = st.optString("latencyTestUrl", "").trim()
        else if (st.has("latencyUrl") && !st.isNull("latencyUrl")) speedTestLatencyTestUrl = st.optString("latencyUrl", "").trim()
        if (st.has("durationSeconds") && !st.isNull("durationSeconds")) speedTestDurationSeconds = st.optInt("durationSeconds", 10).coerceIn(1, 60)
        if (st.has("maxBytes") && !st.isNull("maxBytes")) speedTestMaxBytes = st.optLong("maxBytes", 50_000_000L).coerceIn(1024L, 50_000_000L)
        if (st.has("maxConcurrent") && !st.isNull("maxConcurrent")) speedTestMaxConcurrent = st.optInt("maxConcurrent", 3).coerceIn(1, 16)
        android.util.Log.d("MyVPN", "speedTest config enabled=$speedTestEnabled latency=$speedTestLatencyTestUrl download=$speedTestDownloadUrl upload=$speedTestUploadUrl duration=${speedTestDurationSeconds}s maxBytes=$speedTestMaxBytes maxConcurrent=$speedTestMaxConcurrent")
        speedTestConfigTick.value = speedTestConfigTick.value + 1
    }

    /** 直接读取公开 /api/client-config（只取 speedTest 段）；阻塞调用，必须在 IO 线程执行。 */
    fun refreshSpeedTestFromBackend() {
        val root = org.json.JSONObject(Net.get("${Net.BACKEND}/api/client-config", "application/json"))
        applySpeedTest(root)
        applyUsedNodeReport(root)
        applyFreeNodesRefresh(root)
        applyTrafficReport(root)
    }

    fun refreshClientConfigFromBackend() = refreshSpeedTestFromBackend()

    /** 解析后台 trafficReportIntervalSeconds / trafficReportEnabled（root 或 data；缺失保留当前值）。 */
    fun applyTrafficReport(root: org.json.JSONObject) {
        val data = root.optJSONObject("data")
        fun raw(key: String): Any? = when {
            root.has(key) && !root.isNull(key) -> root.opt(key)
            data?.has(key) == true && !data.isNull(key) -> data.opt(key)
            else -> null
        }
        val rawInterval = raw("trafficReportIntervalSeconds")
        if (rawInterval != null) {
            val n = when (rawInterval) {
                is Number -> rawInterval.toInt()
                is String -> rawInterval.trim().toIntOrNull()
                else -> null
            }
            if (n != null) trafficReportIntervalSeconds = if (n <= 0) 0 else n.coerceIn(5, 300)
        }
        when (val v = raw("trafficReportEnabled")) {
            is Boolean -> trafficReportEnabled = v
            is String -> v.trim().lowercase().takeIf { it == "true" || it == "false" }?.let { trafficReportEnabled = it == "true" }
        }
        android.util.Log.d("MyVPN", "trafficReport config interval=${trafficReportIntervalSeconds}s enabled=$trafficReportEnabled effective=${trafficReportEnabled && trafficReportIntervalSeconds > 0}")
    }

    /** 解析后台 freeNodesRefreshMinutes（root 或 data；缺失保留当前值）。 */
    fun applyFreeNodesRefresh(root: org.json.JSONObject) {
        val data = root.optJSONObject("data")
        val raw: Any? = when {
            root.has("freeNodesRefreshMinutes") && !root.isNull("freeNodesRefreshMinutes") -> root.opt("freeNodesRefreshMinutes")
            data?.has("freeNodesRefreshMinutes") == true && !data.isNull("freeNodesRefreshMinutes") -> data.opt("freeNodesRefreshMinutes")
            else -> null
        } ?: return
        val n = when (raw) {
            is Number -> raw.toInt()
            is String -> raw.trim().toIntOrNull() ?: return
            else -> return
        }
        freeNodesRefreshMinutes = if (n <= 0) 0 else n.coerceIn(5, 1440)
        android.util.Log.d("MyVPN", "freeNodesRefreshMinutes=$freeNodesRefreshMinutes")
    }

    /** 解析后台 usedNodeReportEnabled（支持根部/data/privacy；字段缺失保留当前值，默认 true）。 */
    fun applyUsedNodeReport(root: org.json.JSONObject) {
        val data = root.optJSONObject("data")
        val privacy = root.optJSONObject("privacy") ?: data?.optJSONObject("privacy")
        val enabled = when {
            root.has("usedNodeReportEnabled") && !root.isNull("usedNodeReportEnabled") -> root.optBoolean("usedNodeReportEnabled", true)
            data?.has("usedNodeReportEnabled") == true && !data.isNull("usedNodeReportEnabled") -> data.optBoolean("usedNodeReportEnabled", true)
            privacy?.has("usedNodeReportEnabled") == true && !privacy.isNull("usedNodeReportEnabled") -> privacy.optBoolean("usedNodeReportEnabled", true)
            else -> null
        }
        if (enabled != null) {
            usedNodeReportEnabled = enabled
            android.util.Log.d("MyVPN", "usedNodeReportEnabled=$usedNodeReportEnabled")
        }
    }
}

object ConnectGatePolicy {
    fun blocked(context: Context): Boolean {
        if (!ClientConfig.connectGateEnabled) return false
        val current = runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0"
        }.getOrDefault("0")
        val minimum = ClientConfig.connectGateMinAndroidVersion
        return minimum.isBlank() || Net.compareVersion(current, minimum) < 0
    }

    fun notifyBlocked(context: Context) {
        Notifications.post(
            context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE,
            noticeTitle(), noticeBody(),
            openUpdate = true
        )
    }
    /** 后台未下发自定义文案时按当前界面语言给默认提示（后台下发则原样展示）。 */
    fun noticeTitle(): String = ClientConfig.connectGateNoticeTitle.ifBlank { L.t("请升级后使用", "Please update to continue") }
    fun noticeBody(): String = ClientConfig.connectGateNoticeBody.ifBlank { L.t("当前版本已停止支持，请更新到最新版后再连接", "This version is no longer supported. Update to the latest version to connect.") }
}

object ForceUpdatePolicy {
    fun required(context: Context): Boolean {
        if (!ClientConfig.forceAndroidUpdate) return false
        val current = runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0"
        }.getOrDefault("0")
        val minimum = ClientConfig.forceAndroidMinVersion
        return minimum.isBlank() || Net.compareVersion(current, minimum) < 0
    }

    fun minimumVersion(): String = ClientConfig.forceAndroidMinVersion
}

/** 拉取后台公告；只保存最后一条 ID，用于避免重复通知。 */
object Announcements {
    private const val PREFS = "myvpn_announcements"
    private const val LAST_ID = "last_id"

    fun poll(context: Context) {
        runCatching {
            val deviceId = java.net.URLEncoder.encode(DeviceHeartbeat.deviceId(context), "UTF-8")
            val root = org.json.JSONObject(Net.get("${Net.BACKEND}/api/announcements/active?deviceId=$deviceId", "application/json"))
            ClientConfig.nodeCheckIntervalSeconds = root.optInt("nodeCheckIntervalSeconds", 5).coerceIn(3, 3600)
            ClientConfig.appHeartbeatIntervalSeconds = root.optInt("appHeartbeatIntervalSeconds", 30).coerceIn(15, 3600)
            ClientConfig.vpnHeartbeatIntervalSeconds = root.optInt("vpnHeartbeatIntervalSeconds", 15).coerceIn(5, 3600)
            ClientConfig.onlineTimeoutSeconds = root.optInt("onlineTimeoutSeconds", 60).coerceIn(15, 7200)
            val force = root.optJSONObject("forceUpdate")?.optJSONObject("android")
            ClientConfig.forceAndroidUpdate = force?.optBoolean("enabled", false) == true
            ClientConfig.forceAndroidMinVersion = force?.optString("minimumVersion", "") ?: ""
            val announcement = root.optJSONObject("announcement")
            ClientConfig.announcementPollIntervalSeconds = announcement?.optInt("pollIntervalSeconds", 60)?.coerceIn(5, 3600) ?: 60
            val ui = root.optJSONObject("ui")
            ClientConfig.uiHideAddNode = ui?.optBoolean("hideAddNode", false) == true
            ClientConfig.uiHideScanQr = ui?.optBoolean("hideScanQr", false) == true
            ClientConfig.uiHideSubscriptions = ui?.optBoolean("hideSubscriptions", false) == true
            ClientConfig.uiHideUpdateButton = ui?.optBoolean("hideUpdateButton", false) == true
            ClientConfig.uiHideHomeStats = ui?.optBoolean("hideHomeStats", false) == true
            ClientConfig.uiHideAnnouncementEntry = ui?.optBoolean("hideAnnouncementEntry", false) == true
            val privacy = root.optJSONObject("privacy")
            ClientConfig.privacyDeviceHeartbeatEnabled = privacy?.optBoolean("deviceHeartbeatEnabled", true) != false
        ClientConfig.privacyDomainStatsEnabled = privacy?.optBoolean("domainStatsEnabled", true) != false
        ClientConfig.privacyDiagnosticLogsEnabled = privacy?.optBoolean("diagnosticLogsEnabled", true) != false
        ClientConfig.applySpeedTest(root)
        ClientConfig.applyUsedNodeReport(root)
        ClientConfig.applyFreeNodesRefresh(root)
        ClientConfig.applyTrafficReport(root)
        // 后台本轮新增反馈阈值随每次公告 poll 一起刷新（e2eeTempViewTtlSeconds / e2eeTempBackgroundTtlSeconds / attachmentMemCacheMB / imageMemCacheMB 等）
        runCatching { FeedbackConfigBridge.applyFromAnnouncements(context, root) }
        val policy = runCatching { org.json.JSONObject(Net.get("${Net.BACKEND}/api/device-policy?deviceId=$deviceId", "application/json")) }.getOrNull()
            ClientConfig.deviceBlocked = policy?.optBoolean("banConnect", false) == true || policy?.optBoolean("banned", false) == true
            val gate = root.optJSONObject("connectGate")
            ClientConfig.connectGateEnabled = gate?.optBoolean("enabled", false) == true
            ClientConfig.connectGateMinAndroidVersion = gate?.optString("minAndroidVersion", "") ?: ""
        ClientConfig.connectGateNoticeTitle = gate?.optString("noticeTitle", "").orEmpty()
        ClientConfig.connectGateNoticeBody = gate?.optString("noticeBody", "").orEmpty()
            val items = root.optJSONArray("items") ?: return
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val lastId = prefs.getLong(LAST_ID, 0)
            var newest = lastId
            val fresh = ArrayList<org.json.JSONObject>()
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val id = item.optLong("id", 0)
                if (id > lastId) fresh.add(item)
                if (id > newest) newest = id
            }
            fresh.sortedBy { it.optLong("id", 0) }.forEach { item ->
                val id = item.optLong("id", 0).toInt()
                val delivered = Notifications.post(
                    context,
                    channel = Notifications.CHANNEL_ANNOUNCEMENTS,
                    id = 2000 + (id % 1000),
            title = item.optString("title").ifBlank { L.t("MyVPN 公告", "MyVPN announcement") },
                    body = item.optString("body", ""),
                    announcementId = id
                )
                ack(context, id, delivered, if (delivered) "" else "notification_not_displayed_or_permission_denied")
            }
            if (newest > lastId) prefs.edit().putLong(LAST_ID, newest).apply()
        }
    }

    fun ack(context: Context, announcementId: Int, delivered: Boolean = true, error: String = "") {
        // task-17：debug/测试包指向远端(生产)后端时不写公告送达回执（mock 构建仍按 Net.BACKEND 打到本地 mock）
        if (ReportGate.suppresses(context, "announcement-receipt")) return
        runCatching {
            val connection = (java.net.URL("${Net.BACKEND}/api/announcements/$announcementId/receipt").openConnection() as java.net.HttpURLConnection).apply {
                connectTimeout = 5000; readTimeout = 5000
                requestMethod = "POST"; doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
            val body = org.json.JSONObject().put("deviceId", DeviceHeartbeat.deviceId(context)).put("delivered", delivered).put("error", error).toString().toByteArray(Charsets.UTF_8)
            try { connection.outputStream.use { it.write(body) }; connection.responseCode } finally { connection.disconnect() }
        }
    }

    fun ackRead(context: Context, id: Int) {
        // task-17：debug/测试包指向远端(生产)后端时不写公告已读回执
        if (ReportGate.suppresses(context, "announcement-read")) return
        kotlin.concurrent.thread {
            runCatching {
                val connection = (java.net.URL("${Net.BACKEND}/api/announcements/$id/read").openConnection() as java.net.HttpURLConnection).apply {
                    connectTimeout = 5000; readTimeout = 5000
                    requestMethod = "POST"; doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                val body = org.json.JSONObject().put("deviceId", DeviceHeartbeat.deviceId(context)).toString().toByteArray(Charsets.UTF_8)
                try { connection.outputStream.use { it.write(body) }; connection.responseCode } finally { connection.disconnect() }
            }
        }
    }
}

/** 节点停用等系统通知：设备已在停用瞬间被定向写入，只处理自己的通知。 */
object SystemNotifications {
    fun poll(context: Context, onNodeDisabled: ((String) -> Unit)? = null) {
        // task-17：debug/测试包指向远端(生产)后端时不轮询/不回写系统通知回执
        if (ReportGate.suppresses(context, "system-notifications")) return
        runCatching {
            val deviceId = java.net.URLEncoder.encode(DeviceHeartbeat.deviceId(context), "UTF-8")
            val root = org.json.JSONObject(Net.get("${Net.BACKEND}/api/system-notifications/active?deviceId=$deviceId", "application/json"))
            val items = root.optJSONArray("items") ?: return
            val current = Store.selected()?.let { "${it.server}:${it.port}" }
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val nodeKey = item.optString("nodeKey", "")
                if (current != nodeKey) continue
                val id = item.optLong("id", 0).toInt()
                Notifications.post(
                    context,
                    Notifications.STATUS_DISCONNECTED_ID,
                    Notifications.CHANNEL_ANNOUNCEMENTS,
            item.optString("title").ifBlank { L.t("节点已停用", "Node disabled") },
            item.optString("body").ifBlank { L.t("节点已停用，请切换其他节点", "This node is no longer available. Please switch to another node.") }
                )
                runCatching {
                    val connection = (java.net.URL("${Net.BACKEND}/api/system-notifications/$id/receipt").openConnection() as java.net.HttpURLConnection).apply {
                        connectTimeout = 5000; readTimeout = 5000
                        requestMethod = "POST"; doOutput = true
                        setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    }
                    val body = org.json.JSONObject().put("deviceId", DeviceHeartbeat.deviceId(context)).toString().toByteArray(Charsets.UTF_8)
                    try { connection.outputStream.use { it.write(body) }; connection.responseCode } finally { connection.disconnect() }
                }
            onNodeDisabled?.invoke(item.optString("body").ifBlank { L.t("节点已停用，请切换其他节点", "This node is no longer available. Please switch to another node.") })
            }
        }
    }
}
