package com.myvpn.android

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** App 未打开时的后台检查：公告和版本更新，系统允许的最短周期为 15 分钟。 */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        L.syncLanguage(applicationContext)
        // 后台周期任务同样按真实隧道状态上报，避免 VPN 仍连着时被默认 false 覆盖成离线
        DeviceHeartbeat.send(applicationContext, appForeground = DeviceHeartbeat.isAppForeground(), vpnConnected = VpnState.running.value)
        Announcements.poll(applicationContext)
        val current = runCatching {
            applicationContext.packageManager.getPackageInfo(applicationContext.packageName, 0).versionName ?: "0"
        }.getOrDefault("0")
        runCatching { Net.fetchAndroidUpdate() }.onSuccess { update ->
            if (Net.compareVersion(update.version, current) > 0) {
                Notifications.post(
                    applicationContext,
                    Notifications.UPDATE_ID,
                    Notifications.CHANNEL_UPDATE,
                    L.t("MyVPN 新版本", "MyVPN update"),
                    L.t("发现新版本 ${update.version}，请更新后连接", "Version ${update.version} is available. Update to connect.")
                )
            } else {
                Notifications.cancel(applicationContext, Notifications.UPDATE_ID)
            }
        }
        return Result.success()
    }
}

object BackgroundSync {
    private const val WORK_NAME = "myvpn-periodic-sync"

    fun schedule(context: Context) {
        val request = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
    }
}
