package com.myvpn.android

import android.content.Context
import android.content.pm.ApplicationInfo

/**
 * 自动上报闸门（task-17）：
 * - 所有自动上报/回执写入（设备心跳、崩溃与事件、域名统计、通知回执/已读）本来就走 [Net.BACKEND]；
 *   mock 构建（BACKEND=http://127.0.0.1:8787）会全部打到本地 mock，不会碰生产。
 * - 额外安全网：**debug / 测试构建（ApplicationInfo.FLAG_DEBUGGABLE）且 BACKEND 指向远端（线上）后端时，一律跳过这些自动上报**，
 *   避免为了线上联调安装的 debug 包 / 残留旧包 / 模拟器测试把设备、崩溃事件、统计与回执写进生产（污染设备列表与统计数据）。
 * - 正式 release（不可调试）不受影响；debug 指向本机/内网 mock 时允许上报（只到 mock，便于验证链路）。
 * - 用户主动的功能请求（拉免费节点、登录/反馈/订阅等）不在此闸门范围，仍按 [Net.BACKEND] 正常工作。
 */
object ReportGate {
    private val loggedTags = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    private fun backendHost(): String = runCatching { java.net.URI(Net.BACKEND).host.orEmpty() }.getOrDefault("")

    /** BACKEND 是否指向远端（非本机/非内网模拟器回环）——测试时只有本机 mock 才不算远端。 */
    val isRemoteBackend: Boolean
        get() {
            val host = backendHost().lowercase()
            if (host.isBlank()) return false
            if (host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "10.0.2.2") return false
            if (host.startsWith("192.168.") || host.startsWith("10.")) return false
            if (host.startsWith("172.")) {
                val second = host.split(".").getOrNull(1)?.toIntOrNull()
                if (second != null && second in 16..31) return false
            }
            return true
        }

    fun isDebuggable(context: Context): Boolean =
        (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

    /**
     * true = 本次自动上报应被跳过（debug 测试构建 + 远端/生产后端）。
     * 每个 tag 仅在首次触发时打一条 logcat（MyVPN），便于线上联调时审计为何没有产生上报。
     */
    fun suppresses(context: Context, tag: String): Boolean {
        if (!isRemoteBackend || !isDebuggable(context)) return false
        if (loggedTags.add(tag)) {
            android.util.Log.i("MyVPN", "auto-report suppressed [$tag]: debuggable test build against remote backend ${Net.BACKEND}")
        }
        return true
    }
}
