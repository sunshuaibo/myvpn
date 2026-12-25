package com.myvpn.android

import android.content.Intent
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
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
        super.onCreate(savedInstanceState)
        CrashReporter.install(this)
        Store.init(this)
        CrashReporter.flush(this)
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 100)
        }
        BackgroundSync.schedule(this)
        DeviceHeartbeat.send(this)
        setContent { MyVpnApp() }
    }

    override fun onResume() {
        super.onResume()
        UpdateInstaller.resumePending(this)
        DeviceHeartbeat.setAppForeground(this, true)
    }

    override fun onPause() {
        DeviceHeartbeat.setAppForeground(this, false)
        super.onPause()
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
    var showAdd by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var forceUpdate by remember { mutableStateOf<Net.AndroidUpdate?>(null) }
    val currentVersion = remember {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0" }.getOrDefault("0")
    }
    val scope = rememberCoroutineScope()
    L.en = Store.settings.language == "en" ||
        (Store.settings.language == "system" && Locale.getDefault().language == "en")

    fun refresh() { revision++ }
    fun fetchFreeNodes() {
        scope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { Net.fetchFreeNodes(context) } }
            result.onSuccess {
                android.util.Log.d("MyVPN", "free nodes: ${it.size}")
                Store.replaceFree(it); refresh()
            }.onFailure {
                android.util.Log.e("MyVPN", "free nodes failed", it)
                message = L.t("免费节点获取失败，请检查网络", "Failed to load free nodes")
            }
        }
    }
    fun startVpn() {
        if (ClientConfig.deviceBlocked) {
            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, "设备已被禁用", "该设备已被后台禁止连接")
            message = "该设备已被后台禁止连接"
            return
        }
        if (ConnectGatePolicy.blocked(context)) {
            ConnectGatePolicy.notifyBlocked(context)
            message = ClientConfig.connectGateNoticeBody
            return
        }
        val node = Store.selected()
        if (node == null) {
            message = L.t("正在获取免费节点，请稍候再点连接", "Loading free nodes, tap Connect again")
            fetchFreeNodes()
            return
        }
        if (!node.valid) { message = L.t("节点配置不完整", "Node configuration is incomplete"); return }
        try {
            CrashReporter.event(context, "start_vpn", "node=${node.name}")
            MyVpnService.start(context, node)
        } catch (error: Throwable) {
            message = error.localizedMessage ?: L.t("启动 VPN 失败", "Failed to start VPN")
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
    fun toggleVpn() {
        if (forceUpdate != null) {
            message = L.t("请先更新到最新版本", "Please update to the latest version first")
            return
        }
        if (!running && ClientConfig.deviceBlocked) {
            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, "设备已被禁用", "该设备已被后台禁止连接")
            message = "该设备已被后台禁止连接"
            return
        }
        if (!running && ConnectGatePolicy.blocked(context)) {
            ConnectGatePolicy.notifyBlocked(context)
            message = ClientConfig.connectGateNoticeBody
            return
        }
        CrashReporter.event(context, "connect_click", "node=${Store.selected()?.name ?: "none"} running=$running")
        if (running) { MyVpnService.stop(context); return }
        if (Store.selected() == null) {
            message = L.t("正在获取免费节点，请稍候再点连接", "Loading free nodes, tap Connect again")
            fetchFreeNodes()
            return
        }
        val intent = VpnService.prepare(context)
        CrashReporter.event(context, "prepare", if (intent != null) "dialog" else "already-granted")
        if (intent != null) vpnPermission.launch(intent) else startVpn()
    }

    LaunchedEffect(Unit) { fetchFreeNodes() }
    LaunchedEffect(tab) { if (tab == 1) fetchFreeNodes() }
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
                    if (policyRequired || newer) {
                        forceUpdate = update
                        if (newer) {
                            Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, "MyVPN 新版本", "发现新版本 ${update.version}，请更新后连接")
                        }
                    } else {
                        forceUpdate = null
                        Notifications.cancel(context, Notifications.UPDATE_ID)
                    }
                }
            }
            if (policyRequired && forceUpdate == null) {
                forceUpdate = Net.AndroidUpdate(ForceUpdatePolicy.minimumVersion().ifBlank { "latest" }, "https://github.com/sunshuaibo/myvpn/releases/latest")
                Notifications.post(context, Notifications.UPDATE_ID, Notifications.CHANNEL_UPDATE, "MyVPN 需要更新", "当前版本已停止支持，请更新后连接")
            }
            delay(maxOf(5, ClientConfig.announcementPollIntervalSeconds).coerceAtMost(3600) * 1000L)
        }
    }

    val scheme = darkColorScheme(
        primary = Accent, onPrimary = Color(0xFF04120D),
        background = Bg, onBackground = TextPrimary,
        surface = Surface, onSurface = TextPrimary,
        surfaceVariant = Raised, onSurfaceVariant = TextSecondary
    )
    MaterialTheme(colorScheme = scheme) {
        if (showFeedback) {
            // 反馈会话是全屏页面：隐藏底部导航，由页面自己处理状态栏与输入法 Insets
            FeedbackScreen(onClose = { showFeedback = false }, initialThreadId = feedbackThreadId)
            return@MaterialTheme
        }
        Scaffold(
            containerColor = Bg,
            bottomBar = {
                NavigationBar(containerColor = Color(0xEE0B100E), tonalElevation = 0.dp) {
                    listOf(
                        Triple(0, "首页" to "Home", Icons.Default.Shield),
                        Triple(1, "节点" to "Nodes", Icons.Default.Dns),
                        Triple(2, "订阅" to "Subscription", Icons.Default.Sync),
                        Triple(3, "设置" to "Settings", Icons.Default.Settings)
                    ).filter { !(it.first == 2 && ClientConfig.uiHideSubscriptions) }.forEach { item ->
                        val index = item.first
                        NavigationBarItem(
                            selected = tab == index,
                            onClick = { tab = index },
                            icon = { Icon(item.third, contentDescription = L.t(item.second.first, item.second.second)) },
                            label = { Text(L.t(item.second.first, item.second.second), fontSize = 11.sp) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = Accent, selectedTextColor = Accent,
                                unselectedIconColor = TextTertiary, unselectedTextColor = TextTertiary,
                                indicatorColor = Accent.copy(alpha = 0.12f)
                            )
                        )
                    }
                }
            }
        ) { padding ->
            Box(Modifier.padding(padding).fillMaxSize().background(Bg)) {
                when (tab) {
                    0 -> HomeScreen(running, starting, serviceError, uplink, downlink, revision, message, ::toggleVpn, { tab = 1 })
                    1 -> NodesScreen(revision, ::refresh, { if (!ClientConfig.uiHideAddNode) showAdd = true }, message = { message = it })
                    2 -> SubscriptionScreen(revision, ::refresh, message = { message = it })
                    else -> SettingsScreen(revision, ::refresh, running, updateRequest = updateRequest, onOpenFeedback = { showFeedback = true }, message = { message = it })
                }
                if (showAdd) {
                    AddNodeDialog(onClose = { showAdd = false }, onAdd = { node ->
                        Store.add(listOf(node)); refresh(); showAdd = false
                    })
                }
                forceUpdate?.let { update ->
                    AlertDialog(
                        onDismissRequest = {},
                        title = { Text(L.t("需要更新", "Update Required")) },
                        text = {
                            Text(L.t(
                                "当前版本 $currentVersion，最新版本 ${update.version}。更新后才能继续连接节点。",
                                "Current version $currentVersion. Latest version ${update.version}. Update before connecting."
                            ))
                        },
                        confirmButton = {
                            TextButton(onClick = {
                                UpdateInstaller.start(context, update.url, update.version)
                            }) { Text(L.t("下载更新", "Download Update")) }
                        },
                        dismissButton = null
                    )
                }
                message?.let {
                    Snackbar(
                        modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp),
                        action = { TextButton(onClick = { message = null }) { Text(L.t("知道了", "OK")) } }
                    ) { Text(it) }
                }
            }
        }
    }
}

@Composable
private fun GlassCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(24.dp))
            .background(
                Brush.linearGradient(
                    listOf(Color.White.copy(alpha = 0.075f), Surface.copy(alpha = 0.92f), Color(0xFF0B1310))
                )
            )
            .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(24.dp))
            .padding(18.dp),
        content = content
    )
}

@Composable
private fun HomeScreen(
    running: Boolean, starting: Boolean, error: String?, uplink: Long, downlink: Long,
    revision: Int, message: String?,
    toggle: () -> Unit, openNodes: () -> Unit
) {
    val node = remember(revision) { Store.selected() }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(Modifier.height(20.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(42.dp).clip(RoundedCornerShape(14.dp)).background(Accent.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
                Icon(Icons.Default.Shield, null, tint = Accent)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("MyVPN", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = TextPrimary)
                Text(L.t("私有连接，本地管理", "Private connection, locally managed"), fontSize = 12.sp, color = TextTertiary)
            }
            Text(
                if (running) L.t("已连接", "Connected") else L.t("未连接", "Disconnected"),
                color = if (running) Accent else TextSecondary, fontSize = 12.sp,
                modifier = Modifier.clip(CircleShape).background(Color.White.copy(alpha = 0.06f)).padding(horizontal = 10.dp, vertical = 6.dp)
            )
        }
        Spacer(Modifier.height(34.dp))
        Box(contentAlignment = Alignment.Center) {
            Box(
                Modifier.size(250.dp).clip(CircleShape)
                    .background(Brush.radialGradient(listOf(Accent.copy(alpha = 0.10f), Color.Transparent)))
                    .border(1.dp, Accent.copy(alpha = 0.10f), CircleShape)
            )
            Box(
                Modifier.size(184.dp).clip(CircleShape)
                    .background(Brush.linearGradient(listOf(Color.White.copy(alpha = 0.16f), Raised, Color(0xFF0D1613))))
                    .border(1.2.dp, if (running) Accent.copy(alpha = 0.55f) else Color.White.copy(alpha = 0.18f), CircleShape)
                    .clickable(onClick = toggle),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        if (running) Icons.Default.Shield else Icons.Default.PowerSettingsNew,
                        null, tint = if (running) Accent else TextSecondary, modifier = Modifier.size(42.dp)
                    )
                    Spacer(Modifier.height(10.dp))
                    Text(
                        if (running) L.t("点击断开", "Tap to Disconnect") else L.t("点击连接", "Tap to Connect"),
                        color = TextSecondary, fontSize = 13.sp, fontWeight = FontWeight.Medium
                    )
                }
            }
        }
        if (starting && !running) {
            Spacer(Modifier.height(10.dp))
            Text(L.t("正在启动 VPN…", "Starting VPN…"), color = Accent, fontSize = 13.sp)
        }
        if (!starting && !running && node == null) {
            Spacer(Modifier.height(10.dp))
            Text(L.t("未获取到节点：请检查网络，进节点页刷新", "No node loaded: check network and refresh Nodes"), color = Warning, fontSize = 12.sp)
        }
        if (!starting && !running && error != null) {
            Spacer(Modifier.height(10.dp))
            Text(error, color = Danger, fontSize = 12.sp)
        }
        Spacer(Modifier.height(30.dp))
        GlassCard(Modifier.clickable(onClick = openNodes)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).clip(RoundedCornerShape(14.dp)).background(Accent.copy(alpha = 0.10f)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Default.Dns, null, tint = Accent)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(L.t("当前节点", "Current Node"), fontSize = 12.sp, color = TextTertiary)
                    Text(node?.name ?: L.t("未选择节点", "No node selected"), fontSize = 16.sp, color = TextPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(node?.let { "${it.proto.label} · ${it.endpoint}" } ?: "", fontSize = 12.sp, color = TextSecondary)
                }
                Icon(Icons.Default.ChevronRight, null, tint = TextTertiary)
            }
        }
        Spacer(Modifier.height(14.dp))
        if (!ClientConfig.uiHideHomeStats) GlassCard {
            Text(L.t("实时流量", "Live Traffic"), fontSize = 13.sp, color = TextSecondary)
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceAround) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(L.t("下行", "Download"), fontSize = 12.sp, color = TextTertiary)
                    Text(formatRate(downlink), fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary)
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(L.t("上行", "Upload"), fontSize = 12.sp, color = TextTertiary)
                    Text(formatRate(uplink), fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary)
                }
            }
        }
        if (error != null) {
            Spacer(Modifier.height(14.dp))
            GlassCard {
                Text(L.t("连接诊断", "Diagnostics"), fontSize = 13.sp, color = Warning)
                Spacer(Modifier.height(6.dp))
                Text(error, fontSize = 12.sp, color = TextSecondary)
            }
        }
        if (message != null) {
            Spacer(Modifier.height(8.dp))
            Text(message, color = Warning, fontSize = 12.sp)
        }
        Spacer(Modifier.height(28.dp))
    }
}

@Composable
private fun NodesScreen(revision: Int, refresh: () -> Unit, add: () -> Unit, message: (String) -> Unit) {
    val nodes = remember(revision) { Store.nodes.toList() }
    var query by remember { mutableStateOf("") }
    val filtered = nodes.filter {
        query.isBlank() || it.name.contains(query, true) || it.server.contains(query, true)
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(L.t("节点", "Nodes"), fontSize = 28.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            if (!ClientConfig.uiHideAddNode) { FilledTonalButton(onClick = add) { Icon(Icons.Default.Add, null); Spacer(Modifier.width(4.dp)); Text(L.t("添加", "Add")) } }
        }
        OutlinedTextField(
            value = query, onValueChange = { query = it },
            placeholder = { Text(L.t("搜索节点", "Search nodes")) },
            singleLine = true, modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
            leadingIcon = { Icon(Icons.Default.Search, null) }
        )
        if (filtered.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(L.t("还没有节点\n去订阅页导入，或点击添加", "No nodes yet\nImport a subscription or add one"), color = TextTertiary)
            }
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(filtered, key = { it.id }) { node ->
                    val selected = Store.selectedId == node.id
                    GlassCard(
                        Modifier.clickable {
                            Store.selectedId = node.id; Store.save(); refresh()
                        }.border(
                            if (selected) 1.dp else 0.dp,
                            if (selected) Accent.copy(alpha = 0.5f) else Color.Transparent,
                            RoundedCornerShape(24.dp)
                        )
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(42.dp).clip(CircleShape).background(Accent.copy(alpha = 0.10f)), contentAlignment = Alignment.Center) {
                                Text(node.proto.label.take(2), color = Accent, fontWeight = FontWeight.Bold, fontSize = 11.sp)
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(node.name, color = TextPrimary, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(node.endpoint, color = TextSecondary, fontSize = 12.sp)
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Badge(node.proto.label)
                                    if (node.free) Badge(L.t("平台免费", "Free"))
                                    if (selected) Badge(L.t("已选", "Selected"))
                                }
                            }
                            if (!node.free) {
                                IconButton(onClick = { Store.delete(node); refresh() }) {
                                    Icon(Icons.Default.DeleteOutline, null, tint = TextTertiary)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Badge(text: String) {
    Text(
        text, fontSize = 10.sp, color = Accent,
        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(Accent.copy(alpha = 0.09f)).padding(horizontal = 6.dp, vertical = 3.dp)
    )
}

@Composable
private fun SubscriptionScreen(revision: Int, refresh: () -> Unit, message: (String) -> Unit) {
    var url by remember(revision) { mutableStateOf(Store.subscriptionURL) }
    var busy by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let { value ->
            if (value.startsWith("http://") || value.startsWith("https://")) {
                url = value; Store.subscriptionURL = value; Store.save(); refresh()
                message(L.t("已识别订阅链接", "Subscription link detected"))
            } else message(L.t("二维码不是订阅链接", "QR code is not a subscription link"))
        }
    }
    fun load() {
        if (url.isBlank()) { message(L.t("请先填写订阅地址", "Enter a subscription URL")); return }
        busy = true
        kotlin.concurrent.thread {
            runCatching { Net.fetchSubscription(url.trim()) }
                .onSuccess { list ->
                    Store.subscriptionURL = url.trim(); Store.replaceSubscription(list); refresh()
                    message(L.t("已更新 ${list.size} 个节点", "Updated ${list.size} nodes"))
                }
                .onFailure { message(it.message ?: L.t("订阅更新失败", "Subscription failed")) }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(L.t("订阅", "Subscription"), fontSize = 28.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            if (!ClientConfig.uiHideScanQr) IconButton(onClick = {
                val options = ScanOptions().setPrompt(L.t("扫描订阅二维码", "Scan subscription QR")).setBeepEnabled(false)
                scanner.launch(options)
            }) { Icon(Icons.Default.QrCodeScanner, null, tint = Accent) }
        }
        Spacer(Modifier.height(10.dp))
        GlassCard {
            Text(L.t("订阅地址", "Subscription URL"), color = TextPrimary, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = url, onValueChange = { url = it },
                modifier = Modifier.fillMaxWidth(), minLines = 2,
                placeholder = { Text("https://…") },
                textStyle = LocalTextStyle.current.copy(fontSize = 13.sp)
            )
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = {
                    Store.subscriptionURL = url.trim(); Store.save(); refresh()
                    message(L.t("订阅地址已保存", "Subscription saved"))
                }, modifier = Modifier.weight(1f)) { Text(L.t("保存", "Save")) }
                Button(onClick = ::load, enabled = !busy, modifier = Modifier.weight(1f)) {
                    if (busy) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                    else Text(L.t("刷新订阅", "Refresh"))
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        GlassCard {
            Text(L.t("订阅状态", "Subscription Status"), color = TextSecondary, fontSize = 13.sp)
            Spacer(Modifier.height(8.dp))
            Text(L.t("已导入 ${Store.nodes.count { it.sourceName == "订阅" }} 个节点", "${Store.nodes.count { it.sourceName == "订阅" }} imported nodes"), color = TextPrimary, fontSize = 18.sp)
            Text(L.t("支持 VLESS / VMess / Trojan / Shadowsocks / Hysteria2 和 Clash YAML", "Supports VLESS / VMess / Trojan / Shadowsocks / Hysteria2 and Clash YAML"), color = TextTertiary, fontSize = 12.sp)
        }
    }
}

@Composable
private fun SettingsScreen(revision: Int, refresh: () -> Unit, running: Boolean, updateRequest: Int = 0, onOpenFeedback: () -> Unit = {}, message: (String) -> Unit) {
    val context = LocalContext.current
    val scrollState = rememberScrollState()
    var showClear by remember { mutableStateOf(false) }
    var updateText by remember { mutableStateOf<String?>(null) }
    var updateNotes by remember { mutableStateOf<String?>(null) }
    fun checkUpdate() {
        updateText = "检查中..."
        kotlin.concurrent.thread {
            runCatching { Net.fetchLatestRelease() }
                .onSuccess { r ->
                    val current = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0" }.getOrDefault("0")
                    updateText = if (Net.compareVersion(r.version, current) > 0) L.t("发现新版本 v${r.version}", "New version v${r.version}") else L.t("当前已是最新版本 v$current", "Up to date v$current")
                    updateNotes = r.notes
                }
                .onFailure { updateText = it.message; updateNotes = null }
        }
    }
    LaunchedEffect(updateRequest) {
        if (updateRequest > 0) {
            checkUpdate()
            kotlinx.coroutines.delay(150)
            scrollState.animateScrollTo(650)
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(scrollState).padding(horizontal = 20.dp)) {
        Text(L.t("设置", "Settings"), fontSize = 28.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 16.dp))
        Spacer(Modifier.height(12.dp))
        GlassCard {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(L.t("问题反馈", "Feedback"), color = TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Text(L.t("遇到问题？发送反馈与诊断信息", "Report an issue with diagnostics"), color = TextSecondary, fontSize = 11.sp)
                }
                TextButton(onClick = onOpenFeedback) { Text(L.t("进入", "Open"), color = Accent) }
            }
        }
        Spacer(Modifier.height(12.dp))
        GlassCard {
            Text(L.t("分流模式", "Routing Mode"), color = TextSecondary, fontSize = 12.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RoutingMode.entries.forEach { mode ->
                    FilterChip(
                        selected = Store.settings.mode == mode,
                        onClick = {
                            Store.settings.mode = mode; Store.save(); refresh()
                            message(L.t("分流已切换，重连后生效", "Routing changed; reconnect to apply"))
                        },
                        label = { Text(L.t(mode.label, when (mode) { RoutingMode.RULE -> "Rule"; RoutingMode.GLOBAL -> "Global"; RoutingMode.DIRECT -> "Direct" })) }
                    )
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        GlassCard {
            Text(L.t("语言", "Language"), color = TextSecondary, fontSize = 12.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("system" to L.t("跟随系统", "System"), "zh" to "简体中文", "en" to "English").forEach { (value, label) ->
                    FilterChip(
                        selected = Store.settings.language == value,
                        onClick = {
                            Store.settings.language = value; Store.save(); L.en = value == "en" || (value == "system" && Locale.getDefault().language == "en"); refresh()
                        },
                        label = { Text(label) }
                    )
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        if (!ClientConfig.uiHideUpdateButton) GlassCard {
            Text(L.t("更新与补丁", "Updates & Patches"), color = TextSecondary, fontSize = 12.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = { checkUpdate() }) { Text(L.t("检查更新", "Check")) }
                OutlinedButton(onClick = {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/sunshuaibo/myvpn/releases")))
                }) { Text("GitHub Releases") }
            }
            updateText?.let { Text(it, color = TextSecondary, fontSize = 12.sp) }
            updateNotes?.takeIf { it.isNotBlank() }?.let { Text(it, color = TextSecondary, fontSize = 12.sp) }
        }
        Spacer(Modifier.height(12.dp))
        GlassCard {
            TextButton(onClick = { showClear = true }) {
                Text(L.t("清除本地数据", "Clear Local Data"), color = Danger)
            }
        }
        GlassCard {
            Text("MyVPN", color = TextPrimary, fontWeight = FontWeight.Bold)
            val appVersion = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).let { "${it.versionName} (${it.longVersionCode})" } }.getOrDefault("") 
            Text(L.t("版本 $appVersion", "Version $appVersion"), color = TextTertiary, fontSize = 12.sp)
            Text(L.t("sing-box Libbox · Android", "sing-box Libbox · Android"), color = TextTertiary, fontSize = 12.sp)
        }
        if (showClear) {
            AlertDialog(
                onDismissRequest = { showClear = false },
                title = { Text(L.t("清除本地数据？", "Clear local data?")) },
                text = { Text(L.t("将删除订阅、节点、设置和 VPN 配置，无法恢复。", "This deletes subscriptions, nodes, settings and VPN configuration.")) },
                confirmButton = {
                    TextButton(onClick = {
                        if (running) MyVpnService.stop(context)
                        Store.clear(); refresh(); showClear = false
                    }) { Text(L.t("清除", "Clear"), color = Danger) }
                },
                dismissButton = { TextButton(onClick = { showClear = false }) { Text(L.t("取消", "Cancel")) } }
            )
        }
    }
}

@Composable
private fun AddNodeDialog(onClose: () -> Unit, onAdd: (Node) -> Unit) {
    var name by remember { mutableStateOf("") }
    var server by remember { mutableStateOf("") }
    var port by remember { mutableStateOf("443") }
    var uuid by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(L.t("添加节点", "Add Node")) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text(L.t("名称", "Name")) }, singleLine = true)
                OutlinedTextField(server, { server = it }, label = { Text(L.t("服务器地址", "Server")) }, singleLine = true)
                OutlinedTextField(port, { port = it }, label = { Text(L.t("端口", "Port")) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                OutlinedTextField(uuid, { uuid = it }, label = { Text("UUID") }, singleLine = true)
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val p = port.toIntOrNull() ?: 443
                if (name.isNotBlank() && server.isNotBlank() && uuid.isNotBlank()) {
                    onAdd(Node(name = name, proto = Proto.VLESS, server = server, port = p, uuid = uuid, network = "tcp", tls = true))
                }
            }) { Text(L.t("保存", "Save")) }
        },
        dismissButton = { TextButton(onClick = onClose) { Text(L.t("取消", "Cancel")) } }
    )
}


private fun formatRate(bytesPerSecond: Long): String {
    if (bytesPerSecond <= 0) return "0 B/s"
    val units = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
    var value = bytesPerSecond.toDouble()
    var index = 0
    while (value >= 1024 && index < units.lastIndex) {
        value /= 1024; index++
    }
    return if (index == 0) "${value.toLong()} ${units[index]}"
    else String.format(Locale.US, "%.1f %s", value, units[index])
}
