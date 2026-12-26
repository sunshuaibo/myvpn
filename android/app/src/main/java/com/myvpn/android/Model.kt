package com.myvpn.android

import java.util.UUID

enum class Proto(val label: String) {
    VLESS("VLESS"), VMESS("VMess"), TROJAN("Trojan"), HY2("Hysteria2"), SS("Shadowsocks"), ANYTLS("AnyTLS");

    companion object {
        fun from(value: String?): Proto? = entries.firstOrNull { it.name.equals(value, true) || it.label.equals(value, true) }
    }
}

enum class RoutingMode(val label: String) {
    RULE("规则"), GLOBAL("全局"), DIRECT("直连");
}

data class Node(
    val id: String = UUID.randomUUID().toString(),
    var name: String,
    var proto: Proto,
    var server: String,
    var port: Int,
    var uuid: String? = null,
    var password: String? = null,
    var method: String? = null,
    var network: String? = "tcp",
    var tls: Boolean = true,
    var sni: String? = null,
    var fingerprint: String? = null,
    var allowInsecure: Boolean = false,
    var reality: Boolean = false,
    var publicKey: String? = null,
    var shortId: String? = null,
    var path: String? = null,
    var host: String? = null,
    var serviceName: String? = null,
    var flow: String? = null,
    var alterId: Int = 0,
    var vmessSecurity: String = "auto",
    var obfs: String? = null,
    var obfsPassword: String? = null,
    var upMbps: Int? = null,
    var downMbps: Int? = null,
    var alpn: List<String> = emptyList(),
    var anytlsMinIdleSession: Int? = null,
    var anytlsIdleSessionCheckInterval: String? = null,
    var anytlsIdleSessionTimeout: String? = null,
    var sourceName: String? = null,
    var free: Boolean = false,
    var encryption: String? = null,
    /** 分享链接导入时的原始链接（sing-box JSON/Clash YAML/手动添加无原始分享链接则为空）。 */
    var shareLink: String? = null
) {
    val valid: Boolean
        get() = server.isNotBlank() && port in 1..65535 && when (proto) {
            Proto.VLESS, Proto.VMESS -> !uuid.isNullOrBlank()
            Proto.TROJAN, Proto.HY2, Proto.ANYTLS -> !password.isNullOrBlank()
            Proto.SS -> !password.isNullOrBlank() && !method.isNullOrBlank()
        }
    val endpoint: String get() = if (server.contains(':')) "[$server]:$port" else "$server:$port"
}

data class Settings(
    var mode: RoutingMode = RoutingMode.RULE,
    var language: String = "system",
    var bypassPrivate: Boolean = true,
    var enableIpv6: Boolean = false,
    var dohUrl: String = TunnelSettingsPolicy.DEFAULT_DOH_URL,
    var localDns: String = TunnelSettingsPolicy.DEFAULT_LOCAL_DNS,
)

object Store {
    lateinit var prefs: android.content.SharedPreferences
    val nodes = mutableListOf<Node>()
    var selectedId: String? = null
    var subscriptionURL: String = ""
    var settings: Settings = Settings()

    fun init(context: android.content.Context) {
        prefs = context.getSharedPreferences("myvpn", android.content.Context.MODE_PRIVATE)
        subscriptionURL = prefs.getString("subscription", "") ?: ""
        selectedId = prefs.getString("selected", null)
        settings = Settings(
            mode = runCatching { RoutingMode.valueOf(prefs.getString("mode", "RULE")!!) }.getOrDefault(RoutingMode.RULE),
            language = prefs.getString("language", "system") ?: "system",
            bypassPrivate = prefs.getBoolean("bypassPrivate", true),
            enableIpv6 = prefs.getBoolean("enableIpv6", false),
            dohUrl = prefs.getString("dohUrl", TunnelSettingsPolicy.DEFAULT_DOH_URL) ?: TunnelSettingsPolicy.DEFAULT_DOH_URL,
            localDns = prefs.getString("localDns", TunnelSettingsPolicy.DEFAULT_LOCAL_DNS) ?: TunnelSettingsPolicy.DEFAULT_LOCAL_DNS,
        )
        nodes.clear()
        val raw = prefs.getString("nodes", "[]") ?: "[]"
        runCatching {
            val array = org.json.JSONArray(raw)
            for (i in 0 until array.length()) NodeJson.from(array.getJSONObject(i))?.let(nodes::add)
        }
        // 旧数据可能 selected 为空/失效：在内存中归一到第一台，保证首页与节点页选中态一致（不改用户数据文件，下一次保存落盘）
        if (selectedId.isNullOrBlank() || (nodes.isNotEmpty() && nodes.none { it.id == selectedId })) {
            selectedId = nodes.firstOrNull()?.id
        }
    }

    fun save() {
        val array = org.json.JSONArray()
        nodes.forEach { array.put(NodeJson.to(it)) }
        prefs.edit()
            .putString("nodes", array.toString())
            .putString("subscription", subscriptionURL)
            .putString("selected", selectedId)
            .putString("mode", settings.mode.name)
            .putString("language", settings.language)
            .putBoolean("bypassPrivate", settings.bypassPrivate)
            .putBoolean("enableIpv6", settings.enableIpv6)
            .putString("dohUrl", settings.dohUrl)
            .putString("localDns", settings.localDns)
            .apply()
    }

    fun selected(): Node? = nodes.firstOrNull { it.id == selectedId } ?: nodes.firstOrNull()

    /**
     * 同线路稳定身份：只由连接身份/凭证决定，**不含展示名 name**（也不含 id/sourceName/free）。
     * 后台按「节点名称」重写分享链接 fragment / vmess ps 后，同线路 key 不变，可沿用旧 id 并刷新为新 name；
     * 已选中的免费/订阅节点不会因后台改名被当成新节点而重置回第一台。
     */
    private fun stableNodeKey(n: Node): String = listOf(
        n.proto.name, n.server.trim().lowercase(), n.port.toString(),
        n.uuid.orEmpty(), n.password.orEmpty(), n.method.orEmpty(),
        n.network.orEmpty().lowercase(), n.tls.toString(), n.sni.orEmpty().trim().lowercase(),
        n.fingerprint.orEmpty(), n.allowInsecure.toString(), n.reality.toString(),
        n.publicKey.orEmpty(), n.shortId.orEmpty(), n.path.orEmpty(), n.host.orEmpty().trim().lowercase(),
        n.serviceName.orEmpty(), n.flow.orEmpty(), n.alterId.toString(), n.vmessSecurity.orEmpty().lowercase(),
        n.obfs.orEmpty(), n.obfsPassword.orEmpty(), n.upMbps?.toString().orEmpty(), n.downMbps?.toString().orEmpty(),
        n.alpn.joinToString(","), n.anytlsMinIdleSession?.toString().orEmpty(), n.anytlsIdleSessionCheckInterval.orEmpty(), n.anytlsIdleSessionTimeout.orEmpty(),
        n.encryption.orEmpty()
    ).joinToString("|")

    fun replaceFree(list: List<Node>) {
        // 旧数据可能同时有 free=true 或 sourceName=平台免费；按同线路身份建索引；若同身份有多条，优先取当前选中那条的 id。
        val oldFree = nodes.filter { it.free || it.sourceName == "平台免费" }
        val selectedWasFree = oldFree.any { it.id == selectedId }
        val oldFreeByKey = mutableMapOf<String, Node>()
        oldFree.forEach { old ->
            val key = stableNodeKey(old)
            if (!oldFreeByKey.containsKey(key)) oldFreeByKey[key] = old
        }
        oldFree.firstOrNull { it.id == selectedId }?.let { oldFreeByKey[stableNodeKey(it)] = it }
        nodes.removeAll { it.free || it.sourceName == "平台免费" }
        val seen = mutableSetOf<String>()
        val freshFree = ArrayList<Node>()
        list.forEach { fresh ->
            val normalized = fresh.copy(free = true, sourceName = "平台免费")
            val key = stableNodeKey(normalized)
            if (!seen.add(key)) return@forEach // 同身份重复项只保留第一条，避免重复与重复 id
            val previous = oldFreeByKey[key]
            freshFree.add(if (previous != null) normalized.copy(id = previous.id) else normalized)
        }
        nodes.addAll(0, freshFree)
        if (selectedId == null || nodes.none { it.id == selectedId }) {
            // 正在使用/启动中的平台免费节点被下架：保留 selectedId（列表不显示该行，首页/通知用运行快照继续显示当前隧道），
            // 不得改选其它节点或触发自动切换/断开；未运行时才回退到首个节点。
            val keepRunningRemovedSelection = selectedWasFree && (VpnState.running.value || VpnState.starting.value)
            if (!keepRunningRemovedSelection) selectedId = nodes.firstOrNull()?.id
        }
        save()
    }

    fun replaceSubscription(list: List<Node>) {
        // 同样改为不依赖 name 的线路身份：订阅改名也保留旧 id/选中；同时只替换订阅节点，不影响免费/手动节点。
        val oldSub = nodes.filter { it.sourceName == "订阅" && !it.free }
        val oldSubByKey = mutableMapOf<String, Node>()
        oldSub.forEach { old ->
            val key = stableNodeKey(old)
            if (!oldSubByKey.containsKey(key)) oldSubByKey[key] = old
        }
        oldSub.firstOrNull { it.id == selectedId }?.let { oldSubByKey[stableNodeKey(it)] = it }
        nodes.removeAll { it.sourceName == "订阅" && !it.free }
        val seen = mutableSetOf<String>()
        val tagged = ArrayList<Node>()
        list.forEach { fresh ->
            val normalized = fresh.copy(sourceName = "订阅")
            val key = stableNodeKey(normalized)
            if (!seen.add(key)) return@forEach
            val previous = oldSubByKey[key]
            tagged.add(if (previous != null) normalized.copy(id = previous.id) else normalized)
        }
        nodes.addAll(0, tagged)
        if (selectedId == null || nodes.none { it.id == selectedId }) selectedId = nodes.firstOrNull()?.id
        save()
    }

    fun add(list: List<Node>) {
        val seen = nodes.map { "${it.proto}|${it.server}|${it.port}|${it.name}" }.toMutableSet()
        list.forEach {
            if (seen.add("${it.proto}|${it.server}|${it.port}|${it.name}")) nodes.add(it)
        }
        if (selectedId == null) selectedId = nodes.firstOrNull()?.id
        save()
    }

    fun delete(node: Node) {
        if (node.free) return
        nodes.removeAll { it.id == node.id }
        if (selectedId == node.id) selectedId = nodes.firstOrNull()?.id
        save()
    }

    fun clear() {
        nodes.clear(); selectedId = null; subscriptionURL = ""; settings = Settings()
        prefs.edit().clear().apply()
    }
}

private object NodeJson {
    fun to(n: Node) = org.json.JSONObject().apply {
        put("id", n.id); put("name", n.name); put("proto", n.proto.name); put("server", n.server); put("port", n.port)
        put("uuid", n.uuid); put("password", n.password); put("method", n.method); put("network", n.network)
        put("tls", n.tls); put("sni", n.sni); put("fingerprint", n.fingerprint); put("allowInsecure", n.allowInsecure)
        put("reality", n.reality); put("publicKey", n.publicKey); put("shortId", n.shortId)
        put("path", n.path); put("host", n.host); put("serviceName", n.serviceName); put("flow", n.flow)
        put("alterId", n.alterId); put("vmessSecurity", n.vmessSecurity); put("obfs", n.obfs)
        put("obfsPassword", n.obfsPassword)
        n.upMbps?.let { put("upMbps", it) }; n.downMbps?.let { put("downMbps", it) }
        if (n.alpn.isNotEmpty()) put("alpn", org.json.JSONArray().also { arr -> n.alpn.forEach { arr.put(it) } })
        n.anytlsMinIdleSession?.let { put("anytlsMinIdleSession", it) }
        n.anytlsIdleSessionCheckInterval?.let { put("anytlsIdleSessionCheckInterval", it) }
        n.anytlsIdleSessionTimeout?.let { put("anytlsIdleSessionTimeout", it) }
        put("sourceName", n.sourceName); put("free", n.free)
        put("encryption", n.encryption); put("shareLink", n.shareLink)
    }
    fun from(o: org.json.JSONObject): Node? = runCatching {
        Node(
            id = o.optString("id"), name = o.optString("name"), proto = Proto.valueOf(o.optString("proto")),
            server = o.optString("server"), port = o.optInt("port"),
            uuid = o.optString("uuid").ifBlank { null }, password = o.optString("password").ifBlank { null },
            method = o.optString("method").ifBlank { null }, network = o.optString("network").ifBlank { "tcp" },
            tls = o.optBoolean("tls", true), sni = o.optString("sni").ifBlank { null },
            fingerprint = o.optString("fingerprint").ifBlank { null }, allowInsecure = o.optBoolean("allowInsecure"),
            reality = o.optBoolean("reality"), publicKey = o.optString("publicKey").ifBlank { null },
            shortId = o.optString("shortId").ifBlank { null }, path = o.optString("path").ifBlank { null },
            host = o.optString("host").ifBlank { null }, serviceName = o.optString("serviceName").ifBlank { null },
            flow = o.optString("flow").ifBlank { null }, alterId = o.optInt("alterId"),
            vmessSecurity = o.optString("vmessSecurity", "auto"), obfs = o.optString("obfs").ifBlank { null },
            obfsPassword = o.optString("obfsPassword").ifBlank { null },
            upMbps = if (o.has("upMbps") && !o.isNull("upMbps")) o.optInt("upMbps") else null,
            downMbps = if (o.has("downMbps") && !o.isNull("downMbps")) o.optInt("downMbps") else null,
            alpn = o.optJSONArray("alpn")?.let { arr -> (0 until arr.length()).mapNotNull { i -> arr.optString(i).takeIf { it.isNotBlank() } } } ?: emptyList(),
            anytlsMinIdleSession = if (o.has("anytlsMinIdleSession") && !o.isNull("anytlsMinIdleSession")) o.optInt("anytlsMinIdleSession") else null,
            anytlsIdleSessionCheckInterval = o.optString("anytlsIdleSessionCheckInterval").ifBlank { null },
            anytlsIdleSessionTimeout = o.optString("anytlsIdleSessionTimeout").ifBlank { null },
            sourceName = o.optString("sourceName").ifBlank { null }, free = o.optBoolean("free"),
            encryption = o.optString("encryption").ifBlank { null },
            shareLink = o.optString("shareLink").ifBlank { null }
        )
    }.getOrNull()
}
