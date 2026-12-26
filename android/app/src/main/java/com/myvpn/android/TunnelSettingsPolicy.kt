package com.myvpn.android

import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI

/**
 * 隧道相关设置的有效值归一与比较：
 * - 只有会改变 sing-box 配置的有效值（分流模式 / bypassPrivate / IPv6 / DoH / localDNS）变化才保存并触发静默重启；
 * - 非法 DoH/localDNS 返回 null（UI 不保存），空或无效值在 effective() 中回退默认，避免无意义重启；
 * - 文本输入使用 800ms 防抖（保存/失焦后），不逐字符提交。
 */
object TunnelSettingsPolicy {
    const val DEFAULT_DOH_URL = "https://1.1.1.1/dns-query"
    const val DEFAULT_LOCAL_DNS = "223.5.5.5"
    const val TEXT_DEBOUNCE_MS = 800L

    data class DohEndpoint(val host: String, val port: Int?, val path: String)

    /** 规范化 https DoH URL（scheme/host/path）；无效返回 null。 */
    fun normalizeDohUrl(raw: String): String? {
        val s = raw.trim()
        if (s.isEmpty() || s.length > 512 || s.any { it.isWhitespace() }) return null
        val uri = runCatching { URI(s) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.userInfo != null || uri.rawQuery != null || uri.rawFragment != null) return null
        val rawHost = uri.host?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val port = uri.port
        if (port != -1 && port !in 1..65535) return null
        val host = rawHost.lowercase()
        val hostForUrl = if (host.contains(':') && !host.startsWith("[")) "[$host]" else host
        val path = (uri.path?.takeIf { it.isNotBlank() } ?: "/dns-query").let { if (it.startsWith("/")) it else "/$it" }
        val portPart = if (port != -1 && port != 443) ":$port" else ""
        return "https://$hostForUrl$portPart$path"
    }

    /** 解析规范化 DoH 端点；无效/空回退默认 1.1.1.1:443 /dns-query。 */
    fun parseDohEndpoint(raw: String): DohEndpoint {
        val normalized = normalizeDohUrl(raw) ?: DEFAULT_DOH_URL
        val uri = runCatching { URI(normalized) }.getOrNull() ?: return DohEndpoint("1.1.1.1", null, "/dns-query")
        val host = (uri.host ?: "1.1.1.1").trim().removePrefix("[").removeSuffix("]")
        val port = uri.port.takeIf { it != -1 && it != 443 }
        val path = uri.path?.takeIf { it.isNotBlank() } ?: "/dns-query"
        return DohEndpoint(host, port, path)
    }

    /** 规范化本地 DNS：仅接受 IPv4 / IPv6 字面量，返回 canonical host；无效返回 null。 */
    fun normalizeLocalDns(raw: String): String? {
        val s = raw.trim()
        if (s.isEmpty() || s.length > 64) return null
        val v4 = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$")
        if (v4.matches(s)) {
            val parts = s.split('.').map { it.toIntOrNull() ?: return null }
            return if (parts.all { it in 0..255 }) parts.joinToString(".") else null
        }
        if (!s.contains(':')) return null
        val clean = s.removePrefix("[").removeSuffix("]")
        if (clean.contains('%') || !Regex("^[0-9a-fA-F:.]+$").matches(clean)) return null
        val addr = runCatching { InetAddress.getByName(clean) }.getOrNull() as? Inet6Address ?: return null
        return addr.hostAddress?.substringBefore('%') ?: clean
    }

    data class Effective(
        val mode: RoutingMode,
        val bypassPrivate: Boolean,
        val enableIpv6: Boolean,
        val dohUrl: String,
        val localDns: String,
    ) {
        val key: String get() = listOf(mode.name, bypassPrivate.toString(), enableIpv6.toString(), dohUrl, localDns).joinToString("|")
    }

    fun effective(settings: Settings): Effective = Effective(
        mode = settings.mode,
        bypassPrivate = settings.bypassPrivate,
        enableIpv6 = settings.enableIpv6,
        dohUrl = normalizeDohUrl(settings.dohUrl) ?: DEFAULT_DOH_URL,
        localDns = normalizeLocalDns(settings.localDns) ?: DEFAULT_LOCAL_DNS,
    )

    fun key(settings: Settings): String = effective(settings).key
}
