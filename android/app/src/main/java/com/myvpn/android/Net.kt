package com.myvpn.android

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object Net {
    const val BACKEND = "https://vpn.sunshuaibo.online/vpn"
    const val GITHUB_LATEST = "https://api.github.com/repos/sunshuaibo/myvpn/releases/latest"

    fun get(url: String, accept: String = "*/*", headers: Map<String, String> = emptyMap()): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 25000
            requestMethod = "GET"
            setRequestProperty("Accept", accept)
            setRequestProperty("User-Agent", "MyVPN-Android/1.0.14")
            headers.forEach { (key, value) -> setRequestProperty(key, value) }
        }
        try {
            val code = connection.responseCode
            if (code !in 200..299) error("HTTP $code")
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }

    fun fetchSubscriptionReport(url: String): LinkParseResult = LinkParser.parseManyReport(get(url, "text/plain, */*"))
    fun fetchSubscription(url: String): List<Node> = fetchSubscriptionReport(url).nodes

    fun fetchFreeNodes(context: android.content.Context): List<Node> {
        val version = runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "unknown"
        }.getOrDefault("unknown")
        val text = get(
            "$BACKEND/api/free-nodes", "text/plain, */*",
            mapOf("X-App-Platform" to "android", "X-App-Version" to version)
        )
        android.util.Log.d("MyVPN", "free endpoint bytes=${text.length}")
        if (text.isBlank()) return emptyList()
        val result = LinkParser.parseManyReport(text)
        android.util.Log.d("MyVPN", "free parsed=${result.imported} skipped=${result.skipped}")
        return result.nodes
    }

    data class AndroidUpdate(val version: String, val url: String)

    /** 从最新 Release 的 APK 文件名读取 Android 版本，例如 MyVPN-1.0.21-android-arm64.apk。 */
    fun fetchAndroidUpdate(): AndroidUpdate {
        runCatching {
            val root = JSONObject(get("$BACKEND/api/app/latest/android", "application/json"))
            val version = root.getString("version")
            val path = root.getString("downloadPath")
            if (version.isNotBlank() && path.isNotBlank()) {
                return AndroidUpdate(version, BACKEND + path)
            }
        }
        val root = JSONObject(get(GITHUB_LATEST, "application/vnd.github+json"))
        val assets = root.optJSONArray("assets") ?: error("Release 没有资产")
        val pattern = Regex("""MyVPN-(\d+(?:\.\d+)+)-android.*\.apk$""", RegexOption.IGNORE_CASE)
        var best: AndroidUpdate? = null
        for (i in 0 until assets.length()) {
            val asset = assets.getJSONObject(i)
            val name = asset.optString("name")
            val match = pattern.find(name) ?: continue
            val candidate = AndroidUpdate(match.groupValues[1], asset.optString("browser_download_url"))
            if (best == null || compareVersion(candidate.version, best.version) > 0) best = candidate
        }
        return best ?: error("Release 中没有 Android APK")
    }

    fun compareVersion(a: String, b: String): Int {
        val left = a.split('.').mapNotNull { it.toIntOrNull() }
        val right = b.split('.').mapNotNull { it.toIntOrNull() }
        for (i in 0 until maxOf(left.size, right.size)) {
            val l = left.getOrElse(i) { 0 }; val r = right.getOrElse(i) { 0 }
            if (l != r) return l.compareTo(r)
        }
        return 0
    }

    data class Release(val version: String, val url: String, val notes: String)
    fun fetchLatestRelease(): Release {
        val root = JSONObject(get(GITHUB_LATEST, "application/vnd.github+json"))
        val tag = root.getString("tag_name").removePrefix("v")
        val assets = root.optJSONArray("assets") ?: error("Release 没有资产")
        var url = ""
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            if (a.optString("name").endsWith(".ipa") || a.optString("name").endsWith(".apk")) {
                url = a.optString("browser_download_url"); break
            }
        }
        if (url.isBlank() && assets.length() > 0) url = assets.getJSONObject(0).optString("browser_download_url")
        return Release(tag, url, root.optString("body"))
    }
}
