package com.myvpn.android

import java.util.UUID

enum class Proto(val label: String) {
    VLESS("VLESS"), VMESS("VMess"), TROJAN("Trojan"), HY2("Hysteria2"), SS("Shadowsocks");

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
    var sourceName: String? = null,
    var free: Boolean = false
) {
    val valid: Boolean
        get() = server.isNotBlank() && port in 1..65535 && when (proto) {
            Proto.VLESS, Proto.VMESS -> !uuid.isNullOrBlank()
            Proto.TROJAN, Proto.HY2 -> !password.isNullOrBlank()
            Proto.SS -> !password.isNullOrBlank() && !method.isNullOrBlank()
        }
    val endpoint: String get() = if (server.contains(':')) "[$server]:$port" else "$server:$port"
}

data class Settings(
    var mode: RoutingMode = RoutingMode.RULE,
    var language: String = "system",
    var bypassPrivate: Boolean = true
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
            bypassPrivate = prefs.getBoolean("bypassPrivate", true)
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
            .apply()
    }

    fun selected(): Node? = nodes.firstOrNull { it.id == selectedId } ?: nodes.firstOrNull()

    /** 拉取/刷新后保持节点身份稳定：同一线路沿用旧 id，已选中的免费/订阅节点不会因切页刷新被重置回第一台。 */
    private fun stableNodeKey(n: Node): String = listOf(n.proto.name, n.server, n.port.toString(), n.name, n.uuid.orEmpty(), n.password.orEmpty()).joinToString("|")

    fun replaceFree(list: List<Node>) {
        val oldFree = nodes.filter { it.free }.associateBy { stableNodeKey(it) }
        nodes.removeAll { it.free }
        nodes.addAll(0, list.map { fresh ->
            val normalized = fresh.copy(free = true, sourceName = "平台免费")
            val previous = oldFree[stableNodeKey(normalized)]
            if (previous != null) normalized.copy(id = previous.id) else normalized
        })
        if (selectedId == null || nodes.none { it.id == selectedId }) selectedId = nodes.firstOrNull()?.id
        save()
    }

    fun replaceSubscription(list: List<Node>) {
        val oldSub = nodes.filter { it.sourceName == "订阅" }.associateBy { stableNodeKey(it) }
        nodes.removeAll { it.sourceName == "订阅" }
        val tagged = list.map { fresh ->
            val normalized = fresh.copy(sourceName = "订阅")
            val previous = oldSub[stableNodeKey(normalized)]
            if (previous != null) normalized.copy(id = previous.id) else normalized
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
        put("obfsPassword", n.obfsPassword); put("sourceName", n.sourceName); put("free", n.free)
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
            sourceName = o.optString("sourceName").ifBlank { null }, free = o.optBoolean("free")
        )
    }.getOrNull()
}
