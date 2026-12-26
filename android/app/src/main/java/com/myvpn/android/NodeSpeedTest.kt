package com.myvpn.android

import android.content.Context
import android.net.ConnectivityManager
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.InterfaceUpdateListener
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.LocalDNSTransport
import io.nekohasekai.libbox.NeighborUpdateListener
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.PlatformUser
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import io.nekohasekai.libbox.WIFIState
import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.SocketTimeoutException
import java.net.URL

enum class SpeedStatus { TESTING, OK, TIMEOUT, FAILED, UNSUPPORTED, UNTESTED }

enum class SpeedTestMode { FULL, LATENCY_ONLY, THROUGHPUT_ONLY }

data class SpeedTestResult(
    val status: SpeedStatus,
    val delayMs: Int? = null,
    val downMbps: Double? = null,
    val upMbps: Double? = null,
    val downDetail: String? = null,
    val upDetail: String? = null,
    val detail: String? = null,
)

private data class SpeedTestOptions(
    val latencyUrl: String,
    val downloadUrl: String,
    val uploadUrl: String,
    val durationSeconds: Int,
    val maxBytes: Long,
    val maxConcurrent: Int,
) {
    companion object {
        /** 全部来自后台 speedTest 配置；客户端不写死测速地址。 */
        fun fromConfig(): SpeedTestOptions {
            val download = ClientConfig.speedTestDownloadUrl.trim()
            val upload = ClientConfig.speedTestUploadUrl.trim()
            val latency = ClientConfig.speedTestLatencyTestUrl.trim().ifBlank { download }.ifBlank { upload }
            return SpeedTestOptions(
                latency, download, upload,
                durationSeconds = ClientConfig.speedTestDurationSeconds.coerceIn(1, 60),
                maxBytes = ClientConfig.speedTestMaxBytes.coerceIn(1024L, 50_000_000L),
                maxConcurrent = ClientConfig.speedTestMaxConcurrent.coerceIn(1, 16),
            )
        }
    }
}

private data class SpeedMetric(val mbps: Double?, val detail: String?)

/**
 * 单节点 / 批量节点测速共用一套临时 libbox 核心：
 * - 无 TUN 入站 + 独立 Clash API(19091)，每节点一个本地 mixed 入站(19092+i) 经路由规则绑定对应出站；
 * - 延迟：Clash API `/proxies/{tag}/delay` → sing-box URLTest（真实协议握手，hysteria2 走 QUIC）；
 * - 下行：经本地 mixed 入站 HTTP 代理 GET 后台 downloadUrl，读 durationSeconds 或 maxBytes 先到者算 Mbps；
 * - 上行：经同一代理 POST raw binary 到后台 uploadUrl 写 durationSeconds 或 maxBytes 先到者算 Mbps；
 * - 批量/单节点严格串行：按传入列表顺序逐个节点测完（延迟→下行→上行）再测下一个；不并发测多节点；
 * - 批量结束（未取消/未失败）后置 sortByLatency，节点页按延迟升序展示（超时/失败排最后）；
 * - 单节点可取消、完成后注销临时核心；进度按完成节点数 x/y。
 */
object NodeSpeedTest {
    const val CLASH_PORT = 19091
    const val CLASH_SECRET = "myvpn-speedtest"
    const val INBOUND_PORT_BASE = 19092
    private const val LATENCY_TIMEOUT_MS = 5000

    val running = mutableStateOf(false)
    val completed = mutableStateOf(0)
    val latencyCompleted = mutableStateOf(0)
    val total = mutableStateOf(0)
    val phase = mutableStateOf("idle")      // idle | latency | throughput
    val error = mutableStateOf<String?>(null)
    val results = mutableStateMapOf<String, SpeedTestResult>()
    /** 仅批量测速成功完成后置 true：节点页按延迟升序展示（超时/失败/未测排最后）；新一轮测速/清除时复位。 */
    val sortByLatency = mutableStateOf(false)

    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile private var active = false
    @Volatile private var cancelled = false
    @Volatile private var clearAfterFinish = false

    fun start(context: Context, allNodes: List<Node>, mode: SpeedTestMode = SpeedTestMode.FULL, sortAfter: Boolean = false) {
        if (active || running.value) return
        val nodes = allNodes.distinctBy { it.id }
        if (nodes.isEmpty()) return
        val appContext = context.applicationContext
        active = true
        cancelled = false
        clearAfterFinish = false
        error.value = null
        results.clear()
        nodes.forEach { results[it.id] = SpeedTestResult(SpeedStatus.TESTING) }
        total.value = nodes.size
        completed.value = 0
        latencyCompleted.value = 0
        sortByLatency.value = false
        phase.value = if (mode == SpeedTestMode.THROUGHPUT_ONLY) "throughput" else "latency"
        running.value = true
        kotlin.concurrent.thread(name = "myvpn-speedtest-control") { runAll(appContext, nodes, mode, sortAfter) }
    }

    fun cancel() {
        if (!running.value) return
        cancelled = true
        android.util.Log.d("MyVPN", "speedtest cancel requested completed=${completed.value}/${total.value} latency=${latencyCompleted.value}/${total.value} phase=${phase.value}")
    }

    fun clear() {
        if (active || running.value) return
        results.clear()
        completed.value = 0
        latencyCompleted.value = 0
        total.value = 0
        error.value = null
        sortByLatency.value = false
    }

    /** 离开节点页：取消进行中的测试并清空进度/延迟/排序；已完成的立即清空，进行中的在核心清理结束后清空。 */
    fun leaveNodesPage() {
        cancelled = true
        if (!active && !running.value) {
            clear()
            return
        }
        clearAfterFinish = true
        android.util.Log.d("MyVPN", "speedtest leave nodes page: cancel and clear")
    }

    private fun setPhase(value: String) {
        if (!cancelled) mainHandler.post { if (!cancelled) phase.value = value }
    }

    private fun runAll(context: Context, nodes: List<Node>, mode: SpeedTestMode, sortAfter: Boolean) {
        var server: CommandServer? = null
        var failure: String? = null
        try {
            // 每次测速前读取后台公开 /api/client-config 的 speedTest（实时生效）；失败则沿用上次成功值/默认值
            runCatching { ClientConfig.refreshSpeedTestFromBackend() }.onFailure {
                android.util.Log.w("MyVPN", "speedtest config refresh failed: ${it.message}")
            }
            val options = SpeedTestOptions.fromConfig()
            if (!ClientConfig.speedTestEnabled) throw IllegalStateException(L.t("后台已关闭测速功能", "Speed test is disabled by server"))
            if (mode == SpeedTestMode.THROUGHPUT_ONLY) {
                if (options.downloadUrl.isBlank() && options.uploadUrl.isBlank()) throw IllegalStateException(L.t("后台未配置吞吐量测速地址", "Throughput test URL is not configured"))
            } else if (options.latencyUrl.isBlank()) {
                throw IllegalStateException(L.t("后台未配置测速地址", "Speed test URL is not configured"))
            }
            android.util.Log.d("MyVPN", "speedtest start nodes=${nodes.size} mode=$mode serial=true latencyUrl=${options.latencyUrl} downloadUrl=${options.downloadUrl} uploadUrl=${options.uploadUrl} duration=${options.durationSeconds}s maxBytes=${options.maxBytes} configMaxConcurrent=${options.maxConcurrent}")
            ensureLibboxSetup(context)
            val invalid = nodes.filter { !it.valid }
            invalid.forEach { setInvalidResult(it, mode) }
            val valid = nodes.filter { it.valid }
            if (valid.isNotEmpty()) {
                val config = ConfigBuilder.buildSpeedTest(valid)
                server = Libbox.newCommandServer(SpeedTestServerHandler(), SpeedTestPlatform(context))
                server.startOrReloadService(config, OverrideOptions())
                if (!waitForClashApi(7000)) throw IllegalStateException("测速核心启动超时")
                android.util.Log.d("MyVPN", "speedtest core ready clash=$CLASH_PORT inboundBase=$INBOUND_PORT_BASE nodes=${valid.size} serial=true mode=$mode")

                // 严格串行：按传入可见列表顺序逐个节点测完（延迟→下行→上行），再进入下一个节点
                for (i in valid.indices) {
                    if (cancelled) break
                    val node = valid[i]
                    when (mode) {
                        SpeedTestMode.LATENCY_ONLY -> {
                            setPhase("latency")
                            val latency = testLatencyGet(i, options.latencyUrl)
                            if (!cancelled) setLatencyResult(node, latency, markComplete = true)
                        }
                        SpeedTestMode.THROUGHPUT_ONLY -> {
                            setPhase("throughput")
                            val throughput = testThroughput(i, options)
                            if (!cancelled) setThroughputOnlyResult(node, throughput)
                        }
                        SpeedTestMode.FULL -> {
                            setPhase("latency")
                            val latency = testLatencyGet(i, options.latencyUrl)
                            if (cancelled) break
                            val hasThroughput = options.downloadUrl.isNotBlank()
                            val latencyOk = latency.status == SpeedStatus.OK
                            setLatencyResult(node, latency, markComplete = !latencyOk || !hasThroughput)
                            if (latencyOk && hasThroughput && !cancelled) {
                                setPhase("throughput")
                                val throughput = testThroughput(i, options)
                                if (!cancelled) setThroughputResult(node, throughput)
                            }
                        }
                    }
                }
            }
        } catch (e: Throwable) {
            if (!cancelled) {
                failure = e.localizedMessage ?: e.javaClass.simpleName
                android.util.Log.w("MyVPN", "speedtest failed error=$failure", e)
            }
        } finally {
            runCatching { server?.closeService() }
            runCatching { server?.close() }
            runCatching { restoreLibboxSetupForVpn(context) }
        }
        mainHandler.post {
            if (failure != null) {
                error.value = failure
                nodes.forEach { node ->
                    if (results[node.id]?.status == SpeedStatus.TESTING) {
                        results[node.id] = SpeedTestResult(SpeedStatus.FAILED, detail = failure)
                    }
                }
                latencyCompleted.value = nodes.size
                completed.value = nodes.size
            } else if (cancelled) {
                if (sortAfter) {
                    // 取消批量：已测保留；未开始/未完成节点标「未测」排最后；仍按延迟排序展示
                    nodes.forEach { node ->
                        if (results[node.id]?.status == SpeedStatus.TESTING) {
                            results[node.id] = SpeedTestResult(SpeedStatus.UNTESTED, detail = "已取消")
                        }
                    }
                    sortByLatency.value = true
                } else {
                    results.entries.removeAll { it.value.status == SpeedStatus.TESTING }
                }
                completed.value = results.values.count { it.status != SpeedStatus.TESTING }
            } else {
                nodes.forEach { node ->
                    if (results[node.id]?.status == SpeedStatus.TESTING) {
                        results[node.id] = SpeedTestResult(SpeedStatus.FAILED, detail = "未完成")
                    }
                }
                latencyCompleted.value = nodes.size
                completed.value = nodes.size
            }
            if (sortAfter && failure == null && !cancelled) sortByLatency.value = true
            running.value = false
            phase.value = "idle"
            active = false
            val summary = results.values.groupingBy { it.status }.eachCount()
            android.util.Log.d("MyVPN", "speedtest finished cancelled=$cancelled failure=$failure sorted=${sortByLatency.value} summary=$summary")
            if (clearAfterFinish) {
                results.clear()
                completed.value = 0
                latencyCompleted.value = 0
                total.value = 0
                error.value = null
                sortByLatency.value = false
                clearAfterFinish = false
            }
        }
    }

    private fun setInvalidResult(node: Node, mode: SpeedTestMode) {
        mainHandler.post {
            if (results[node.id]?.status == SpeedStatus.TESTING) {
                results[node.id] = SpeedTestResult(SpeedStatus.UNSUPPORTED, detail = "节点配置不完整")
                latencyCompleted.value = minOf(total.value, latencyCompleted.value + 1)
                completed.value = minOf(total.value, completed.value + 1)
            }
            android.util.Log.d("MyVPN", "speedtest node=${node.id} name=${node.name} mode=$mode status=UNSUPPORTED detail=节点配置不完整")
        }
    }

    private fun setLatencyResult(node: Node, res: SpeedTestResult, markComplete: Boolean) {
        mainHandler.post {
            if (results[node.id]?.status == SpeedStatus.TESTING) {
                results[node.id] = res
                latencyCompleted.value = minOf(total.value, latencyCompleted.value + 1)
                if (markComplete) completed.value = minOf(total.value, completed.value + 1)
            }
            android.util.Log.d("MyVPN", "speedtest latency node=${node.id} name=${node.name} status=${res.status} delay=${res.delayMs} detail=${res.detail?.take(160)}")
        }
    }

    private fun setThroughputResult(node: Node, tp: ThroughputResult) {
        mainHandler.post {
            val current = results[node.id]
            if (current?.status == SpeedStatus.OK) {
                results[node.id] = current.copy(
                    downMbps = tp.downMbps, upMbps = tp.upMbps,
                    downDetail = tp.downDetail, upDetail = tp.upDetail,
                )
                completed.value = minOf(total.value, completed.value + 1)
            }
            android.util.Log.d("MyVPN", "speedtest throughput node=${node.id} name=${node.name} downMbps=${tp.downMbps} upMbps=${tp.upMbps} downDetail=${tp.downDetail} upDetail=${tp.upDetail}")
        }
    }

    private fun setThroughputOnlyResult(node: Node, tp: ThroughputResult) {
        mainHandler.post {
            if (results[node.id]?.status == SpeedStatus.TESTING) {
                val success = tp.downMbps != null || tp.upMbps != null
                val err = listOfNotNull(tp.downDetail, tp.upDetail).joinToString("; ").ifBlank { "吞吐量测试失败" }
                results[node.id] = SpeedTestResult(
                    status = if (success) SpeedStatus.OK else SpeedStatus.FAILED,
                    delayMs = null, downMbps = tp.downMbps, upMbps = tp.upMbps,
                    downDetail = tp.downDetail, upDetail = tp.upDetail,
                    detail = if (success) "throughput" else err,
                )
                completed.value = minOf(total.value, completed.value + 1)
            }
            android.util.Log.d("MyVPN", "speedtest throughput-only node=${node.id} name=${node.name} downMbps=${tp.downMbps} upMbps=${tp.upMbps} downDetail=${tp.downDetail} upDetail=${tp.upDetail}")
        }
    }

    private fun ensureLibboxSetup(context: Context) {
        // 每次独立 workingPath，避免与正在运行的 VPN 核心共用 cache-file 锁（initialize cache-file: timeout）
        val working = context.filesDir.absolutePath + "/working-speedtest-" + System.nanoTime()
        setupLibbox(context, working, "SpeedTest")
    }

    private fun restoreLibboxSetupForVpn(context: Context) {
        if (!VpnState.running.value && !VpnState.starting.value) return
        setupLibbox(context, context.filesDir.absolutePath + "/working", "VpnService")
    }

    private fun setupLibbox(context: Context, workingDir: String, source: String) {
        Libbox.touch()
        val base = context.filesDir.absolutePath
        java.io.File(workingDir).mkdirs()
        val setup = SetupOptions().apply {
            basePath = base
            workingPath = workingDir
            tempPath = context.cacheDir.absolutePath
            logMaxLines = 500
            debug = false
            fixAndroidStack = true
            crashReportSource = source
            appVersion = "15"
            appMarketingVersion = "1.0.14"
            oomKillerEnabled = true
            powerReportEnabled = false
        }
        Libbox.setup(setup)
    }

    private fun waitForClashApi(timeoutMs: Long): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (!cancelled && System.currentTimeMillis() < deadline) {
            val code = runCatching { httpGet("/proxies", 600) }.getOrNull()?.first ?: -1
            if (code in 200..299) return true
            try { Thread.sleep(100) } catch (_: InterruptedException) { break }
        }
        return false
    }

    private fun httpGet(path: String, timeoutMs: Int): Pair<Int, String> {
        val conn = (URL("http://127.0.0.1:$CLASH_PORT$path").openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs
            readTimeout = timeoutMs + 1500
            requestMethod = "GET"
            setRequestProperty("Authorization", "Bearer $CLASH_SECRET")
            setRequestProperty("Accept", "application/json")
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            return code to body
        } finally {
            conn.disconnect()
        }
    }

    /**
     * 延迟：经该节点的本地 mixed 入站对后台 latencyTestUrl 发真实 GET（不发送 HEAD），
     * 从发起请求到收到 HTTP 响应头的耗时 ms；vless/vmess/trojan/hysteria2/anytls/ss 全走 libbox 真实出站。
     */
    private fun testLatencyGet(index: Int, latencyUrl: String): SpeedTestResult {
        val conn = try {
            (URL(latencyUrl).openConnection(proxy(INBOUND_PORT_BASE + index)) as HttpURLConnection).apply {
                connectTimeout = LATENCY_TIMEOUT_MS
                readTimeout = LATENCY_TIMEOUT_MS
                requestMethod = "GET"
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "MyVPN-Android")
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Cache-Control", "no-cache")
            }
        } catch (e: Throwable) {
            return if (cancelled) SpeedTestResult(SpeedStatus.TESTING) else SpeedTestResult(SpeedStatus.FAILED, detail = "连接失败")
        }
        try {
            val start = System.nanoTime()
            val code = conn.responseCode
            val elapsedMs = maxOf(1L, (System.nanoTime() - start) / 1_000_000).toInt()
            runCatching { conn.inputStream?.close() }
            if (code !in 200..299) return SpeedTestResult(SpeedStatus.FAILED, detail = "HTTP $code")
            return SpeedTestResult(SpeedStatus.OK, delayMs = elapsedMs, detail = "get")
        } catch (e: SocketTimeoutException) {
            return if (cancelled) SpeedTestResult(SpeedStatus.TESTING) else SpeedTestResult(SpeedStatus.TIMEOUT, detail = "超时")
        } catch (e: InterruptedIOException) {
            return if (cancelled) SpeedTestResult(SpeedStatus.TESTING) else SpeedTestResult(SpeedStatus.TIMEOUT, detail = "超时")
        } catch (e: Throwable) {
            return if (cancelled) SpeedTestResult(SpeedStatus.TESTING) else SpeedTestResult(SpeedStatus.FAILED, detail = "连接失败")
        } finally {
            conn.disconnect()
        }
    }

    private data class ThroughputResult(
        val downMbps: Double? = null, val upMbps: Double? = null,
        val downDetail: String? = null, val upDetail: String? = null,
    )

    private fun testThroughput(index: Int, options: SpeedTestOptions): ThroughputResult {
        val port = INBOUND_PORT_BASE + index
        val durationMs = options.durationSeconds * 1000L
        val down = if (options.downloadUrl.isNotBlank() && !cancelled) measureDownload(options.downloadUrl, port, durationMs, options.maxBytes) else SpeedMetric(null, null)
        val up = if (options.uploadUrl.isNotBlank() && !cancelled) measureUpload(options.uploadUrl, port, durationMs, options.maxBytes) else SpeedMetric(null, null)
        return ThroughputResult(down.mbps, up.mbps, down.detail, up.detail)
    }

    private fun proxy(port: Int): Proxy = Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", port))

    private fun metricReason(e: Throwable): String = when (e) {
        is SocketTimeoutException, is InterruptedIOException -> "超时"
        else -> "连接失败"
    }

    private fun measureDownload(url: String, proxyPort: Int, durationMs: Long, maxBytes: Long): SpeedMetric {
        val conn = try {
            (URL(url).openConnection(proxy(proxyPort)) as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = maxOf(1500, minOf(durationMs, 5000L).toInt())
                requestMethod = "GET"
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "MyVPN-Android")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Cache-Control", "no-cache")
            }
        } catch (e: Throwable) {
            return SpeedMetric(null, if (cancelled) null else "连接失败")
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) return SpeedMetric(null, "HTTP $code")
            val buf = ByteArray(32 * 1024)
            var bytes = 0L
            val start = System.nanoTime()
            conn.inputStream.use { input ->
                while (!cancelled) {
                    val elapsed = (System.nanoTime() - start) / 1_000_000
                    if (elapsed >= durationMs) break
                    if (bytes >= maxBytes) break
                    val n = input.read(buf)
                    if (n < 0) break
                    bytes += n
                    if (bytes > maxBytes) bytes = maxBytes
                }
            }
            if (cancelled) return SpeedMetric(null, null)
            val elapsedMs = maxOf(1L, (System.nanoTime() - start) / 1_000_000)
            if (bytes <= 0L) return SpeedMetric(null, "连接失败")
            val mbps = bytes * 8.0 / (elapsedMs / 1000.0) / 1_000_000.0
            return SpeedMetric(mbps, null)
        } catch (e: Throwable) {
            if (cancelled) return SpeedMetric(null, null)
            android.util.Log.d("MyVPN", "speedtest download error=${e.message}")
            return SpeedMetric(null, metricReason(e))
        } finally {
            conn.disconnect()
        }
    }

    private fun measureUpload(url: String, proxyPort: Int, durationMs: Long, maxBytes: Long): SpeedMetric {
        val conn = try {
            (URL(url).openConnection(proxy(proxyPort)) as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = maxOf(2000, minOf(durationMs, 6000L).toInt())
                requestMethod = "POST"
                doOutput = true
                setChunkedStreamingMode(32 * 1024)
                setRequestProperty("Content-Type", "application/octet-stream")
                setRequestProperty("User-Agent", "MyVPN-Android")
                setRequestProperty("Cache-Control", "no-cache")
            }
        } catch (e: Throwable) {
            return SpeedMetric(null, if (cancelled) null else "连接失败")
        }
        try {
            val chunk = ByteArray(16 * 1024) { 0x5A }
            var bytes = 0L
            var start = System.nanoTime()
            conn.outputStream.use { out ->
                start = System.nanoTime()
                while (!cancelled) {
                    val elapsed = (System.nanoTime() - start) / 1_000_000
                    if (elapsed >= durationMs) break
                    val remaining = maxBytes - bytes
                    if (remaining <= 0) break
                    val size = minOf(chunk.size.toLong(), remaining).toInt()
                    if (size == chunk.size) out.write(chunk) else out.write(chunk, 0, size)
                    bytes += size
                }
                out.flush()
            }
            val code = conn.responseCode
            if (cancelled) return SpeedMetric(null, null)
            if (code !in 200..299) return SpeedMetric(null, "HTTP $code")
            val elapsedMs = maxOf(1L, (System.nanoTime() - start) / 1_000_000)
            if (bytes <= 0L) return SpeedMetric(null, "连接失败")
            val mbps = bytes * 8.0 / (elapsedMs / 1000.0) / 1_000_000.0
            return SpeedMetric(mbps, null)
        } catch (e: Throwable) {
            if (cancelled) return SpeedMetric(null, null)
            android.util.Log.d("MyVPN", "speedtest upload error=${e.message}")
            return SpeedMetric(null, metricReason(e))
        } finally {
            conn.disconnect()
        }
    }
}

private class SpeedTestServerHandler : CommandServerHandler {
    override fun serviceReload() {}
    override fun serviceStop() {}
    override fun connectSSHAgent(): Int = -1
    override fun getSystemProxyStatus(): SystemProxyStatus = SystemProxyStatus()
    override fun setSystemProxyEnabled(enabled: Boolean) {}
    override fun triggerNativeCrash() {}
    override fun writeDebugMessage(message: String?) {}
}

/** 无 TUN 临时核心平台：仅提供默认接口/接口列表；VPN 运行时通过活动 VpnService.protect(fd) 保护出站 socket。 */
private class SpeedTestPlatform(private val context: Context) : PlatformInterface {
    override fun openTun(options: TunOptions): Int = throw UnsupportedOperationException("speedtest core has no tun inbound")
    override fun autoDetectInterfaceControl(fd: Int) {
        MyVpnService.protectSocket(fd)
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
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork
        val props = network?.let { cm.getLinkProperties(it) }
        val name = props?.interfaceName ?: "wlan0"
        val index = runCatching { java.net.NetworkInterface.getByName(name)?.index ?: 0 }.getOrDefault(0)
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
                item.type = if (ni.name.startsWith("wlan")) Libbox.InterfaceTypeWIFI else Libbox.InterfaceTypeOther
                item.flags = 1
                item.metered = false
                item.addresses = SpeedStringListIterator(
                    ni.interfaceAddresses.mapNotNull { interfaceAddress ->
                        val host = interfaceAddress.address?.hostAddress?.substringBefore('%') ?: return@mapNotNull null
                        "$host/${interfaceAddress.networkPrefixLength}"
                    }
                )
                item.dnsServer = SpeedStringListIterator(emptyList())
                item.gateway = SpeedStringListIterator(emptyList())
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

private class SpeedStringListIterator(private val values: List<String>) : StringIterator {
    private var index = 0
    override fun hasNext() = index < values.size
    override fun len() = values.size - index
    override fun next() = values[index++]
}
