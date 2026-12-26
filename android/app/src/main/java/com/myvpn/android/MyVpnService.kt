package com.myvpn.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.OsConstants
import androidx.core.app.NotificationCompat
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.InterfaceUpdateListener
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.LocalDNSTransport
import io.nekohasekai.libbox.NeighborUpdateListener
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.PlatformUser
import io.nekohasekai.libbox.RoutePrefixIterator
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import io.nekohasekai.libbox.WIFIState
import kotlinx.coroutines.flow.MutableStateFlow

object VpnState {
    val running = MutableStateFlow(false)
    val starting = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val uplink = MutableStateFlow(0L)
    val downlink = MutableStateFlow(0L)
    /** 已连接时切换节点/分流模式的重启窗口：旧核心静默停止→新核心启动期间保持"未离线"上报。 */
    @Volatile var switching: Boolean = false
}

class MyVpnService : VpnService(), CommandServerHandler {
    private var commandServer: CommandServer? = null
    private var commandClient: io.nekohasekai.libbox.CommandClient? = null
    private var coreThread: Thread? = null
    @Volatile private var coreGeneration = 0
    private var tun: ParcelFileDescriptor? = null
    private var platform: AndroidPlatform? = null
    @Volatile private var runningNodeId: String? = null
    @Volatile private var runningNodeName: String = "MyVPN"
    @Volatile private var runningNodeSnapshot: Node? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        Store.init(this)
        L.syncLanguage(this)
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopVpn()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_STOP_SILENT) {
            stopVpn(silent = true)
            return START_NOT_STICKY
        }
        CrashReporter.event(this, "service_on_start", "action=${intent?.action ?: "none"}")
        startForegroundCompat()
        val config = intent?.getStringExtra(EXTRA_CONFIG)
        val name = intent?.getStringExtra(EXTRA_NAME) ?: "MyVPN"
        val nodeId = intent?.getStringExtra(EXTRA_NODE_ID)
        if (config.isNullOrBlank()) {
            VpnState.error.value = L.t("缺少节点配置", "Node configuration is missing")
            VpnState.switching = false
            stopSelf()
            return START_NOT_STICKY
        }
        startCore(config, name, nodeId)
        return START_STICKY
    }

    private fun startCore(config: String, name: String, nodeId: String? = null) {
        runningNodeId = nodeId
        runningNodeName = name
        val previous = coreThread
        if (previous?.isAlive == true) {
            // 分流模式切换自动重启 / 快速重连：上一轮核心已在 stopVpn() 里 closeService 关闭，等旧线程退出再启动新实例
            runCatching { previous.join(1500) }
        }
        if (previous?.isAlive == true) {
            VpnState.starting.value = false
            VpnState.running.value = false
            VpnState.switching = false
            VpnState.error.value = L.t("VPN 正在重启，请稍后重试", "VPN is restarting. Please try again in a moment.")
            CrashReporter.event(this, "core_restart_busy", "")
            return
        }
        val generation = ++coreGeneration
        coreThread = kotlin.concurrent.thread(name = "myvpn-core-$generation") {
            try {
                CrashReporter.event(this, "core_loading")
                Libbox.touch()
                CrashReporter.event(this, "core_touch_done")
                val base = filesDir.absolutePath
                val working = "$base/working"
                java.io.File(working).mkdirs()
                val setup = SetupOptions().apply {
                    basePath = base
                    workingPath = working
                    tempPath = cacheDir.absolutePath
                    logMaxLines = 500
                    debug = false
                    fixAndroidStack = true
                    crashReportSource = "VpnService"
                    appVersion = "15"
                    appMarketingVersion = "1.0.14"
                    oomKillerEnabled = true
                    powerReportEnabled = false
                }
                Libbox.setup(setup)
                CrashReporter.event(this, "core_setup_done")
                platform = AndroidPlatform(this)
                CrashReporter.event(this, "core_platform_done")
                commandServer = Libbox.newCommandServer(this, platform)
                CrashReporter.event(this, "core_server_created")
                commandServer?.start()
                CrashReporter.event(this, "core_server_started")
                commandServer?.startOrReloadService(config, OverrideOptions())
                // 已被 stopVpn()/新一次重启取代：旧线程不得把 running 改回 true 或启动流量线程
                if (generation == coreGeneration) {
                    CrashReporter.event(this, "core_service_started")
                    startTrafficClient(generation)
                    DeviceHeartbeat.send(applicationContext, DeviceHeartbeat.isAppForeground(), true)
                    android.util.Log.d("MyVPN", "core started")
                    VpnState.running.value = true
                    VpnState.starting.value = false
                    VpnState.error.value = null
                    VpnState.switching = false
                    startTrafficReportThread(generation)
                    // 名称始终从 Store 当前节点解析（免费节点刷新可能已把旧名更新为后台上报的新名），不使用启动时的旧名快照
                    val displayName = Store.nodes.firstOrNull { it.id == runningNodeId }?.name?.takeIf { it.isNotBlank() } ?: name
                    runningNodeName = displayName
                    runningNodeSnapshot = pendingStartNode?.takeIf { it.id == runningNodeId }?.copy(name = displayName)
                        ?: Store.nodes.firstOrNull { it.id == runningNodeId }?.copy(name = displayName)
                    CrashReporter.event(this, "connect_success", "node=$displayName")
                    updateNotification(displayName)
                    // 真正成功启用该节点连上 VPN 后，异步上报完整节点配置（去重/后台开关在 Reporter 内处理，不阻塞连接）
                    val usedNode = Store.nodes.firstOrNull { it.id == runningNodeId } ?: Store.selected()
                    if (usedNode != null) UsedNodeReporter.reportAsync(applicationContext, usedNode)
                }
            } catch (e: Throwable) {
                if (generation == coreGeneration) {
                    CrashReporter.report(this, "vpn_start", e)
                    VpnState.running.value = false
                    VpnState.starting.value = false
                    VpnState.error.value = e.localizedMessage ?: L.t("VPN 启动失败", "VPN failed to start")
                    CrashReporter.event(this, "connect_failed", e.localizedMessage ?: "VPN 启动失败")
                    android.os.Handler(mainLooper).post { stopVpn() }
                }
            }
        }
        android.os.Handler(mainLooper).postDelayed({
            if (generation == coreGeneration && VpnState.starting.value && !VpnState.running.value) {
                VpnState.starting.value = false
                VpnState.error.value = L.t("VPN 核心启动超时（20 秒），请查看后台事件", "VPN core startup timed out (20s). Check background events.")
                CrashReporter.event(this, "core_timeout", "starting still true")
                CrashReporter.event(this, "connect_failed", "VPN 核心启动超时（20 秒）")
                stopVpn()
            }
        }, 20_000)
    }

    private fun startTrafficClient(generation: Int) {
        kotlin.concurrent.thread {
            runCatching {
                val options = io.nekohasekai.libbox.CommandClientOptions().apply {
                    statusInterval = 1_000_000_000L
                    addCommand(Libbox.CommandStatus)
                    addCommand(Libbox.CommandConnections)
                }
                commandClient = Libbox.newCommandClient(TrafficHandler(applicationContext), options).also { it.connect() }
            }.onFailure { android.util.Log.w("MyVPN", "traffic client failed", it) }
        }
        // 后台 VPN 心跳：运行在前台服务进程（独立于 Activity，App 退后台/Activity 销毁不会停止该线程）；带核心代际校验避免自动重启后旧线程重复上报。
        // 每次发送 vpnConnected 都取真实 VpnState.running.value；回前台由 MainActivity.onResume→DeviceHeartbeat.setAppForeground(true) 立即补发一次。
        kotlin.concurrent.thread(name = "myvpn-vpn-heartbeat-$generation") {
            heartbeat@ while (generation == coreGeneration && VpnState.running.value) {
                val connected = VpnState.running.value
                if (!connected) break
                DeviceHeartbeat.send(applicationContext, DeviceHeartbeat.isAppForeground(), connected)
                val seconds = ClientConfig.vpnHeartbeatIntervalSeconds.coerceIn(5, 3600)
                var remaining = seconds * 1000L
                // 分段休眠：每 ≤1s 检查是否断开/被新一轮重启取代；Doze 冻结 CPU 后恢复时也会尽快补发下一次心跳
                while (remaining > 0L && generation == coreGeneration && VpnState.running.value) {
                    val step = minOf(remaining, 1000L)
                    try { Thread.sleep(step) } catch (_: InterruptedException) { break@heartbeat }
                    remaining -= step
                }
            }
        }
        kotlin.concurrent.thread(name = "myvpn-domain-flush-$generation") {
            flush@ while (generation == coreGeneration && VpnState.running.value) {
                if (VpnState.running.value) {
                DomainStats.flush(applicationContext)
                Announcements.poll(applicationContext)
                // 平台免费节点定时同步（VPN 运行期间也生效；ETag 304/内容未变不碰 Store，不重启/不断当前隧道）
                if (FreeNodesSync.isDue()) {
                    val freeOutcome = runCatching { FreeNodesSync.fetch(applicationContext) }.onFailure {
                        android.util.Log.w("MyVPN", "free sync service fetch failed: ${it.message}")
                    }.getOrNull()
                    if (freeOutcome is FreeNodesFetch.Changed) {
                        android.os.Handler(mainLooper).post {
                            runCatching {
                                FreeNodesSync.applyIfChanged(applicationContext, freeOutcome) {
                                    refreshNodeNameIfRunning()
                                }
                            }.onFailure { android.util.Log.w("MyVPN", "free sync service apply failed: ${it.message}") }
                        }
                    }
                }
                SystemNotifications.poll(applicationContext) { _ ->
                        android.os.Handler(mainLooper).post {
                            if (VpnState.running.value) stopVpn()
                        }
                    }
                }
                if (ForceUpdatePolicy.required(applicationContext)) {
                    android.os.Handler(mainLooper).post {
                        if (VpnState.running.value) {
                            Notifications.post(
                                applicationContext,
                                Notifications.UPDATE_ID,
                                Notifications.CHANNEL_UPDATE,
                            L.t("MyVPN 需要更新", "MyVPN update required"),
                            L.t("当前版本低于最低支持版本 ${ForceUpdatePolicy.minimumVersion()}", "This version is below the minimum supported version ${ForceUpdatePolicy.minimumVersion()}")
                            )
                            stopVpn()
                        }
                    }
                }
                val interval = ClientConfig.nodeCheckIntervalSeconds.coerceIn(3, 3600) * 1000L
                var remaining = interval
                while (remaining > 0L && generation == coreGeneration && VpnState.running.value) {
                    val step = minOf(remaining, 1000L)
                    try { Thread.sleep(step) } catch (_: InterruptedException) { break@flush }
                    remaining -= step
                }
            }
        }
    }

    /** VPN 运行期间每秒检查实时流量上报是否到期；仅上报增量，不阻塞设备/VPN 心跳与在线判定。 */
    private fun startTrafficReportThread(generation: Int) {
        runCatching { TrafficReporter.resetTrafficBaseline() }
        kotlin.concurrent.thread(name = "myvpn-traffic-report-$generation") {
            while (generation == coreGeneration && VpnState.running.value) {
                runCatching { TrafficReporter.reportTick(applicationContext) }
                    .onFailure { android.util.Log.w("MyVPN", "traffic report tick failed: ${it.message}") }
                try { Thread.sleep(1000L) } catch (_: InterruptedException) { break }
            }
        }
    }

    private fun stopVpn(silent: Boolean = false) {
        // 使正在启动/在途的核心线程失效（重启/断开后旧线程不能再把状态置为已连接）
        coreGeneration++
        val wasRunning = VpnState.running.value
        DomainStats.stop(applicationContext)
        runCatching { commandClient?.disconnect() }
        commandClient = null
        VpnState.uplink.value = 0
        VpnState.downlink.value = 0
        runCatching { commandServer?.closeService() }
        runCatching { commandServer?.close() }
        commandServer = null
        runCatching { tun?.close() }
        tun = null
        VpnState.running.value = false
        VpnState.starting.value = false
        runningNodeSnapshot = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        if (wasRunning && !silent) {
            // 只有真正断开（stopVpn/onRevoke/失败/超时/用户停止）才显式上报 vpnConnected=false；后台 onPause 不会触发这里
            // lead 新需求：附带 vpnExplicitOff=true，服务端立即清 last_vpn_at（无需等 onlineTimeout 90s）
            DeviceHeartbeat.send(applicationContext, DeviceHeartbeat.isAppForeground(), false, vpnExplicitOff = true)
            Notifications.post(this, Notifications.STATUS_DISCONNECTED_ID, Notifications.CHANNEL_STATUS, "MyVPN", L.t("VPN 已断开", "VPN disconnected"))
        }
        if (!silent) VpnState.switching = false
        stopSelf()
    }

    override fun onRevoke() {
        stopVpn()
        super.onRevoke()
    }

    override fun onDestroy() {
        val wasCurrent = instance === this
        if (wasCurrent) instance = null
        runCatching { commandClient?.disconnect() }
        commandClient = null
        VpnState.uplink.value = 0
        VpnState.downlink.value = 0
        runCatching { commandServer?.closeService() }
        runCatching { commandServer?.close() }
        runCatching { tun?.close() }
        commandServer = null
        tun = null
        // 快速重启时旧服务 onDestroy 可能晚于新服务 onCreate：只有仍是当前活动实例才允许清全局 VpnState
        if (wasCurrent) {
            VpnState.running.value = false
            VpnState.starting.value = false
            VpnState.switching = false
            runningNodeSnapshot = null
        }
        super.onDestroy()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL, L.t("VPN 连接", "VPN connection"), NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
        Notifications.ensureChannels(this)
    }

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.appicon)
            .setContentTitle("MyVPN")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    private fun startForegroundCompat() {
        val n = notification(L.t("正在连接…", "Connecting…"))
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, n)
        }
    }

    private fun updateNotification(name: String) {
        android.util.Log.d("MyVPN", "notification node name=$name")
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(L.t("已连接 · $name", "Connected · $name")))
        Notifications.post(this, Notifications.STATUS_CONNECTED_ID, Notifications.CHANNEL_STATUS, "MyVPN", L.t("VPN 已连接 · $name", "VPN connected · $name"))
    }

    override fun serviceReload() {}
    override fun serviceStop() { stopVpn() }
    override fun connectSSHAgent(): Int = -1
    override fun getSystemProxyStatus(): SystemProxyStatus = SystemProxyStatus()
    override fun setSystemProxyEnabled(enabled: Boolean) {}
    override fun triggerNativeCrash() {}
    override fun writeDebugMessage(message: String?) {}

    fun newTunBuilder(): Builder = Builder()
    fun attachTun(pfd: ParcelFileDescriptor) { tun = pfd }

    companion object {
        @Volatile private var instance: MyVpnService? = null
        @Volatile private var pendingStartNode: Node? = null
        private const val CHANNEL = "myvpn"
        private const val NOTIFICATION_ID = 1
        const val ACTION_STOP = "com.myvpn.android.STOP"
        const val ACTION_STOP_SILENT = "com.myvpn.android.STOP_SILENT"
        const val EXTRA_CONFIG = "config"
        const val EXTRA_NAME = "name"
        const val EXTRA_NODE_ID = "nodeId"

        /** 首页当前节点展示：运行中使用启动时的节点快照（免费节点下架移除后仍显示当前隧道节点）。 */
        fun currentRunningNode(): Node? = instance?.runningNodeSnapshot

        /** 批量测速临时核心拨号 socket 保护：VPN 正在运行时用活动 VpnService.protect(fd) 避免测速流量回环。 */
        fun protectSocket(fd: Int): Boolean {
            val svc = instance ?: return true
            return runCatching { svc.protect(fd) }.getOrDefault(true)
        }

        /**
         * 免费/订阅刷新后节点显示名可能被后台改写：若正在连接的就是该节点（按稳定 id 查找），
         * 把服务通知/状态通知里的旧名快照更新为新名；不重启隧道、不改 selectedId。
         * 仅 VpnState.running 且服务实例存在时执行；未连接/进程被杀时没有旧通知需要刷新。
         */
        fun refreshNodeNameIfRunning() {
            val svc = instance ?: return
            if (!VpnState.running.value) return
            val id = svc.runningNodeId ?: return
            val current = Store.nodes.firstOrNull { it.id == id }?.name?.takeIf { it.isNotBlank() } ?: return
            if (current == svc.runningNodeName) return
            svc.runningNodeName = current
            svc.runningNodeSnapshot = svc.runningNodeSnapshot?.copy(name = current)
            svc.updateNotification(current)
            android.util.Log.d("MyVPN", "node renamed while connected: id=$id name=$current")
        }

        fun start(context: Context, node: Node) {
            val config = ConfigBuilder.build(node, Store.settings.mode, context.filesDir.absolutePath + "/singbox.log", Store.settings)
            Store.selectedId = node.id
            Store.save()
            pendingStartNode = node.copy()
            val eff = TunnelSettingsPolicy.effective(Store.settings)
            android.util.Log.d("MyVPN", "start config routing=${eff.mode.name} node=${node.name} bypassPrivate=${eff.bypassPrivate} enableIpv6=${eff.enableIpv6} dohHost=${TunnelSettingsPolicy.parseDohEndpoint(eff.dohUrl).host} localDns=${eff.localDns}")
            VpnState.starting.value = true
            VpnState.error.value = null
            val intent = Intent(context, MyVpnService::class.java)
                .putExtra(EXTRA_CONFIG, config)
                .putExtra(EXTRA_NAME, node.name)
                .putExtra(EXTRA_NODE_ID, node.id)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (e: Throwable) {
                VpnState.starting.value = false
                VpnState.error.value = e.localizedMessage ?: L.t("无法启动 VPN 服务", "Couldn't start the VPN service")
                CrashReporter.report(context, "service_start", e)
                throw e
            }
        }

        fun stop(context: Context, silent: Boolean = false) {
            context.startService(Intent(context, MyVpnService::class.java).setAction(if (silent) ACTION_STOP_SILENT else ACTION_STOP))
        }
    }
}

private class AndroidPlatform(private val service: MyVpnService) : PlatformInterface {
    override fun openTun(options: TunOptions): Int {
        val builder = service.newTunBuilder()
            .setSession("MyVPN")
            .setMtu(if (options.mtu > 0) options.mtu else 1400)
            .addAddress("172.19.0.1", 30)
            .addRoute("0.0.0.0", 0)
            .allowFamily(OsConstants.AF_INET)
            .allowFamily(OsConstants.AF_INET6)
        runCatching { builder.addDnsServer("1.1.1.1") }
        runCatching {
            options.dnsServerAddress?.let { it ->
                while (it.hasNext()) builder.addDnsServer(it.next())
            }
        }
        runCatching {
            options.inet4Address?.let {
                while (it.hasNext()) {
                    val p = it.next(); builder.addAddress(p.address(), p.prefix())
                }
            }
        }
        runCatching {
            options.inet6Address?.let {
                var hasIpv6 = false
                while (it.hasNext()) {
                    val p = it.next(); hasIpv6 = true; builder.addAddress(p.address(), p.prefix())
                }
                if (hasIpv6) runCatching { builder.addRoute("::", 0) }
            }
        }
            val pfd = builder.establish() ?: throw IllegalStateException(L.t("VpnService.establish 失败", "VpnService.establish failed"))
        service.attachTun(pfd)
        return pfd.fd
    }

    override fun autoDetectInterfaceControl(fd: Int) {
        val ok = service.protect(fd)
        android.util.Log.d("MyVPN", "protect fd=$fd ok=$ok")
    }
    override fun includeAllNetworks(): Boolean = false
    override fun underNetworkExtension(): Boolean = false
    override fun usePlatformAutoDetectInterfaceControl(): Boolean = true
    override fun usePlatformBridge(): Boolean = false
    override fun usePlatformShell(): Boolean = false
    override fun registerMyInterface(name: String) {}
    override fun clearDNSCache() {}
    override fun closeDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {}
    override fun startDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {
        val cm = service.getSystemService(android.content.Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
        val network = cm.activeNetwork
        val props = network?.let { cm.getLinkProperties(it) }
        val name = props?.interfaceName ?: "wlan0"
        val index = runCatching { java.net.NetworkInterface.getByName(name)?.index ?: 0 }.getOrDefault(0)
        android.util.Log.d("MyVPN", "default interface=$name index=$index")
        listener.updateDefaultInterface(name, index, false, false)
    }
    override fun closeNeighborMonitor(listener: NeighborUpdateListener) {}
    override fun startNeighborMonitor(listener: NeighborUpdateListener) {}
    override fun readWIFIState(): WIFIState = WIFIState("", "")
    override fun getInterfaces(): io.nekohasekai.libbox.NetworkInterfaceIterator {
        val list = mutableListOf<io.nekohasekai.libbox.NetworkInterface>()
        runCatching {
            val interfaces = java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            for (ni in interfaces) {
                if (!ni.isUp || ni.isLoopback) continue
                val item = io.nekohasekai.libbox.NetworkInterface()
                item.index = ni.index
                item.name = ni.name
                item.mtu = runCatching { ni.mtu }.getOrDefault(1500)
                item.type = if (ni.name.startsWith("wlan")) io.nekohasekai.libbox.Libbox.InterfaceTypeWIFI
                    else io.nekohasekai.libbox.Libbox.InterfaceTypeOther
                item.flags = 1
                item.metered = false
                item.addresses = StringListIterator(
                    ni.interfaceAddresses.mapNotNull { interfaceAddress ->
                        val host = interfaceAddress.address?.hostAddress?.substringBefore('%') ?: return@mapNotNull null
                        "$host/${interfaceAddress.networkPrefixLength}"
                    }
                )
                item.dnsServer = StringListIterator(emptyList())
                item.gateway = StringListIterator(emptyList())
                list.add(item)
            }
        }
        return object : io.nekohasekai.libbox.NetworkInterfaceIterator {
            private var i = 0
            override fun hasNext() = i < list.size
            override fun next() = list[i++]
        }
    }
    override fun findConnectionOwner(ipProtocol: Int, sourceAddress: String, sourcePort: Int, destinationAddress: String, destinationPort: Int): io.nekohasekai.libbox.ConnectionOwner =
        throw UnsupportedOperationException()
    override fun lookupUser(username: String): PlatformUser = PlatformUser()
    override fun lookupSFTPServer(): String? = null
    override fun readSystemSSHHostKey(): String? = null
    override fun openShellSession(user: PlatformUser?, command: String?, args: StringIterator?, cwd: String?, width: Int, height: Int): io.nekohasekai.libbox.ShellSession =
        throw UnsupportedOperationException()
    override fun createBridge(options: io.nekohasekai.libbox.BridgeOptions): io.nekohasekai.libbox.BridgeSession =
        throw UnsupportedOperationException()
    override fun localDNSTransport(): LocalDNSTransport? = null
    override fun tailscaleHostname(): String? = null
    override fun sendNotification(notification: io.nekohasekai.libbox.Notification) {}
    override fun cancelNotification(identifier: String?, typeID: Int) {}
    override fun checkPlatformShell() {}
}


private class TrafficHandler(private val context: android.content.Context) : io.nekohasekai.libbox.CommandClientHandler {
    override fun writeStatus(status: io.nekohasekai.libbox.StatusMessage) {
        if (status.trafficAvailable) {
            VpnState.uplink.value = status.uplink
            VpnState.downlink.value = status.downlink
            TrafficReporter.updateTraffic(context, status.uplinkTotal, status.downlinkTotal)
        }
    }
    override fun clearLogs() {}
    override fun connected() {}
    override fun disconnected(message: String?) {}
    override fun initializeClashMode(modeList: io.nekohasekai.libbox.StringIterator?, currentMode: String?) {}
    override fun setDefaultLogLevel(level: Int) {}
    override fun updateClashMode(newMode: String?) {}
    private val connectionHosts = mutableMapOf<String, String>()

    override fun writeConnectionEvents(events: io.nekohasekai.libbox.ConnectionEvents?) {
        val iterator = events?.iterator() ?: return
        while (iterator.hasNext()) {
            val event = iterator.next()
            val connection = event.connection
            val host = when (event.type.toLong()) {
                Libbox.ConnectionEventNew -> {
                    val value = connection?.domain?.takeIf { it.isNotBlank() } ?: connection?.destination
                    if (!value.isNullOrBlank()) connectionHosts[event.id] = value
                    value
                }
                else -> connectionHosts[event.id] ?: connection?.domain ?: connection?.destination
            }
            if (host.isNullOrBlank()) continue
            val newRequest = event.type.toLong() == Libbox.ConnectionEventNew
            android.util.Log.d("MyVPN", "conn host=$host up=${event.uplinkDelta} down=${event.downlinkDelta} type=${event.type}")
            DomainStats.record(context, host, event.uplinkDelta, event.downlinkDelta, newRequest)
            if (event.type.toLong() == Libbox.ConnectionEventClosed) connectionHosts.remove(event.id)
        }
    }

    override fun writeGroups(groups: io.nekohasekai.libbox.OutboundGroupIterator?) {}
    override fun writeLogs(logs: io.nekohasekai.libbox.LogIterator?) {}
    override fun writeOutbounds(outbounds: io.nekohasekai.libbox.OutboundGroupItemIterator?) {}
}


private class StringListIterator(private val values: List<String>) : StringIterator {
    private var index = 0
    override fun hasNext() = index < values.size
    override fun len() = values.size - index
    override fun next() = values[index++]
}
