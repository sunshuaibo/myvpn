package com.myvpn.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val Bg = Color(0xFF050807)
private val Surface = Color(0xFF111716)
private val Raised = Color(0xFF18211F)
private val Accent = Color(0xFF3BE3A4)
private val TextPrimary = Color(0xFFF0F5F2)
private val TextSecondary = Color(0xFF93A19B)
private val TextTertiary = Color(0xFF64736C)
private val Danger = Color(0xFFFF6B6B)
private val Warning = Color(0xFFFFC661)

object L {
    var en = false
    /** 后台 Service / Worker 等没有经过 Compose 的进程路径也按已保存语言刷新，避免英文模式下发中文通知/错误。 */
    fun syncLanguage(context: Context) {
        val lang = runCatching { context.getSharedPreferences("myvpn", Context.MODE_PRIVATE).getString("language", "system") }.getOrNull() ?: "system"
        en = lang == "en" || (lang == "system" && Locale.getDefault().language == "en")
    }
    fun t(zh: String, enText: String) = if (en) enText else zh
}

class MainActivity : ComponentActivity() {
    var openUpdateRequest by mutableIntStateOf(0)
    var openFeedbackThreadId by mutableIntStateOf(0)

    private fun consumeUpdateIntent(intent: Intent?) {
        if (intent?.getBooleanExtra("open_update", false) == true) {
            openUpdateRequest += 1
            intent.removeExtra("open_update")
        }
        val feedbackThreadId = intent?.getIntExtra("feedback_thread_id", 0) ?: 0
        if (feedbackThreadId > 0) {
            openFeedbackThreadId = feedbackThreadId
            intent?.removeExtra("feedback_thread_id")
        }
        val announcementId = intent?.getIntExtra("announcement_id", 0) ?: 0
        if (announcementId > 0) {
            Announcements.ackRead(applicationContext, announcementId)
            intent?.removeExtra("announcement_id")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        consumeUpdateIntent(intent)
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        // edge-to-edge：状态栏/导航栏透明，背景由根布局铺满，内容统一消费 systemBars + ime insets（DESIGN_SPEC §13.1-7）
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        CrashReporter.install(this)
        Store.init(this)
        // 先应用上次成功拉到的后台反馈阈值（TTL/内存缓存），未拉到才用契约默认；随后每次公告 poll / 进反馈继续刷新
        FeedbackConfigBridge.applySaved(this)
        FeedbackTempFiles.cleanupAll(this)
        pruneFeedbackCacheAsync()
        CrashReporter.flush(this)
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 100)
        }
        BackgroundSync.schedule(this)
        // 凭真实隧道路由状态上报：VPN 在运行中重建 Activity/进程恢复时绝不能默认当成 vpnConnected=false（会导致后台误显示未连接）
        DeviceHeartbeat.send(this, appForeground = false, vpnConnected = VpnState.running.value)
        setContent { MyVpnApp() }
    }

    override fun onResume() {
        super.onResume()
        // 用户从外部查看器/后台返回：立即清理 E2EE 明文临时文件与无主遗留（保留正在播放的视频临时文件）
        FeedbackTempFiles.onForeground(this)
        pruneFeedbackCacheAsync()
        UpdateInstaller.resumePending(this)
        DeviceHeartbeat.setAppForeground(this, true)
    }

    override fun onStop() {
        // 切后台：外部查看器可能仍在前台读取，按 TTL（3 分钟）兜底清理
        FeedbackTempFiles.onBackground(this)
        super.onStop()
    }

    override fun onPause() {
        DeviceHeartbeat.setAppForeground(this, false)
        super.onPause()
    }

    /** App 启动/回前台：后台清理过期反馈缓存，并按服务端 thread 列表即时清掉已删除会话的本地文本+附件。 */
    private fun pruneFeedbackCacheAsync() {
        val app = applicationContext
        kotlin.concurrent.thread(name = "myvpn-fb-cache-prune") {
            runCatching { FeedbackCacheJanitor.prune(app) }
                .onFailure { android.util.Log.w("MyVPN", "feedback-cache lifecycle prune failed: ${it.message}") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MyVpnApp() {
    val context = LocalContext.current
    val running by VpnState.running.collectAsStateWithLifecycle()
    val starting by VpnState.starting.collectAsStateWithLifecycle()
    val serviceError by VpnState.error.collectAsStateWithLifecycle()
    val uplink by VpnState.uplink.collectAsStateWithLifecycle()
    val downlink by VpnState.downlink.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var showFeedback by rememberSaveable { mutableStateOf(false) }
    var feedbackThreadId by rememberSaveable { mutableIntStateOf(0) }
    val feedbackRequest = (context as? MainActivity)?.openFeedbackThreadId ?: 0
    LaunchedEffect(feedbackRequest) { if (feedbackRequest > 0) { tab = 3; showFeedback = true; feedbackThreadId = feedbackRequest } }
    val updateRequest = (context as? MainActivity)?.openUpdateRequest ?: 0
    LaunchedEffect(updateRequest) { if (updateRequest > 0) tab = 3 }
    var revision by remember { mutableIntStateOf(0) }
    val freeSyncTick = FreeNodesSync.changeTick.value
    var showAdd by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var forceUpdate by remember { mutableStateOf<Net.AndroidUpdate?>(null) }
    // 开箱即连（task-16）：freeLoading = 免费节点请求在途；pendingConnect = 用户在无节点时点了连接，等待节点到达后自动继续；
    // freeFetchDoneTick = 拉取成功且可连接时递增，由 LaunchedEffect 在主线程继续走 VPN 授权/启动流程。
    var freeLoading by remember { mutableStateOf(false) }
    var pendingConnect by remember { mutableStateOf(false) }
    var freeFetchDoneTick by remember { mutableIntStateOf(0) }
    // 分流模式已连接时切换：等待停止旧隧道后自动以新配置重启（用户无需手动重连）
    var pendingRoutingRestart by remember { mutableStateOf(false) }
    val currentVersion = remember {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0" }.getOrDefault("0")
    }
    val scope = rememberCoroutineScope()
    L.en = Store.settings.language == "en" ||
        (Store.settings.language == "system" && Locale.getDefault().language == "en")

    fun refresh() { revision++ }
    /**
     * 拉取平台免费节点（单飞：已有一轮在途时不重复发请求）。
     * 成功后 Store.replaceFree 保持既有节点/已选不变（只替换 free 节点，且仅在没有有效选中时才选第一台）。
     * 若用户在无节点时点过连接（pendingConnect）：成功则递增 freeFetchDoneTick 触发自动继续连接；失败/空列表给明确提示并清 pending。
     */
    fun fetchFreeNodes(silent: Boolean = false) {
        if (freeLoading) return
        freeLoading = true
        scope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { FreeNodesSync.fetch(context) } }
            freeLoading = false
            result.onSuccess { outcome ->
                if (outcome is FreeNodesFetch.Changed) {
                    // 仅内容变化才在主线程 replaceFree（按身份保持旧 id/选中）；changeTick 触发 UI refresh 一次
                    val applied = FreeNodesSync.applyIfChanged(context, outcome) { MyVpnService.refreshNodeNameIfRunning() }
                    if (applied) android.util.Log.d("MyVPN", "free nodes updated: ${outcome.nodes.size}")
                } else {
                    // 304 / ETag 未变 / 内容 hash 未变：不碰 Store.nodes、不 refresh UI、不改选中、不触碰 VPN
                    android.util.Log.d("MyVPN", "free nodes unchanged; store/UI untouched")
                }
                if (pendingConnect) {
                    if (Store.nodes.isNotEmpty() && Store.selected() != null) {
                        // 自动继续连接：由 LaunchedEffect(freeFetchDoneTick) 在主线程走 VPN 授权/启动流程（无需用户再点一次）
                        freeFetchDoneTick++
                    } else {
                        pendingConnect = false
                        message = L.t("未获取到可用免费节点，请稍后重试", "No free nodes are available right now. Please try again later.")
                    }
                }
            }.onFailure {
                android.util.Log.e("MyVPN", "free nodes failed", it)
                if (pendingConnect) {
                    pendingConnect = false
                    message = L.t("免费节点获取失败，无法自动连接，请检查网络后重试", "Couldn't load free nodes, so we couldn't connect. Check your network and try again.")
                } else if (!silent) {
                    message = L.t("免费节点获取失败，请检查网络", "Failed to load free nodes")
                }
            }
        }
    }
    fun startVpn() {
        if (ClientConfig.deviceBlocked) {
            VpnState.switching = false
            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, L.t("设备已被禁用", "Device disabled"), L.t("该设备已被后台禁止连接", "This device has been blocked by the administrator"))
            message = L.t("该设备已被后台禁止连接", "This device has been blocked by the administrator")
            return
        }
        if (ConnectGatePolicy.blocked(context)) {
            VpnState.switching = false
            ConnectGatePolicy.notifyBlocked(context)
            message = ConnectGatePolicy.noticeBody()
            return
        }
        val node = Store.selected()
        if (node == null) {
            // 正常路径由 toggleVpn/continuePendingConnect 保证有节点后才进入这里；若授权期间节点被清空则明确提示，不静默失败
            pendingConnect = false
            VpnState.switching = false
            message = L.t("未获取到可用免费节点，请稍后重试", "No free nodes are available right now. Please try again later.")
            return
        }
        if (!node.valid) { VpnState.switching = false; message = L.t("节点配置不完整", "Node configuration is incomplete"); return }
        try {
            CrashReporter.event(context, "start_vpn", "node=${node.name}")
            MyVpnService.start(context, node)
        } catch (error: Throwable) {
            VpnState.switching = false
            message = error.localizedMessage ?: L.t("启动 VPN 失败", "Failed to start VPN")
        }
    }
    /**
     * 统一静默隧道重启入口（切节点 / 设置生效共用）：
     * 仅在 VPN running/starting 时触发；switching/pending 期间忽略重复请求，避免与切节点重启打架；
     * 保存由调用方先完成，silent stop 后由 LaunchedEffect(pendingRoutingRestart) 用最新 Store 配置 startVpn。
     */
    fun beginSilentTunnelRestart(reason: String, userMessage: String): Boolean {
        if (VpnState.switching || pendingRoutingRestart) {
            android.util.Log.d("MyVPN", "restart ignored while switching reason=$reason")
            return false
        }
        if (!(running || starting)) return false
        pendingRoutingRestart = true
        VpnState.switching = true
        message = userMessage
        android.util.Log.d("MyVPN", "tunnel restart requested reason=$reason switching=true")
        runCatching { MyVpnService.stop(context, silent = true) }
        return true
    }

    /** 设置有效值变化后的回调：已连接/启动中静默重启并提示「正在应用设置…」；未连接只保存。 */
    fun handleTunnelSettingsChanged(reason: String) {
        if (VpnState.switching || pendingRoutingRestart) {
            android.util.Log.d("MyVPN", "settings restart ignored while switching reason=$reason")
            return
        }
        if (!beginSilentTunnelRestart("settings:$reason", L.t("正在应用设置…", "Applying settings…"))) {
            message = L.t("设置已保存，连接后生效", "Settings saved · Applies next connection")
        }
    }

    /**
     * 节点切换统一入口（节点列表点击 / 单测/批量测速结果所在节点行等）：
     * 先保存选中；已连接/启动中且确实切换节点时静默停旧核心→由 LaunchedEffect 自动用新节点 startVpn；
     * 同一节点、未连接或订阅/免费刷新导致的保持选中都不触发重启。
     */
    fun selectNode(node: Node) {
        if (VpnState.switching || pendingRoutingRestart) {
            android.util.Log.d("MyVPN", "node switch ignored: restart already switching")
            return
        }
        val previousId = Store.selectedId ?: Store.selected()?.id
        if (previousId == node.id) return
        val previous = Store.nodes.firstOrNull { it.id == previousId } ?: Store.selected()
        Store.selectedId = node.id
        Store.save()
        refresh()
        if (running || starting) {
            android.util.Log.d("MyVPN", "node switch requested from=${previous?.name ?: "none"} to=${node.name} id=${node.id}")
            beginSilentTunnelRestart("node", L.t("正在切换到 ${node.name}…", "Switching to ${node.name}…"))
        }
    }
    val vpnPermission = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        android.util.Log.d("MyVPN", "vpn permission result=${it.resultCode}")
        if (it.resultCode == android.app.Activity.RESULT_OK || VpnService.prepare(context) == null) {
            startVpn()
        } else {
            message = L.t("需要 VPN 权限才能连接", "VPN permission is required")
        }
    }
    /**
     * 免费节点拉取成功后的自动续接：与 toggleVpn 的点击连接走同一套前置校验 + VPN 授权 + startVpn，
     * 区别只是由 pendingConnect 触发，用户不需要再点第二次。授权被拒/被禁用/被门禁拦截/空节点时给出明确提示并结束 pending。
     */
    fun continuePendingConnect() {
        if (!pendingConnect) return
        pendingConnect = false
        if (forceUpdate != null) {
            message = L.t("请先更新到最新版本", "Please update to the latest version first")
            return
        }
        if (!running && ClientConfig.deviceBlocked) {
            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, L.t("设备已被禁用", "Device disabled"), L.t("该设备已被后台禁止连接", "This device has been blocked by the administrator"))
            message = L.t("该设备已被后台禁止连接", "This device has been blocked by the administrator")
            return
        }
        if (!running && ConnectGatePolicy.blocked(context)) {
            ConnectGatePolicy.notifyBlocked(context)
            message = ConnectGatePolicy.noticeBody()
            return
        }
        // 等待节点期间用户可能已经连上/已有启动在进行中：不重复授权、不重复启动
        if (running || starting) return
        if (Store.selected() == null) {
            message = L.t("未获取到可用免费节点，请稍后重试", "No free nodes are available right now. Please try again later.")
            return
        }
        val intent = VpnService.prepare(context)
        CrashReporter.event(context, "prepare_auto", if (intent != null) "dialog" else "already-granted")
        if (intent != null) vpnPermission.launch(intent) else startVpn()
    }
    fun toggleVpn() {
        if (forceUpdate != null) {
            message = L.t("请先更新到最新版本", "Please update to the latest version first")
            return
        }
        if (!running && ClientConfig.deviceBlocked) {
            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, L.t("设备已被禁用", "Device disabled"), L.t("该设备已被后台禁止连接", "This device has been blocked by the administrator"))
            message = L.t("该设备已被后台禁止连接", "This device has been blocked by the administrator")
            return
        }
        if (!running && ConnectGatePolicy.blocked(context)) {
            ConnectGatePolicy.notifyBlocked(context)
            message = ConnectGatePolicy.noticeBody()
            return
        }
        CrashReporter.event(context, "connect_click", "node=${Store.selected()?.name ?: "none"} running=$running")
        if (running) { MyVpnService.stop(context); return }
        if (Store.selected() == null) {
            // 无节点（首次启动节点尚未到达 / 平台免费列表为空）：记 pendingConnect，拉取成功后自动继续连接，无需再点第二次
            pendingConnect = true
            message = null
            fetchFreeNodes() // 已有一轮在途时单飞直接返回；该轮完成时因 pendingConnect 会自动续接
            return
        }
        val intent = VpnService.prepare(context)
        CrashReporter.event(context, "prepare", if (intent != null) "dialog" else "already-granted")
        if (intent != null) vpnPermission.launch(intent) else startVpn()
    }

    LaunchedEffect(Unit) {
        fetchFreeNodes()
        // 测速配置来自后台公开 /api/client-config（URL/时长/字节上限/并发/开关），进入 App 即刷新一次，测速开始前还会再拉一次
        scope.launch {
            withContext(Dispatchers.IO) { runCatching { ClientConfig.refreshSpeedTestFromBackend() } }
            refresh()
        }
    }
    LaunchedEffect(tab) { if (tab == 1) fetchFreeNodes() }
    // 平台免费节点内容变更（前台/后台服务/VPN 服务应用）后仅刷新一次 UI；304/未变化不会递增该 tick
    LaunchedEffect(freeSyncTick) { if (freeSyncTick > 0) refresh() }
    // 回前台：立即带 ETag 拉一次平台免费节点（304/内容未变不碰 Store/UI）；首次启动由 LaunchedEffect(Unit) 拉取
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) fetchFreeNodes(silent = true)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    // 前台或 VPN 运行期间的动态定时刷新（freeNodesRefreshMinutes 默认 60；0 关闭；5..1440）；每 15s 检查一次到期/配置变化
    LaunchedEffect(Unit) {
        while (true) {
            delay(15_000L)
            if (ClientConfig.freeNodesRefreshMinutes > 0 && (DeviceHeartbeat.isAppForeground() || VpnState.running.value) && FreeNodesSync.isDue()) {
                fetchFreeNodes(silent = true)
            }
        }
    }
    // 开箱即连：pendingConnect 的免费节点拉取成功后自动走授权/启动（主线程），不要求用户第二次点击
    LaunchedEffect(freeFetchDoneTick) { if (freeFetchDoneTick > 0) continuePendingConnect() }
    // 设置/节点静默重启：stopVpn 把 running/starting 置 false 后，以最新 Store 配置重新构建并启动同一节点
    LaunchedEffect(pendingRoutingRestart, running, starting) {
        if (pendingRoutingRestart && !running && !starting) {
            pendingRoutingRestart = false
            startVpn()
        }
    }
    LaunchedEffect(Unit) {
        var lastUpdateCheck = 0L
        while (true) {
            withContext(Dispatchers.IO) { Announcements.poll(context); FeedbackNotifier.poll(context) }
            val policyRequired = withContext(Dispatchers.IO) { ForceUpdatePolicy.required(context) }
            val now = System.currentTimeMillis()
            if (policyRequired || now - lastUpdateCheck > 600_000) {
                lastUpdateCheck = now
                val result = withContext(Dispatchers.IO) { runCatching { Net.fetchAndroidUpdate() } }
                result.onSuccess { update ->
                    val newer = Net.compareVersion(update.version, currentVersion) > 0
                    if (policyRequired) {
                        // 仅后台最低版本策略判定为强制更新时才弹不可关闭的强制更新对话框
                        forceUpdate = update
                        if (newer) {
                            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, L.t("MyVPN 新版本", "MyVPN update"), L.t("发现新版本 ${update.version}，请更新后连接", "Version ${update.version} is available. Update to connect."))
                        }
                    } else {
                        // 可选更新不锁死界面：保留通知提醒，用户在设置→更新与补丁点「检查更新 / 立即更新」查看应用内实时进度；离开设置再回来仍可看到进度
                        forceUpdate = null
                        if (newer) {
                            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, L.t("MyVPN 新版本", "MyVPN update"), L.t("发现新版本 ${update.version}，请更新后连接", "Version ${update.version} is available. Update to connect."))
                        } else {
                            Notifications.cancel(context, Notifications.UPDATE_ID)
                        }
                    }
                }
            }
            if (policyRequired && forceUpdate == null) {
                forceUpdate = Net.AndroidUpdate(ForceUpdatePolicy.minimumVersion().ifBlank { "latest" }, "https://github.com/sunshuaibo/myvpn/releases/latest")
                Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, L.t("MyVPN 需要更新", "MyVPN update required"), L.t("当前版本已停止支持，请更新后连接", "This version is no longer supported. Update to connect."))
            }
            delay(maxOf(5, ClientConfig.announcementPollIntervalSeconds).coerceAtMost(3600) * 1000L)
        }
    }

    // 兜底：把 Material3 默认紫灰色系全部换成青绿深色（ui-polish-android.md §3.1 AppScheme），避免任何 Material 组件再漏紫
    val scheme = darkColorScheme(
        primary = Accent, onPrimary = Color(0xFF042017), primaryContainer = Color(0xFF123D2F), onPrimaryContainer = Color(0xFFC9F8E6),
        secondary = Accent, onSecondary = Color(0xFF042017), secondaryContainer = Color(0xFF163B30), onSecondaryContainer = Color(0xFFD9FFEF),
        tertiary = Accent, onTertiary = Color(0xFF042017),
        background = Bg, onBackground = TextPrimary,
        surface = Surface, onSurface = TextPrimary,
        surfaceVariant = Raised, onSurfaceVariant = TextSecondary, outline = Color(0xFF2A3D35),
        surfaceContainerLow = Color(0xFF0B1310), surfaceContainer = Color(0xFF0E1714),
        surfaceContainerHigh = Color(0xFF111C18), surfaceContainerHighest = Color(0xFF14221D),
        inverseSurface = Color(0xFF15231E), inverseOnSurface = Color(0xFFEAF5EF), inversePrimary = Accent,
        error = Danger, onError = Color(0xFF2A0E0E),
    )
    MaterialTheme(colorScheme = scheme) {
        if (showFeedback) {
            // 反馈会话是全屏页面：隐藏底部导航，由页面自己处理状态栏与输入法 Insets
            FeedbackScreen(onClose = { showFeedback = false }, initialThreadId = feedbackThreadId)
            return@MaterialTheme
        }
        // 全局视觉升级后的主界面（MainUi.kt）：青绿 accent、玻璃卡片、悬浮 Dock、自定义深色弹窗与消息条
        MyVpnUi(
            tab = tab, onTabChange = { tab = it },
            running = running, starting = starting, serviceError = serviceError, uplink = uplink, downlink = downlink,
            nodesLoading = pendingConnect,
            revision = revision, message = message, onMessage = { message = it },
            onToggleVpn = { toggleVpn() }, onRefresh = { refresh() },
            showAdd = showAdd, onShowAdd = { showAdd = it },
            forceUpdate = forceUpdate, currentVersion = currentVersion,
            updateRequest = updateRequest,
            onOpenFeedback = { showFeedback = true },
            onDownloadUpdate = { update -> UpdateInstaller.start(context, update.url, update.version) },
            onTunnelSettingsChanged = { reason -> handleTunnelSettingsChanged(reason) },
            onSelectNode = { node -> selectNode(node) },
            onReloadFreeNodes = { fetchFreeNodes() },
        )
    }
}
