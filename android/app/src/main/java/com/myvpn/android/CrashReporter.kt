package com.myvpn.android

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.net.HttpURLConnection
import java.net.URL

object CrashReporter {
    private const val FILE = "crash-pending.json"

    fun install(context: Context) {
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching { save(app, throwable, "uncaught") }
            runCatching { Thread { send(app) }.start() }
            previous?.uncaughtException(thread, throwable)
        }
    }

    fun report(context: Context, label: String, throwable: Throwable) {
        if (!ClientConfig.privacyDiagnosticLogsEnabled) return
        if (ReportGate.suppresses(context, "crash-report")) return
        val app = context.applicationContext
        runCatching { save(app, throwable, label) }
        runCatching { Thread { send(app) }.start() }
    }

    fun event(context: Context, label: String, detail: String = "") {
        if (!ClientConfig.privacyDiagnosticLogsEnabled) return
        // task-17：debug/测试包指向远端(生产)后端时不发送事件上报（mock 构建仍按 Net.BACKEND 打到本地 mock）
        if (ReportGate.suppresses(context, "crash-event")) return
        val app = context.applicationContext
        Thread {
            runCatching {
                val info = app.packageManager.getPackageInfo(app.packageName, 0)
                val payload = JSONObject()
                    .put("platform", "android")
                    .put("appVersion", "${info.versionName} (${info.longVersionCode})")
                    .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
                    .put("osVersion", "Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
                    .put("message", "event:$label $detail".take(2000))
                    .put("stack", "")
                val body = payload.toString().toByteArray(Charsets.UTF_8)
                val connection = (URL("${Net.BACKEND}/api/crashes").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000; readTimeout = 5000
                    requestMethod = "POST"; doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                try { connection.outputStream.use { it.write(body) }; connection.responseCode } finally { connection.disconnect() }
            }
        }.start()
    }

    fun flush(context: Context) {
        val app = context.applicationContext
        Thread { send(app) }.start()
    }

    private fun save(context: Context, throwable: Throwable, label: String) {
        val stack = StringWriter().also { throwable.printStackTrace(PrintWriter(it)) }.toString()
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val payload = JSONObject()
            .put("platform", "android")
            .put("appVersion", "${info.versionName} (${info.longVersionCode})")
            .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("osVersion", "Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
            .put("message", "$label: ${throwable.javaClass.name}: ${throwable.message ?: ""}".take(2000))
            .put("stack", stack.take(30000))
        File(context.filesDir, FILE).writeText(payload.toString(), Charsets.UTF_8)
    }

    private fun send(context: Context) {
        // task-17：debug/测试包指向远端(生产)后端时不发送/不清理待发崩溃文件（只保留本地）
        if (ReportGate.suppresses(context, "crash-send")) return
        val file = File(context.filesDir, FILE)
        if (!file.exists()) return
        runCatching {
            val body = file.readText(Charsets.UTF_8).toByteArray(Charsets.UTF_8)
            val connection = (URL("${Net.BACKEND}/api/crashes").openConnection() as HttpURLConnection).apply {
                connectTimeout = 6000
                readTimeout = 6000
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("User-Agent", "MyVPN-Android/${Build.VERSION.RELEASE}")
            }
            try {
                connection.outputStream.use { it.write(body) }
                val code = connection.responseCode
                if (code in 200..299) file.delete()
            } finally {
                connection.disconnect()
            }
        }
    }
}
