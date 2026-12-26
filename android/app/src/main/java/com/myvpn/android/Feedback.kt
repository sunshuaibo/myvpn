package com.myvpn.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.widget.MediaController
import android.widget.VideoView
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.BarChart
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.MailOutline
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.Wifi
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.PublicKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.RSAPublicKeySpec
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.roundToInt
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

// ───────────────────────── 视觉规范（design/feedback-chat-ui） ─────────────────────────

private val FBg = Color(0xFF050807)
private val FCard = Color(0xFF0D1412)
private val FMuted = Color(0xFF8FA39B)
private val FAccent = Color(0xFF3BE3A4)
private val FAccentBright = Color(0xFF7EF2C4)
private val FUserStart = Color(0xFF5EECB6)
private val FUserEnd = Color(0xFF31D898)
private val FUserInk = Color(0xFF042017)
private val FAdminStart = Color(0xFF18221F)
private val FAdminEnd = Color(0xFF111A17)
private val FAdminText = Color(0xFFD7E6DF)
private val FAdminLabel = Color(0xFF7DA18F)
private val FAdminLine = Color(0x1AB0E0D0)
private val FInputBg = Color(0xFF0F1714)
private val FInputLine = Color(0x21B0E0D0)
private val FPlaceholder = Color(0xFF6B8478)
private val FFooter = Color(0xFF4D6358)
private val FGold = Color(0xFFD1BB78)
private val FGoldBg = Color(0x14EEBE5C)
private val FGoldLine = Color(0x29EEBE5C)
private val FDiagBg = Color(0xFF101826)
private val FDiagLine = Color(0x26818DFF)
private val FDiagTitle = Color(0xFFDCE5FF)
private val FDiagText = Color(0xFFAAB8D9)
private val FDiagIcon = Color(0xFFB8C3FF)
private val FDanger = Color(0xFFFF8B8B)

/** 会话页 WebSocket 的真实连接状态；没有后端数据时不伪造「管理员在线」。 */
private enum class FbSocketState { Idle, Connecting, Connected, Disconnected }

private val FEncryptionWarn = Color(0xFFEEBE5C)

private data class FbEncryptionInfo(val title: String, val detail: String, val tint: Color)

private data class FbPendingSubmit(
    val category: Int, val description: String, val contact: String,
    val image: Pair<ByteArray, String>?, val plainReason: String,
)

/** 表单里的「消息加密」状态：绝不让端到端加密在用户不知情时退化成服务器加密。 */
private fun fbEncryptionInfo(checked: Boolean, error: String?, keyCount: Int, hasImage: Boolean): FbEncryptionInfo = when {
    !checked -> FbEncryptionInfo(
        L.t("正在检查加密配置…", "Checking encryption…"),
        L.t("正在确认管理员端到端加密密钥。", "Confirming the support team's end-to-end encryption key."),
        FMuted,
    )
    error != null -> FbEncryptionInfo(
        L.t("未启用端到端加密", "End-to-end encryption off"),
        L.t("无法确认管理员加密密钥：$error。此时提交会以服务器加密存储，管理员可读。", "Couldn't verify the support team's encryption key: $error. Submitting uses server-side encryption that support can read."),
        FEncryptionWarn,
    )
    keyCount == 0 -> FbEncryptionInfo(
        L.t("未启用端到端加密", "End-to-end encryption off"),
        L.t("管理员尚未配置加密密钥；消息只能以服务器加密存储，管理员可读。", "Support hasn't configured an encryption key yet. Messages can only use server-side encryption that support can read."),
        FEncryptionWarn,
    )
    hasImage -> FbEncryptionInfo(
        L.t("本次使用普通加密存储", "Standard encryption for this submission"),
        L.t("图片附件不支持端到端加密；移除图片后，新反馈会自动启用端到端加密。", "Image attachments don't support end-to-end encryption. Remove the image and your new feedback will be end-to-end encrypted automatically."),
        FEncryptionWarn,
    )
    else -> FbEncryptionInfo(
        L.t("端到端加密已启用", "End-to-end encryption enabled"),
        L.t("仅管理员可解密，服务器只保存密文。", "Only support can decrypt it. The server stores ciphertext only."),
        FAccent,
    )
}

private fun fbPlaintextReason(checked: Boolean, error: String?, keyCount: Int, hasImage: Boolean): String = when {
    error != null -> L.t("无法确认端到端加密是否可用（$error）", "Couldn't confirm whether end-to-end encryption is available ($error)")
    !checked -> L.t("尚未确认端到端加密配置", "The encryption configuration hasn't been confirmed yet")
    keyCount == 0 -> L.t("管理员尚未配置加密密钥", "Support hasn't configured an encryption key yet")
    hasImage -> L.t("图片附件不支持端到端加密", "Image attachments don't support end-to-end encryption")
    else -> L.t("端到端加密暂不可用", "End-to-end encryption isn't available right now")
}

private fun fbTypeLabel(name: String): String {
    if (!L.en) return name
    return when {
        name.contains("连接失败") -> "Connection failed"
        name.contains("速度慢") -> "Slow speed"
        name.contains("节点不可用") -> "Node unavailable"
        name.contains("通知问题") -> "Notifications"
        name == "其他" || name == "其它" -> "Other"
        else -> name
    }
}

/** 诊断信息里的机型：模拟器原始串（"Android SDK built for x86_64" 等）对用户没有意义，统一映射成「Android 模拟器」。 */
private fun fbDeviceModel(): String {
    val manufacturer = android.os.Build.MANUFACTURER.orEmpty().trim()
    val model = android.os.Build.MODEL.orEmpty().trim()
    val hardware = android.os.Build.HARDWARE.orEmpty()
    val fingerprint = android.os.Build.FINGERPRINT.orEmpty()
    val emulator = model.contains("sdk", ignoreCase = true) || model.contains("emulator", ignoreCase = true) ||
        model.contains("emu64", ignoreCase = true) || hardware.contains("ranchu", ignoreCase = true) ||
        hardware.contains("goldfish", ignoreCase = true) || fingerprint.startsWith("generic", ignoreCase = true) ||
        manufacturer.contains("Genymotion", ignoreCase = true)
    return when {
        emulator -> L.t("Android 模拟器", "Android Emulator")
        manufacturer.isBlank() || model.startsWith(manufacturer, ignoreCase = true) -> model.ifBlank { L.t("安卓设备", "Android device") }
        model.isBlank() -> manufacturer
        else -> "$manufacturer $model"
    }
}

private val FeedbackSocketClient: OkHttpClient = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .pingInterval(20, TimeUnit.SECONDS)
    .build()

/** 展示层兜底：历史记录里可能存着模拟器的原始机型串（"unknown Android SDK built for x86_64"），统一显示成「Android 模拟器」。 */
private fun fbDisplayDevice(raw: String): String {
    val value = raw.trim()
    if (value.isEmpty()) return L.t("安卓设备", "Android device")
    val lower = value.lowercase(Locale.ROOT)
    val emulator = lower.contains("android sdk built for") || lower.contains("sdk_gphone") || lower.contains("emulator") ||
        lower.contains("generic_x86") || lower.contains("goldfish") || lower.contains("ranchu") || lower.contains("android sdk built") ||
        lower.contains("android 模拟器") || lower.contains("unknown")
    return when {
        emulator -> L.t("Android 模拟器", "Android Emulator")
        lower == "安卓设备" || lower == "android device" -> L.t("安卓设备", "Android device")
        else -> value
    }
}

private fun fbIsChinese(text: String): Boolean = text.any { it.code in 0x4E00..0x9FFF }

/** 传输层/系统异常 → 当前界面语言的人读原因（中文界面不出现英文系统异常，英文界面不出现中文异常）。 */
private fun fbHumanError(error: Throwable?): String {
    val raw = error?.message?.trim().orEmpty()
    val lower = raw.lowercase(Locale.ROOT)
    return when {
        error is java.net.SocketTimeoutException || lower.contains("timeout") || lower.contains("timed out") ->
            L.t("请求超时，请检查网络后重试", "Request timed out. Check your connection and try again.")
        error is java.net.UnknownHostException || error is java.net.ConnectException || error is java.net.NoRouteToHostException ||
            lower.contains("failed to connect") || lower.contains("unable to resolve host") || lower.contains("network is unreachable") ->
            L.t("网络不可用，请检查连接", "Network unavailable. Check your connection.")
        raw.isEmpty() -> L.t("操作失败，请重试", "Something went wrong. Please try again.")
        L.en && fbIsChinese(raw) -> "Something went wrong. Please try again."
        !L.en && !fbIsChinese(raw) -> L.t("操作失败，请重试", "Something went wrong. Please try again.")
        else -> raw
    }
}

/** 服务端错误文案：中文界面直接用；英文界面把已知中文原因映射为英文，未知中文原因退化为通用英文提示，避免中英混排。 */
private fun fbServerError(text: String, fallback: String): String {
    if (!fbIsChinese(text)) return if (L.en || fbIsChinese(fallback)) fallback else text
    if (!L.en) return text
    return when {
        text.contains("管理员尚未配置加密密钥") -> "Support hasn't configured an encryption key yet"
        text.contains("暂不支持用户自行结束") -> "Ending conversations yourself isn't available right now."
        text.contains("反馈会话不存在") -> "This conversation no longer exists"
        text.contains("密钥服务") || text.contains("暂不可用") -> "The key service is temporarily unavailable. Please try again later."
        text.contains("不能超过") || text.contains("超过") && Regex("(\\d+)\\s*MB").containsMatchIn(text) -> {
            val n = Regex("(\\d+)\\s*MB").find(text)?.groupValues?.getOrNull(1)
            if (n != null) "Files can't exceed ${n}MB" else "The file is too large"
        }
        text.contains("内容为空") -> "The message is empty"
        text.contains("端到端") || text.contains("加密附件") -> "Attachments in end-to-end encrypted chats must be encrypted"
        text.contains("仅支持图片") || text.contains("仅接受图片") -> "New feedback only supports one image attachment"
        text.contains("权限") || text.contains("未开启") || text.contains("未开放") -> "Support hasn't enabled this attachment type"
        text.contains("尚未上传") || text.contains("失效") || text.contains("过期") -> "This attachment upload has expired. Please upload it again"
        text.contains("已结束") || text.contains("已关闭") || text.contains("会话关闭") || text.contains("closed", ignoreCase = true) -> "This conversation has ended. Start a new feedback if you have another question."
        text.contains("无效") -> "The request was rejected by the server"
        else -> "The server couldn't complete the request. Please try again later."
    }
}

/** 诊断信息里的「最近一次连接错误」：历史值可能是中文界面时写入的，英文界面展示时按已知词条映射，不留中英混排。 */
private fun fbLocalizeError(raw: String): String {
    val value = raw.trim()
    if (value.isEmpty()) return ""
    val zhToEn = listOf(
        "节点握手超时" to "Node handshake timed out",
        "节点连接超时" to "Node connection timed out",
        "连接超时" to "Connection timed out",
        "缺少节点配置" to "Node configuration is missing",
        "节点配置不完整" to "Node configuration is incomplete",
        "VPN 启动失败" to "VPN failed to start",
        "无法启动 VPN 服务" to "Couldn't start the VPN service",
        "VPN 核心启动超时（20 秒），请查看后台事件" to "VPN core startup timed out (20s)",
        "设备已被禁用" to "This device has been disabled",
    )
    if (L.en) {
        if (!fbIsChinese(value)) return value
        for ((zh, en) in zhToEn) if (value.contains(zh)) return en
        return when {
            value.contains("超时") -> "Connection timed out"
            value.contains("失败") -> "Connection failed"
            else -> "Connection error"
        }
    }
    val enToZh = zhToEn.associate { (zh, en) -> en to zh }
    return enToZh[value] ?: value
}

/** 诊断卡正文不截断关键信息：只有「最近错误」过长时数据侧截到 60 字符 + 省略号。 */
private fun fbShortError(raw: String): String {
    val value = raw.trim()
    return if (value.length > 60) value.take(60) + "…" else value
}

/** 附件地址兼容：OSS 直传后服务端返回短时签名 GET 的绝对 URL；历史本地附件仍是 /api/feedback/attachments/… 相对路径。 */
private fun fbAttachmentUrl(url: String): String =
    if (url.startsWith("http://") || url.startsWith("https://")) url else Net.BACKEND + url

/** 已结束会话的统一提示文案（顶部/会话内提示、发送拦截、工具点击提示复用同一句）。 */
private fun fbClosedMessage(): String =
    L.t("会话已结束，如有新问题请新建反馈", "This conversation has ended. Start a new feedback if you have another question.")

/** 上传链路网络异常 → 可读原因（不带「上传失败：」前缀，由调用方拼接）。 */
private fun fbUploadNetReason(e: Throwable): String = when (e) {
    is java.net.SocketTimeoutException -> L.t("网络超时，请检查网络后重试", "Network timed out. Check your connection and try again.")
    is java.net.UnknownHostException, is java.net.ConnectException, is java.net.NoRouteToHostException ->
        L.t("网络不可用，请检查连接后重试", "Network unavailable. Check your connection and try again.")
    else -> fbHumanError(e)
}

/** OSS PUT 非 200 → 可读原因（解析 OSS XML 的 <Code>，映射为中文/英文提示）。 */
private fun fbOssRejectReason(code: Int, body: String): String {
    val ossCode = Regex("<Code>([^<]+)</Code>").find(body)?.groupValues?.getOrNull(1).orEmpty()
    return when {
        code == 403 || ossCode == "SignatureDoesNotMatch" || ossCode == "AccessDenied" || ossCode == "InvalidAccessKeyId" ->
            L.t("上传失败：上传签名无效或已过期，请重新提交", "Upload failed: the upload signature is invalid or expired. Please try again.")
        ossCode == "EntityTooLarge" || code == 413 ->
            L.t("上传失败：附件超过大小限制", "Upload failed: the attachment is too large.")
        code == 412 || ossCode == "PreconditionFailed" ->
            L.t("上传失败：上传条件不匹配，请重新提交", "Upload failed: upload precondition failed. Please try again.")
        code >= 500 ->
            L.t("上传失败：OSS 服务暂时不可用（${code}），请稍后重试", "Upload failed: OSS is temporarily unavailable (${code}). Please try again later.")
        else ->
            L.t("上传失败：OSS 拒绝了上传（${code}）", "Upload failed: OSS rejected the upload (${code}).")
    }
}

/** 提交/发送失败前缀：上传链路失败已是完整可读句（「上传失败：…」），不再叠「提交失败：上传失败：…」。 */
private fun fbStageError(stageZh: String, stageEn: String, t: Throwable?): String {
    val msg = fbHumanError(t)
    val upload = L.t("上传失败：", "Upload failed: ")
    return if (msg.startsWith(upload)) msg else L.t(stageZh, stageEn) + msg
}

/** 明文提交时持久化的原因（plainReason）按当前界面语言展示：中文创建、英文查看（或反之）也不混排。 */
private fun fbLocalizeReason(raw: String): String {
    val value = raw.trim()
    if (value.isEmpty()) return value
    val zhToEn = listOf(
        "图片附件不支持端到端加密" to "Image attachments don't support end-to-end encryption",
        "管理员尚未配置加密密钥" to "Support hasn't configured an encryption key yet",
        "尚未确认端到端加密配置" to "The encryption configuration hasn't been confirmed yet",
        "端到端加密暂不可用" to "End-to-end encryption isn't available right now",
    )
    if (L.en) {
        if (!fbIsChinese(value)) return value
        for ((zh, en) in zhToEn) if (value == zh) return en
        val keyErrZh = "无法确认端到端加密是否可用（"
        if (value.startsWith(keyErrZh) && value.endsWith("）")) {
            val inner = value.removePrefix(keyErrZh).removeSuffix("）")
            return "Couldn't confirm whether end-to-end encryption is available (${fbLocalizeError(inner)})"
        }
        return "End-to-end encryption isn't available right now"
    }
    val enToZh = zhToEn.associate { (zh, en) -> en to zh }
    enToZh[value]?.let { return it }
    val keyErrEn = "Couldn't confirm whether end-to-end encryption is available ("
    if (value.startsWith(keyErrEn) && value.endsWith(")")) {
        return "无法确认端到端加密是否可用（${value.removePrefix(keyErrEn).removeSuffix(")")}）"
    }
    return value
}

// ───────────────────────── 数据与接口 ─────────────────────────

private data class FbType(val id: Int, val name: String)
/**
 * 公开 client-config 的 feedback 段（后台配置优先，字段缺失/请求失败才用这些契约默认值兜底）：
 * - userCloseEnabled 默认 true；feedbackClientCacheDays 默认 7（0=永久保留）
 * - E2EE 临时明文 TTL：e2eeTempViewTtlSeconds 默认 120；e2eeTempBackgroundTtlSeconds 默认 180
 * - 内存缓存上限：attachmentMemCacheMB 默认 24；imageMemCacheMB 默认 12
 */
private data class FbClientConfig(
    val userCloseEnabled: Boolean = true,
    val cacheDays: Int = 7,
    val e2eeTempViewTtlSeconds: Int = 120,
    val e2eeTempBackgroundTtlSeconds: Int = 180,
    val attachmentMemCacheMB: Int = 24,
    val imageMemCacheMB: Int = 12,
)
internal data class FbThread(
    val id: Int, val categoryName: String, val deviceModel: String, val status: String,
    val filePermissionImage: Boolean, val filePermissionFile: Boolean, val filePermissionVideo: Boolean,
    val fileMaxMB: Int, val videoMaxMB: Int,
    val lastMessage: String, val unreadAdmin: Int, val updatedAt: String, val encryptionMode: String,
    val appVersion: String = "", val lastError: String = "", val nodeName: String = "",
    /** 后台结束/重开元数据（task-11 契约）：closedAt/closedBy/closeReason；重开后清空。 */
    val closedAt: String = "", val closedBy: Int? = null, val closeReason: String = "",
) {
    /** 后台「会话已结束」状态（thread.status = "closed"）：只读，不可发送/回复/上传附件。 */
    val isClosed: Boolean get() = status.trim().equals("closed", ignoreCase = true)
}
data class FbMessage(
    val id: Int, val sender: String, val body: String, val attachmentUrl: String,
    val attachmentName: String, val attachmentType: String, val createdAt: String, val userReadAt: String?,
    val ciphertext: String, val nonce: String,
    /** 管理员是否已读（服务端 admin_read_at）：仅用于用户自己气泡上的「已读」回执。 */
    val adminReadAt: String? = null,
    /** OSS 加密附件（docs/OSS_DIRECT_UPLOAD.md v2）：nonce 为标准 Base64 12B；非加密/无附件为空串。 */
    val attachmentNonce: String = "",
    /** true = E2EE 会话里的加密附件（attachmentUrl 指向密文，需线程密钥 AES-GCM 解密 MVFB 后才可展示）。 */
    val attachmentEncrypted: Boolean = false,
    /** 原始 attachmentSize（OSS 对象字节数；加密附件为密文字节数）。 */
    val attachmentSize: Long = 0,
)

/**
 * 解密/下载后的附件明文。
 * - bytes：仅旧的内存路径/解密结果使用；持久缓存命中时可为空，真实数据在 file 指向的私有持久文件里；
 * - file：App 私有持久缓存文件（filesDir/feedback_media/...），不是 cache/feedback 临时目录；
 * - fromPersistentCache：本次是否直接命中本地持久缓存（无需下载/解密）。
 */
data class FbPlainAttachment(
    val bytes: ByteArray,
    val name: String,
    val mime: String,
    val type: String,
    val file: File? = null,
    val fromPersistentCache: Boolean = false,
    val size: Long = -1L,
) {
    val byteCount: Long get() = if (size >= 0L) size else bytes.size.toLong()
}

/** OSS 直传票据（POST /api/feedback/attachments/presign 的返回）。 */
private data class FbUploadTicket(val objectKey: String, val uploadUrl: String, val method: String, val headers: JSONObject, val expiresAt: String)

/** 附件上传链路的可读失败（presign 被拒 / OSS PUT 失败 / 网络异常），message 已是当前界面语言的完整句子。 */
private class FbUploadException(message: String) : Exception(message)

/** 服务端以 HTTP 409 / error.code=THREAD_CLOSED 拒绝写入（发送消息、presign、开启 E2EE 等）：会话已结束。 */
private class FbThreadClosedException(val serverMessage: String) : Exception(serverMessage)

private object FeedbackApi {
    private val http = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS).build()
    private val json = "application/json; charset=utf-8".toMediaTypeOrNull()

    fun types(): List<FbType> = JSONObject(get("/api/feedback/types")).optJSONArray("items").objects().map { FbType(it.optInt("id"), it.optString("name")) }
    fun threads(deviceId: String): List<FbThread> = JSONObject(get("/api/feedback/threads?deviceId=${enc(deviceId)}")).optJSONArray("items").objects().map(::thread)
    /** 读取后台公开 client-config：data.feedback.feedbackClientCacheDays / userCloseEnabled（不写死；仅字段缺失/请求失败时按契约默认值兜底）。 */
    private fun intField(fb: JSONObject, key: String): Int? {
        if (!fb.has(key) || fb.isNull(key)) return null
        return when (val raw = fb.opt(key)) {
            is Number -> raw.toInt()
            is String -> raw.trim().toIntOrNull()
            else -> null
        }
    }
    /** 解析 feedback 段；缺失字段沿用 base（默认 base=契约默认值）。数值做防呆范围限制，不覆盖后端下发的正常值。 */
    fun parseFeedbackConfig(fb: JSONObject, base: FbClientConfig = FbClientConfig()): FbClientConfig {
        val days = (intField(fb, "feedbackClientCacheDays") ?: intField(fb, "clientCacheDays") ?: intField(fb, "feedbackLocalCacheDays") ?: base.cacheDays).coerceIn(0, 3650)
        val enabled = if (fb.has("userCloseEnabled") && !fb.isNull("userCloseEnabled")) fb.optBoolean("userCloseEnabled", base.userCloseEnabled) else base.userCloseEnabled
        val viewTtl = (intField(fb, "e2eeTempViewTtlSeconds") ?: base.e2eeTempViewTtlSeconds).coerceIn(1, 86_400)
        val bgTtl = (intField(fb, "e2eeTempBackgroundTtlSeconds") ?: base.e2eeTempBackgroundTtlSeconds).coerceIn(1, 86_400)
        val attachMb = (intField(fb, "attachmentMemCacheMB") ?: base.attachmentMemCacheMB).coerceIn(1, 512)
        val imageMb = (intField(fb, "imageMemCacheMB") ?: base.imageMemCacheMB).coerceIn(1, 512)
        return FbClientConfig(enabled, days, viewTtl, bgTtl, attachMb, imageMb)
    }
    fun clientConfig(): FbClientConfig {
        val root = JSONObject(get("/api/client-config"))
        ClientConfig.applySpeedTest(root)
        ClientConfig.applyUsedNodeReport(root)
        ClientConfig.applyFreeNodesRefresh(root)
        ClientConfig.applyTrafficReport(root)
        val fb = root.optJSONObject("data")?.optJSONObject("feedback") ?: root.optJSONObject("feedback") ?: JSONObject()
        return parseFeedbackConfig(fb)
    }
    /** 公告轮询响应根部的 feedback 段（后台同步下发）；没有 feedback 对象返回 null，避免旧后端把本地已保存配置重置。 */
    fun mergeFeedbackFromRoot(root: JSONObject, base: FbClientConfig): FbClientConfig? {
        val fb = root.optJSONObject("data")?.optJSONObject("feedback") ?: root.optJSONObject("feedback") ?: return null
        return parseFeedbackConfig(fb, base)
    }
    /** 用户端「结束会话」：POST /api/feedback/threads/:id/close，JSON body {deviceId}；成功/幂等均返回权威 thread。 */
    fun closeThread(id: Int, deviceId: String): FbThread {
        val payload = JSONObject().put("deviceId", deviceId).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id/close").post(payload).build()
        val text = http.newCall(request).execute().use { res ->
            val body = res.body?.string() ?: "{}"
            if (!res.isSuccessful) error(errorMessage(body, L.t("结束失败（${res.code}）", "Couldn't end (${res.code})")))
            body
        }
        val root = runCatching { JSONObject(text) }.getOrNull()
        val t = root?.optJSONObject("thread") ?: error(L.t("结束失败：服务端返回异常", "Couldn't end: unexpected server response"))
        return thread(t)
    }
    fun encodeThread(t: FbThread): JSONObject = JSONObject().apply {
        put("id", t.id); put("categoryName", t.categoryName); put("deviceModel", t.deviceModel); put("status", t.status)
        put("filePermissionImage", t.filePermissionImage); put("filePermissionFile", t.filePermissionFile); put("filePermissionVideo", t.filePermissionVideo)
        put("fileMaxMB", t.fileMaxMB); put("videoMaxMB", t.videoMaxMB); put("lastMessage", t.lastMessage); put("unreadAdmin", t.unreadAdmin)
        put("updatedAt", t.updatedAt); put("encryptionMode", t.encryptionMode); put("appVersion", t.appVersion); put("lastError", t.lastError); put("nodeName", t.nodeName)
        put("closedAt", t.closedAt); put("closedBy", t.closedBy ?: JSONObject.NULL); put("closeReason", t.closeReason)
    }
    fun encodeMessage(m: FbMessage): JSONObject = JSONObject().apply {
        // 隐私：缓存不保存 attachmentUrl（可能带签名 query/过期 token/绝对域名），只保存 objectKey 等非签名元数据；
        // 附件实际下载地址由每次后台刷新从服务端重新获取，离线缓存先展示文本/元数据。
        put("id", m.id); put("sender", m.sender); put("body", m.body); put("attachmentObjectKey", cacheObjectKey(m.attachmentUrl)); put("attachmentName", m.attachmentName)
        put("attachmentType", m.attachmentType); put("createdAt", m.createdAt); put("userReadAt", m.userReadAt ?: JSONObject.NULL)
        put("ciphertext", m.ciphertext); put("nonce", m.nonce); put("adminReadAt", m.adminReadAt ?: JSONObject.NULL)
        put("attachmentNonce", m.attachmentNonce); put("attachmentEncrypted", m.attachmentEncrypted); put("attachmentSize", m.attachmentSize)
    }
    private fun cacheObjectKey(url: String): String {
        if (url.isBlank()) return ""
        val clean = url.substringBefore('?').substringBefore('#')
        Regex("""(feedback/\d{4,6}/[A-Za-z0-9._-]+)$""").find(clean)?.let { return it.groupValues[1] }
        return clean.substringAfter("/__oss-get/", "").ifBlank { clean.substringAfter("/api/feedback/attachments/", "") }.ifBlank { clean.substringAfterLast('/') }
    }
    fun decodeThread(o: JSONObject): FbThread = thread(o)
    fun decodeMessage(o: JSONObject): FbMessage = message(o).copy(attachmentUrl = "")
    fun ticket(deviceId: String): String {
        val body = JSONObject().put("deviceId", deviceId).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/ws-ticket").post(body).build()
        return JSONObject(http.newCall(request).execute().use { it.body?.string() ?: "{}" }).optString("ticket")
    }
    fun threadDetail(id: Int, deviceId: String): Pair<FbThread, List<FbMessage>> {
        val root = JSONObject(get("/api/feedback/threads/$id?deviceId=${enc(deviceId)}"))
        return thread(root.getJSONObject("thread")) to root.optJSONArray("messages").objects().map(::message)
    }
    /**
     * 缓存清理专用删除确认（不要用 unread 判断删除）：
     * - HTTP 200 → true：会话仍存在（可能只是超过 threads LIMIT 100 排在后面，或 auto-close 仍保留），保留本地文本+附件缓存；
     * - HTTP 400 + error.code=VALIDATION_ERROR + message 明确「反馈会话不存在」→ false：服务端已清理删除，可立即删本地缓存；
     * - 其它任何情况（无网络/超时/401/404/500/其它校验错误）→ null：无法确认，保留缓存，绝不误删。
     */
    fun threadStatusForCache(id: Int, deviceId: String): Boolean? {
        return try {
            val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id?deviceId=${enc(deviceId)}").get().build()
            http.newCall(request).execute().use { res ->
                val text = runCatching { res.body?.string() }.getOrNull().orEmpty()
                if (res.isSuccessful) true
                else if (res.code == 400) {
                    val err = runCatching { JSONObject(text).optJSONObject("error") }.getOrNull()
                    val code = err?.optString("code").orEmpty()
                    val msg = err?.optString("message").orEmpty().ifBlank { text }
                    if (code == "VALIDATION_ERROR" && msg.contains("反馈会话不存在")) false else null
                } else null
            }
        } catch (_: Throwable) { null }
    }
    // 大文件（视频 ≤30MB）PUT 到 OSS 用更宽松的超时；JSON 接口仍用 http
    private val uploadHttp = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).writeTimeout(180, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS).callTimeout(240, TimeUnit.SECONDS).build()

    /**
     * 申请 OSS 直传预签名：POST /api/feedback/attachments/presign。
     * purpose = "thread"（新反馈首图，仅 image ≤3MB）/ "message"（已有明文会话，需 threadId，按权限位与大小限制）。
     */
    fun presign(deviceId: String, purpose: String, threadId: Int?, kind: String, filename: String, mime: String, size: Int): FbUploadTicket {
        val payload = JSONObject().put("deviceId", deviceId).put("purpose", purpose).put("kind", kind)
            .put("filename", filename).put("mime", mime).put("size", size)
        if (threadId != null) payload.put("threadId", threadId)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/attachments/presign").post(payload.toString().toRequestBody(json)).build()
        val response = try {
            http.newCall(request).execute()
        } catch (e: java.io.IOException) {
            throw FbUploadException(L.t("上传失败：", "Upload failed: ") + fbUploadNetReason(e))
        }
        val text = response.use { it.body?.string() ?: "{}" }
        if (!response.isSuccessful) {
            val fallback = L.t("服务端拒绝了上传请求（${response.code}）", "The server rejected the upload (${response.code})")
            val msg = errorMessage(text, fallback)
            if (response.code == 409 || runCatching { JSONObject(text).optJSONObject("error")?.optString("code") }.getOrNull() == "THREAD_CLOSED") throw FbThreadClosedException(msg)
            throw FbUploadException(L.t("上传失败：", "Upload failed: ") + msg)
        }
        val root = runCatching { JSONObject(text) }.getOrNull()
        val objectKey = root?.optString("objectKey").orEmpty()
        val uploadUrl = root?.optString("uploadUrl").orEmpty()
        if (root == null || objectKey.isBlank() || uploadUrl.isBlank()) {
            throw FbUploadException(L.t("上传失败：服务端返回异常，请稍后重试", "Upload failed: unexpected server response. Please try again."))
        }
        return FbUploadTicket(objectKey, uploadUrl, root.optString("method", "PUT").ifBlank { "PUT" }, root.optJSONObject("headers") ?: JSONObject(), root.optString("expiresAt"))
    }

    /**
     * 把原始字节直接 PUT 到 OSS 预签名 URL：按票据 method + headers（Content-Type 与签名一致），不附加 Authorization / 任何 AK。
     * OSS 返回 200 即成功；403/4xx/5xx 映射为可读的中文/英文原因。
     */
    fun uploadAttachment(ticket: FbUploadTicket, bytes: ByteArray, mime: String) {
        val method = ticket.method.uppercase(Locale.ROOT)
        if (method != "PUT") throw FbUploadException(L.t("上传失败：服务端下发了不支持的传输方式", "Upload failed: unsupported upload method."))
        var contentType = mime.ifBlank { "application/octet-stream" }
        val builder = Request.Builder().url(ticket.uploadUrl)
        val names = ticket.headers.keys()
        while (names.hasNext()) {
            val name = names.next()
            if (name.equals("Authorization", ignoreCase = true) || name.equals("Content-Length", ignoreCase = true) || name.equals("Host", ignoreCase = true)) continue
            val value = ticket.headers.optString(name)
            if (name.equals("Content-Type", ignoreCase = true)) {
                if (value.isNotBlank()) contentType = value
                continue // 由 RequestBody 的 media type 写入，保证与签名时的 Content-Type 完全一致
            }
            if (value.isNotBlank()) builder.header(name, value)
        }
        builder.method("PUT", bytes.toRequestBody(contentType.toMediaTypeOrNull()))
        val response = try {
            uploadHttp.newCall(builder.build()).execute()
        } catch (e: java.io.IOException) {
            throw FbUploadException(L.t("上传失败：", "Upload failed: ") + fbUploadNetReason(e))
        }
        response.use {
            if (it.code != 200) throw FbUploadException(fbOssRejectReason(it.code, runCatching { it.body?.string() }.getOrNull().orEmpty()))
        }
    }

    /** 新会话：JSON 提交（不再 multipart）；有附件时带 attachmentKey（已直传 OSS 的 objectKey）。 */
    fun create(deviceId: String, categoryId: Int, description: String, contact: String, attachmentKey: String?, appVersion: String): Int {
        val payload = JSONObject().put("deviceId", deviceId).put("categoryId", categoryId).put("description", description).put("contact", contact)
            .put("platform", "android").put("appVersion", appVersion)
            .put("deviceModel", fbDeviceModel())
            .put("nodeName", Store.selected()?.name ?: "").put("lastError", VpnState.error.value ?: "")
        if (!attachmentKey.isNullOrBlank()) payload.put("attachmentKey", attachmentKey)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads").post(payload.toString().toRequestBody(json)).build()
        val response = http.newCall(request).execute()
        val text = response.use { it.body?.string() ?: "{}" }
        if (!response.isSuccessful) error(errorMessage(text, L.t("提交失败（${response.code}）", "Could not submit (${response.code})")))
        val root = runCatching { JSONObject(text) }.getOrElse { error(L.t("提交失败（${response.code}）", "Could not submit (${response.code})")) }
        return root.optJSONObject("thread")?.optInt("id") ?: error(errorMessage(text, L.t("提交失败", "Could not submit")))
    }

    /** 发消息：JSON 提交（不再 multipart）；有附件时带 attachmentKey（已直传 OSS 的 objectKey）。 */
    fun send(id: Int, deviceId: String, body: String, attachmentKey: String?) {
        val payload = JSONObject().put("deviceId", deviceId).put("body", body)
        if (!attachmentKey.isNullOrBlank()) payload.put("attachmentKey", attachmentKey)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id/messages").post(payload.toString().toRequestBody(json)).build()
        http.newCall(request).execute().use { if (!it.isSuccessful) error(serverMessage(it, L.t("发送失败", "Could not send"))) }
    }
    fun read(id: Int, deviceId: String) {
        val payload = JSONObject().put("deviceId", deviceId).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id/read").post(payload).build()
        http.newCall(request).execute().close()
    }
    fun adminE2EEKeys(): List<Pair<Int, String>> {
        val arr = JSONObject(get("/api/feedback/e2ee/keys")).optJSONArray("items") ?: return emptyList()
        // 只统计「真的能用来加密」的密钥：缺 id / 缺 JWK 的条目不算可用密钥，避免表单显示已启用、提交时才失败。
        return (0 until arr.length()).mapNotNull { i ->
            val obj = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = obj.optInt("id")
            val pub = obj.optString("publicKey")
            if (id <= 0 || obj.optBoolean("revoked", false) || pub.isBlank()) return@mapNotNull null
            val jwk = runCatching { JSONObject(pub) }.getOrNull() ?: return@mapNotNull null
            if (jwk.optString("n").isBlank() || jwk.optString("e").isBlank()) return@mapNotNull null
            id to pub
        }
    }
    fun createE2EE(deviceId: String, categoryId: Int, description: String, contact: String, aes: SecretKey, appVersion: String): Int {
        val envelopes = E2EECrypto.envelopes(aes)
        val payload = JSONObject().put("deviceId", deviceId).put("categoryId", categoryId).put("contact", contact)
            .put("platform", "android").put("appVersion", appVersion).put("deviceModel", fbDeviceModel())
            .put("nodeName", Store.selected()?.name ?: "").put("lastError", VpnState.error.value ?: "")
            .put("envelopes", envelopes)
        val (cipher, nonce) = E2EECrypto.encryptWith(aes, description); payload.put("ciphertext", cipher).put("nonce", nonce)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/e2ee").post(payload.toString().toRequestBody(json)).build()
        val text = http.newCall(request).execute().use { it.body?.string() ?: "{}" }
        val root = runCatching { JSONObject(text) }.getOrNull()
        return root?.optJSONObject("thread")?.optInt("id")?.takeIf { it > 0 } ?: error(errorMessage(text, L.t("创建加密反馈失败", "Could not create encrypted feedback")))
    }
    fun enableE2EE(threadId: Int, deviceId: String, envelopes: JSONArray) {
        val payload = JSONObject().put("deviceId", deviceId).put("envelopes", envelopes).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$threadId/e2ee").post(payload).build()
        http.newCall(request).execute().use { if (!it.isSuccessful) error(serverMessage(it, L.t("开启端到端加密失败", "Could not enable end-to-end encryption"))) }
    }
    /**
     * E2EE 发消息（v2）：纯文本 = ciphertext + nonce；
     * 纯附件 = attachmentKey + attachmentNonce + attachmentType（不带 body/ciphertext/nonce）；
     * 文本 + 附件 = 以上两组同时带（文本 nonce 与附件 nonce 各自独立随机）。
     */
    fun sendEncrypted(
        threadId: Int, deviceId: String, ciphertext: String, nonce: String,
        attachmentKey: String? = null, attachmentNonce: String? = null, attachmentType: String? = null,
    ) {
        val payload = JSONObject().put("deviceId", deviceId)
        if (!attachmentKey.isNullOrBlank()) {
            payload.put("attachmentKey", attachmentKey).put("attachmentNonce", attachmentNonce ?: "").put("attachmentType", attachmentType ?: "")
            if (ciphertext.isNotEmpty()) payload.put("ciphertext", ciphertext).put("nonce", nonce)
        } else {
            payload.put("ciphertext", ciphertext).put("nonce", nonce)
        }
        val body = payload.toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$threadId/messages").post(body).build()
        http.newCall(request).execute().use { if (!it.isSuccessful) error(serverMessage(it, L.t("发送失败", "Could not send"))) }
    }
    /** 下载加密附件密文（签名 GET 绝对 URL）；仅用于 E2EE 附件本地解密。 */
    fun downloadBytes(url: String): ByteArray {
        val request = Request.Builder().url(url).get().build()
        uploadHttp.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw java.io.IOException("HTTP ${response.code}")
            return response.body?.bytes() ?: throw java.io.IOException("empty body")
        }
    }
    /** 明文附件流式下载到文件（避免大视频整段读进内存）；失败抛 IOException，由调用方清理 .part。 */
    fun downloadToFile(url: String, target: File) {
        val request = Request.Builder().url(url).get().build()
        uploadHttp.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw java.io.IOException("HTTP ${response.code}")
            val body = response.body ?: throw java.io.IOException("empty body")
            target.outputStream().use { out -> body.byteStream().use { input -> input.copyTo(out) } }
        }
    }
    private fun serverMessage(response: Response, fallback: String): String {
        val text = runCatching { response.body?.string() }.getOrNull().orEmpty()
        val msg = errorMessage(text, "$fallback（${response.code}）")
        // task-11：关闭后写操作统一 HTTP 409 + error.code=THREAD_CLOSED → 交给 UI 切换为已结束只读，而不是普通发送失败
        if (response.code == 409 || runCatching { JSONObject(text).optJSONObject("error")?.optString("code") }.getOrNull() == "THREAD_CLOSED") throw FbThreadClosedException(msg)
        return msg
    }
    /** 后端既可能返回 {message}，也可能返回 {error:{message}}；两种都取到可读原因。 */
    private fun errorMessage(text: String, fallback: String): String {
        val root = runCatching { JSONObject(text) }.getOrNull()
        val direct = root?.optString("message").orEmpty().takeIf { it.isNotBlank() }
        val nested = root?.optJSONObject("error")?.optString("message").orEmpty().takeIf { it.isNotBlank() }
        return fbServerError(direct ?: nested ?: fallback, fallback)
    }
    private fun get(path: String): String {
        val request = Request.Builder().url(Net.BACKEND + path).build()
        return http.newCall(request).execute().use { response ->
            val text = response.body?.string() ?: "{}"
            if (!response.isSuccessful) error(errorMessage(text, "HTTP ${response.code}"))
            text
        }
    }
    private fun enc(value: String) = URLEncoder.encode(value, "UTF-8")
    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
    private fun thread(o: JSONObject) = FbThread(
        o.optInt("id"), o.optString("categoryName"), o.optString("deviceModel"), o.optString("status"),
        o.optBoolean("filePermissionImage"), o.optBoolean("filePermissionFile"), o.optBoolean("filePermissionVideo"),
        o.optInt("fileMaxMB", 5), o.optInt("videoMaxMB", 30), o.optString("lastMessage"), o.optInt("unreadAdmin"),
        o.optString("updatedAt"), o.optString("encryptionMode", "server"),
        appVersion = o.optString("appVersion"), lastError = o.optString("lastError"), nodeName = o.optString("nodeName"),
        closedAt = if (o.isNull("closedAt")) "" else o.optString("closedAt"),
        closedBy = if (o.isNull("closedBy")) null else o.optInt("closedBy"),
        closeReason = if (o.isNull("closeReason")) "" else o.optString("closeReason"),
    )
    private fun message(o: JSONObject) = FbMessage(
        o.optInt("id"), o.optString("sender"), o.optString("body"), o.optString("attachmentUrl"), o.optString("attachmentName"),
        o.optString("attachmentType"), o.optString("createdAt"), if (o.isNull("userReadAt")) null else o.optString("userReadAt"),
        o.optString("ciphertext"), o.optString("nonce"),
        adminReadAt = if (o.isNull("adminReadAt")) null else o.optString("adminReadAt").takeIf { it.isNotBlank() },
        attachmentNonce = o.optString("attachmentNonce"),
        attachmentEncrypted = o.optBoolean("attachmentEncrypted", false),
        attachmentSize = o.optLong("attachmentSize", 0),
    )
}

object E2EECrypto {
    const val NO_KEY_BODY = "[端到端加密消息，本机密钥不可用]"
    const val DECRYPT_FAILED_BODY = "[无法解密该消息]"
    private val b64 = Base64.getEncoder(); private val b64d = Base64.getDecoder(); private val b64url = Base64.getUrlDecoder()
    private fun rawPublic(key: String): PublicKey {
        val jwk = JSONObject(key)
        val n = java.math.BigInteger(1, b64url.decode(jwk.getString("n").trimEnd('=')))
        val e = java.math.BigInteger(1, b64url.decode(jwk.getString("e").trimEnd('=')))
        return KeyFactory.getInstance("RSA").generatePublic(RSAPublicKeySpec(n, e))
    }
    private fun rsaCipher(mode: Int, key: PublicKey): Cipher {
        val c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
        c.init(mode, key, OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT)); return c
    }
    fun generateAes(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    fun envelopes(key: SecretKey): JSONArray {
        val admins = FeedbackApi.adminE2EEKeys(); if (admins.isEmpty()) error(L.t("管理员尚未配置加密密钥", "Support hasn't configured an encryption key yet"))
        val envelopes = JSONArray()
        for ((id, pub) in admins) {
            val encrypted = rsaCipher(Cipher.ENCRYPT_MODE, rawPublic(pub)).doFinal(key.encoded)
            envelopes.put(JSONObject().put("adminKeyId", id).put("ephemeralKey", "rsa-oaep-256").put("nonce", b64.encodeToString(ByteArray(12).also { SecureRandom().nextBytes(it) })).put("ciphertext", b64.encodeToString(encrypted)))
        }
        return envelopes
    }
    /** 会话密钥落盘用 commit：创建加密会话成功后必须立刻持久化，进程随后被杀也不能丢（丢了就再也解不开）。 */
    fun store(context: Context, threadId: Int, key: SecretKey) { context.getSharedPreferences("feedback_e2ee", Context.MODE_PRIVATE).edit().putString("thread_$threadId", b64.encodeToString(key.encoded)).commit() }
    /** 后台已清理该 thread：一并删除本机线程密钥（密钥不再可用，密文缓存已删除）。 */
    fun removeKey(context: Context, threadId: Int) { context.getSharedPreferences("feedback_e2ee", Context.MODE_PRIVATE).edit().remove("thread_$threadId").apply() }
    fun enable(context: Context, threadId: Int, deviceId: String, key: SecretKey) { FeedbackApi.enableE2EE(threadId, deviceId, envelopes(key)); store(context, threadId, key) }
    fun encryptWith(key: SecretKey, text: String): Pair<String, String> {
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        return b64.encodeToString(c.doFinal(text.toByteArray(Charsets.UTF_8))) to b64.encodeToString(iv)
    }
    private fun keyFor(context: Context, threadId: Int): SecretKey? {
        val s = context.getSharedPreferences("feedback_e2ee", Context.MODE_PRIVATE).getString("thread_$threadId", null) ?: return null
        return runCatching { SecretKeySpec(b64d.decode(s), "AES") }.getOrNull()
    }
    fun encrypt(context: Context, threadId: Int, text: String): Pair<String, String> {
        val key = keyFor(context, threadId) ?: error(L.t("本机缺少会话密钥，无法加密", "This device doesn't have the key for this conversation."))
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        return b64.encodeToString(c.doFinal(text.toByteArray(Charsets.UTF_8))) to b64.encodeToString(iv)
    }
    fun decrypt(context: Context, threadId: Int, list: List<FbMessage>): List<FbMessage> {
        val key = keyFor(context, threadId); if (key == null) return list.map { if (it.ciphertext.isNotEmpty()) it.copy(body = NO_KEY_BODY) else it }
        return list.map { m ->
            if (m.ciphertext.isEmpty()) m else {
                // 首次解密后驻留进程内存（LRU）；再次进入会话/加载本地缓存时直接复用明文，不重复 AES-GCM 解密
                val cacheKey = "$threadId:${m.id}:${m.nonce}:${m.ciphertext.hashCode()}"
                val cached = E2EEMessageCache.get(cacheKey)
                if (cached != null) m.copy(body = cached) else runCatching {
                    val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, b64d.decode(m.nonce)))
                    val plain = String(c.doFinal(b64d.decode(m.ciphertext)), Charsets.UTF_8)
                    E2EEMessageCache.put(cacheKey, plain)
                    m.copy(body = plain)
                }.getOrElse { m.copy(body = DECRYPT_FAILED_BODY) }
            }
        }
    }

    /** 附件解密/解析失败（缺密钥、GCM tag 不匹配、MVFB 非法、type 不一致等）→ UI 统一提示「无法解密附件」。 */
    class AttachmentDecryptException : Exception("attachment decrypt failed")

    /**
     * v2 加密附件（MVFB v1 + AES-256-GCM）：
     * bundle = "MVFB"(4B) | version 0x01(1B) | headerLen uint32 BE(4B) | compact header JSON(UTF-8) | 原始文件字节
     * 用线程密钥 + 独立随机 12B nonce 加密整个 bundle；返回 (cipherBytes = 密文||tag16, attachmentNonce 标准 Base64)。
     * 文件名 / MIME / 声明类型 / 原始大小都在加密 header 内，OSS 只见不透明 .bin 密文。
     */
    fun encryptAttachment(context: Context, threadId: Int, payload: ByteArray, name: String, mime: String, type: String): Pair<ByteArray, String> {
        val key = keyFor(context, threadId) ?: error(L.t("本机缺少会话密钥，无法加密附件", "This device doesn't have the key for this conversation."))
        if (type !in listOf("image", "video", "file")) error(L.t("附件类型无效", "Unsupported attachment type"))
        val cleanName = name.substringAfterLast('/').substringAfterLast('\\').ifBlank { "attachment" }.take(255)
        val cleanMime = mime.trim().lowercase(Locale.ROOT).ifBlank { "application/octet-stream" }
        val header = JSONObject().put("name", cleanName).put("mime", cleanMime).put("type", type).put("size", payload.size.toLong()).toString().toByteArray(Charsets.UTF_8)
        val out = ByteArrayOutputStream(9 + header.size + payload.size)
        out.write(byteArrayOf(0x4D, 0x56, 0x46, 0x42)) // "MVFB"
        out.write(0x01)
        out.write((header.size ushr 24) and 0xFF); out.write((header.size ushr 16) and 0xFF); out.write((header.size ushr 8) and 0xFF); out.write(header.size and 0xFF)
        out.write(header)
        out.write(payload)
        val bundle = out.toByteArray()
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) } // 每个附件独立随机 nonce，不复用文本 nonce
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        return cipher.doFinal(bundle) to b64.encodeToString(iv)
    }

    /** 解密并严格校验 MVFB v1 bundle；任何一步不符都抛 AttachmentDecryptException（不展示半成品/乱码）。 */
    fun decryptAttachment(context: Context, threadId: Int, cipherBytes: ByteArray, nonceB64: String): FbPlainAttachment {
        val key = keyFor(context, threadId) ?: throw AttachmentDecryptException()
        val plain = try {
            val iv = b64d.decode(nonceB64)
            if (iv.size != 12) throw AttachmentDecryptException()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            cipher.doFinal(cipherBytes)
        } catch (e: AttachmentDecryptException) {
            throw e
        } catch (e: Exception) {
            throw AttachmentDecryptException()
        }
        if (plain.size < 9) throw AttachmentDecryptException()
        if (plain[0] != 0x4D.toByte() || plain[1] != 0x56.toByte() || plain[2] != 0x46.toByte() || plain[3] != 0x42.toByte()) throw AttachmentDecryptException()
        if ((plain[4].toInt() and 0xFF) != 1) throw AttachmentDecryptException()
        val headerLen = ((plain[5].toInt() and 0xFF) shl 24) or ((plain[6].toInt() and 0xFF) shl 16) or ((plain[7].toInt() and 0xFF) shl 8) or (plain[8].toInt() and 0xFF)
        if (headerLen < 0 || 9 + headerLen > plain.size) throw AttachmentDecryptException()
        val payload = plain.copyOfRange(9 + headerLen, plain.size)
        val obj = try { JSONObject(String(plain, 9, headerLen, Charsets.UTF_8)) } catch (e: Exception) { throw AttachmentDecryptException() }
        val name = obj.optString("name"); val mime = obj.optString("mime"); val type = obj.optString("type"); val size = obj.optLong("size", -1L)
        if (name.isBlank() || mime.isBlank() || type !in listOf("image", "video", "file") || size != payload.size.toLong()) throw AttachmentDecryptException()
        return FbPlainAttachment(payload, name, mime, type)
    }
}

// ───────────────────────── 时间、附件与图片加载 ─────────────────────────

private fun parseServerInstant(value: String): ZonedDateTime? {
    if (value.isBlank()) return null
    return runCatching { OffsetDateTime.parse(value).atZoneSameInstant(ZoneId.systemDefault()) }.getOrNull()
}

private fun formatClock(value: String): String {
    val zoned = parseServerInstant(value) ?: return ""
    return zoned.format(DateTimeFormatter.ofPattern("HH:mm"))
}

private fun formatDayChip(value: String): String {
    val zoned = parseServerInstant(value) ?: return ""
    val date = zoned.toLocalDate()
    val today = java.time.LocalDate.now()
    val hm = zoned.format(DateTimeFormatter.ofPattern("HH:mm"))
    return when {
        date == today -> L.t("今天 $hm", "Today $hm")
        date == today.minusDays(1) -> L.t("昨天 $hm", "Yesterday $hm")
        date.year == today.year -> L.t(
            "${date.monthValue}月${date.dayOfMonth}日 $hm",
            date.format(DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH)) + " $hm"
        )
        else -> L.t(
            "${date.year}年${date.monthValue}月${date.dayOfMonth}日 $hm",
            date.format(DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.ENGLISH)) + " $hm"
        )
    }
}

private fun formatAttachmentSize(bytes: Int): String = when {
    bytes >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024 -> "${bytes / 1024} KB"
    else -> "$bytes B"
}

private object FeedbackImageCache {
    private val cache = object : android.util.LruCache<String, Bitmap>(FbClientConfig().imageMemCacheMB * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount
    }
    /** 上限来自后台 client-config.imageMemCacheMB（默认 12MB 仅兜底）；每次拉到新配置即时 resize。 */
    fun resizeMb(mb: Int) {
        val clamped = mb.coerceIn(1, 512)
        runCatching { cache.resize(clamped * 1024 * 1024) }
        android.util.Log.d("MyVPN", "feedback-image-cache maxMB=$clamped")
    }
    fun get(url: String): Bitmap? = cache.get(url)
    fun put(url: String, bitmap: Bitmap) { cache.put(url, bitmap) }
    fun removePrefix(prefix: String) { cache.snapshot().keys.filter { it.startsWith(prefix) }.forEach { cache.remove(it) } }
    fun clearAll() { cache.evictAll() }
}

private fun loadFeedbackBitmap(url: String): Bitmap {
    val bytes = java.net.URL(url).openStream().use { it.readBytes() }
    return decodeFeedbackBitmap(bytes)
}

private fun decodeFeedbackBitmap(bytes: ByteArray): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    val maxDim = 1600
    while (bounds.outWidth > 0 && bounds.outHeight > 0 && (bounds.outWidth / sample > maxDim || bounds.outHeight / sample > maxDim)) sample *= 2
    val options = BitmapFactory.Options().apply { inSampleSize = sample }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: error("decode failed")
}

/** 解密后的附件明文缓存（仅驻留本机内存，不落盘；key = 会话 + 消息 id）。 */
private object FeedbackAttachmentCache {
    private val cache = object : android.util.LruCache<String, FbPlainAttachment>(FbClientConfig().attachmentMemCacheMB * 1024 * 1024) {
        override fun sizeOf(key: String, value: FbPlainAttachment): Int = value.bytes.size.coerceAtLeast(1)
    }
    /** 上限来自后台 client-config.attachmentMemCacheMB（默认 24MB 仅兜底）；每次拉到新配置即时 resize。 */
    fun resizeMb(mb: Int) {
        val clamped = mb.coerceIn(1, 512)
        runCatching { cache.resize(clamped * 1024 * 1024) }
        android.util.Log.d("MyVPN", "feedback-attachment-cache maxMB=$clamped")
    }
    fun get(key: String): FbPlainAttachment? = cache.get(key)?.also { android.util.Log.d("MyVPN", "e2ee-attachment-cache hit key=$key bytes=${it.byteCount} file=${it.file?.name ?: "-"}") }
    fun put(key: String, value: FbPlainAttachment) { cache.put(key, value); android.util.Log.d("MyVPN", "e2ee-attachment-cache put key=$key bytes=${value.byteCount} file=${value.file?.name ?: "-"}") }
    fun removePrefix(prefix: String) { cache.snapshot().keys.filter { it.startsWith(prefix) }.forEach { cache.remove(it) } }
    fun clearAll() { cache.evictAll() }
}

/** E2EE 文本消息首次解密后的内存缓存（LRU 约 2M 字符；不落盘，进程退出即失效）。 */
private object E2EEMessageCache {
    private val cache = object : android.util.LruCache<String, String>(2 * 1024 * 1024) {
        override fun sizeOf(key: String, value: String): Int = (value.length + key.length).coerceAtLeast(1)
    }
    fun get(key: String): String? = cache.get(key)
    fun put(key: String, value: String) { cache.put(key, value) }
}

private fun isEncryptedAttachment(message: FbMessage): Boolean = message.attachmentEncrypted || message.attachmentNonce.isNotBlank()

private fun guessAttachmentMime(name: String, type: String, fallback: String = ""): String {
    if (fallback.isNotBlank()) return fallback.lowercase(Locale.ROOT)
    val ext = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
    return when (ext) {
        "jpg", "jpeg" -> "image/jpeg"; "png" -> "image/png"; "webp" -> "image/webp"; "gif" -> "image/gif"
        "mp4", "m4v" -> "video/mp4"; "webm" -> "video/webm"; "mov" -> "video/quicktime"
        "pdf" -> "application/pdf"; "txt", "log" -> "text/plain"; "zip" -> "application/zip"
        else -> when (type) { "image" -> "image/jpeg"; "video" -> "video/mp4"; else -> "application/octet-stream" }
    }
}

private fun defaultAttachmentName(type: String): String = when (type) {
    "image" -> "image.jpg"; "video" -> "video.mp4"; else -> "attachment.bin"
}

/**
 * 反馈附件「已解密/已下载明文」的私有持久缓存（filesDir/feedback_media/）：
 * - 与 cache/feedback 临时目录完全分离：临时目录仍是外部查看器/FileProvider 用的一次性副本（按 TTL 清理），这里保存可长期复用的明文；
 * - 文件名不含原文件名：fb_<sha256(threadId)前12>_<sha256(threadId|messageId|nonce|kind)前32>.<安全扩展名>；随机、无路径穿越；
 * - 每个文件旁有 .meta JSON（原文件名/MIME/type/size），E2EE 冷启动缓存命中无需再次解密也能还原显示元数据；
 * - 访问命中 touch 文件/元数据 mtime，按后台 feedbackClientCacheDays 清理 >N 天未更新的文件；
 * - thread 前缀由 threadId 哈希确定，后台 thread 列表缺失该会话时可立即按前缀删除其全部明文缓存。
 */
private object FeedbackMediaStore {
    private const val DIR = "feedback_media"
    /** 持久明文缓存硬上限（LRU 逐出最旧；保留当前刚保存的最新生效项，单文件超限时最多超出一个文件的大小）。 */
    private const val MAX_CACHE_BYTES = 256L * 1024L * 1024L
    private val lock = Any()
    private fun dir(context: Context) = File(context.filesDir, DIR).apply { mkdirs() }
    private fun sha256(value: String): String = java.security.MessageDigest.getInstance("SHA-256")
        .digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    private fun threadPrefix(threadId: Int): String = "fb_${sha256("thread|$threadId").take(12)}_"
    private fun baseName(threadId: Int, messageId: Int, nonce: String, type: String): String =
        threadPrefix(threadId) + sha256("v1|$threadId|$messageId|$nonce|$type").take(32)
    private fun safeExt(name: String, mime: String, type: String): String {
        val fromName = name.substringAfterLast('.', "").lowercase(Locale.ROOT).filter { it.isLetterOrDigit() }.take(8)
        if (fromName.isNotEmpty()) return fromName
        return when (mime.lowercase(Locale.ROOT)) {
            "image/jpeg" -> "jpg"; "image/png" -> "png"; "image/webp" -> "webp"; "image/gif" -> "gif"
            "video/mp4" -> "mp4"; "video/webm" -> "webm"; "video/quicktime" -> "mov"
            "application/pdf" -> "pdf"; "text/plain" -> "txt"; "application/zip" -> "zip"
            else -> when (type) { "image" -> "img"; "video" -> "mp4"; else -> "bin" }
        }
    }
    private fun metaFile(file: File): File = File(file.parentFile, file.name + ".meta")
    private fun writeMeta(file: File, name: String, mime: String, type: String, size: Long) {
        runCatching {
            val json = JSONObject().put("name", name).put("mime", mime).put("type", type).put("size", size).toString().toByteArray(Charsets.UTF_8)
            java.io.FileOutputStream(metaFile(file)).use { it.write(json); it.fd.sync() }
        }
    }
    /** 超过硬上限时按 mtime 最旧优先逐出（连同 .meta），保留最新一项以保障当前刚解密/下载的附件可播放。 */
    private fun trimToSize(dir: File) {
        val files = dir.listFiles()?.filter { it.isFile && !it.name.endsWith(".meta") && !it.name.endsWith(".part") } ?: return
        var total = files.sumOf { it.length() }
        if (total <= MAX_CACHE_BYTES) return
        var evicted = 0; var freed = 0L
        val ordered = files.sortedBy { it.lastModified() }
        for ((index, f) in ordered.withIndex()) {
            if (total <= MAX_CACHE_BYTES || index == ordered.lastIndex) break
            val len = f.length()
            if (f.delete()) {
                runCatching { metaFile(f).delete() }
                total -= len; freed += len; evicted++
            }
        }
        if (evicted > 0) android.util.Log.d("MyVPN", "feedback-media-cache cap evictedFiles=$evicted freedBytes=$freed totalBytes=$total maxBytes=$MAX_CACHE_BYTES")
    }
    private fun touch(file: File) {
        val now = System.currentTimeMillis()
        runCatching { file.setLastModified(now); metaFile(file).takeIf { it.exists() }?.setLastModified(now) }
    }
    private fun plainFrom(file: File, meta: JSONObject?, fallbackName: String, fallbackType: String, fromPersistent: Boolean): FbPlainAttachment {
        val type = meta?.optString("type")?.takeIf { it.isNotBlank() } ?: fallbackType
        val name = meta?.optString("name")?.takeIf { it.isNotBlank() } ?: fallbackName.ifBlank { defaultAttachmentName(type) }
        val mime = meta?.optString("mime")?.takeIf { it.isNotBlank() } ?: guessAttachmentMime(name, type)
        return FbPlainAttachment(ByteArray(0), name, mime, type, file = file, fromPersistentCache = fromPersistent, size = file.length())
    }
    /** 只按稳定身份查本地持久缓存；命中时 touch（更新最近使用时间）。不联网、不解密。 */
    fun find(context: Context, threadId: Int, messageId: Int, nonce: String, type: String, fallbackName: String): FbPlainAttachment? = synchronized(lock) {
        val base = baseName(threadId, messageId, nonce, type)
        val file = dir(context).listFiles()?.firstOrNull { it.isFile && it.name.startsWith("$base.") && !it.name.endsWith(".meta") && !it.name.endsWith(".part") && it.length() > 0 } ?: return@synchronized null
        val meta = runCatching { JSONObject(metaFile(file).readText(Charsets.UTF_8)) }.getOrNull()
        touch(file)
        plainFrom(file, meta, fallbackName, type, true)
    }
    private fun cleanupBase(dir: File, base: String) {
        dir.listFiles()?.forEach { f -> if (f.isFile && f.name.startsWith("$base.")) f.delete() }
    }
    /** E2EE 解密后的明文写入持久缓存（先写 .part 再改名，避免半成品被当成缓存命中）。 */
    fun saveBytes(context: Context, threadId: Int, messageId: Int, nonce: String, type: String, name: String, mime: String, bytes: ByteArray): FbPlainAttachment = synchronized(lock) {
        val d = dir(context)
        val base = baseName(threadId, messageId, nonce, type)
        cleanupBase(d, base)
        val file = File(d, base + "." + safeExt(name, mime, type))
        val tmp = File(d, base + ".part")
        try {
            // .part 写完先 fsync 数据落盘再原子改名，避免掉电/进程被杀后出现看似完整的坏缓存
            java.io.FileOutputStream(tmp).use { it.write(bytes); it.fd.sync() }
            if (!tmp.renameTo(file)) { tmp.copyTo(file, true); tmp.delete() }
        } catch (e: Throwable) {
            runCatching { tmp.delete() }; runCatching { file.delete() }
            throw e
        }
        writeMeta(file, name, mime, type, bytes.size.toLong())
        touch(file)
        trimToSize(d)
        plainFrom(file, JSONObject().put("name", name).put("mime", mime).put("type", type), name, type, false)
    }
    /** 明文附件流式下载到持久缓存（不把大视频读进内存）。 */
    fun downloadToCache(context: Context, threadId: Int, messageId: Int, nonce: String, type: String, name: String, mime: String, download: (File) -> Unit): FbPlainAttachment = synchronized(lock) {
        val d = dir(context)
        val base = baseName(threadId, messageId, nonce, type)
        cleanupBase(d, base)
        val file = File(d, base + "." + safeExt(name, mime, type))
        val part = File(d, base + ".part")
        try {
            download(part)
            if (!part.exists() || part.length() <= 0) error("empty attachment")
            java.io.FileOutputStream(part, true).use { it.fd.sync() } // rename 前 fsync
            if (!part.renameTo(file)) { part.copyTo(file, true); part.delete() }
        } catch (e: Throwable) {
            runCatching { part.delete() }
            throw e
        }
        writeMeta(file, name, mime, type, file.length())
        touch(file)
        trimToSize(d)
        plainFrom(file, JSONObject().put("name", name).put("mime", mime).put("type", type), name, type, false)
    }
    private fun forgetMemoryForThread(threadId: Int) {
        FeedbackImageCache.removePrefix("encimg:$threadId:")
        FeedbackImageCache.removePrefix("plainimg:$threadId:")
        FeedbackAttachmentCache.removePrefix("fb:$threadId:")
    }
    fun deleteThread(context: Context, threadId: Int): Int = synchronized(lock) {
        val prefix = threadPrefix(threadId)
        var removed = 0
        runCatching { dir(context).listFiles()?.forEach { f -> if (f.isFile && f.name.startsWith(prefix) && f.delete()) removed++ } }
        forgetMemoryForThread(threadId)
        if (removed > 0) android.util.Log.d("MyVPN", "feedback-media-cache thread removed thread=$threadId files=$removed")
        removed
    }
    /** 按后台缓存天数清理过期持久明文（0=永久不按时间清）；removedThreads 是已确认服务端不存在的会话，无条件删除其附件。 */
    fun prune(context: Context, days: Int, now: Long, removedThreads: Set<Int>): Int = synchronized(lock) {
        var removed = 0
        removedThreads.forEach { removed += deleteThread(context, it) }
        if (days > 0) {
            val cutoff = now - days * 86_400_000L
            runCatching { dir(context).listFiles()?.forEach { f -> if (f.isFile && f.lastModified() < cutoff && f.delete()) removed++ } }
            if (removed > 0) android.util.Log.d("MyVPN", "feedback-media-cache pruned expiredFiles=$removed days=$days")
        }
        removed
    }
    fun clearAll(context: Context): Int = synchronized(lock) {
        var removed = 0
        runCatching { dir(context).listFiles()?.forEach { f -> if (f.delete()) removed++ } }
        FeedbackImageCache.clearAll(); FeedbackAttachmentCache.clearAll()
        removed
    }
}

/**
 * 附件加载统一入口（持久缓存优先）：
 * - E2EE：先在 filesDir/feedback_media 查明文缓存；命中直接返回文件（不下载密文、不解密）；未命中才下载密文→AES-GCM 解密→校验 MVFB→写持久缓存；
 * - 明文：先查持久缓存；未命中才按新鲜签名 URL 流式下载到持久缓存。
 */
private suspend fun loadDecryptedAttachment(context: Context, threadId: Int, message: FbMessage): FbPlainAttachment {
    val cacheKey = "fb:$threadId:${message.id}"
    val fallbackName = message.attachmentName.ifBlank { defaultAttachmentName(message.attachmentType) }
    val persistent = withContext(Dispatchers.IO) { FeedbackMediaStore.find(context, threadId, message.id, message.attachmentNonce, message.attachmentType, fallbackName) }
    if (persistent != null) {
        FeedbackAttachmentCache.put(cacheKey, persistent)
        android.util.Log.d("MyVPN", "feedback-media-cache hit kind=${persistent.type} thread=$threadId msg=${message.id} bytes=${persistent.byteCount} file=${persistent.file?.name} skipDownload=true skipDecrypt=true")
        return persistent
    }
    val mem = FeedbackAttachmentCache.get(cacheKey)
    if (mem?.file?.exists() == true) {
        android.util.Log.d("MyVPN", "e2ee-attachment-cache reuse file kind=${mem.type} thread=$threadId msg=${message.id} skipDownload=true skipDecrypt=true")
        return mem
    }
    if (!message.attachmentEncrypted || message.attachmentNonce.isBlank() || message.attachmentUrl.isBlank()) throw E2EECrypto.AttachmentDecryptException()
    val cipher = FeedbackApi.downloadBytes(fbAttachmentUrl(message.attachmentUrl))
    val plain = E2EECrypto.decryptAttachment(context, threadId, cipher, message.attachmentNonce)
    if (plain.type != message.attachmentType) throw E2EECrypto.AttachmentDecryptException()
    val saved = withContext(Dispatchers.IO) { FeedbackMediaStore.saveBytes(context, threadId, message.id, message.attachmentNonce, message.attachmentType, plain.name, plain.mime, plain.bytes) }
    FeedbackAttachmentCache.put(cacheKey, saved)
    android.util.Log.d("MyVPN", "feedback-media-cache saved kind=${saved.type} thread=$threadId msg=${message.id} bytes=${saved.byteCount} file=${saved.file?.name} from=e2ee-decrypt")
    return saved
}

private suspend fun loadPlainAttachment(context: Context, threadId: Int, message: FbMessage): FbPlainAttachment {
    val cacheKey = "fb:$threadId:${message.id}"
    val name = message.attachmentName.ifBlank { defaultAttachmentName(message.attachmentType) }
    val persistent = withContext(Dispatchers.IO) { FeedbackMediaStore.find(context, threadId, message.id, "", message.attachmentType, name) }
    if (persistent != null) {
        FeedbackAttachmentCache.put(cacheKey, persistent)
        android.util.Log.d("MyVPN", "feedback-media-cache hit kind=${persistent.type} thread=$threadId msg=${message.id} bytes=${persistent.byteCount} file=${persistent.file?.name} skipDownload=true skipDecrypt=true")
        return persistent
    }
    if (message.attachmentUrl.isBlank()) throw java.io.IOException("attachment url missing")
    val mime = guessAttachmentMime(name, message.attachmentType)
    val url = fbAttachmentUrl(message.attachmentUrl)
    val saved = withContext(Dispatchers.IO) {
        FeedbackMediaStore.downloadToCache(context, threadId, message.id, "", message.attachmentType, name, mime) { part ->
            FeedbackApi.downloadToFile(url, part)
        }
    }
    FeedbackAttachmentCache.put(cacheKey, saved)
    android.util.Log.d("MyVPN", "feedback-media-cache saved kind=${saved.type} thread=$threadId msg=${message.id} bytes=${saved.byteCount} file=${saved.file?.name} from=plain-download")
    return saved
}

// ───────────────────────── 反馈本地缓存（先展示缓存，再后台刷新；按后台配置保留天数清理） ─────────────────────────

internal data class FbCachedDetail(val thread: FbThread, val messages: List<FbMessage>, val cachedAt: Long)
internal data class FbCachedDevice(val threads: List<FbThread>, val details: Map<Int, FbCachedDetail>)

/** 缓存策略来自后台公开 client-config（GET /api/client-config → data.feedback）；本地仅保存上次成功读取的值，缺省按契约默认 7 天 / 允许用户结束。 */
private object FeedbackCachePolicy {
    private const val PREFS = "feedback_cache_policy"
    private const val KEY_DAYS = "cache_days"
    private const val KEY_CLOSE = "user_close_enabled"
    private const val KEY_PRUNE = "last_prune_ms"
    private const val KEY_VIEW_TTL = "e2ee_temp_view_ttl_seconds"
    private const val KEY_BG_TTL = "e2ee_temp_background_ttl_seconds"
    private const val KEY_ATTACH_MB = "attachment_mem_cache_mb"
    private const val KEY_IMAGE_MB = "image_mem_cache_mb"
    fun load(context: Context): FbClientConfig {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val d = FbClientConfig()
        return FbClientConfig(
            userCloseEnabled = p.getBoolean(KEY_CLOSE, d.userCloseEnabled),
            cacheDays = p.getInt(KEY_DAYS, d.cacheDays).coerceIn(0, 3650),
            e2eeTempViewTtlSeconds = p.getInt(KEY_VIEW_TTL, d.e2eeTempViewTtlSeconds).coerceIn(1, 86_400),
            e2eeTempBackgroundTtlSeconds = p.getInt(KEY_BG_TTL, d.e2eeTempBackgroundTtlSeconds).coerceIn(1, 86_400),
            attachmentMemCacheMB = p.getInt(KEY_ATTACH_MB, d.attachmentMemCacheMB).coerceIn(1, 512),
            imageMemCacheMB = p.getInt(KEY_IMAGE_MB, d.imageMemCacheMB).coerceIn(1, 512),
        )
    }
    fun apply(context: Context, cfg: FbClientConfig) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putInt(KEY_DAYS, cfg.cacheDays.coerceIn(0, 3650)).putBoolean(KEY_CLOSE, cfg.userCloseEnabled).apply()
        // 后台反馈段全部阈值持久化并即时应用到运行时（TTL / 内存缓存上限）
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putInt(KEY_VIEW_TTL, cfg.e2eeTempViewTtlSeconds).putInt(KEY_BG_TTL, cfg.e2eeTempBackgroundTtlSeconds)
            .putInt(KEY_ATTACH_MB, cfg.attachmentMemCacheMB).putInt(KEY_IMAGE_MB, cfg.imageMemCacheMB).apply()
        FeedbackRuntimeConfig.apply(cfg)
    }
    fun shouldPrune(context: Context, now: Long): Boolean = now - context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_PRUNE, 0L) >= 3_600_000L
    fun notePrune(context: Context, now: Long) { context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(KEY_PRUNE, now).apply() }
}

/** 把后台配置应用到运行时阈值：E2EE 临时文件 TTL、附件/图片内存 LRU 上限。 */
private object FeedbackRuntimeConfig {
    fun apply(cfg: FbClientConfig) {
        FeedbackTempFiles.configure(cfg.e2eeTempViewTtlSeconds, cfg.e2eeTempBackgroundTtlSeconds)
        FeedbackAttachmentCache.resizeMb(cfg.attachmentMemCacheMB)
        FeedbackImageCache.resizeMb(cfg.imageMemCacheMB)
    }
}

/**
 * 后台 client-config 刷新入口（不暴露内部类型）：
 * - applySaved：App 启动/进入反馈页先应用上次成功保存的后台值；
 * - applyFromAnnouncements：每次 Announcements.poll（公告轮询，含 App 前台循环/VPN 服务循环/SyncWorker）读取响应根部 feedback 段并即时刷新。
 */
internal object FeedbackConfigBridge {
    fun applySaved(context: Context) { FeedbackRuntimeConfig.apply(FeedbackCachePolicy.load(context)) }
    fun applyFromAnnouncements(context: Context, root: JSONObject): Boolean {
        val base = FeedbackCachePolicy.load(context)
        val cfg = FeedbackApi.mergeFeedbackFromRoot(root, base) ?: return false
        FeedbackCachePolicy.apply(context, cfg)
        android.util.Log.d("MyVPN", "feedback client-config refreshed via announcements: userCloseEnabled=${cfg.userCloseEnabled} feedbackClientCacheDays=${cfg.cacheDays} e2eeTempViewTtlSeconds=${cfg.e2eeTempViewTtlSeconds} e2eeTempBackgroundTtlSeconds=${cfg.e2eeTempBackgroundTtlSeconds} attachmentMemCacheMB=${cfg.attachmentMemCacheMB} imageMemCacheMB=${cfg.imageMemCacheMB}")
        return true
    }
}

/**
 * 反馈会话本地缓存（filesDir/feedback_cache.json，仅 App 私有目录）：
 * - 按 deviceId 保存 threads 列表 + 每个会话的原始消息（E2EE 消息保存密文/nonce，展示时用本机线程密钥解密；解密后的附件明文另存 filesDir/feedback_media 私有持久缓存，由 FeedbackMediaStore 管理，按 feedbackClientCacheDays 与服务端 thread 缺失确认同步清理）。
 * - 保留天数完全由后台 feedbackClientCacheDays 决定：>0 时清理 cachedAt 早于 N 天的会话详情与过期列表；0=永久不清理。
 */
internal object FeedbackLocalCache {
    private const val FILE = "feedback_cache.json"
    private val lock = Any()
    private fun file(context: Context) = File(context.filesDir, FILE)
    private fun blankRoot() = JSONObject().put("version", 1).put("devices", JSONObject())
    /** 旧版缓存可能含 attachmentUrl（带签名 query）：读取时迁移为 attachmentObjectKey 并立即写回脱敏后的文件。 */
    private fun migrateLegacy(root: JSONObject): Boolean {
        var changed = false
        val devices = root.optJSONObject("devices") ?: return false
        for (dev in devices.keys().asSequence().toList()) {
            val dets = devices.optJSONObject(dev)?.optJSONObject("details") ?: continue
            for (tid in dets.keys().asSequence().toList()) {
                val msgs = dets.optJSONObject(tid)?.optJSONArray("messages") ?: continue
                for (i in 0 until msgs.length()) {
                    val o = msgs.optJSONObject(i) ?: continue
                    if (o.has("attachmentUrl")) {
                        val old = o.optString("attachmentUrl")
                        o.remove("attachmentUrl")
                        if (!o.has("attachmentObjectKey")) {
                            val clean = old.substringBefore('?').substringBefore('#')
                            val key = Regex("""(feedback/\d{4,6}/[A-Za-z0-9._-]+)$""").find(clean)?.groupValues?.getOrNull(1)
                                ?: clean.substringAfter("/__oss-get/", "").ifBlank { clean.substringAfterLast('/') }
                            o.put("attachmentObjectKey", key)
                        }
                        changed = true
                    }
                }
            }
        }
        return changed
    }
    private fun readRoot(context: Context): JSONObject {
        val root = runCatching { JSONObject(file(context).readText()) }.getOrNull() ?: blankRoot()
        if (migrateLegacy(root)) runCatching { writeRoot(context, root) }
        return root
    }
    private fun writeRoot(context: Context, root: JSONObject) {
        runCatching {
            val dir = context.filesDir
            val tmp = File(dir, "$FILE.tmp")
            tmp.writeText(root.toString())
            if (!tmp.renameTo(file(context))) { file(context).writeText(root.toString()); tmp.delete() }
        }
    }
    private fun pruneRoot(root: JSONObject, days: Int, now: Long, removedThreads: MutableSet<Int>? = null): Int {
        if (days <= 0) return 0
        val cutoff = now - days * 86_400_000L
        val devices = root.optJSONObject("devices") ?: return 0
        var removed = 0
        for (dev in devices.keys().asSequence().toList()) {
            val d = devices.optJSONObject(dev) ?: continue
            val details = d.optJSONObject("details") ?: JSONObject()
            for (tid in details.keys().asSequence().toList()) {
                val det = details.optJSONObject(tid)
                if (det == null || det.optLong("cachedAt", 0L) < cutoff) {
                    details.remove(tid); removed++
                    tid.toIntOrNull()?.let { removedThreads?.add(it) }
                }
            }
            d.put("details", details)
            if (d.optLong("threadsCachedAt", 0L) < cutoff) {
                val list = d.optJSONArray("threads")
                if (list != null && list.length() > 0) {
                    removed += list.length()
                    for (i in 0 until list.length()) list.optJSONObject(i)?.optInt("id")?.takeIf { it > 0 }?.let { removedThreads?.add(it) }
                }
                d.put("threads", JSONArray()); d.put("threadsCachedAt", 0L)
            }
            if (details.length() == 0 && (d.optJSONArray("threads")?.length() ?: 0) == 0) devices.remove(dev)
        }
        root.put("devices", devices)
        return removed
    }
    private fun deviceObj(root: JSONObject, deviceId: String): JSONObject {
        val devices = root.optJSONObject("devices") ?: JSONObject().also { root.put("devices", it) }
        return devices.optJSONObject(deviceId) ?: JSONObject().also { devices.put(deviceId, it) }
    }
    private fun upsertThread(d: JSONObject, thread: FbThread) {
        val old = d.optJSONArray("threads") ?: JSONArray()
        val list = JSONArray()
        // 最近打开/更新的会话排在最前，离线冷启动优先展示它（与后台 threads 的 updatedAt DESC 顺序一致）
        list.put(FeedbackApi.encodeThread(thread))
        for (i in 0 until old.length()) {
            val o = old.optJSONObject(i) ?: continue
            if (o.optInt("id") != thread.id) list.put(o)
        }
        d.put("threads", list)
        if (d.optLong("threadsCachedAt", 0L) == 0L) d.put("threadsCachedAt", System.currentTimeMillis())
    }
    private fun applyRemoved(context: Context, days: Int, now: Long, removedThreads: Set<Int>): Int {
        if (removedThreads.isEmpty()) return 0
        val mediaRemoved = FeedbackMediaStore.prune(context, days, now, removedThreads)
        removedThreads.forEach { E2EECrypto.removeKey(context, it) }
        return mediaRemoved
    }
    /** 定期清理（由 FeedbackNotifier 周期任务按后台配置的 cacheDays 调用；0=永久不清理）：文本缓存 + 持久附件明文按同一 TTL 清理。 */
    fun runScheduledPrune(context: Context, now: Long = System.currentTimeMillis()): Int { return synchronized(lock) {
        val cfg = FeedbackCachePolicy.load(context)
        if (!FeedbackCachePolicy.shouldPrune(context, now)) return 0
        FeedbackCachePolicy.notePrune(context, now)
        if (cfg.cacheDays <= 0) return 0
        val root = readRoot(context)
        val removedThreads = mutableSetOf<Int>()
        val removed = pruneRoot(root, cfg.cacheDays, now, removedThreads)
        val mediaRemoved = applyRemoved(context, cfg.cacheDays, now, removedThreads)
        if (removed > 0 || removedThreads.isNotEmpty()) writeRoot(context, root)
        android.util.Log.d("MyVPN", "feedback-cache prune scheduled textRemoved=$removed agedThreads=${removedThreads.size} mediaRemoved=$mediaRemoved days=${cfg.cacheDays}")
        removed
    } }
    /** 进入反馈页/生命周期清理：按后台 cacheDays 同时清过期文字缓存与过期解密附件持久文件。 */
    fun prune(context: Context, cacheDays: Int, now: Long = System.currentTimeMillis()): Int { return synchronized(lock) {
        if (cacheDays <= 0) return 0
        val root = readRoot(context)
        val removedThreads = mutableSetOf<Int>()
        val removed = pruneRoot(root, cacheDays, now, removedThreads)
        val mediaRemoved = applyRemoved(context, cacheDays, now, removedThreads)
        if (removed > 0 || removedThreads.isNotEmpty()) writeRoot(context, root)
        if (removed > 0 || mediaRemoved > 0 || removedThreads.isNotEmpty()) android.util.Log.d("MyVPN", "feedback-cache pruned removed=$removed agedThreads=${removedThreads.size} mediaRemoved=$mediaRemoved days=$cacheDays")
        removed
    } }
    fun load(context: Context, deviceId: String, cacheDays: Int, now: Long = System.currentTimeMillis()): FbCachedDevice { return synchronized(lock) {
        val root = readRoot(context)
        val removedThreads = mutableSetOf<Int>()
        val removed = pruneRoot(root, cacheDays, now, removedThreads)
        val mediaRemoved = applyRemoved(context, cacheDays, now, removedThreads)
        if (removed > 0 || removedThreads.isNotEmpty()) writeRoot(context, root)
        if (removed > 0 || mediaRemoved > 0) android.util.Log.d("MyVPN", "feedback-cache load-pruned textRemoved=$removed mediaRemoved=$mediaRemoved days=$cacheDays")
        val d = root.optJSONObject("devices")?.optJSONObject(deviceId) ?: return FbCachedDevice(emptyList(), emptyMap())
        val threads = d.optJSONArray("threads")?.let { arr ->
            (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { o -> runCatching { FeedbackApi.decodeThread(o) }.getOrNull() } }
        } ?: emptyList()
        val details = mutableMapOf<Int, FbCachedDetail>()
        d.optJSONObject("details")?.let { dets ->
            for (key in dets.keys()) {
                val det = dets.optJSONObject(key) ?: continue
                val t = det.optJSONObject("thread")?.let { runCatching { FeedbackApi.decodeThread(it) }.getOrNull() } ?: continue
                val msgs = det.optJSONArray("messages")?.let { arr ->
                    (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { o -> runCatching { FeedbackApi.decodeMessage(o) }.getOrNull() } }
                } ?: emptyList()
                details[t.id] = FbCachedDetail(t, msgs, det.optLong("cachedAt", 0L))
            }
        }
        FbCachedDevice(threads, details)
    } }
    /** 本地缓存里存在、但当前 fresh 列表未包含的 thread 候选（可能只是超过 LIMIT 100 排在后面，必须再调详情接口确认）。 */
    fun localThreadIdsNotIn(context: Context, deviceId: String, freshIds: Set<Int>): Set<Int> = synchronized(lock) {
        val result = mutableSetOf<Int>()
        val d = readRoot(context).optJSONObject("devices")?.optJSONObject(deviceId) ?: return emptySet()
        d.optJSONObject("details")?.keys()?.forEach { key -> key.toIntOrNull()?.takeIf { it > 0 && it !in freshIds }?.let { result.add(it) } }
        d.optJSONArray("threads")?.let { arr -> for (i in 0 until arr.length()) arr.optJSONObject(i)?.optInt("id", 0)?.takeIf { it > 0 && it !in freshIds }?.let { result.add(it) } }
        result
    }
    /**
     * 刷新服务端 thread 列表时调用：写入最新列表；**只删除 confirmedDeleted（已由单会话详情 400 确认被服务端删除）的 thread 的本地文本+附件明文+密钥缓存**；
     * 列表缺失但详情 200 的会话（>100 条/排序外）和 auto-close 会话都保留缓存；同时按 TTL 清理过期项。
     * 返回值 = 被删除的 thread id 集合（已确认删除 + TTL 过期；UI 据此清除当前正在显示的已删会话）。
     */
    fun saveThreads(context: Context, deviceId: String, threads: List<FbThread>, cacheDays: Int, confirmedDeleted: Set<Int> = emptySet()): Set<Int> = synchronized(lock) {
        val now = System.currentTimeMillis()
        val root = readRoot(context)
        val removedThreads = mutableSetOf<Int>()
        pruneRoot(root, cacheDays, now, removedThreads)
        val freshIds = threads.map { it.id }.toSet()
        val existing = root.optJSONObject("devices")?.optJSONObject(deviceId)
        existing?.optJSONObject("details")?.let { dets ->
            for (key in dets.keys().asSequence().toList()) {
                val id = key.toIntOrNull() ?: continue
                if (id !in freshIds && id in confirmedDeleted) { dets.remove(key); removedThreads.add(id) }
            }
        }
        val d = deviceObj(root, deviceId)
        val arr = JSONArray(); threads.forEach { arr.put(FeedbackApi.encodeThread(it)) }
        d.put("threads", arr); d.put("threadsCachedAt", now)
        // 已确认删除的（包括历史本地 threads 摘要里才出现的 id）：从 details 清掉并计入 removedThreads；
        // 未确认的列表外会话保留其 details 与全部附件，供离线/再次进入时继续使用（但仍受上面 TTL 约束）。
        val confirmed = confirmedDeleted.filter { it > 0 }.toSet()
        d.optJSONObject("details")?.let { dets -> confirmed.forEach { dets.remove(it.toString()) } }
        removedThreads.addAll(confirmed)
        pruneRoot(root, cacheDays, now, removedThreads)
        writeRoot(context, root)
        val mediaRemoved = applyRemoved(context, cacheDays, now, removedThreads)
        if (confirmed.isNotEmpty()) android.util.Log.d("MyVPN", "feedback-cache missing-thread cleanup confirmedDeleted=${confirmed.joinToString(",")} removedTotal=${removedThreads.size} mediaFiles=$mediaRemoved cacheDays=$cacheDays")
        removedThreads
    }
    fun saveDetail(context: Context, deviceId: String, threadId: Int, thread: FbThread, rawMessages: List<FbMessage>, cacheDays: Int) = synchronized(lock) {
        val now = System.currentTimeMillis()
        val root = readRoot(context)
        val removedThreads = mutableSetOf<Int>()
        pruneRoot(root, cacheDays, now, removedThreads)
        val d = deviceObj(root, deviceId)
        val dets = d.optJSONObject("details") ?: JSONObject().also { d.put("details", it) }
        val msgs = JSONArray(); rawMessages.forEach { msgs.put(FeedbackApi.encodeMessage(it)) }
        dets.put(threadId.toString(), JSONObject().put("cachedAt", now).put("thread", FeedbackApi.encodeThread(thread)).put("messages", msgs))
        d.put("details", dets)
        upsertThread(d, thread)
        writeRoot(context, root)
        applyRemoved(context, cacheDays, now, removedThreads)
    }
    fun updateThread(context: Context, deviceId: String, threadId: Int, thread: FbThread, cacheDays: Int) { synchronized(lock) {
        val root = readRoot(context)
        val d = root.optJSONObject("devices")?.optJSONObject(deviceId) ?: return
        val dets = d.optJSONObject("details")
        dets?.optJSONObject(threadId.toString())?.let { det -> det.put("thread", FeedbackApi.encodeThread(thread)) }
        upsertThread(d, thread)
        val now = System.currentTimeMillis()
        val removedThreads = mutableSetOf<Int>()
        pruneRoot(root, cacheDays, now, removedThreads)
        writeRoot(context, root)
        applyRemoved(context, cacheDays, now, removedThreads)
    } }
    fun clear(context: Context) {
        synchronized(lock) { runCatching { file(context).delete() } }
        runCatching { FeedbackMediaStore.clearAll(context) }
        runCatching { context.getSharedPreferences("feedback_cache_policy", Context.MODE_PRIVATE).edit().clear().apply() }
    }
}

/**
 * 生命周期清理入口（App 启动 / 回前台，由 MainActivity 在后台线程调用）：
 * 1) 按后台 feedbackClientCacheDays 清理过期的本地会话文本缓存 + 解密附件持久缓存（0=永久只跳过时间清理）；
 * 2) 拉取服务端 thread 列表；对本地有但列表缺失的会话，逐个调用单会话详情确认（200 保留；仅 400 VALIDATION_ERROR/反馈会话不存在 才删除）；
 * 3) 网络失败时只做本地过期清理，绝不在离线时误删仍存在的会话。
 */
internal object FeedbackCacheJanitor {
    fun prune(context: Context) {
        val app = context.applicationContext
        val deviceId = DeviceHeartbeat.deviceId(app)
        val cfg = FeedbackCachePolicy.load(app)
        val aged = runCatching { FeedbackLocalCache.prune(app, cfg.cacheDays) }.getOrDefault(0)
        val result = runCatching { FeedbackApi.threads(deviceId) }
        result.onSuccess { fresh ->
            val freshIds = fresh.map { it.id }.toSet()
            val candidates = runCatching { FeedbackLocalCache.localThreadIdsNotIn(app, deviceId, freshIds) }.getOrDefault(emptySet())
            val confirmed = mutableSetOf<Int>(); var kept = 0; var unknown = 0
            candidates.forEach { id ->
                when (runCatching { FeedbackApi.threadStatusForCache(id, deviceId) }.getOrNull()) {
                    false -> confirmed.add(id)
                    true -> { kept++; android.util.Log.d("MyVPN", "feedback-cache detail-confirm exists (beyond list) keep thread=$id") }
                    null -> { unknown++; android.util.Log.w("MyVPN", "feedback-cache detail-confirm inconclusive, keep thread=$id") }
                }
            }
            val removed = runCatching { FeedbackLocalCache.saveThreads(app, deviceId, fresh, cfg.cacheDays, confirmedDeleted = confirmed) }.getOrDefault(emptySet())
            android.util.Log.d("MyVPN", "feedback-cache lifecycle prune aged=$aged fresh=${fresh.size} missingCandidates=${candidates.size} confirmedDeleted=${confirmed.size} keptBeyondList=$kept keptInconclusive=$unknown removedThreads=${removed.size} cacheDays=${cfg.cacheDays}")
        }.onFailure {
            android.util.Log.w("MyVPN", "feedback-cache lifecycle prune local-only aged=$aged cacheDays=${cfg.cacheDays} error=${it.message}")
        }
    }
}

/** suspend 版列表协调：threads 列表成功返回后调用；列表缺失仅触发详情确认，200/不确定都保留缓存，只有确认 400 删除才删除。 */
private suspend fun reconcileAndSaveThreads(context: Context, deviceId: String, fresh: List<FbThread>, cacheDays: Int): Set<Int> {
    val freshIds = fresh.map { it.id }.toSet()
    val candidates = withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.localThreadIdsNotIn(context, deviceId, freshIds) }.getOrDefault(emptySet()) }
    val confirmed = mutableSetOf<Int>(); var kept = 0; var unknown = 0
    for (id in candidates) {
        when (withContext(Dispatchers.IO) { FeedbackApi.threadStatusForCache(id, deviceId) }) {
            false -> confirmed.add(id)
            true -> { kept++; android.util.Log.d("MyVPN", "feedback-cache detail-confirm exists (beyond list) keep thread=$id") }
            null -> { unknown++; android.util.Log.w("MyVPN", "feedback-cache detail-confirm inconclusive, keep thread=$id") }
        }
    }
    val removed = withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.saveThreads(context, deviceId, fresh, cacheDays, confirmedDeleted = confirmed) }.getOrDefault(emptySet()) }
    if (candidates.isNotEmpty()) android.util.Log.d("MyVPN", "feedback-cache reconcile missingCandidates=${candidates.size} confirmedDeleted=${confirmed.size} keptBeyondList=$kept keptInconclusive=$unknown removedTotal=${removed.size}")
    return removed
}

/**
 * E2EE 解密明文临时文件生命周期（lead/QA 隐私修复）：
 * - 所有 E2EE 明文临时文件统一放 App 私有 cache/feedback/，使用随机名（e2ee_<uuid>.<ext> / preview_<uuid>.<ext>），不暴露原文件名。
 * - 外部查看器（非视频附件）：registerExternal 后 TTL 2 分钟兜底删除；App 回到前台（用户从查看器返回）立即删除；切后台另排 3 分钟 TTL。
 * - 外部查看器临时副本/旧预览文件：正常返回前台立即释放；切后台按 TTL；进程被杀由下次启动清空全部，进入反馈页时再清扫历史遗留。
 * - 注意：解密视频/图片/文件的长期复用明文不在本临时目录，而在 FeedbackMediaStore（filesDir/feedback_media），仅按后台缓存 TTL 或服务端确认删除清理。
 * - 启动（MainActivity.onCreate）清空 cache/feedback 全部文件；进入反馈页 sweep 清非活动文件；回前台 onForeground 清外部查看文件与无主遗留。
 */
internal object FeedbackTempFiles {
    // TTL 全部来自后台 client-config feedback.e2eeTempViewTtlSeconds / e2eeTempBackgroundTtlSeconds（默认 120/180s 仅兜底）
    private val defaultConfig = FbClientConfig()
    @Volatile private var externalTtlMs = defaultConfig.e2eeTempViewTtlSeconds * 1000L
    @Volatile private var backgroundTtlMs = defaultConfig.e2eeTempBackgroundTtlSeconds * 1000L
    /** 每次拉到后台配置时刷新（进反馈页 / 公告 poll）；后续外部查看器注册与切后台 TTL 使用最新值。 */
    fun configure(viewTtlSeconds: Int, backgroundTtlSeconds: Int) {
        externalTtlMs = viewTtlSeconds.coerceIn(1, 86_400) * 1000L
        backgroundTtlMs = backgroundTtlSeconds.coerceIn(1, 86_400) * 1000L
        android.util.Log.d("MyVPN", "feedback-temp config viewTtlSeconds=${externalTtlMs / 1000} backgroundTtlSeconds=${backgroundTtlMs / 1000}")
    }
    private val handler by lazy { android.os.Handler(android.os.Looper.getMainLooper()) }
    private val external = mutableSetOf<File>()
    private val activeVideo = mutableSetOf<File>()
    private fun dir(context: Context) = File(context.cacheDir, "feedback")
    @Synchronized
    fun newTempFile(context: Context, prefix: String, ext: String): File {
        val d = dir(context).apply { mkdirs() }
        val safeExt = ext.lowercase(Locale.ROOT).filter { it.isLetterOrDigit() }.take(8).ifBlank { "bin" }
        return File(d, "${prefix}_${java.util.UUID.randomUUID()}.$safeExt")
    }
    private fun deleteFile(file: File): Boolean {
        val ok = runCatching { if (file.exists()) file.delete() else false }.getOrDefault(false)
        if (ok) android.util.Log.d("MyVPN", "feedback-temp deleted ${file.name}")
        return ok
    }
    @Synchronized
    fun registerExternal(file: File) {
        external.add(file)
        handler.postDelayed({ deleteExternal(file) }, externalTtlMs)
    }
    @Synchronized
    private fun deleteExternal(file: File) { external.remove(file); deleteFile(file) }
    @Synchronized
    fun registerVideo(file: File) { activeVideo.add(file) }
    @Synchronized
    fun release(file: File?) {
        if (file == null) return
        external.remove(file); activeVideo.remove(file); deleteFile(file)
    }
    /** App 启动：清空 cache/feedback 全部历史明文/临时文件（含上次被杀进程残留）。 */
    @Synchronized
    fun cleanupAll(context: Context): Int {
        external.clear(); activeVideo.clear()
        var removed = 0
        runCatching {
            dir(context).listFiles()?.forEach { f ->
                val ok = if (f.isDirectory) f.deleteRecursively() else f.delete()
                if (ok) removed++
            }
        }
        if (removed > 0) android.util.Log.d("MyVPN", "feedback-temp cleanup removed=$removed")
        return removed
    }
    /** 回前台：从外部查看器返回后不再需要明文文件 → 立即删除；保留当前仍在播放的视频临时文件。 */
    @Synchronized
    fun onForeground(context: Context) {
        val ex = external.toList(); external.clear(); ex.forEach { deleteFile(it) }
        val keep = activeVideo.toSet()
        runCatching { dir(context).listFiles()?.forEach { f -> if (f !in keep) deleteFile(f) } }
    }
    /** 切后台：外部查看器可能仍在前台读取，不立即删；统一排 TTL（3 分钟）兜底清理外部文件与视频临时文件；被杀则由下次启动清空。 */
    @Synchronized
    fun onBackground(context: Context) {
        val files = mutableSetOf<File>()
        files.addAll(external); files.addAll(activeVideo)
        runCatching { dir(context).listFiles()?.forEach { files.add(it) } }
        files.forEach { f ->
            handler.postDelayed({
                synchronized(this) { external.remove(f); activeVideo.remove(f); deleteFile(f) }
            }, backgroundTtlMs)
        }
    }
    /** 进入反馈页：清扫所有非当前正在播放视频的临时/遗留明文文件。 */
    @Synchronized
    fun sweep(context: Context): Int {
        val keep = activeVideo.toSet()
        var removed = 0
        runCatching {
            dir(context).listFiles()?.forEach { f ->
                if (f !in keep) { external.remove(f); if (deleteFile(f)) removed++ }
            }
        }
        if (removed > 0) android.util.Log.d("MyVPN", "feedback-temp sweep removed=$removed")
        return removed
    }
}

// ───────────────────────── 会话页 ─────────────────────────

@Composable
fun FeedbackScreen(onClose: () -> Unit, initialThreadId: Int = 0) {
    val context = LocalContext.current
    val deviceId = remember { DeviceHeartbeat.deviceId(context) }
    val appVersion = remember {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "" }.getOrNull()?.takeIf { it.isNotBlank() } ?: "1.0.62"
    }
    var types by remember { mutableStateOf<List<FbType>>(emptyList()) }
    var threads by remember { mutableStateOf<List<FbThread>>(emptyList()) }
    var activeId by remember { mutableIntStateOf(initialThreadId) }
    var activeThread by remember { mutableStateOf<FbThread?>(null) }
    var messages by remember { mutableStateOf<List<FbMessage>>(emptyList()) }
    var showNew by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var slowLoad by remember { mutableStateOf(false) }
    var loadFailed by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var reply by remember { mutableStateOf("") }
    var attachedImage by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var attachedFile by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var attachedVideo by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var attachedMime by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var submitting by remember { mutableStateOf(false) }
    var formImage by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var e2eeChecked by remember { mutableStateOf(false) }
    var e2eeKeyCount by remember { mutableIntStateOf(0) }
    var e2eeStatusError by remember { mutableStateOf<String?>(null) }
    var pendingPlain by remember { mutableStateOf<FbPendingSubmit?>(null) }
    var plainReason by remember { mutableStateOf<String?>(null) }
    var adminTyping by remember { mutableStateOf(false) }
    var socket by remember { mutableStateOf<WebSocket?>(null) }
    var socketState by remember { mutableStateOf(FbSocketState.Idle) }
    var socketGeneration by remember { mutableIntStateOf(0) }
    var reconnectTick by remember { mutableIntStateOf(0) }
    var diagnosticsOpen by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    // task-18：后台配置（userCloseEnabled / feedbackClientCacheDays）先读本地上次成功值，进入页面立即用 /api/client-config 刷新
    var fbConfig by remember { mutableStateOf(FeedbackCachePolicy.load(context).also { FeedbackRuntimeConfig.apply(it) }) }
    var showEndConfirm by remember { mutableStateOf(false) }
    var ending by remember { mutableStateOf(false) }

    fun clearAttachment() { attachedImage = null; attachedFile = null; attachedVideo = null; attachedMime = "" }

    /**
     * WS 收到结束/重开事件（或事件里带 thread.status）时立即本地切换状态：
     * - closed：当前会话立刻只读（输入框/发送/附件工具禁用）、清空待发附件与 typing；不发任何 presign/发送请求。
     * - open/其他：恢复按权限位发送；调用方随后 openThread(id) 从服务端刷新权威 thread/messages。
     */
    fun applyThreadStatus(id: Int, rawStatus: String, closedAt: String = "", closedBy: Int? = null, closeReason: String = "", updatedAt: String = "") {
        val normalized = rawStatus.trim().lowercase(Locale.ROOT)
        if (normalized.isEmpty()) return
        val isClosedNow = normalized == "closed"
        val apply: (FbThread) -> FbThread = { t ->
            t.copy(
                status = normalized,
                closedAt = if (isClosedNow) closedAt else "", closedBy = if (isClosedNow) closedBy else null, closeReason = if (isClosedNow) closeReason else "",
                updatedAt = updatedAt.ifBlank { t.updatedAt },
            )
        }
        threads = threads.map { if (it.id == id) apply(it) else it }
        val current = activeThread
        if (current != null && current.id == id) {
            activeThread = apply(current)
            if (isClosedNow) {
                clearAttachment()
                adminTyping = false
                showEndConfirm = false
                runCatching { socket?.send(JSONObject().put("type", "typing").put("threadId", id).put("isTyping", false).toString()) }
            }
        }
        val updated = if (current != null && current.id == id) activeThread else threads.firstOrNull { it.id == id }
        if (updated != null) scope.launch {
            withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.updateThread(context, deviceId, id, updated, fbConfig.cacheDays) } }
        }
    }

    suspend fun refreshE2EEStatus() {
        e2eeChecked = false
        e2eeStatusError = null
        val result = withContext(Dispatchers.IO) { runCatching { FeedbackApi.adminE2EEKeys() } }
        result.onSuccess { e2eeKeyCount = it.size; e2eeStatusError = null }
            .onFailure { e2eeKeyCount = 0; e2eeStatusError = fbHumanError(it) }
        e2eeChecked = true
    }

    /** 把一份会话详情（来自服务端或本地缓存）应用到界面；加密会话用本机线程密钥解密文本（有内存缓存），附件仅内存缓存解密。 */
    suspend fun applyThreadDetail(serverThread: FbThread, rawItems: List<FbMessage>, markRead: Boolean) {
        val id = serverThread.id
        // 加密标识以服务端 encryptionMode 为准；若历史数据漏标但消息已带密文，同样按端到端加密处理并显示标识
        val encrypted = serverThread.encryptionMode == "e2ee" || rawItems.any { it.ciphertext.isNotBlank() }
        val thread = if (encrypted && serverThread.encryptionMode != "e2ee") serverThread.copy(encryptionMode = "e2ee") else serverThread
        val plain = withContext(Dispatchers.IO) { if (encrypted) E2EECrypto.decrypt(context, id, rawItems) else rawItems }
        val switched = activeId != id
        if (switched) { reply = ""; clearAttachment() }
        activeId = id; activeThread = thread; messages = plain; showNew = false; loading = false; loadFailed = false; error = null
        adminTyping = false
        // 列表态同步（含 closedAt/closedBy/closeReason/权限位等完整字段）；closed 直接由 status 得出
        threads = threads.map {
            if (it.id == id) it.copy(
                status = thread.status, closedAt = thread.closedAt, closedBy = thread.closedBy, closeReason = thread.closeReason,
                lastMessage = thread.lastMessage, updatedAt = thread.updatedAt, unreadAdmin = thread.unreadAdmin, encryptionMode = thread.encryptionMode,
                filePermissionImage = thread.filePermissionImage, filePermissionFile = thread.filePermissionFile, filePermissionVideo = thread.filePermissionVideo,
                fileMaxMB = thread.fileMaxMB, videoMaxMB = thread.videoMaxMB,
            ) else it
        }
        // 已结束：只读。丢弃待发附件，不允许再发送/上传；草稿文字保留在本机内存（重开后可继续发送）
        if (thread.isClosed) { clearAttachment(); showEndConfirm = false }
        // 普通（服务器加密）会话：如果创建时是用户确认过「不使用端到端加密」的，保留当时的原因，在流末尾说明。
        plainReason = if (encrypted) null else runCatching {
            context.getSharedPreferences("feedback_plain", Context.MODE_PRIVATE).getString("reason_$id", null)
        }.getOrNull()?.takeIf { it.isNotBlank() }
        // 权限被回收时丢弃不再允许发送的待发附件（E2EE 会话同样按权限位放开；附件会加密后上传）
        if (!thread.filePermissionImage) attachedImage = null
        if (!thread.filePermissionFile) attachedFile = null
        if (!thread.filePermissionVideo) attachedVideo = null
        if (markRead) withContext(Dispatchers.IO) { runCatching { FeedbackApi.read(id, deviceId) } }
    }

    suspend fun openThread(id: Int) {
        val result = withContext(Dispatchers.IO) { runCatching { FeedbackApi.threadDetail(id, deviceId) } }
        result.onSuccess { (serverThread, items) ->
        // 原始（未解密）详情写入本地缓存：E2EE 仅存密文/nonce；解密后的附件明文由 loadDecryptedAttachment/FeedbackMediaStore 写入私有持久缓存，供再次进入/冷启动直接复用
            withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.saveDetail(context, deviceId, id, serverThread, items, fbConfig.cacheDays) } }
            applyThreadDetail(serverThread, items, markRead = true)
        }.onFailure {
            loading = false
            error = fbHumanError(it)
            if (activeThread == null) loadFailed = true
        }
    }

    /** 刷新 threads（回前台/重拉列表）：服务端已删除的会话立即清本地文本+附件+密钥缓存；若正在查看被删会话则立即退出该会话。 */
    suspend fun refreshThreadsFromServer() {
        val result = withContext(Dispatchers.IO) { runCatching { FeedbackApi.threads(deviceId) } }
        result.onSuccess { fresh ->
            val removed = reconcileAndSaveThreads(context, deviceId, fresh, fbConfig.cacheDays)
            val active = activeThread?.id ?: activeId.takeIf { it > 0 }
            threads = fresh
            android.util.Log.d("MyVPN", "feedback-cache threads refresh fresh=${fresh.size} removed=${removed.size}")
            var activeDeleted = active != null && active in removed
            // 生命周期 janitor 可能与页面刷新并发：若 janitor 已先把该会话从缓存删掉，removed 本次为空；
            // 此时对「不在 fresh 列表里的当前会话」单独调用详情确认，只有 400/反馈会话不存在 才立即退出显示（200 仍保留展示）。
            if (!showNew && active != null && !activeDeleted && fresh.none { it.id == active }) {
                val status = withContext(Dispatchers.IO) { runCatching { FeedbackApi.threadStatusForCache(active, deviceId) }.getOrNull() }
                if (status == false) {
                    activeDeleted = true
                    withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.saveThreads(context, deviceId, fresh, fbConfig.cacheDays, confirmedDeleted = setOf(active)) } }
                    android.util.Log.d("MyVPN", "feedback-cache active thread confirmed deleted by detail 400, clear ui thread=$active")
                } else {
                    android.util.Log.d("MyVPN", "feedback-cache active thread not in list but detail confirm=${status ?: "unknown"}, keep ui thread=$active")
                }
            }
            if (!showNew && active != null && activeDeleted) {
                activeId = 0; activeThread = null; messages = emptyList(); loading = false; loadFailed = false; error = null
                if (fresh.isNotEmpty()) openThread(fresh.first().id)
            }
        }.onFailure {
            android.util.Log.w("MyVPN", "feedback-cache threads refresh failed, keep current cache display: ${it.message}")
        }
    }

    fun submitMessage() {
        val thread = activeThread ?: return
        // 已结束会话绝不发送：在置 sending / 任何 presign / PUT / 加密 / 发送请求之前直接拦截（WS 实时关闭与冷启动读取 status 都走这里）
        if (thread.isClosed) { error = fbClosedMessage(); return }
        if (sending) return
        if (socketState != FbSocketState.Connected) {
            error = L.t("连接已断开，正在重连…", "Disconnected · Reconnecting…")
            return
        }
        val body = reply.trim()
        val attachment = attachedImage ?: attachedFile ?: attachedVideo
        if (body.isEmpty() && attachment == null) return
        sending = true; error = null
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    if (thread.encryptionMode == "e2ee") {
                        if (attachment == null) {
                            val (cipher, nonce) = E2EECrypto.encrypt(context, thread.id, body)
                            FeedbackApi.sendEncrypted(thread.id, deviceId, cipher, nonce)
                        } else {
                            // v2 端到端加密附件：MVFB v1 封装（文件名/MIME/类型/大小 + 原始字节）→ 线程密钥 AES-256-GCM（独立 12B nonce）
                            // → presign(kind, mime=application/octet-stream, size=密文字节数) → PUT 密文到 OSS → attachmentKey + attachmentNonce + attachmentType
                            val kind = when {
                                attachedImage != null -> "image"
                                attachedVideo != null -> "video"
                                else -> "file"
                            }
                            val originalMime = when {
                                kind == "image" -> "image/jpeg" // 选图后已重编码为 JPEG（EXIF 等元数据随重编码剥离）
                                else -> attachedMime.trim().lowercase(Locale.ROOT).ifBlank { "application/octet-stream" }
                            }
                            val (cipherBytes, attachmentNonce) = E2EECrypto.encryptAttachment(context, thread.id, attachment.first, attachment.second, originalMime, kind)
                            if (cipherBytes.size > 3 * 1024 * 1024 && kind == "image") error(L.t("加密后的图片超过 3MB 限制，请换一张更小的图片", "The encrypted image exceeds the 3 MB limit. Try a smaller one."))
                            val ticket = FeedbackApi.presign(deviceId, "message", thread.id, kind, attachment.second, "application/octet-stream", cipherBytes.size)
                            FeedbackApi.uploadAttachment(ticket, cipherBytes, "application/octet-stream")
                            if (body.isEmpty()) {
                                // 纯附件：不带 body / ciphertext / nonce（也不带 attachmentName）
                                FeedbackApi.sendEncrypted(thread.id, deviceId, "", "", ticket.objectKey, attachmentNonce, kind)
                            } else {
                                // 文本 + 附件：文本密文与附件密文各自独立随机 nonce
                                val (cipher, nonce) = E2EECrypto.encrypt(context, thread.id, body)
                                FeedbackApi.sendEncrypted(thread.id, deviceId, cipher, nonce, ticket.objectKey, attachmentNonce, kind)
                            }
                        }
                    } else {
                        // 附件直传 OSS：presign(message, threadId) → PUT 原始字节到预签名 URL → 只把 attachmentKey 交给后端入库
                        val attachmentKey = if (attachment != null) {
                            val kind = when {
                                attachedImage != null -> "image"
                                attachedVideo != null -> "video"
                                else -> "file"
                            }
                            val ticket = FeedbackApi.presign(deviceId, "message", thread.id, kind, attachment.second, attachedMime, attachment.first.size)
                            FeedbackApi.uploadAttachment(ticket, attachment.first, attachedMime)
                            ticket.objectKey
                        } else null
                        FeedbackApi.send(thread.id, deviceId, body, attachmentKey)
                    }
                }
            }
            sending = false
            result.onSuccess {
                reply = ""; clearAttachment()
                runCatching { socket?.send(JSONObject().put("type", "typing").put("threadId", thread.id).put("isTyping", false).toString()) }
                openThread(thread.id)
            }.onFailure { t ->
                if (t is FbThreadClosedException) {
                    // 服务端 409 THREAD_CLOSED（可能 WS 事件尚未到达/断线期间被关闭）：立刻切只读并刷新权威 thread；不重试发送
                    applyThreadStatus(thread.id, "closed")
                    error = fbClosedMessage()
                    scope.launch { openThread(thread.id) }
                } else {
                    error = fbStageError("发送失败：", "Couldn't send: ", t)
                }
            }
        }
    }

    /**
     * 用户端结束会话（task-19 契约）：POST /api/feedback/threads/:id/close，JSON {deviceId}。
     * 成功后用返回的权威 thread 立即切只读（closeReason=user, closedBy=null），WS thread.closed 同步所有端；幂等重复调用也返回当前 thread。
     */
    fun endConversation() {
        val thread = activeThread ?: return
        if (ending) return
        if (thread.isClosed) { showEndConfirm = false; return }
        if (!fbConfig.userCloseEnabled) {
            showEndConfirm = false
            error = L.t("当前暂不支持用户自行结束反馈会话", "Ending conversations yourself isn't available right now.")
            return
        }
        ending = true; error = null
        scope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { FeedbackApi.closeThread(thread.id, deviceId) } }
            ending = false
            result.onSuccess { closedThread ->
                showEndConfirm = false
                val authoritative = if (closedThread.encryptionMode.isBlank()) closedThread.copy(encryptionMode = thread.encryptionMode) else closedThread
                threads = threads.map { if (it.id == thread.id) authoritative else it }
                if (activeThread?.id == thread.id) {
                    activeThread = authoritative
                    if (authoritative.isClosed) {
                        clearAttachment(); adminTyping = false
                        runCatching { socket?.send(JSONObject().put("type", "typing").put("threadId", thread.id).put("isTyping", false).toString()) }
                    }
                }
                withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.updateThread(context, deviceId, thread.id, authoritative, fbConfig.cacheDays) } }
                android.util.Log.d("MyVPN", "feedback thread closed by user id=${thread.id} status=${authoritative.status} closeReason=${authoritative.closeReason}")
                // 重新拉一次详情/已读状态（失败也不影响已切到只读的权威 thread 状态）
                openThread(thread.id)
            }.onFailure { t ->
                val raw = t.message.orEmpty()
                if (raw.contains("暂不支持用户自行结束") || raw.contains("USER_CLOSE_DISABLED")) {
                    fbConfig = fbConfig.copy(userCloseEnabled = false)
                    withContext(Dispatchers.IO) { runCatching { FeedbackCachePolicy.apply(context, fbConfig) } }
                }
                showEndConfirm = false
                error = fbStageError("结束失败：", "Couldn't end: ", t)
            }
        }
    }

    // 系统照片选择器（单张，只读用户选中的那一张）；不再用宽泛的 GetContent("image/*")
    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) scope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { prepareFeedbackImage(context, uri) } }
            result.onSuccess {
                // 选图返回期间会话可能已被管理员结束（WS closed）：丢弃刚选中的附件，不进入待发队列
                if (activeThread?.isClosed == true) { error = fbClosedMessage(); return@onSuccess }
                attachedImage = it; attachedFile = null; attachedVideo = null; attachedMime = "image/jpeg"; error = null
            }
                .onFailure { error = fbHumanError(it) }
        }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val limitMB = activeThread?.fileMaxMB ?: 5
                    val item = readFeedbackFile(context, uri, limitMB.toLong() * 1024L * 1024L, L.t("文件不能超过 ${limitMB}MB", "File can't exceed ${limitMB}MB"))
                    Triple(item.first, item.second, context.contentResolver.getType(uri) ?: "application/octet-stream")
                }
            }
            result.onSuccess { (bytes, name, mime) ->
                if (activeThread?.isClosed == true) { error = fbClosedMessage(); return@onSuccess }
                attachedFile = bytes to name; attachedImage = null; attachedVideo = null; attachedMime = mime; error = null
            }.onFailure { error = fbHumanError(it) }
        }
    }
    val videoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val limitMB = activeThread?.videoMaxMB ?: 30
                    val item = readFeedbackFile(context, uri, limitMB.toLong() * 1024L * 1024L, L.t("视频不能超过 ${limitMB}MB", "Video can't exceed ${limitMB}MB"))
                    val rawMime = context.contentResolver.getType(uri) ?: "video/mp4"
                    // 后端只识别 mp4 / quicktime / webm 三种视频类型；其余编码统一按 QuickTime 归类
                    val mime = when (rawMime) {
                        "video/mp4", "video/webm", "video/quicktime" -> rawMime
                        else -> "video/quicktime"
                    }
                    val ext = when (mime) { "video/mp4" -> "mp4"; "video/webm" -> "webm"; else -> "mov" }
                    val name = if (mime == rawMime) item.second else "video.$ext"
                    Triple(item.first, name, mime)
                }
            }
            result.onSuccess { (bytes, name, mime) ->
                if (activeThread?.isClosed == true) { error = fbClosedMessage(); return@onSuccess }
                attachedVideo = bytes to name; attachedImage = null; attachedFile = null; attachedMime = mime; error = null
            }.onFailure { error = fbHumanError(it) }
        }
    }

    suspend fun loadInitial() {
        loading = true; slowLoad = false; loadFailed = false; error = null
        // 1) 先读后台公开 client-config：feedbackClientCacheDays / userCloseEnabled（不写死；请求失败时退回上次成功值，再退回契约默认）
        val cfgResult = withContext(Dispatchers.IO) { runCatching { FeedbackApi.clientConfig() } }
        cfgResult.onSuccess { cfg ->
            fbConfig = cfg
            withContext(Dispatchers.IO) {
                FeedbackCachePolicy.apply(context, cfg)
                FeedbackLocalCache.prune(context, cfg.cacheDays)
            }
            android.util.Log.d("MyVPN", "feedback client-config userCloseEnabled=${cfg.userCloseEnabled} feedbackClientCacheDays=${cfg.cacheDays} e2eeTempViewTtlSeconds=${cfg.e2eeTempViewTtlSeconds} e2eeTempBackgroundTtlSeconds=${cfg.e2eeTempBackgroundTtlSeconds} attachmentMemCacheMB=${cfg.attachmentMemCacheMB} imageMemCacheMB=${cfg.imageMemCacheMB}")
        }.onFailure {
            fbConfig = FeedbackCachePolicy.load(context)
            FeedbackRuntimeConfig.apply(fbConfig)
            android.util.Log.w("MyVPN", "feedback client-config failed, using cached/default policy: userCloseEnabled=${fbConfig.userCloseEnabled} feedbackClientCacheDays=${fbConfig.cacheDays} e2eeTempViewTtlSeconds=${fbConfig.e2eeTempViewTtlSeconds} e2eeTempBackgroundTtlSeconds=${fbConfig.e2eeTempBackgroundTtlSeconds} attachmentMemCacheMB=${fbConfig.attachmentMemCacheMB} imageMemCacheMB=${fbConfig.imageMemCacheMB}")
        }
        // 2) 本地缓存先展示（不等待网络）：有缓存时立即退出全屏 loading，随后在后台刷新服务端数据
        val cached = withContext(Dispatchers.IO) { runCatching { FeedbackLocalCache.load(context, deviceId, fbConfig.cacheDays) }.getOrNull() }
        var displayedFromCache = false
        if (cached != null && cached.threads.isNotEmpty()) {
            val mostRecentDetail = cached.details.values.maxByOrNull { it.cachedAt }
            val wanted = when {
                initialThreadId > 0 -> initialThreadId
                mostRecentDetail != null -> mostRecentDetail.thread.id
                else -> cached.threads.first().id
            }
            val detail = cached.details[wanted] ?: cached.details[cached.threads.first().id]
            if (detail != null) {
                threads = cached.threads
                applyThreadDetail(detail.thread, detail.messages, markRead = false)
                displayedFromCache = true
                android.util.Log.d("MyVPN", "feedback-cache displayed thread=${detail.thread.id} messages=${detail.messages.size} cachedAt=${detail.cachedAt}")
            } else if (initialThreadId <= 0) {
                threads = cached.threads
            }
        }
        // 3) 后台刷新（始终执行，成功后覆盖缓存与界面）
        val typesResult = withContext(Dispatchers.IO) { runCatching { FeedbackApi.types() } }
        val threadsResult = withContext(Dispatchers.IO) { runCatching { FeedbackApi.threads(deviceId) } }
        typesResult.onSuccess { types = it }
        if (threadsResult.isSuccess) {
            val fresh = threadsResult.getOrThrow()
            threads = fresh
            val removedIds = reconcileAndSaveThreads(context, deviceId, fresh, fbConfig.cacheDays)
            if (fresh.isEmpty()) {
                // 服务端确实没有会话：显示欢迎空态（即使之前展示过旧缓存，也以服务端为准清空当前会话视图）
                showNew = false; activeId = 0; activeThread = null; messages = emptyList(); loading = false; loadFailed = false; error = null
                return
            }
            // 经单会话详情确认已删除（400/反馈会话不存在）或 TTL 过期的会话：不能继续用本地缓存展示（文本+附件已清理）
            if (activeThread?.id?.let { id -> id in removedIds } == true || activeId in removedIds) {
                activeId = 0; activeThread = null; messages = emptyList(); loading = false; loadFailed = false; error = null
            }
        } else if (displayedFromCache) {
            // 缓存先展示成功、后台刷新失败：保留缓存内容，仅提示刷新失败（不把页面打成加载失败）
            loading = false; loadFailed = false
            error = fbHumanError(threadsResult.exceptionOrNull())
            return
        } else {
            error = fbHumanError(threadsResult.exceptionOrNull() ?: typesResult.exceptionOrNull())
            loading = false; loadFailed = true
            return
        }
        when {
            initialThreadId > 0 && threads.any { it.id == initialThreadId } -> openThread(initialThreadId)
            threads.isNotEmpty() -> openThread(threads.first().id)
            // 没有任何会话是「欢迎空态」，不是错误：停下来让用户看到「遇到问题了吗？ + 新建问题反馈」，不自动跳进表单
            else -> { showNew = false; activeId = 0; activeThread = null; messages = emptyList(); loading = false }
        }
    }

    fun performSubmit(request: FbPendingSubmit, useE2EE: Boolean) {
        if (submitting) return
        submitting = true; error = null
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    if (useE2EE) {
                        if (request.image != null) error(L.t("图片附件不支持端到端加密", "Image attachments don't support end-to-end encryption"))
                        // 加密链路的任何一步失败都不回退明文：直接报「加密失败，请重试」，让用户重试或显式选择普通提交
                        val aes = runCatching { E2EECrypto.generateAes() }.getOrElse { error(L.t("加密失败，请重试", "Encryption failed. Please try again.")) }
                        val id = FeedbackApi.createE2EE(deviceId, request.category, request.description, request.contact, aes, appVersion)
                        E2EECrypto.store(context, id, aes)
                        id
                    } else {
                        // 新反馈附图：presign(thread) → PUT OSS（不经过后端中转）→ 仅提交 attachmentKey
                        val attachmentKey = request.image?.let { image ->
                            val ticket = FeedbackApi.presign(deviceId, "thread", null, "image", image.second, "image/jpeg", image.first.size)
                            FeedbackApi.uploadAttachment(ticket, image.first, "image/jpeg")
                            ticket.objectKey
                        }
                        val id = FeedbackApi.create(deviceId, request.category, request.description, request.contact, attachmentKey, appVersion)
                        if (request.plainReason.isNotBlank()) {
                            runCatching {
                                context.getSharedPreferences("feedback_plain", Context.MODE_PRIVATE).edit().putString("reason_$id", request.plainReason).apply()
                            }
                        }
                        id
                    }
                }
            }
            submitting = false
            result.onSuccess { id ->
                formImage = null
            withContext(Dispatchers.IO) { runCatching { val fresh = FeedbackApi.threads(deviceId); reconcileAndSaveThreads(context, deviceId, fresh, fbConfig.cacheDays); fresh } }.onSuccess { threads = it }
                openThread(id)
            }.onFailure {
                error = fbStageError("提交失败：", "Couldn't submit: ", it)
                if (useE2EE) refreshE2EEStatus()
            }
        }
    }

    fun openNewFeedback() {
        showNew = true; activeId = 0; activeThread = null; messages = emptyList(); reply = ""; formImage = null
        clearAttachment(); error = null; loadFailed = false; pendingPlain = null
        scope.launch {
            refreshE2EEStatus()
            val refreshed = withContext(Dispatchers.IO) { runCatching { FeedbackApi.types() } }
            refreshed.onSuccess { if (it.isNotEmpty()) types = it }.onFailure { if (types.isEmpty()) error = fbHumanError(it) }
        }
    }

    LaunchedEffect(Unit) {
        // 进入反馈页先清扫历史遗留的 E2EE 明文临时文件（上次进程被杀/查看器残留等；保留当前正在播放的视频临时文件）
        runCatching { FeedbackTempFiles.sweep(context) }
        loadInitial()
        refreshE2EEStatus()
    }
    // 回前台（含从后台返回反馈页）：刷新 threads 并触发服务端缺失会话的本地文本+附件缓存即时清理
    val fbLifecycleOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    DisposableEffect(fbLifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
                scope.launch { refreshThreadsFromServer() }
            }
        }
        fbLifecycleOwner.lifecycle.addObserver(observer)
        onDispose { fbLifecycleOwner.lifecycle.removeObserver(observer) }
    }
    // 后台关闭用户结束开关 / 会话已被关闭 / 切到新建页时，自动收起确认框
    LaunchedEffect(fbConfig.userCloseEnabled, activeThread?.isClosed, showNew, loading) {
        if (!fbConfig.userCloseEnabled || activeThread?.isClosed == true || showNew || loading) showEndConfirm = false
    }
    LaunchedEffect(loading) {
        if (loading) {
            delay(10_000)
            if (loading) slowLoad = true
        } else slowLoad = false
    }

    // 实时会话：带自动重连的 WebSocket 连接；只在当前会话页存活
    LaunchedEffect(activeId, showNew, reconnectTick) {
        val generation = socketGeneration + 1
        socketGeneration = generation
        if (activeId <= 0 || showNew) {
            socketState = FbSocketState.Idle
            return@LaunchedEffect
        }
        val threadId = activeId
        var attempt = 0
        var current: WebSocket? = null
        try {
            while (isActive) {
                socketState = FbSocketState.Connecting
                val ticket = withContext(Dispatchers.IO) { runCatching { FeedbackApi.ticket(deviceId) }.getOrNull() }
                if (ticket.isNullOrBlank()) {
                    socketState = FbSocketState.Disconnected
                    delay(minOf(10_000L, 1_000L shl minOf(attempt, 3)))
                    attempt++
                    continue
                }
                val base = Net.BACKEND.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
                val request = Request.Builder().url("$base/ws/feedback?ticket=${URLEncoder.encode(ticket, "UTF-8")}").build()
                val closed = CompletableDeferred<Unit>()
                val ws = FeedbackSocketClient.newWebSocket(request, object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        scope.launch {
                            if (socketGeneration == generation) {
                                socket = webSocket
                                socketState = FbSocketState.Connected
                                attempt = 0
                                // 连接/重连成功后补拉一次当前会话详情：补齐断线期间可能错过的 thread.closed / thread.reopened
                                // （后端不重放 WS 事件；仍处于 open/pending 时这次刷新无副作用）
                                openThread(threadId)
                            }
                        }
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) {
                        val data = runCatching { JSONObject(text) }.getOrNull() ?: return
                        when (data.optString("type")) {
                            "message.new", "thread.read", "thread.permissions", "thread.e2ee" -> {
                                val incomingThread = data.optInt("threadId")
                                if (incomingThread == threadId) scope.launch {
                                    if (socketGeneration == generation) openThread(incomingThread)
                                }
                            }
                            // task-11 契约：管理员后台结束/重开（含 N 天无新内容自动结束）只推 thread.closed / thread.reopened，
                            // payload 带最新完整 threadItem（status/closedAt/closedBy/closeReason/updatedAt 等）。
                            "thread.closed", "thread.reopened" -> {
                                val eventThread = data.optJSONObject("thread")
                                val incomingThread = data.optInt("threadId").takeIf { it > 0 } ?: eventThread?.optInt("id") ?: 0
                                if (incomingThread > 0) {
                                    val fallbackStatus = if (data.optString("type") == "thread.closed") "closed" else "open"
                                    val newStatus = data.optString("status").ifBlank { eventThread?.optString("status").orEmpty() }.ifBlank { fallbackStatus }
                                    val closedAt = (if (eventThread != null && !eventThread.isNull("closedAt")) eventThread.optString("closedAt") else "").ifBlank { if (!data.isNull("closedAt")) data.optString("closedAt") else "" }
                                    val closeReason = (if (eventThread != null && !eventThread.isNull("closeReason")) eventThread.optString("closeReason") else "").ifBlank { if (!data.isNull("closeReason")) data.optString("closeReason") else "" }
                                    val closedBy: Int? = when {
                                        eventThread != null && !eventThread.isNull("closedBy") -> eventThread.optInt("closedBy")
                                        !data.isNull("closedBy") -> data.optInt("closedBy")
                                        else -> null
                                    }
                                    val updatedAt = eventThread?.optString("updatedAt").orEmpty()
                                    scope.launch {
                                        if (socketGeneration == generation) {
                                            // 先本地立即切只读/恢复（不等网络），再 openThread 从服务端刷新权威 thread + messages（closed 仍可读详情）
                                            applyThreadStatus(incomingThread, newStatus, closedAt, closedBy, closeReason, updatedAt)
                                            if (incomingThread == threadId) openThread(incomingThread)
                                        }
                                    }
                                }
                            }
                            // 管理员「正在输入」：服务端若向设备侧广播 typing 事件就展示；没有该事件时保持静默，不伪造。
                            "typing", "thread.typing" -> {
                                val incomingThread = data.optInt("threadId")
                                val fromAdmin = data.optString("sender") == "admin" || data.optString("role") == "admin"
                                if (incomingThread == threadId && fromAdmin) scope.launch {
                                    if (socketGeneration == generation) adminTyping = data.optBoolean("isTyping")
                                }
                            }
                        }
                    }
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { closed.complete(Unit) }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { closed.complete(Unit) }
                })
                current = ws
                socket = ws
                val heartbeat = launch {
                    while (isActive) {
                        runCatching { ws.send(JSONObject().put("type", "presence").put("threadId", threadId).put("inChat", true).toString()) }
                        delay(5000)
                    }
                }
                closed.await()
                heartbeat.cancel()
                if (socket === ws) socket = null
                if (current === ws) current = null
                adminTyping = false
                socketState = FbSocketState.Disconnected
                delay(minOf(10_000L, 1_000L shl minOf(attempt, 3)))
                attempt++
            }
        } finally {
            current?.close(1000, null)
            if (socket === current) socket = null
        }
    }

    BackHandler {
        if (showNew && threads.isNotEmpty()) {
            scope.launch { openThread(threads.first().id) }
        } else onClose()
    }

    Box(
        Modifier.fillMaxSize().drawWithCache {
            val base = Brush.verticalGradient(listOf(Color(0xFF07100D), FBg), startY = 0f, endY = size.height)
            val glow = Brush.radialGradient(listOf(Color(0x263BE3A4), Color.Transparent), center = Offset(size.width * 0.82f, -size.height * 0.01f), radius = size.width * 1.05f)
            onDrawWithContent { drawRect(base); drawRect(glow); drawContent() }
        }
    ) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.ime))) {
            val thread = activeThread
            val liveTitle = when (socketState) {
                FbSocketState.Connected -> L.t("管理员在线 · 实时会话", "Support online")
                FbSocketState.Connecting -> L.t("正在连接…", "Connecting…")
                FbSocketState.Disconnected -> L.t("连接已断开，正在重连…", "Reconnecting…")
                FbSocketState.Idle -> L.t("正在连接…", "Connecting…")
            }
            // Idle（还没有会话 / 还没开始连接）不属于任何连接态：不显示圆点，也不写「实时会话」，避免加载阶段出现误导性的红点
            val liveDot: Color? = when (socketState) {
                FbSocketState.Connected -> FAccent
                FbSocketState.Connecting -> Color(0xFFE0C786)
                FbSocketState.Disconnected -> Color(0xFFFF8B8B)
                FbSocketState.Idle -> null
            }
            val goBack: () -> Unit = {
                if (showNew && threads.isNotEmpty()) scope.launch { openThread(threads.first().id) } else onClose()
            }
            // 只有真正在会话页（非新建、非加载、已有会话）才显示会话头；加载中/欢迎空态/新建/失败一律用居中标题的简洁头部（无红点、无副标题）
            val inChat = !showNew && !loading && thread != null
            if (inChat && thread != null) {
                FeedbackHeader(
                    // 已结束：顶部副标题固定「已结束」（中性灰点），不再显示「管理员在线 · 实时会话 / 重连中」
                    subtitle = if (thread.isClosed) L.t("已结束", "Closed") else liveTitle,
                    dotColor = if (thread.isClosed) Color(0xFF8FA39B) else liveDot,
                    pill = thread.categoryName.takeIf { it.isNotBlank() }?.let(::fbTypeLabel),
                    showNewAction = true,
                    showEndAction = !thread.isClosed && fbConfig.userCloseEnabled,
                    ending = ending,
                    onEnd = { if (!thread.isClosed && fbConfig.userCloseEnabled) showEndConfirm = true },
                    onBack = goBack,
                    onNew = { openNewFeedback() },
                )
            } else {
                FeedbackFormHeader(
                    showAction = showNew && !loading && !loadFailed,
                    onBack = goBack,
                    onDiagnostics = { diagnosticsOpen = true },
                )
            }
            when {
                loading -> Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    CircularProgressIndicator(color = FAccent, strokeWidth = 1.8.dp, modifier = Modifier.size(22.dp))
                    Spacer(Modifier.height(12.dp))
                    Text(L.t("正在加载反馈…", "Loading feedback…"), color = FMuted, fontSize = 12.sp)
                    if (slowLoad) {
                        Spacer(Modifier.height(6.dp))
                        Text(L.t("加载较慢，请检查网络", "This is taking longer than usual. Check your connection."), color = FPlaceholder, fontSize = 11.sp)
                    }
                }
                loadFailed -> FeedbackLoadError(
                    message = error, modifier = Modifier.weight(1f),
                    onRetry = { scope.launch { loadInitial(); refreshE2EEStatus() } },
                )
                showNew -> {
                    error?.let { FeedbackErrorBar(it) { error = null } }
                    NewFeedbackForm(
                        types = types,
                        sending = submitting,
                        image = formImage,
                        onImageChange = { formImage = it },
                        encryption = fbEncryptionInfo(e2eeChecked, e2eeStatusError, e2eeKeyCount, formImage != null),
                        modifier = Modifier.weight(1f),
                        onSubmit = { category, description, contact, image ->
                            if (!submitting) {
                                val request = FbPendingSubmit(
                                    category, description, contact, image,
                                    fbPlaintextReason(e2eeChecked, e2eeStatusError, e2eeKeyCount, image != null),
                                )
                                if (e2eeChecked && e2eeStatusError == null && e2eeKeyCount > 0 && image == null) {
                                    performSubmit(request, true)
                                } else {
                                    pendingPlain = request
                                }
                            }
                        },
                    )
                }
                thread != null -> {
                    val selected = attachedImage ?: attachedFile ?: attachedVideo
                    ChatPane(
                        thread = thread,
                        messages = messages,
                        plainReason = plainReason,
                        adminTyping = adminTyping,
                        reply = reply,
                        onReplyChange = { value ->
                            if (!thread.isClosed) {
                                reply = value
                                if (socketState == FbSocketState.Connected) {
                                    runCatching { socket?.send(JSONObject().put("type", "typing").put("threadId", activeId).put("isTyping", value.isNotEmpty()).toString()) }
                                }
                            }
                        },
                        onSend = { submitMessage() },
                        sending = sending,
                        socketState = socketState,
                        onReconnect = { reconnectTick++ },
                        error = error,
                        onDismissError = { error = null },
                        attachmentName = selected?.second,
                        attachmentSize = selected?.first?.size ?: 0,
                        onClearAttachment = { clearAttachment() },
                        onPickImage = { if (activeThread?.isClosed != true) imagePicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                        onPickFile = { if (activeThread?.isClosed != true) filePicker.launch("*/*") },
                        onPickVideo = { if (activeThread?.isClosed != true) videoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) },
                        onHint = { error = it },
                        modifier = Modifier.weight(1f),
                    )
                }
                // 拉取成功但没有任何会话：欢迎空态（不是错误页）
                error == null && threads.isEmpty() -> WelcomeEmpty(
                    modifier = Modifier.weight(1f),
                    onNew = { openNewFeedback() },
                    onReload = { scope.launch { loadInitial(); refreshE2EEStatus() } },
                )
                else -> FeedbackLoadError(
                    message = error, modifier = Modifier.weight(1f),
                    onRetry = { scope.launch { loadInitial(); refreshE2EEStatus() } },
                )
            }
        }
        if (diagnosticsOpen) DiagnosticsDialog(appVersion = appVersion, onDismiss = { diagnosticsOpen = false })
        pendingPlain?.let { request ->
            PlaintextConfirmDialog(
                reason = request.plainReason,
                onCancel = { pendingPlain = null },
                onContinue = { pendingPlain = null; performSubmit(request, useE2EE = false) },
            )
        }
        if (showEndConfirm && activeThread?.isClosed != true && !showNew) {
            EndConversationDialog(ending = ending, onCancel = { if (!ending) showEndConfirm = false }, onConfirm = { endConversation() })
        }
    }
}

/**
 * 圆形图标钮：视觉直径按基线（返回 36dp / 新建 32dp），可点击热区统一 48dp。
 * 多出来的透明区域只扩大触摸范围，不放大图标本身（DESIGN_SPEC §1.6）。
 */
@Composable
private fun FbRoundIconButton(
    icon: ImageVector, description: String, visual: Dp, tint: Color, onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(modifier.size(48.dp).clip(CircleShape).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Box(
            Modifier.size(visual).clip(CircleShape).background(Color(0x0EFFFFFF)).border(1.dp, Color(0x13FFFFFF), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = description, tint = tint, modifier = Modifier.size(if (visual >= 36.dp) 18.dp else 14.dp))
        }
    }
}

@Composable
private fun FeedbackHeader(
    subtitle: String, dotColor: Color?, pill: String?, showNewAction: Boolean,
    onBack: () -> Unit, onNew: () -> Unit,
    showEndAction: Boolean = false, ending: Boolean = false, onEnd: () -> Unit = {},
) {
    Row(
        Modifier.fillMaxWidth().background(Color(0x8C060C0A)).padding(start = 10.dp, end = 10.dp, top = 2.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FbRoundIconButton(Icons.Rounded.ChevronLeft, L.t("返回", "Back"), 36.dp, Color(0xFFD6E6DF), onBack)
        Spacer(Modifier.width(4.dp))
        Column(Modifier.weight(1f)) {
            Text(L.t("问题反馈", "Feedback"), color = Color(0xFFF2F8F5), fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1)
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (dotColor != null) {
                    // 6dp 在线点 + 8px 柔和光晕（对应设计的 box-shadow: 0 0 8px）
                    Box(
                        Modifier.size(12.dp).drawBehind {
                            drawCircle(brush = Brush.radialGradient(listOf(dotColor.copy(alpha = 0.55f), Color.Transparent), center = center, radius = size.minDimension / 2f))
                        },
                        contentAlignment = Alignment.Center,
                    ) { Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor)) }
                    Spacer(Modifier.width(1.dp))
                }
                Text(subtitle, color = Color(0xFF7CA38F), fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (!pill.isNullOrBlank()) {
            val round = RoundedCornerShape(999.dp)
            Box(Modifier.clip(round).background(Color(0x143BE3A4)).border(1.dp, Color(0x2E3BE3A4), round).padding(horizontal = 10.dp, vertical = 5.dp)) {
                Text(pill, color = Color(0xFFB9E9D5), fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (showEndAction) {
            // task-18：用户端「结束会话」入口（仅未结束且后台 client-config.userCloseEnabled=true 时显示）
            val endShape = RoundedCornerShape(999.dp)
            Box(
                Modifier.padding(start = 5.dp).height(32.dp).clip(endShape)
                    .background(Color(0x1AFF8B8B)).border(1.dp, Color(0x40FF8B8B), endShape)
                    .clickable(enabled = !ending, role = Role.Button, onClick = onEnd).padding(horizontal = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    if (ending) L.t("结束中…", "Ending…") else L.t("结束会话", "End chat"),
                    color = Color(0xFFFFB3B3), fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
                )
            }
        }
        if (showNewAction) {
            // 「+」是强调色语义（iOS square.and.pencil accent）：14dp accent 图标放在 32dp 圆钮里
            FbRoundIconButton(Icons.Rounded.Add, L.t("新建反馈", "New feedback"), 32.dp, FAccent, onNew)
        }
    }
    Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x12B0E0D0)))
}

/** 新建反馈页头部：返回圆钮 + 居中标题 + 右侧「诊断报告」（对齐 design/feedback-ui）。 */
@Composable
private fun FeedbackFormHeader(showAction: Boolean, onBack: () -> Unit, onDiagnostics: () -> Unit) {
    Box(Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp, top = 3.dp, bottom = 3.dp)) {
        FbRoundIconButton(Icons.Rounded.ChevronLeft, L.t("返回", "Back"), 36.dp, Color(0xFFD6E6DF), onBack, Modifier.align(Alignment.CenterStart))
        Text(
            L.t("问题反馈", "Feedback"), color = Color(0xFFEEF7F3), fontSize = 17.sp, fontWeight = FontWeight.Bold,
            letterSpacing = 0.2.sp, modifier = Modifier.align(Alignment.Center),
        )
        if (showAction) {
            Box(
                Modifier.align(Alignment.CenterEnd).height(48.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onDiagnostics).padding(horizontal = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(L.t("诊断报告", "Diagnostics"), color = FAccent, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun FeedbackLoadError(message: String?, modifier: Modifier = Modifier, onRetry: () -> Unit) {
    Column(modifier.fillMaxSize().padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Box(Modifier.size(58.dp).clip(CircleShape).background(Color(0x1FFF8B8B)).border(1.dp, Color(0x38FF8B8B), CircleShape), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = Color(0xFFFF9B9B), modifier = Modifier.size(26.dp))
        }
        Spacer(Modifier.height(14.dp))
        Text(L.t("加载失败", "Couldn't load feedback"), color = Color(0xFFF2F8F5), fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(message?.takeIf { it.isNotBlank() } ?: L.t("请检查网络后重试", "Check your connection and try again."), color = FMuted, fontSize = 12.sp, lineHeight = 18.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 28.dp))
        Spacer(Modifier.height(18.dp))
        val shape = RoundedCornerShape(999.dp)
        Box(
            Modifier.clip(shape).background(Color(0x143BE3A4)).border(1.dp, Color(0x3D3BE3A4), shape).clickable(onClick = onRetry).padding(horizontal = 22.dp, vertical = 11.dp)
        ) { Text(L.t("重新加载", "Retry"), color = FAccent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) }
    }
}

/**
 * 没有任何会话时的欢迎空态（DESIGN_SPEC §14.2.2 / §14.3 F-02，对齐 iOS startView）：
 * 气泡图标 36 accent → 标题 18 Bold → 说明 12 muted 居中 → 主按钮（高 44、圆角 14、渐变 #76F4C3→#3BE3A4）→「重新加载」文字按钮。
 * 空列表是正常状态，绝不显示「加载失败」。
 */
@Composable
private fun WelcomeEmpty(modifier: Modifier = Modifier, onNew: () -> Unit, onReload: () -> Unit) {
    Column(
        modifier.fillMaxSize().padding(horizontal = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(Icons.Outlined.ChatBubbleOutline, contentDescription = null, tint = FAccent, modifier = Modifier.size(36.dp))
        Spacer(Modifier.height(14.dp))
        Text(L.t("遇到问题了吗？", "Need a hand?"), color = Color(0xFFEEF7F3), fontSize = 18.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        Text(
            L.t("选一个问题类型，简单描述一下。我们会带上必要的连接诊断信息，帮你尽快排查。", "Pick a topic and tell us what happened. We'll attach the connection diagnostics needed to help troubleshoot."),
            color = FMuted, fontSize = 12.sp, lineHeight = 19.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 10.dp),
        )
        Spacer(Modifier.height(18.dp))
        val buttonShape = RoundedCornerShape(14.dp)
        Box(
            Modifier.height(44.dp).clip(buttonShape).background(Brush.linearGradient(listOf(Color(0xFF76F4C3), Color(0xFF3BE3A4))))
                .clickable(onClick = onNew).padding(horizontal = 22.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(L.t("新建问题反馈", "New feedback"), color = FUserInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(12.dp))
        Box(Modifier.height(48.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onReload).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
            Text(L.t("重新加载", "Reload"), color = FAccent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun ChatPane(
    thread: FbThread,
    messages: List<FbMessage>,
    plainReason: String?,
    adminTyping: Boolean,
    reply: String,
    onReplyChange: (String) -> Unit,
    onSend: () -> Unit,
    sending: Boolean,
    socketState: FbSocketState,
    onReconnect: () -> Unit,
    error: String?,
    onDismissError: () -> Unit,
    attachmentName: String?,
    attachmentSize: Int,
    onClearAttachment: () -> Unit,
    onPickImage: () -> Unit,
    onPickFile: () -> Unit,
    onPickVideo: () -> Unit,
    onHint: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val listState = remember(thread.id) { LazyListState() }
    val e2ee = thread.encryptionMode == "e2ee"
    val closed = thread.isClosed
    val showDiagnostics = thread.deviceModel.isNotBlank() || thread.appVersion.isNotBlank() || thread.lastError.isNotBlank() || thread.nodeName.isNotBlank()
    val note = permissionNote(thread)
    val hasDecryptIssue = e2ee && messages.any {
        it.ciphertext.isNotEmpty() && (it.body == E2EECrypto.NO_KEY_BODY || it.body == E2EECrypto.DECRYPT_FAILED_BODY)
    }
    val dayChip = formatDayChip(messages.firstOrNull()?.createdAt ?: thread.updatedAt)
    val online = socketState == FbSocketState.Connected
    // 断开/重连期间不允许发送（草稿与待发附件保留），避免把消息发进一个已经断掉的实时通道。
    val canSend = online && !sending && !closed && (reply.isNotBlank() || attachmentName != null)

    // 列表条目数：E2EE 徽章 / 日期 / 消息（或空态提示）/ 正在输入 / 诊断卡（固定在流末尾）/ 权限胶囊 / 文末脚注 / 底部锚点
    val expectedItems = (if (e2ee) 1 else 0) + (if (dayChip.isNotBlank()) 1 else 0) + maxOf(messages.size, 1) +
        (if (adminTyping) 1 else 0) + (if (showDiagnostics) 1 else 0) + (if (!e2ee && note != null) 1 else 0) + 1 + 1

    // 新消息到达 / 脚注变化时滚到底部锚点（等列表真正布局出这么多条目后再滚，避免滚到倒数第二条）。
    LaunchedEffect(expectedItems, thread.id) {
        val total = snapshotFlow { listState.layoutInfo.totalItemsCount }.filter { it >= expectedItems }.first()
        if (total >= expectedItems) runCatching { listState.animateScrollToItem(expectedItems - 1) }
    }

    Column(modifier.fillMaxWidth()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (e2ee) item(key = "e2ee-badge") { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { E2eeBadge() } }
                if (dayChip.isNotBlank()) item(key = "day-chip") { DayChip(dayChip) }
                if (messages.isEmpty()) item(key = "empty-hint") { EmptyHint() }
                items(messages, key = { message -> message.id }) { message -> MessageRow(message, thread.id) }
                if (adminTyping) item(key = "typing") { TypingIndicator() }
                // 诊断卡固定在所有消息之后（DESIGN_SPEC §14.6 顺序），不再夹在首条消息与回复之间
                if (showDiagnostics) item(key = "diag") { DiagnosticCard(thread) }
                if (!e2ee && note != null) item(key = "permission-note") {
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { PermissionNote(note) }
                }
                if (e2ee) item(key = "e2ee-footer") { E2eeFooter(hasDecryptIssue) }
                else item(key = "plain-footer") { PlainFooter(plainReason) }
                item(key = "bottom-anchor") { Spacer(Modifier.fillMaxWidth().height(1.dp)) }
            }
        }
        error?.let { FeedbackErrorBar(it, onDismissError) }
        // 「会话已结束」：固定在会话底部、输入栏上方的只读提示条（与顶部「已结束」副标题、禁用输入栏一起呈现）
        if (closed) ClosedSessionNotice()
        FeedbackComposer(
            thread = thread,
            reply = reply,
            onReplyChange = onReplyChange,
            onSend = onSend,
            sending = sending,
            canSend = canSend,
            socketState = socketState,
            onReconnect = onReconnect,
            attachmentName = attachmentName,
            attachmentSize = attachmentSize,
            onClearAttachment = onClearAttachment,
            onPickImage = onPickImage,
            onPickFile = onPickFile,
            onPickVideo = onPickVideo,
            onHint = onHint,
        )
    }
}

/** 已结束会话的只读提示条：浅色中性玻璃 + 圆形勾，文案固定「会话已结束，如有新问题请新建反馈」。 */
@Composable
private fun ClosedSessionNotice() {
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp).clip(shape)
            .background(Brush.horizontalGradient(listOf(Color(0x17FFFFFF), Color(0x0AFFFFFF))))
            .border(1.dp, Color(0x24B0E0D0), shape).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(24.dp).clip(CircleShape).background(Color(0x14FFFFFF)).border(1.dp, Color(0x1FB0E0D0), CircleShape),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Rounded.CheckCircle, contentDescription = L.t("会话已结束", "Conversation ended"), tint = Color(0xFF9CB0A7), modifier = Modifier.size(15.dp)) }
        Spacer(Modifier.width(9.dp))
        Text(fbClosedMessage(), color = Color(0xFFC6D5CE), fontSize = 12.5.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun E2eeBadge() {
    val shape = RoundedCornerShape(999.dp)
    Row(
        Modifier.clip(shape).background(Color(0x143BE3A4)).border(1.dp, Color(0x2E3BE3A4), shape).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.Lock, contentDescription = null, tint = FAccentBright, modifier = Modifier.size(9.dp))
        Spacer(Modifier.width(4.dp))
        Text(L.t("端到端加密 · 仅你和管理员可读", "End-to-end encrypted · Only you and support can read"), color = FAccentBright, fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun E2eeFooter(issue: Boolean) {
    val tint = if (issue) FEncryptionWarn else Color(0xFF6B9385)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.Top) {
        Icon(if (issue) Icons.Rounded.LockOpen else Icons.Rounded.Lock, contentDescription = null, tint = tint, modifier = Modifier.padding(top = 1.dp).size(9.dp))
        Spacer(Modifier.width(4.dp))
        Text(
            if (issue) L.t("端到端加密已启用 · 本机无法解密部分内容（密钥缺失或不匹配）", "Encrypted chat · Some content can't be decrypted on this device")
            else L.t("本会话消息与附件已端到端加密", "Messages and attachments in this chat are end-to-end encrypted"),
            color = tint, fontSize = 9.sp, lineHeight = 14.sp, textAlign = TextAlign.Center,
        )
    }
}

/** 普通（服务器加密）会话的琥珀脚注：明确告诉用户本条会话没有端到端加密，有确认过的原因就带上原因。 */
@Composable
private fun PlainFooter(reason: String?) {
    val text = if (!reason.isNullOrBlank()) L.t("未启用端到端加密：${fbLocalizeReason(reason)}", "Not end-to-end encrypted: ${fbLocalizeReason(reason)}")
    else L.t("未启用端到端加密 · 消息由服务器加密存储", "Not end-to-end encrypted · Stored with server-side encryption")
    val shape = RoundedCornerShape(12.dp)
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Row(
            Modifier.clip(shape).background(Color(0x12EEBE5C)).border(1.dp, Color(0x24EEBE5C), shape).padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Rounded.LockOpen, contentDescription = null, tint = FGold, modifier = Modifier.size(9.dp))
            Spacer(Modifier.width(5.dp))
            Text(text, color = FGold, fontSize = 9.sp, lineHeight = 14.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
        }
    }
}

/** 端到端加密会话里本机解不开的消息：不展示密文/乱码，用居中的琥珀提示条说明原因。 */
@Composable
private fun EncryptedUnavailableNote(noKey: Boolean) {
    val shape = RoundedCornerShape(12.dp)
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Row(
            Modifier.clip(shape).background(Color(0x12EEBE5C)).border(1.dp, Color(0x24EEBE5C), shape).padding(horizontal = 11.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Rounded.LockOpen, contentDescription = null, tint = FGold, modifier = Modifier.size(12.dp))
            Spacer(Modifier.width(6.dp))
            Text(
                if (noKey) L.t("端到端加密消息 · 本机缺少会话密钥，无法解密", "Encrypted message · This device doesn't have the chat key")
                else L.t("无法解密这条消息 · 密钥不匹配或内容已损坏", "Couldn't decrypt this message · Key mismatch or corrupted data"),
                color = FGold, fontSize = 10.5.sp, lineHeight = 15.sp, textAlign = TextAlign.Center,
            )
        }
    }
}

/** 刚创建、还没有任何消息的会话：居中系统提示（DESIGN_SPEC §6.5）。 */
@Composable
private fun EmptyHint() {
    val shape = RoundedCornerShape(12.dp)
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier.clip(shape).background(Color(0x0AFFFFFF)).border(1.dp, Color(0x0FFFFFFF), shape).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.ChatBubbleOutline, contentDescription = null, tint = Color(0xFF6E857A), modifier = Modifier.size(12.dp))
            Spacer(Modifier.width(6.dp))
            Text(L.t("反馈已提交，管理员会尽快回复你", "Feedback submitted. Support will reply soon."), color = Color(0xFF6E857A), fontSize = 10.5.sp, lineHeight = 15.sp)
        }
    }
}

/** 管理员正在输入：只在服务端真的下发 typing 事件时出现，不伪造在线/输入状态。 */
@Composable
private fun TypingIndicator() {
    val shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 5.dp)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
        Row(
            Modifier.clip(shape).background(Brush.linearGradient(listOf(FAdminStart, FAdminEnd))).border(1.dp, FAdminLine, shape)
                .padding(horizontal = 13.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CircularProgressIndicator(color = FAccent.copy(alpha = 0.75f), strokeWidth = 1.4.dp, modifier = Modifier.size(11.dp))
            Spacer(Modifier.width(7.dp))
            Text(L.t("管理员正在输入…", "Support is typing…"), color = Color(0xFF9DB4A8), fontSize = 11.sp)
        }
    }
}

@Composable
private fun DayChip(text: String) {
    val shape = RoundedCornerShape(999.dp)
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Box(Modifier.clip(shape).background(Color(0x09FFFFFF)).border(1.dp, Color(0x0DFFFFFF), shape).padding(horizontal = 10.dp, vertical = 4.dp)) {
            Text(text, color = Color(0xFF52685E), fontSize = 9.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
private fun PermissionNote(text: String) {
    val shape = RoundedCornerShape(999.dp)
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Box(Modifier.clip(shape).background(FGoldBg).border(1.dp, FGoldLine, shape).padding(horizontal = 10.dp, vertical = 5.dp)) {
            Text(text, color = FGold, fontSize = 9.5.sp, lineHeight = 15.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
        }
    }
}

private fun permissionNote(thread: FbThread): String? {
    if (thread.encryptionMode == "e2ee") return null
    val img = thread.filePermissionImage
    val file = thread.filePermissionFile
    val video = thread.filePermissionVideo
    val maxMB = thread.fileMaxMB
    // 文案逐条对齐 DESIGN_SPEC v1.1 §14.4 真值表：顺序统一「图片 → 视频 → 文件」（同一时刻只显示这一条权限胶囊）
    if (L.en) {
        return when {
            !img && !video && !file -> "Attachments are off · Text only for now"
            img && video && file -> "Support has enabled images, videos and files"
            img && file && !video -> "Support has enabled images and files (up to $maxMB MB)"
            img && video && !file -> "Support has enabled images and videos"
            img && !video && !file -> "Support has enabled images · File sharing is off"
            !img && video && file -> "Support has enabled videos and files"
            !img && video && !file -> "Support has enabled video"
            else -> "Support has enabled files (up to $maxMB MB) · Images are off"
        }
    }
    return when {
        !img && !video && !file -> "管理员尚未开放附件 · 当前仅支持文字消息"
        img && video && file -> "管理员已允许发送图片、视频和文件"
        img && file && !video -> "管理员已允许发送图片和文件（≤${maxMB}MB）"
        img && video && !file -> "管理员已允许发送图片、视频"
        img && !video && !file -> "管理员已允许发送图片 · 文件发送未开启"
        !img && video && file -> "管理员已允许发送视频、文件"
        !img && video && !file -> "管理员已允许发送视频"
        else -> "管理员已允许发送文件（≤${maxMB}MB） · 图片发送未开启"
    }
}

/**
 * 输入栏右下状态（DESIGN_SPEC v1.1 §14.4 真值表 · 单一事实来源）：
 * E2EE → 端到端加密已启用；普通会话 → 全关/仅图片为「文件权限未开启」，其余按「图片/视频/文件」顺序给出「可发送…」。
 */
private fun composerRightNote(thread: FbThread): String {
    if (thread.encryptionMode == "e2ee") return L.t("端到端加密已启用", "End-to-end encryption on")
    val img = thread.filePermissionImage
    val video = thread.filePermissionVideo
    val file = thread.filePermissionFile
    if (!img && !video && !file) return L.t("文件权限未开启", "File sharing off")
    if (!video && !file) return L.t("文件权限未开启", "File sharing off")
    val zh = buildList {
        if (img) add("图片")
        if (video) add("视频")
        if (file) add("文件")
    }
    val en = buildList {
        if (img) add("images")
        if (video) add(if (file || img) "videos" else "video")
        if (file) add("files")
    }
    return L.t("可发送" + zh.joinToString("/"), "Can send " + en.joinToString("/"))
}

@Composable
private fun DiagnosticCard(thread: FbThread) {
    val detail = buildString {
        append(fbDisplayDevice(thread.deviceModel))
        if (thread.appVersion.isNotBlank()) append(" · Android ${thread.appVersion}")
        if (thread.nodeName.isNotBlank()) append(" · " + L.t("节点：", "Node: ") + thread.nodeName)
        append(" · " + L.t("最近错误：", "Last error: ") + fbShortError(fbLocalizeError(thread.lastError)).ifBlank { L.t("无", "None") })
    }
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(Color(0x175967FF)).border(1.dp, FDiagLine, shape).padding(horizontal = 11.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(27.dp).clip(RoundedCornerShape(8.dp)).background(Color(0x29747FFF)), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.BarChart, contentDescription = null, tint = FDiagIcon, modifier = Modifier.size(15.dp))
        }
        Spacer(Modifier.width(9.dp))
        Column(Modifier.weight(1f)) {
            Text(L.t("已附带诊断信息", "Diagnostics attached"), color = FDiagTitle, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            // 不设 maxLines：超长时整段换行；只有「最近错误」在数据侧截到 60 字符 + 省略号（机型已归一）
            Text(detail, color = FDiagText, fontSize = 10.sp, lineHeight = 15.5.sp)
        }
    }
}

@Composable
private fun MessageRow(message: FbMessage, threadId: Int) {
    val mine = message.sender == "user"
    val clock = formatClock(message.createdAt)
    val undecryptable = message.ciphertext.isNotEmpty() && (message.body == E2EECrypto.NO_KEY_BODY || message.body == E2EECrypto.DECRYPT_FAILED_BODY)
    if (undecryptable) {
        // 解不开的消息绝不把密文/乱码当正文展示，用提示条说明原因（文末脚注同步变为「无法解密部分消息」）。
        EncryptedUnavailableNote(message.body == E2EECrypto.NO_KEY_BODY)
        return
    }
    val hasAttachment = message.attachmentType.isNotBlank() && (
        message.attachmentUrl.isNotBlank() || message.attachmentNonce.isNotBlank() ||
        message.attachmentName.isNotBlank() || message.attachmentEncrypted || message.attachmentSize > 0
    )
    val hasImage = hasAttachment && message.attachmentType == "image"
    val hasVideo = hasAttachment && message.attachmentType == "video"
    val hasOtherAttachment = hasAttachment && !hasImage && !hasVideo

    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // 气泡最大宽度 = 消息区宽度的 82%（对齐 DESIGN_SPEC §6.3.3/§6.3.4）
        val bubbleMax = maxWidth * 0.82f
        if (mine) {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
                val shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomEnd = 5.dp, bottomStart = 16.dp)
                if (message.body.isNotBlank() || hasOtherAttachment) {
                    Column(
                        Modifier.widthIn(max = bubbleMax).clip(shape)
                            .background(Brush.linearGradient(listOf(FUserStart, FUserEnd)))
                            .padding(start = 13.dp, end = 13.dp, top = 11.dp, bottom = 7.dp)
                    ) {
                        if (message.body.isNotBlank()) Text(message.body, color = FUserInk, fontSize = 13.sp, lineHeight = 20.5.sp, fontWeight = FontWeight.Medium)
                        if (hasOtherAttachment) InlineAttachment(message, mine = true, threadId = threadId)
                        if (clock.isNotBlank() || message.adminReadAt != null) {
                            Spacer(Modifier.height(3.dp))
                            Row(Modifier.align(Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                                // 管理员读过之后才显示「已读」；未读时保持设计稿里的只显示时间
                                if (message.adminReadAt != null) {
                                    Text(L.t("已读", "Read"), color = Color(0xA60A4635), fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
                                    Spacer(Modifier.width(6.dp))
                                }
                                if (clock.isNotBlank()) Text(clock, color = Color(0x9E0A4635), fontSize = 8.5.sp)
                            }
                        }
                    }
                }
                if (hasImage) {
                    if (message.body.isNotBlank()) Spacer(Modifier.height(6.dp))
                    Column(horizontalAlignment = Alignment.End) {
                        // 真实图片消息：图片本身就是气泡（圆角 13、最大宽 69%、最高 205dp），不再套一层假截图边框
                        val imageShape = RoundedCornerShape(13.dp)
                        Box(
                            Modifier.widthIn(max = minOf(bubbleMax, 230.dp)).heightIn(max = 205.dp)
                                .shadow(9.dp, imageShape, ambientColor = Color.Black, spotColor = Color.Black)
                                .clip(imageShape).border(1.dp, Color(0x298CE7C4), imageShape)
                        ) {
                    FeedbackImageAttachment(message, threadId, Modifier.widthIn(max = 230.dp).heightIn(max = 205.dp))
                        }
                        if (clock.isNotBlank() && message.body.isBlank()) {
                            Spacer(Modifier.height(3.dp))
                            Text(clock, color = Color(0xFF6F8A7D), fontSize = 8.5.sp, modifier = Modifier.padding(end = 3.dp))
                        }
                    }
            }
        }
        if (hasVideo) {
            if (message.body.isNotBlank()) Spacer(Modifier.height(6.dp))
            Column(horizontalAlignment = Alignment.End) {
                InlineVideoAttachment(message, threadId, mine = true)
                if (clock.isNotBlank() && message.body.isBlank()) {
                    Spacer(Modifier.height(3.dp))
                    Text(clock, color = Color(0xFF6F8A7D), fontSize = 8.5.sp, modifier = Modifier.padding(end = 3.dp))
                }
            }
        }
    } else {
            val shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 5.dp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                Column(
                    Modifier.widthIn(max = bubbleMax).clip(shape)
                        .background(Brush.linearGradient(listOf(FAdminStart, FAdminEnd)))
                        .border(1.dp, FAdminLine, shape)
                        .padding(start = 13.dp, end = 13.dp, top = 11.dp, bottom = 11.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.size(20.dp).clip(RoundedCornerShape(7.dp)).background(Brush.linearGradient(listOf(Color(0xFF7F72F4), Color(0xFFA799FF)))),
                            contentAlignment = Alignment.Center,
                        ) { Text("M", color = Color.White, fontSize = 9.sp, fontWeight = FontWeight.ExtraBold) }
                        Spacer(Modifier.width(6.dp))
                        Text(L.t("MyVPN 管理员", "MyVPN Support"), color = FAdminLabel, fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
                    }
                    if (message.body.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(message.body, color = FAdminText, fontSize = 13.sp, lineHeight = 20.5.sp)
                    }
                    if (hasImage) {
                        Spacer(Modifier.height(if (message.body.isNotBlank()) 8.dp else 6.dp))
                FeedbackImageAttachment(message, threadId, Modifier.widthIn(max = 232.dp).heightIn(max = 200.dp).clip(RoundedCornerShape(12.dp)))
            }
            if (hasVideo) {
                Spacer(Modifier.height(if (message.body.isNotBlank()) 8.dp else 6.dp))
                InlineVideoAttachment(message, threadId, mine = false)
            }
            if (hasOtherAttachment) InlineAttachment(message, mine = false, threadId = threadId)
                    if (clock.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Text(clock, color = Color(0x73D7E6DF), fontSize = 8.5.sp, modifier = Modifier.align(Alignment.End))
                    }
                }
            }
        }
    }
}

@Composable
private fun InlineAttachment(message: FbMessage, mine: Boolean, threadId: Int) {
    if (isEncryptedAttachment(message)) {
        EncryptedInlineAttachment(message, threadId, mine)
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var opening by remember(message.id) { mutableStateOf(false) }
    var openError by remember(message.id) { mutableStateOf<String?>(null) }
    val tint = if (mine) FUserInk else Color(0xFFB9D8FF)
    val errTint = if (mine) FUserInk else Color(0xFFFF9999)
    val label = L.t("附件：", "Attachment: ") + message.attachmentName.ifBlank { L.t("未命名文件", "Unnamed file") }
    Column(Modifier.padding(top = 6.dp)) {
        Row(
            Modifier.clip(RoundedCornerShape(10.dp)).clickable(enabled = !opening) {
                if (!opening) {
                    opening = true; openError = null
                    scope.launch {
                        val result = withContext(Dispatchers.IO) {
                            runCatching {
                                // 明文附件同样先落私有持久缓存（再复制临时副本交给外部查看器），二次打开不再下载
                                val p = loadPlainAttachment(context, threadId, message)
                                openPersistentAttachment(context, p)
                            }
                        }
                        result.onFailure { openError = L.t("无法打开附件，请确认已安装可打开此类型的应用", "Couldn't open the attachment. Make sure an app for this file type is installed.") }
                        opening = false
                    }
                }
            }.padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.AttachFile, contentDescription = null, tint = if (mine) FUserInk else Color(0xFF8FD5FF), modifier = Modifier.size(15.dp))
            Spacer(Modifier.width(5.dp))
            Text(if (opening) L.t("正在加载附件…", "Loading attachment…") else label, color = tint, fontSize = 12.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        openError?.let { Text(it, color = errTint, fontSize = 10.5.sp, lineHeight = 15.sp, modifier = Modifier.padding(top = 2.dp)) }
    }
}

/** 把持久缓存里的明文复制成 cache/feedback/attach_<uuid> 临时副本交给系统查看器；临时副本按原 TTL 清理，持久缓存保留复用。 */
private fun openPersistentAttachment(context: Context, p: FbPlainAttachment) {
    val rawExt = p.name.substringAfterLast('.', "").filter { it.isLetterOrDigit() }.take(8)
    val mimeExt = when (p.mime.lowercase(Locale.ROOT)) {
        "application/pdf" -> "pdf"; "text/plain" -> "txt"; "application/zip" -> "zip"; "image/jpeg" -> "jpg"; "image/png" -> "png"; "video/mp4" -> "mp4"; else -> ""
    }
    val file = FeedbackTempFiles.newTempFile(context, "attach", rawExt.ifBlank { mimeExt })
    try {
        val src = p.file
        if (src != null) src.inputStream().use { input -> file.outputStream().use { out -> input.copyTo(out) } }
        else file.writeBytes(p.bytes)
        FeedbackTempFiles.registerExternal(file)
        val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = android.content.Intent(android.content.Intent.ACTION_VIEW).setDataAndType(uri, p.mime).addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(intent)
        android.util.Log.d("MyVPN", "feedback-attachment opened from cache kind=${p.type} temp=${file.name} fromPersistent=${p.fromPersistentCache}")
    } catch (e: Throwable) {
        FeedbackTempFiles.release(file)
        throw e
    }
}

/** v2 加密图片气泡：拉签名 URL 密文 → 线程密钥 AES-GCM 解密 → MVFB 校验 → 解码原图；失败区分「无法解密附件」与网络重试。 */
@Composable
private fun EncryptedImage(message: FbMessage, threadId: Int, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val cacheKey = "encimg:$threadId:${message.id}"
    var bitmap by remember(message.id) { mutableStateOf(FeedbackImageCache.get(cacheKey)) }
    var decryptFailed by remember(message.id) { mutableStateOf(false) }
    var netFailed by remember(message.id) { mutableStateOf(false) }
    var attempt by remember(message.id) { mutableIntStateOf(0) }
    var showFull by remember(message.id) { mutableStateOf(false) }
    LaunchedEffect(message.id, attempt, message.attachmentUrl) {
        if (bitmap != null) return@LaunchedEffect
        decryptFailed = false; netFailed = false
        val result = withContext(Dispatchers.IO) {
            runCatching {
                val plain = loadDecryptedAttachment(context, threadId, message)
                if (plain.type != "image") throw E2EECrypto.AttachmentDecryptException()
                // 持久缓存命中时 bytes 为空，直接从私有持久明文文件解码（不重复下载/解密）
                val bytes = plain.file?.readBytes() ?: plain.bytes
                decodeFeedbackBitmap(bytes)
            }
        }
        result.onSuccess { FeedbackImageCache.put(cacheKey, it); bitmap = it }
            .onFailure { if (it is E2EECrypto.AttachmentDecryptException) decryptFailed = true else netFailed = true }
    }
    val shape = RoundedCornerShape(12.dp)
    val loaded = bitmap
    val placeholder = modifier.width(190.dp).height(104.dp).clip(shape).background(Color(0xFF0D1412))
    val errColor = Color(0xFFFF9999)
    when {
        loaded != null -> Image(
            bitmap = loaded.asImageBitmap(), contentDescription = L.t("加密的反馈图片附件", "Encrypted feedback image attachment"),
            modifier = modifier.clickable { showFull = true }, contentScale = ContentScale.Fit,
        )
        decryptFailed -> Box(placeholder.border(1.dp, Color(0x1CB0E0D0), shape), contentAlignment = Alignment.Center) {
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(Icons.Rounded.LockOpen, contentDescription = null, tint = errColor, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(6.dp))
                Text(L.t("无法解密附件", "Unable to decrypt attachment"), color = errColor, fontSize = 11.sp, lineHeight = 15.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
        netFailed -> Box(placeholder.border(1.dp, Color(0x1CB0E0D0), shape).clickable { attempt++ }, contentAlignment = Alignment.Center) {
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = errColor, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(6.dp))
                Text(L.t("附件加载失败，点击重试", "Failed to load attachment. Tap to retry."), color = errColor, fontSize = 11.sp, lineHeight = 15.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
        else -> Box(placeholder, contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = FAccent.copy(alpha = 0.65f), strokeWidth = 1.5.dp, modifier = Modifier.size(18.dp))
        }
    }
    if (showFull && loaded != null) {
        FullScreenImageViewer(loaded, L.t("加密的反馈图片附件", "Encrypted feedback image attachment"), onClose = { showFull = false })
    }
}

/**
 * v2 加密文件附件：先查私有持久明文缓存（命中不下载/不解密）；真实文件名来自解密后的 MVFB header 或缓存元数据。
 * 点击时把持久明文复制成 cache/feedback/attach_<uuid> 临时副本交给系统查看器；临时副本按 TTL 清理，持久缓存保留。
 */
@Composable
private fun EncryptedInlineAttachment(message: FbMessage, threadId: Int, mine: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var plain by remember(message.id) { mutableStateOf(FeedbackAttachmentCache.get("fb:$threadId:${message.id}")?.takeIf { it.file?.exists() == true }) }
    var decryptFailed by remember(message.id) { mutableStateOf(false) }
    var netFailed by remember(message.id) { mutableStateOf(false) }
    var attempt by remember(message.id) { mutableIntStateOf(0) }
    var opening by remember(message.id) { mutableStateOf(false) }
    var openError by remember(message.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(message.id, attempt, message.attachmentUrl) {
        if (plain != null) return@LaunchedEffect
        decryptFailed = false; netFailed = false
        val result = withContext(Dispatchers.IO) { runCatching { loadDecryptedAttachment(context, threadId, message) } }
        result.onSuccess { plain = it }
            .onFailure { if (it is E2EECrypto.AttachmentDecryptException) decryptFailed = true else netFailed = true }
    }
    val tint = if (mine) FUserInk else Color(0xFFB9D8FF)
    val iconTint = if (mine) FUserInk else Color(0xFF8FD5FF)
    val errTint = if (mine) FUserInk else Color(0xFFFF9999)
    fun openCached(p: FbPlainAttachment) {
        if (opening) return
        opening = true; openError = null
        scope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { openPersistentAttachment(context, p) } }
            result.onFailure { openError = L.t("无法打开附件，请确认已安装可打开此类型的应用", "Couldn't open the attachment. Make sure an app for this file type is installed.") }
            opening = false
        }
    }
    Column(Modifier.padding(top = 6.dp)) {
        Row(
            Modifier.clip(RoundedCornerShape(10.dp))
                .clickable(enabled = !opening && (plain != null || netFailed)) {
                    val p = plain
                    if (p != null) openCached(p) else if (netFailed) attempt++
                }.padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val p = plain
            when {
                p != null -> {
                    Icon(Icons.Outlined.AttachFile, contentDescription = null, tint = iconTint, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(L.t("附件：", "Attachment: ") + p.name, color = tint, fontSize = 12.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.width(5.dp))
                    Icon(Icons.Rounded.Lock, contentDescription = L.t("已端到端加密", "End-to-end encrypted"), tint = tint.copy(alpha = 0.6f), modifier = Modifier.size(10.dp))
                }
                decryptFailed -> {
                    Icon(Icons.Rounded.LockOpen, contentDescription = null, tint = errTint, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(L.t("无法解密附件", "Unable to decrypt attachment"), color = errTint, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                }
                netFailed -> {
                    Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = errTint, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(L.t("附件加载失败，点击重试", "Failed to load attachment. Tap to retry."), color = errTint, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                }
                else -> {
                    Icon(Icons.Rounded.Lock, contentDescription = null, tint = iconTint, modifier = Modifier.size(13.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(L.t("正在解密附件…", "Decrypting attachment…"), color = tint, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
        openError?.let { Text(it, color = errTint, fontSize = 10.5.sp, lineHeight = 15.sp, modifier = Modifier.padding(top = 2.dp)) }
    }
}

/** 明文图片：私有持久缓存优先（缓存命中跳过下载），未命中才按新鲜签名 URL 下载并落盘；解码仍走内存图片 LRU。 */
@Composable
private fun PlainImage(message: FbMessage, threadId: Int, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val cacheKey = "plainimg:$threadId:${message.id}"
    var bitmap by remember(message.id) { mutableStateOf(FeedbackImageCache.get(cacheKey)) }
    var failed by remember(message.id) { mutableStateOf(false) }
    var attempt by remember(message.id) { mutableIntStateOf(0) }
    var showFull by remember(message.id) { mutableStateOf(false) }
    LaunchedEffect(message.id, attempt, message.attachmentUrl) {
        if (bitmap != null) return@LaunchedEffect
        failed = false
        val result = withContext(Dispatchers.IO) {
            runCatching {
                val plain = loadPlainAttachment(context, threadId, message)
                if (plain.type != "image") error("not an image")
                val bytes = plain.file?.readBytes() ?: plain.bytes
                decodeFeedbackBitmap(bytes)
            }
        }
        result.onSuccess { FeedbackImageCache.put(cacheKey, it); bitmap = it }
            .onFailure { failed = true; android.util.Log.w("MyVPN", "feedback-image load failed thread=$threadId msg=${message.id}: ${it.message}") }
    }
    val shape = RoundedCornerShape(12.dp)
    val loaded = bitmap
    val placeholder = modifier.width(190.dp).height(104.dp).clip(shape).background(Color(0xFF0D1412))
    when {
        loaded != null -> Image(
            bitmap = loaded.asImageBitmap(), contentDescription = L.t("反馈图片附件", "Feedback image attachment"),
            modifier = modifier.clickable { showFull = true }, contentScale = ContentScale.Fit,
        )
        failed -> Box(placeholder.border(1.dp, Color(0x1CB0E0D0), shape).clickable { attempt++ }, contentAlignment = Alignment.Center) {
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = Color(0xFFFF9999), modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(6.dp))
                Text(L.t("图片加载失败，点击重试", "Failed to load image. Tap to retry."), color = Color(0xFFFF9999), fontSize = 11.sp, lineHeight = 15.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
        else -> Box(placeholder, contentAlignment = Alignment.Center) { CircularProgressIndicator(color = FAccent.copy(alpha = 0.65f), strokeWidth = 1.5.dp, modifier = Modifier.size(18.dp)) }
    }
    if (showFull && loaded != null) FullScreenImageViewer(loaded, L.t("反馈图片附件", "Feedback image attachment"), onClose = { showFull = false })
}

/** 图片气泡统一入口：E2EE 走解密持久缓存，明文走下载持久缓存；两者都能在冷启动离线直接读本地文件显示。 */
@Composable
private fun FeedbackImageAttachment(message: FbMessage, threadId: Int, modifier: Modifier = Modifier) {
    if (isEncryptedAttachment(message)) EncryptedImage(message, threadId, modifier) else PlainImage(message, threadId, modifier)
}

private data class VideoPreview(val bitmap: Bitmap, val durationMs: Long)

private fun loadVideoPreview(file: File): VideoPreview {
    val mmr = android.media.MediaMetadataRetriever()
    try {
        mmr.setDataSource(file.absolutePath)
        val duration = mmr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        val frame = mmr.getFrameAtTime(0L, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: error("no video frame")
        return VideoPreview(frame, duration)
    } finally { runCatching { mmr.release() } }
}

private fun formatVideoDuration(ms: Long): String {
    val total = ((ms + 500) / 1000).coerceAtLeast(0)
    val h = total / 3600; val m = (total % 3600) / 60; val s = total % 60
    return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%02d:%02d", m, s)
}

/** 视频首帧缩略图卡片：首帧 + 居中播放按钮 + 右下时长；缩略图生成失败显示占位与重试，点击重试只重取首帧，不重新下载/解密。 */
@Composable
private fun VideoThumbCard(plain: FbPlainAttachment, onPlay: () -> Unit) {
    val file = plain.file ?: return
    var preview by remember(file.absolutePath) { mutableStateOf<VideoPreview?>(null) }
    var failed by remember(file.absolutePath) { mutableStateOf(false) }
    var attempt by remember(file.absolutePath) { mutableIntStateOf(0) }
    LaunchedEffect(file.absolutePath, attempt) {
        preview = null; failed = false
        android.util.Log.d("MyVPN", "video-thumb load file=${file.name} attempt=$attempt")
        val result = withContext(Dispatchers.IO) { runCatching { loadVideoPreview(file) } }
        result.onSuccess { preview = it; android.util.Log.d("MyVPN", "video-thumb loaded file=${file.name} durationMs=${it.durationMs} bitmap=${it.bitmap.width}x${it.bitmap.height}") }
            .onFailure { failed = true; android.util.Log.w("MyVPN", "video-thumb failed file=${file.name}: ${it.message}") }
    }
    val shape = RoundedCornerShape(12.dp)
    Box(Modifier.width(230.dp).height(150.dp).clip(shape).background(Color(0xFF0D1412)).border(1.dp, Color(0x298CE7C4), shape)) {
        val p = preview
        when {
            p != null -> {
                Image(bitmap = p.bitmap.asImageBitmap(), contentDescription = L.t("视频预览", "Video preview"), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize().clickable { onPlay() })
                Box(Modifier.align(Alignment.Center).size(46.dp).clip(RoundedCornerShape(50)).background(Color(0x99000000)).border(1.dp, Color(0x66FFFFFF), RoundedCornerShape(50)).clickable { onPlay() }, contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = L.t("播放视频", "Play video"), tint = Color.White, modifier = Modifier.size(30.dp))
                }
                if (p.durationMs > 0) {
                    Text(formatVideoDuration(p.durationMs), color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp).clip(RoundedCornerShape(6.dp)).background(Color(0x99000000)).padding(horizontal = 6.dp, vertical = 2.dp))
                }
            }
            failed -> Box(Modifier.fillMaxSize().clickable { attempt++ }, contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 12.dp)) {
                    Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = Color(0xFFFF9999), modifier = Modifier.size(18.dp))
                    Spacer(Modifier.height(5.dp))
                    Text(L.t("视频预览加载失败，点击重试", "Couldn't load video preview. Tap to retry."), color = Color(0xFFFF9999), fontSize = 11.5.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
                }
            }
            else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(color = FAccent.copy(alpha = 0.7f), strokeWidth = 1.6.dp, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.height(6.dp))
                    Text(L.t("正在加载视频预览…", "Loading video preview…"), color = Color(0xFF9FB5AC), fontSize = 11.sp)
                }
            }
        }
    }
}

/**
 * 反馈视频内联展示（用户/管理员、明文/E2EE 共用）：
 * - 明文：持久缓存优先，未命中才流式下载到 filesDir/feedback_media；E2EE：持久缓存命中不下载/不解密，未命中才下载密文→解密→写持久缓存；
 * - 成功后显示首帧缩略图 + 播放按钮 + 时长；点击缩略图/播放键打开已有全屏 VideoView（直接播放持久缓存文件，不再写临时视频副本）；
 * - 附件下载/解密失败或缩略图失败均显示占位+点击重试（缩略图失败只重取首帧）。
 */
@Composable
private fun InlineVideoAttachment(message: FbMessage, threadId: Int, mine: Boolean) {
    val context = LocalContext.current
    val encrypted = isEncryptedAttachment(message)
    var plain by remember(message.id) { mutableStateOf(FeedbackAttachmentCache.get("fb:$threadId:${message.id}")?.takeIf { it.file?.exists() == true }) }
    var decryptFailed by remember(message.id) { mutableStateOf(false) }
    var loadFailed by remember(message.id) { mutableStateOf(false) }
    var attempt by remember(message.id) { mutableIntStateOf(0) }
    var showVideo by remember(message.id) { mutableStateOf(false) }
    LaunchedEffect(message.id, attempt, message.attachmentUrl) {
        if (plain != null) return@LaunchedEffect
        decryptFailed = false; loadFailed = false
        val result = withContext(Dispatchers.IO) {
            runCatching { if (encrypted) loadDecryptedAttachment(context, threadId, message) else loadPlainAttachment(context, threadId, message) }
        }
        result.onSuccess { p -> if (p.type != "video" || p.file == null) loadFailed = true else plain = p }
            .onFailure {
                if (it is E2EECrypto.AttachmentDecryptException) decryptFailed = true else loadFailed = true
                android.util.Log.w("MyVPN", "video attach load failed thread=$threadId msg=${message.id}: ${it.message}")
            }
    }
    val p = plain
    val shape = RoundedCornerShape(12.dp)
    val card = Modifier.width(230.dp).height(150.dp).clip(shape).background(Color(0xFF0D1412)).border(1.dp, Color(0x298CE7C4), shape)
    when {
        p?.file != null -> VideoThumbCard(p, onPlay = { showVideo = true })
        decryptFailed -> Box(card.clickable { attempt++ }, contentAlignment = Alignment.Center) {
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(Icons.Rounded.LockOpen, contentDescription = null, tint = Color(0xFFFF9999), modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text(L.t("无法解密视频", "Unable to decrypt video"), color = Color(0xFFFF9999), fontSize = 11.5.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
        loadFailed -> Box(card.clickable { attempt++ }, contentAlignment = Alignment.Center) {
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = Color(0xFFFF9999), modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text(L.t("视频加载失败，点击重试", "Couldn't load this video. Tap to retry."), color = Color(0xFFFF9999), fontSize = 11.5.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
        else -> Box(card, contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = FAccent.copy(alpha = 0.7f), strokeWidth = 1.6.dp, modifier = Modifier.size(20.dp))
                Spacer(Modifier.height(6.dp))
                Text(if (encrypted) L.t("正在解密视频…", "Decrypting video…") else L.t("正在加载视频…", "Loading video…"), color = Color(0xFF9FB5AC), fontSize = 11.sp)
            }
        }
    }
    if (showVideo && p?.file != null) FullScreenVideoPlayer(FbVideoSource.File(p.file, p.mime, "${threadId}_${message.id}"), onClose = { showVideo = false })
}
/** 视频来源：明文/解密视频均优先播放 App 私有持久缓存文件（不再每次写临时预览副本）；Url/Bytes 仅保留兼容旧路径。 */
private sealed class FbVideoSource {
    data class Url(val url: String) : FbVideoSource()
    data class Bytes(val bytes: ByteArray, val name: String, val mime: String, val key: String) : FbVideoSource()
    data class File(val file: java.io.File, val mime: String, val key: String) : FbVideoSource()
}

/** 图片全屏预览：黑底沉浸式 Dialog；双指缩放（1–5x）、拖动平移、双击快速放大/还原、右上角关闭。 */
@Composable
private fun FullScreenImageViewer(bitmap: Bitmap, description: String, onClose: () -> Unit) {
    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(dismissOnBackPress = true, dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }
        val transformState = rememberTransformableState { zoomChange, panChange, _ ->
            val next = (scale * zoomChange).coerceIn(1f, 5f)
            scale = next
            offset = if (next <= 1f) Offset.Zero else Offset(
                (offset.x + panChange.x).coerceIn(-1200f, 1200f),
                (offset.y + panChange.y).coerceIn(-1600f, 1600f),
            )
        }
        Box(
            Modifier.fillMaxSize().background(Color.Black)
                .transformable(transformState)
                .pointerInput(Unit) {
                    detectTapGestures(onDoubleTap = {
                        if (scale > 1f) { scale = 1f; offset = Offset.Zero } else { scale = 2.5f }
                    })
                },
        ) {
            Image(
                bitmap = bitmap.asImageBitmap(), contentDescription = description, contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    scaleX = scale; scaleY = scale; translationX = offset.x; translationY = offset.y
                },
            )
            FbRoundIconButton(
                Icons.Rounded.Close, L.t("关闭", "Close"), 36.dp, Color.White, onClose,
                Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 6.dp, end = 10.dp),
            )
            Text(
                L.t("双指缩放 · 双击放大 · 点 × 关闭", "Pinch to zoom · Double-tap to enlarge"),
                color = Color(0x99FFFFFF), fontSize = 11.sp, modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 20.dp),
            )
        }
    }
}

/** 视频全屏播放：黑底 Dialog + 系统 VideoView/MediaController（播放/暂停/进度拖拽）。明文/E2EE 视频均直接播放 FeedbackMediaStore 私有持久缓存文件，不再每次写临时副本；旧 Bytes 路径保留兼容。 */
@Composable
private fun FullScreenVideoPlayer(source: FbVideoSource, onClose: () -> Unit) {
    val context = LocalContext.current
    var tempFile by remember(source) { mutableStateOf<File?>(null) }
    var prepareError by remember(source) { mutableStateOf<String?>(null) }
    var preparing by remember(source) { mutableStateOf(source is FbVideoSource.Bytes) }
    LaunchedEffect(source) {
        if (source is FbVideoSource.Bytes) {
            // 随机临时名 preview_<uuid>.<ext>；先登记到活动视频集合，写入中被取消/失败也由 DisposableEffect/TTL/下次启动清理
            val ext = when (source.mime.lowercase(Locale.ROOT)) { "video/mp4" -> "mp4"; "video/webm" -> "webm"; else -> "mov" }
            val f = FeedbackTempFiles.newTempFile(context, "preview", ext)
            tempFile = f
            FeedbackTempFiles.registerVideo(f)
            val res = withContext(Dispatchers.IO) { runCatching { f.writeBytes(source.bytes) } }
            res.onSuccess { preparing = false }.onFailure {
                FeedbackTempFiles.release(f); tempFile = null
                prepareError = L.t("视频加载失败，请重试", "Couldn't load this video. Please try again."); preparing = false
            }
        }
    }
    DisposableEffect(source) {
        onDispose { FeedbackTempFiles.release(tempFile) }
    }
    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(dismissOnBackPress = true, dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            val uri: Uri? = when (source) {
        is FbVideoSource.Url -> Uri.parse(source.url)
        is FbVideoSource.Bytes -> tempFile?.let { Uri.fromFile(it) }
        is FbVideoSource.File -> Uri.fromFile(source.file)
        }
            val errorText = prepareError
            when {
                uri != null -> key(uri) {
                    AndroidView(
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                setVideoURI(uri)
                                val controller = MediaController(ctx).also { it.setAnchorView(this) }
                                setMediaController(controller)
                                setOnPreparedListener { mp -> mp.isLooping = false; start(); controller.show(0) }
                                setOnErrorListener { _, _, _ ->
                                    prepareError = L.t("视频播放失败，可能格式不受支持", "Couldn't play this video. The format may not be supported."); true
                                }
                                setOnCompletionListener { controller.show(0) }
                                requestFocus()
                            }
                        },
                        modifier = Modifier.fillMaxSize(),
                        onRelease = { it.stopPlayback() },
                    )
                    if (errorText != null) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text(errorText, color = Color(0xFFFFB3B3), fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 28.dp))
                    }
                }
                errorText != null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text(errorText, color = Color(0xFFFFB3B3), fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = 28.dp))
                }
                preparing -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = FAccent, strokeWidth = 1.8.dp, modifier = Modifier.size(24.dp))
                }
            }
            FbRoundIconButton(
                Icons.Rounded.Close, L.t("关闭播放器", "Close player"), 36.dp, Color.White, onClose,
                Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 6.dp, end = 10.dp),
            )
        }
    }
}

@Composable
private fun FeedbackImage(url: String, modifier: Modifier = Modifier) {
    var attempt by remember(url) { mutableStateOf(0) }
    var bitmap by remember(url) { mutableStateOf<Bitmap?>(null) }
    var failed by remember(url) { mutableStateOf(false) }
    var showFull by remember(url) { mutableStateOf(false) }
    LaunchedEffect(url, attempt) {
        val cached = FeedbackImageCache.get(url)
        if (cached != null) { bitmap = cached; failed = false; return@LaunchedEffect }
        failed = false
        val result = withContext(Dispatchers.IO) { runCatching { loadFeedbackBitmap(url) } }
        result.onSuccess { FeedbackImageCache.put(url, it); bitmap = it; failed = false }.onFailure { failed = true }
    }
    val loaded = bitmap
    val shape = RoundedCornerShape(12.dp)
    val placeholder = modifier.width(190.dp).height(104.dp).clip(shape).background(Color(0xFF0D1412))
    when {
        loaded != null -> Image(
            bitmap = loaded.asImageBitmap(), contentDescription = L.t("反馈图片附件", "Feedback image attachment"),
            modifier = modifier.clickable { showFull = true }, contentScale = ContentScale.Fit,
        )
        // 失败卡（C-11e）：圆角 12、底 #0D1412、描边 line、警告图标 14 + 文案 11 #FF9999；整卡可点重试，不出现破图图标/文件名
        failed -> Box(placeholder.border(1.dp, Color(0x1CB0E0D0), shape).clickable { attempt++ }, contentAlignment = Alignment.Center) {
            Row(Modifier.padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = Color(0xFFFF9999), modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(6.dp))
                Text(L.t("图片加载失败，点击重试", "Failed to load image. Tap to retry."), color = Color(0xFFFF9999), fontSize = 11.sp, lineHeight = 15.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
            }
        }
        else -> Box(placeholder, contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = FAccent.copy(alpha = 0.65f), strokeWidth = 1.5.dp, modifier = Modifier.size(18.dp))
        }
    }
    if (showFull && loaded != null) {
        FullScreenImageViewer(loaded, L.t("反馈图片附件", "Feedback image attachment"), onClose = { showFull = false })
    }
}

@Composable
private fun FeedbackErrorBar(message: String, onDismiss: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp).heightIn(min = 44.dp).clip(shape)
            .background(Color(0x17FF8B8B)).border(1.dp, Color(0x38FF8B8B), shape)
            .padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = Color(0xFFFE9A9A), modifier = Modifier.size(15.dp))
        Spacer(Modifier.width(7.dp))
        Text(message, color = Color(0xFFFFB3B3), fontSize = 12.sp, lineHeight = 17.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(onClick = onDismiss), contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.Close, contentDescription = L.t("关闭提示", "Dismiss"), tint = Color(0xFFFFB3B3), modifier = Modifier.size(13.dp))
        }
    }
}

@Composable
private fun FeedbackComposer(
    thread: FbThread,
    reply: String,
    onReplyChange: (String) -> Unit,
    onSend: () -> Unit,
    sending: Boolean,
    canSend: Boolean,
    socketState: FbSocketState,
    onReconnect: () -> Unit,
    attachmentName: String?,
    attachmentSize: Int,
    onClearAttachment: () -> Unit,
    onPickImage: () -> Unit,
    onPickFile: () -> Unit,
    onPickVideo: () -> Unit,
    onHint: (String) -> Unit,
) {
    val focusManager = LocalFocusManager.current
    val e2ee = thread.encryptionMode == "e2ee"
    val closed = thread.isClosed
    val online = socketState == FbSocketState.Connected
    // 实时被关闭时立即收起键盘并清掉焦点，避免输入法继续向已禁用输入框投递文字
    LaunchedEffect(closed) { if (closed) focusManager.clearFocus() }
    // v2：E2EE 会话同样按权限位放开附件入口（选中后先本地加密再直传 OSS；权限位未开仍禁用并给出提示）
    // closed：三类附件工具一律禁用（active=false），不允许再选图/选文件/选视频，也不会触发 presign
    val canImage = thread.filePermissionImage && !closed
    val canFile = thread.filePermissionFile && !closed
    val canVideo = thread.filePermissionVideo && !closed
    var focused by remember { mutableStateOf(false) }
    val offlineText = L.t("连接已断开，正在重连…", "Disconnected · Reconnecting…")

    fun unavailable(kind: String): String {
        return when (kind) {
            "image" -> L.t("管理员尚未开放图片发送权限", "Support hasn't enabled image sharing yet")
            "file" -> L.t("管理员尚未开放文件发送权限", "Support hasn't enabled file sharing yet")
            else -> L.t("管理员尚未开放视频发送权限", "Support hasn't enabled video sharing yet")
        }
    }
    fun toolClick(allowed: Boolean, kind: String, pick: () -> Unit) {
        if (sending) return
        // 已结束：附件工具禁用为 no-op（不弹选择器、不提示权限、不触发任何上传）；提示条已在输入栏上方常显
        if (closed) return
        when {
            !allowed -> onHint(unavailable(kind))
            !online -> onHint(offlineText)
            else -> pick()
        }
    }

    Column(
        Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0x00050807), FBg, FBg)))
            .padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 6.dp)
    ) {
        if (attachmentName != null && !closed) {
            val chip = RoundedCornerShape(12.dp)
            Row(
                Modifier.fillMaxWidth().padding(bottom = 7.dp).clip(chip).background(Color(0xFF0F1B17)).border(1.dp, Color(0x243BE3A4), chip)
                    .padding(start = 10.dp, end = 2.dp, top = 0.dp, bottom = 0.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.AttachFile, contentDescription = null, tint = FAccent, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(6.dp))
                Text(attachmentName, color = Color(0xFFCDE9DC), fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (sending) {
                    Spacer(Modifier.width(8.dp))
                    Text(L.t("上传中…", "Uploading…"), color = FAccent, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold)
                } else if (attachmentSize > 0) {
                    Spacer(Modifier.width(8.dp))
                    Text(formatAttachmentSize(attachmentSize), color = FMuted, fontSize = 10.sp)
                }
                // 视觉图标 15dp；可点击热区 48dp（不放大图形）
                Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = !sending, onClick = onClearAttachment), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Close, contentDescription = L.t("移除附件", "Remove attachment"), tint = Color(0xFFB7CBC1), modifier = Modifier.size(15.dp))
                }
            }
        }
        val inputShape = RoundedCornerShape(19.dp)
        Row(
            Modifier.fillMaxWidth()
                // 聚焦态：accent 描边 + 外侧一圈很淡的 accent 光晕（DESIGN_SPEC §6.4）
                .then(
                    if (focused) Modifier.drawBehind {
                        val halo = 2.dp.toPx()
                        drawRoundRect(
                            color = Color(0x1A3BE3A4), topLeft = Offset(-halo, -halo),
                            size = Size(size.width + halo * 2, size.height + halo * 2),
                            cornerRadius = CornerRadius(19.dp.toPx() + halo, 19.dp.toPx() + halo),
                        )
                    } else Modifier
                )
                .clip(inputShape).background(FInputBg).border(1.dp, if (focused) Color(0x663BE3A4) else FInputLine, inputShape)
                .padding(start = 12.dp, end = 0.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(0.dp),
        ) {
            BasicTextField(
                value = reply,
                onValueChange = { value -> onReplyChange(value.take(2000)) },
                modifier = Modifier.weight(1f).onFocusChanged { focused = it.isFocused }.alpha(if (closed) 0.55f else if (sending) 0.7f else 1f),
                enabled = !sending && !closed,
                textStyle = TextStyle(color = Color(0xFFEEF7F3), fontSize = 13.sp, lineHeight = 20.sp),
                maxLines = 4,
                cursorBrush = SolidColor(FAccent),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { if (canSend) { focusManager.clearFocus(); onSend() } }),
                decorationBox = { innerTextField ->
                    Box(Modifier.fillMaxWidth().padding(vertical = 5.dp), contentAlignment = Alignment.CenterStart) {
                        if (reply.isEmpty()) Text(
                            if (closed) L.t("会话已结束", "Conversation ended") else L.t("输入消息…", "Type a message…"),
                            color = Color(0xFF61786D), fontSize = 13.sp,
                        )
                        innerTextField()
                    }
                },
            )
            // 工具顺序（DESIGN_SPEC v1.1 §14.4）：图片 → 视频（仅授权且非 E2EE 时出现）→ 文件
            ToolButton(Icons.Outlined.Image, L.t("发送图片", "Send image"), active = canImage, onClick = {
                toolClick(canImage, "image") { onPickImage() }
            })
            if (thread.filePermissionVideo) {
                ToolButton(Icons.Outlined.Videocam, L.t("发送视频", "Send video"), active = canVideo, onClick = {
                    toolClick(canVideo, "video") { onPickVideo() }
                })
            }
            ToolButton(Icons.Outlined.AttachFile, L.t("发送文件", "Send file"), active = canFile, onClick = {
                toolClick(canFile, "file") { onPickFile() }
            })
            val sendShape = RoundedCornerShape(12.dp)
            // 发送按钮：视觉 33dp、热区 48dp；发送中输入框图标换 16dp spinner，按钮尺寸不变
            Box(
                Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).clickable(enabled = canSend) { focusManager.clearFocus(); onSend() }
                    .semantics { contentDescription = if (sending) L.t("发送中", "Sending") else L.t("发送消息", "Send message") },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.size(33.dp).clip(sendShape)
                        .background(if (canSend) Brush.linearGradient(listOf(Color(0xFF65EFBC), Color(0xFF29C98F))) else SolidColor(Color(0xFF1B4A3A))),
                    contentAlignment = Alignment.Center,
                ) {
                    if (sending) {
                        CircularProgressIndicator(color = FUserInk.copy(alpha = 0.8f), strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                    } else {
                        Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = null, tint = if (canSend) FUserInk else Color(0xFF3E7A65), modifier = Modifier.size(14.dp))
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            val (statusText, statusColor) = when (socketState) {
                FbSocketState.Connected -> L.t("WebSocket 已连接", "WebSocket connected") to FFooter
                FbSocketState.Connecting -> L.t("正在连接…", "Connecting…") to FMuted
                FbSocketState.Disconnected -> L.t("连接已断开，正在重连…", "Disconnected · Reconnecting…") to Color(0xFFE0B36A)
                FbSocketState.Idle -> L.t("正在连接…", "Connecting…") to FMuted
            }
            Text(
                statusText, color = statusColor, fontSize = 9.sp,
                modifier = if (socketState == FbSocketState.Disconnected) Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = onReconnect).padding(horizontal = 2.dp, vertical = 2.dp) else Modifier,
            )
            Spacer(Modifier.weight(1f))
            if (e2ee) {
                Icon(Icons.Rounded.Lock, contentDescription = null, tint = Color(0xFF6B9385), modifier = Modifier.size(9.dp))
                Spacer(Modifier.width(4.dp))
                Text(if (closed) L.t("会话已结束", "Conversation ended") else composerRightNote(thread), color = Color(0xFF6B9385), fontSize = 9.sp)
            } else {
                Text(if (closed) L.t("会话已结束", "Conversation ended") else composerRightNote(thread), color = FFooter, fontSize = 9.sp)
            }
        }
    }
}

@Composable
private fun ToolButton(icon: ImageVector, description: String, active: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(11.dp)
    // 外圈 48dp 透明热区（Android 最小触控目标），内圈才是 31dp 视觉方块，图标 15dp 线性
    Box(
        Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(31.dp).clip(shape).background(if (active) Color(0x173BE3A4) else Color(0x09FFFFFF))
                .border(1.dp, if (active) Color(0x1F3BE3A4) else Color.Transparent, shape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = description, tint = if (active) Color(0xFF65D9B0) else Color(0xFF465A51), modifier = Modifier.size(15.dp))
        }
    }
}

/**
 * 明文（服务器加密）提交前的二次确认：端到端加密不可用或图片附件不支持 E2EE 时，绝不静默降级。
 * 文案对齐 iOS：标题「本次不使用端到端加密」，正文「{原因}。继续提交后，消息会以服务器加密存储，管理员可读。」，
 * 按钮「取消 / 继续提交」。默认安全选项「取消」用 accent 描边强调，「继续提交」用琥珀警示色。
 */
/** 用户端结束会话确认框：确认后调用用户 close 接口并立即切只读；结束中按钮显示进度并禁用关闭/重复点击。 */
@Composable
private fun EndConversationDialog(ending: Boolean, onCancel: () -> Unit, onConfirm: () -> Unit) {
    Dialog(
        onDismissRequest = { if (!ending) onCancel() },
        properties = DialogProperties(dismissOnBackPress = !ending, dismissOnClickOutside = false, usePlatformDefaultWidth = false),
    ) {
        val shape = RoundedCornerShape(20.dp)
        val buttonShape = RoundedCornerShape(13.dp)
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 28.dp).clip(shape)
                .background(Brush.linearGradient(listOf(Color(0xFF15211D), Color(0xFF0A110F))))
                .border(1.dp, Color(0x3DFF8B8B), shape)
                .padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 16.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(34.dp).clip(CircleShape).background(Color(0x26FF8B8B)).border(1.dp, Color(0x47FF8B8B), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = null, tint = Color(0xFFFF9A9A), modifier = Modifier.size(17.dp))
                }
                Spacer(Modifier.width(12.dp))
                Text(
                    L.t("结束本次会话？", "End this conversation?"),
                    color = Color(0xFFEEF7F3), fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(12.dp))
            Text(
                L.t(
                    "结束后将无法继续发送消息，如有新问题请新建反馈。",
                    "Once ended, you won't be able to send more messages. Start a new feedback if you have another question.",
                ),
                color = Color(0xFFB9CEC4), fontSize = 13.sp, lineHeight = 20.5.sp,
            )
            Spacer(Modifier.height(18.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    Modifier.weight(1f).height(48.dp).clip(buttonShape).background(Color(0x1A3BE3A4)).border(1.dp, Color(0x4D3BE3A4), buttonShape)
                        .clickable(enabled = !ending, onClick = onCancel),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(L.t("取消", "Cancel"), color = Color(0xFFA9F5D8), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }
                Box(
                    Modifier.weight(1f).height(48.dp).clip(buttonShape).background(Color(0x2EFF8B8B)).border(1.dp, Color(0x66FF8B8B), buttonShape)
                        .clickable(enabled = !ending, onClick = onConfirm),
                    contentAlignment = Alignment.Center,
                ) {
                    if (ending) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(color = Color(0xFFFFB3B3), strokeWidth = 1.8.dp, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(6.dp))
                            Text(L.t("结束中…", "Ending…"), color = Color(0xFFFFB3B3), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    } else {
                        Text(L.t("结束会话", "End conversation"), color = Color(0xFFFFB3B3), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun PlaintextConfirmDialog(reason: String, onCancel: () -> Unit, onContinue: () -> Unit) {
    Dialog(
        onDismissRequest = onCancel,
        properties = DialogProperties(dismissOnBackPress = true, dismissOnClickOutside = false, usePlatformDefaultWidth = false),
    ) {
        val shape = RoundedCornerShape(20.dp)
        val buttonShape = RoundedCornerShape(13.dp)
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 28.dp).clip(shape)
                .background(Brush.linearGradient(listOf(Color(0xFF15211D), Color(0xFF0A110F))))
                .border(1.dp, Color(0x3DEEBE5C), shape)
                .padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 16.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(34.dp).clip(CircleShape).background(Color(0x26EEBE5C)).border(1.dp, Color(0x47EEBE5C), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Rounded.LockOpen, contentDescription = null, tint = FEncryptionWarn, modifier = Modifier.size(17.dp))
                }
                Spacer(Modifier.width(12.dp))
                Text(
                    L.t("本次不使用端到端加密", "Continue without end-to-end encryption"),
                    color = Color(0xFFEEF7F3), fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(12.dp))
            Text(
                L.t(
                    "$reason。继续提交后，消息会以服务器加密存储，管理员可读。",
                    "$reason. If you continue, this feedback is stored with server-side encryption that support can read.",
                ),
                color = Color(0xFFB9CEC4), fontSize = 13.sp, lineHeight = 20.5.sp,
            )
            Spacer(Modifier.height(18.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    Modifier.weight(1f).height(48.dp).clip(buttonShape).background(Color(0x1A3BE3A4)).border(1.dp, Color(0x4D3BE3A4), buttonShape)
                        .clickable(onClick = onCancel),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(L.t("取消", "Cancel"), color = Color(0xFFA9F5D8), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }
                Box(
                    Modifier.weight(1f).height(48.dp).clip(buttonShape).background(Color(0x26EEBE5C)).border(1.dp, Color(0x47EEBE5C), buttonShape)
                        .clickable(onClick = onContinue),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(L.t("继续提交", "Continue anyway"), color = Color(0xFFF0CE86), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

// ───────────────────────── 新建反馈表单 ─────────────────────────

@Composable
private fun NewFeedbackForm(
    types: List<FbType>,
    sending: Boolean,
    image: Pair<ByteArray, String>?,
    onImageChange: (Pair<ByteArray, String>?) -> Unit,
    encryption: FbEncryptionInfo,
    modifier: Modifier = Modifier,
    onSubmit: (Int, String, String, Pair<ByteArray, String>?) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var category by remember { mutableStateOf(0) }
    var description by remember { mutableStateOf("") }
    var contact by remember { mutableStateOf("") }
    var formError by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf(false) }
    LaunchedEffect(types) { if (types.none { it.id == category }) category = types.firstOrNull()?.id ?: 0 }

    // 系统照片选择器单选（PickVisualMedia.ImageOnly），只读取用户选中的这一张
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) {
            picking = true; formError = null
            scope.launch {
                val result = withContext(Dispatchers.IO) { runCatching { prepareFeedbackImage(context, uri) } }
                picking = false
                result.onSuccess { onImageChange(it) }.onFailure { formError = fbHumanError(it) }
            }
        }
    }

    val canSubmit = !sending && !picking && category > 0 && description.isNotBlank()
    val heroTitle = buildAnnotatedString {
        if (L.en) {
            withStyle(SpanStyle(color = Color(0xFFEEF7F3))) { append("What can we ") }
            withStyle(SpanStyle(color = FAccent)) { append("help") }
            withStyle(SpanStyle(color = Color(0xFFEEF7F3))) { append(" with?") }
        } else {
            withStyle(SpanStyle(color = Color(0xFFEEF7F3))) { append("遇到什么") }
            withStyle(SpanStyle(color = FAccent)) { append("问题") }
            withStyle(SpanStyle(color = Color(0xFFEEF7F3))) { append("了吗？") }
        }
    }
    Column(modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 22.dp, top = 10.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.padding(start = 2.dp, end = 2.dp, bottom = 5.dp)) {
                Text(heroTitle, color = Color(0xFFEEF7F3), fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp)
                Spacer(Modifier.height(6.dp))
                Text(
                    L.t("选一个问题类型，简单描述一下。我们会带上必要的连接诊断信息，帮你尽快排查。", "Pick a topic and tell us what happened. We'll attach the connection diagnostics needed to help troubleshoot."),
                    color = FMuted, fontSize = 12.sp, lineHeight = 19.5.sp,
                )
            }

            FbGlassCard {
                FbSectionTitle(L.t("问题类型", "Topic"), L.t("必选", "Required"))
                Spacer(Modifier.height(10.dp))
                if (types.isEmpty()) {
                    Text(L.t("暂时没有可用的问题类型，请稍后重试", "No topics available right now. Please try again later."), color = FMuted, fontSize = 11.5.sp)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        types.chunked(3).forEach { rowTypes ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                rowTypes.forEach { type -> FormTypeChip(type.name, category == type.id, Modifier.weight(1f), enabled = !sending) { category = type.id } }
                                repeat(3 - rowTypes.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            }

            val descShape = RoundedCornerShape(14.dp)
            Column(
                Modifier.fillMaxWidth().clip(descShape).background(Color(0x85040A08)).border(1.dp, Color(0x18B0E0D0), descShape)
                    .padding(start = 14.dp, end = 14.dp, top = 13.dp, bottom = 10.dp)
            ) {
                BasicTextField(
                    value = description,
                    onValueChange = { description = it.take(500) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 51.dp).alpha(if (sending) 0.6f else 1f),
                    enabled = !sending,
                    textStyle = TextStyle(color = Color(0xFFEEF7F3), fontSize = 13.sp, lineHeight = 21.5.sp),
                    cursorBrush = SolidColor(FAccent),
                    maxLines = 7,
                    decorationBox = { innerTextField ->
                        Box(Modifier.fillMaxWidth()) {
                            if (description.isEmpty()) {
                                Text(
                                    L.t("请描述一下具体现象，例如：什么时候开始、操作了什么、有没有错误提示……", "Describe what happened — when it started, what you did, and any error shown…"),
                                    color = Color(0xFF7E9389), fontSize = 12.5.sp, lineHeight = 20.5.sp,
                                )
                            }
                            innerTextField()
                        }
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Default),
                )
                Spacer(Modifier.height(5.dp))
                Row(Modifier.fillMaxWidth()) {
                    // 达到 500 字：只把左侧计数变危险色提醒，右侧「最多 500 字」保持 --dim（F-06）
                    Text(L.t("已输入 ${description.length} 字", "${description.length} / 500 characters"), color = if (description.length >= 500) FDanger else Color(0xFF5E746A), fontSize = 10.sp)
                    Spacer(Modifier.weight(1f))
                    Text(L.t("最多 500 字", "Up to 500 characters"), color = Color(0xFF5E746A), fontSize = 10.sp)
                }
            }

            val fieldShape = RoundedCornerShape(12.dp)
            Row(
                Modifier.fillMaxWidth().height(40.dp).clip(fieldShape).background(Color(0x7A040A08)).border(1.dp, Color(0x16B0E0D0), fieldShape)
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Rounded.MailOutline, contentDescription = null, tint = Color(0xFF739087), modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(9.dp))
                BasicTextField(
                    value = contact,
                    onValueChange = { contact = it.take(120) },
                    modifier = Modifier.weight(1f).alpha(if (sending) 0.6f else 1f),
                    enabled = !sending,
                    singleLine = true,
                    textStyle = TextStyle(color = Color(0xFFEEF7F3), fontSize = 13.sp),
                    cursorBrush = SolidColor(FAccent),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Done),
                    decorationBox = { innerTextField ->
                        Box {
                            if (contact.isEmpty()) Text(L.t("联系方式", "Contact"), color = Color(0xFF748E82), fontSize = 12.5.sp)
                            innerTextField()
                        }
                    },
                )
                Spacer(Modifier.width(8.dp))
                Text(L.t("选填 · 邮箱 / 微信", "Optional · email / WeChat"), color = Color(0xFF52685E), fontSize = 10.sp, maxLines = 1)
            }

            FormAttachmentCard(
                image = image,
                picking = picking,
                enabled = !sending,
                onPick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                onRemove = { onImageChange(null); formError = null },
                error = formError,
            )

            DiagnosticHintCard(encryption = encryption)

            Row(Modifier.fillMaxWidth().padding(start = 3.dp, end = 3.dp, top = 1.dp), verticalAlignment = Alignment.Top) {
                Icon(Icons.Rounded.Lock, contentDescription = null, tint = Color(0xFF6AA991), modifier = Modifier.padding(top = 1.dp).size(12.dp))
                Spacer(Modifier.width(7.dp))
                Text(
                    L.t("不会上传浏览记录、定位或其他相册图片。图片仅用于本次问题排查。", "We never upload your browsing history, location or other photos. The image is used only to troubleshoot this issue."),
                    color = Color(0xFF61776D), fontSize = 10.sp, lineHeight = 15.5.sp,
                )
            }
        }

        // 底部固定提交区（表单内容可滚动，按钮始终可见）
        Column(
            Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0x00050807), FBg, FBg)))
                .padding(start = 22.dp, end = 22.dp, top = 12.dp, bottom = 20.dp)
        ) {
            val submitShape = RoundedCornerShape(16.dp)
            Box(
                Modifier.fillMaxWidth().height(52.dp)
                    // 提交中（F-12）：按钮保持全亮渐变与投影，只把图标位换成 spinner，避免被误认为禁用
                    .shadow(if (sending || canSubmit) 12.dp else 0.dp, submitShape, ambientColor = Color(0x4D2ED89E), spotColor = Color(0x4D2ED89E))
                    .clip(submitShape).alpha(if (sending || canSubmit) 1f else 0.45f)
                    .background(Brush.linearGradient(listOf(Color(0xFF65EFBC), Color(0xFF32D99C), Color(0xFF24C38D))))
                    .clickable(enabled = canSubmit) { onSubmit(category, description.trim(), contact.trim(), image) },
                contentAlignment = Alignment.Center,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (sending) {
                        CircularProgressIndicator(color = FUserInk, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(8.dp))
                    } else {
                        Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = null, tint = FUserInk, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(
                        // 有图片时先直传 OSS（上传中…），无图片或上传完成后走提交中…
                        if (sending) {
                            if (image != null) L.t("上传中…", "Uploading…") else L.t("提交中…", "Submitting…")
                        } else L.t("提交反馈", "Submit feedback"),
                        color = FUserInk, fontSize = if (sending) 15.sp else 14.5.sp, fontWeight = if (sending) FontWeight.Bold else FontWeight.ExtraBold, letterSpacing = 0.2.sp,
                    )
                }
            }
            Spacer(Modifier.height(9.dp))
            Text(
                L.t("提交后我们会尽快查看 · MyVPN 支持", "We'll review it as soon as possible · MyVPN Support"),
                color = Color(0xFF4E645A), fontSize = 9.5.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun FormTypeChip(name: String, selected: Boolean, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    val shape = RoundedCornerShape(11.dp)
    val tint = if (selected) Color(0xFF052118) else Color(0xFFA9BCB3)
    val label = fbTypeLabel(name)
    // 英文标签更长：长标签收半号，保证三列等宽胶囊单行不截断
    val fontSize = if (L.en && label.length > 12) 10.sp else 11.5.sp
    Box(
        modifier.height(36.dp).alpha(if (enabled) 1f else 0.45f)
            // 选中态：薄荷绿渐变 + 统一 11dp 圆角 + 绿色投影（DESIGN_SPEC §5.2）
            .shadow(if (selected) 9.dp else 0.dp, shape, clip = false, ambientColor = Color(0x663BE3A4), spotColor = Color(0x663BE3A4))
            .clip(shape).background(if (selected) Brush.linearGradient(listOf(Color(0xFF52E9B0), Color(0xFF2FD695))) else SolidColor(Color(0x08FFFFFF)))
            .border(1.dp, if (selected) Color.Transparent else Color(0x1AB0E0D0), shape).clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            Icon(fbTypeIcon(name), contentDescription = null, tint = tint.copy(alpha = if (selected) 0.9f else 0.78f), modifier = Modifier.size(12.dp))
            Spacer(Modifier.width(5.dp))
            Text(
                label, color = tint, fontSize = fontSize, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** 问题类型图标（线性 Outlined，单色 12dp）：连接失败=向下箭头入托盘 / 速度慢=信号弧 / 节点不可用=时钟 / 通知问题=铃铛 / 其他=三点。 */
private fun fbTypeIcon(name: String): ImageVector = when {
    name.contains("连接") || name.contains("网络") -> Icons.Outlined.FileDownload
    name.contains("慢") || name.contains("速度") -> Icons.Outlined.Wifi
    name.contains("节点") -> Icons.Outlined.Schedule
    name.contains("通知") -> Icons.Outlined.NotificationsNone
    name.contains("其他") || name.contains("其它") -> Icons.Outlined.MoreHoriz
    else -> Icons.Outlined.ChatBubbleOutline
}

@Composable
private fun FormAttachmentCard(
    image: Pair<ByteArray, String>?, picking: Boolean, enabled: Boolean,
    onPick: () -> Unit, onRemove: () -> Unit, error: String?,
) {
    FbGlassCard {
        FbSectionTitle(L.t("图片附件", "Image attachment"), L.t("单张，可选", "One image, optional"))
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth().height(108.dp), horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            // 空态只显示上传槽（横向撑满）；选了图才出现 112×108 的缩略图 + 「更换图片」槽
            if (image != null) {
                FormAttachmentThumb(image = image, onRemove = onRemove, modifier = Modifier.width(112.dp).fillMaxHeight())
            }
            FormUploadSlot(
                hasImage = image != null, picking = picking, modifier = Modifier.weight(1f).fillMaxHeight(),
                onClick = { if (enabled && !picking) onPick() },
            )
        }
        error?.let {
            Spacer(Modifier.height(7.dp))
            Text(it, color = Color(0xFFFFB3B3), fontSize = 11.sp, lineHeight = 16.sp)
        }
    }
}

@Composable
private fun FormAttachmentThumb(image: Pair<ByteArray, String>?, onRemove: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(13.dp)
    val bitmap by produceState<Bitmap?>(initialValue = null, key1 = image?.first) {
        value = if (image == null) null else withContext(Dispatchers.IO) { runCatching { decodeFeedbackPreview(image.first) }.getOrNull() }
    }
    Box(modifier.clip(shape).background(Brush.linearGradient(listOf(Color(0xFF10251E), Color(0xFF0A1512)))).border(1.dp, Color(0x338CE7C4), shape)) {
        val preview = bitmap
        if (preview != null) {
            Image(bitmap = preview.asImageBitmap(), contentDescription = L.t("已选择的图片预览", "Selected image preview"), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Column(Modifier.fillMaxSize().padding(start = 11.dp, top = 12.dp)) {
                Box(Modifier.width(28.dp).height(6.dp).clip(RoundedCornerShape(4.dp)).background(FAccent.copy(alpha = 0.75f)))
                Spacer(Modifier.height(11.dp))
                Box(Modifier.padding(end = 12.dp).fillMaxWidth().height(42.dp).clip(RoundedCornerShape(7.dp)).background(Color(0x0BFFFFFF)).border(1.dp, Color(0x1FFFFFFF), RoundedCornerShape(7.dp)))
            }
        }
        Box(
            Modifier.align(Alignment.BottomStart).padding(7.dp).clip(RoundedCornerShape(5.dp)).background(Color(0x6B000000)).padding(horizontal = 6.dp, vertical = 3.dp)
        ) { Text(L.t("截图预览", "Screenshot preview"), color = Color(0xFFBFE8D8), fontSize = 9.sp) }
        if (image != null) {
            // 视觉仍是 22dp 圆钮；热区扩到 48dp（贴右上角，多出来的透明区域只扩大点击范围，不放大图形）
            Box(
                Modifier.align(Alignment.TopEnd).size(48.dp).clip(CircleShape).clickable(onClick = onRemove),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.size(22.dp).clip(CircleShape).background(Color(0xB8030806)).border(1.dp, Color(0x24FFFFFF), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = L.t("移除图片", "Remove image"), tint = Color(0xFFD9E6DF), modifier = Modifier.size(11.dp))
                }
            }
        }
    }
}

@Composable
private fun FormUploadSlot(hasImage: Boolean, picking: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(13.dp)
    Column(
        modifier.clip(shape).background(Color(0x093BE3A4)).fbDashedBorder(Color(0x4A7CD1AF), 13.dp)
            .clickable(enabled = !picking, onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        if (picking) {
            Box(Modifier.size(25.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = FAccent, strokeWidth = 1.5.dp, modifier = Modifier.size(18.dp))
            }
        } else {
            Box(Modifier.size(25.dp).clip(RoundedCornerShape(8.dp)).background(Color(0x1F3BE3A4)), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Add, contentDescription = null, tint = FAccent, modifier = Modifier.size(18.dp))
            }
        }
        Spacer(Modifier.height(5.dp))
        Text(
            when {
                picking -> L.t("正在处理图片…", "Preparing image…")
                hasImage -> L.t("更换图片", "Change image")
                else -> L.t("添加图片", "Add an image")
            },
            color = Color(0xFFC7E7DA), fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
        )
        Spacer(Modifier.height(3.dp))
        Text(
            L.t("JPG / PNG / WebP\n不超过 3MB", "JPG / PNG / WebP\nUp to 3 MB"), color = Color(0xFF6F8C7E),
            fontSize = 9.5.sp, lineHeight = 13.sp, textAlign = TextAlign.Center,
        )
    }
}

private fun Modifier.fbDashedBorder(color: Color, radius: Dp): Modifier = drawBehind {
    val stroke = 1.dp.toPx()
    drawRoundRect(
        color = color,
        topLeft = Offset(stroke / 2f, stroke / 2f),
        size = Size(size.width - stroke, size.height - stroke),
        cornerRadius = CornerRadius(radius.toPx() - stroke / 2f, radius.toPx() - stroke / 2f),
        style = Stroke(width = stroke, pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()), 0f)),
    )
}

private fun decodeFeedbackPreview(bytes: ByteArray): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (bounds.outWidth / sample > 640 || bounds.outHeight / sample > 640) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
}

@Composable
private fun FbGlassCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(19.dp)
    Column(
        modifier.fillMaxWidth().clip(shape).background(Brush.linearGradient(listOf(Color(0xEB15201C), Color(0xF20B1210))))
            .border(1.dp, Color(0x1CB0E0D0), shape).padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 15.dp),
        content = content,
    )
}

@Composable
private fun FbSectionTitle(title: String, hint: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(10.dp).drawBehind {
                drawCircle(brush = Brush.radialGradient(listOf(FAccent.copy(alpha = 0.55f), Color.Transparent), center = center, radius = size.minDimension / 2f))
            },
            contentAlignment = Alignment.Center,
        ) { Box(Modifier.size(6.dp).clip(CircleShape).background(FAccent)) }
        Spacer(Modifier.width(6.dp))
        Text(title, color = Color(0xFFE5F2EC), fontSize = 13.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.weight(1f))
        Text(hint, color = Color(0xFF61766D), fontSize = 10.sp)
    }
}

@Composable
private fun DiagnosticHintCard(encryption: FbEncryptionInfo) {
    val shape = RoundedCornerShape(19.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(Brush.linearGradient(listOf(Color(0xEB15201C), Color(0xF20B1210))))
            .border(1.dp, Color(0x1CB0E0D0), shape).padding(horizontal = 14.dp, vertical = 13.dp),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(Color(0x21708FFF)), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.BarChart, contentDescription = null, tint = Color(0xFFAEBCFF), modifier = Modifier.size(16.dp))
            }
            Spacer(Modifier.width(11.dp))
            Column(Modifier.weight(1f)) {
                Text(L.t("附带诊断信息", "Diagnostic info attached"), color = Color(0xFFE1EEF0), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text(
                    L.t("设备型号、App 版本、当前节点、最近一次连接错误", "Device model, app version, current node and last connection error"),
                    color = Color(0xFF81988D), fontSize = 10.sp, lineHeight = 15.5.sp,
                )
            }
            Spacer(Modifier.width(4.dp))
            Box(Modifier.padding(top = 1.dp).clip(RoundedCornerShape(999.dp)).background(Color(0x173BE3A4)).border(1.dp, Color(0x293BE3A4), RoundedCornerShape(999.dp)).padding(horizontal = 7.dp, vertical = 4.dp)) {
                Text(L.t("自动附带", "Included"), color = FAccent, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
            }
        }
        Spacer(Modifier.height(10.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x14FFFFFF)))
        Spacer(Modifier.height(10.dp))
        // 「消息加密」状态行（DESIGN_SPEC §8.1 扩展 / §9.1）：按真实加密状态显示，绝不把不可用的 E2EE 标成已启用
        Row(verticalAlignment = Alignment.Top) {
            val secure = encryption.tint == FAccent
            Box(Modifier.size(20.dp).clip(RoundedCornerShape(6.dp)).background(encryption.tint.copy(alpha = 0.11f)), contentAlignment = Alignment.Center) {
                Icon(if (secure) Icons.Rounded.Lock else Icons.Rounded.LockOpen, contentDescription = null, tint = encryption.tint, modifier = Modifier.size(11.dp))
            }
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(L.t("消息加密", "Message encryption"), color = Color(0xFFEEF7F3), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.width(6.dp))
                    Text(encryption.title, color = encryption.tint, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Spacer(Modifier.height(2.dp))
                Text(encryption.detail, color = FMuted, fontSize = 10.sp, lineHeight = 15.5.sp)
            }
        }
    }
}

@Composable
private fun DiagnosticsDialog(appVersion: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val vpnError by VpnState.error.collectAsStateWithLifecycle()
    val device = fbDeviceModel()
    val node = Store.selected()?.name?.trim()?.takeIf { it.isNotEmpty() } ?: L.t("未选择", "Not selected")
    val errorText = vpnError?.trim()?.takeIf { it.isNotEmpty() }?.let { fbLocalizeError(it) } ?: L.t("无", "None")
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        val shape = RoundedCornerShape(20.dp)
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp).clip(shape)
                .background(Brush.linearGradient(listOf(Color(0xFF131F1B), Color(0xFF0A1110)))).border(1.dp, Color(0x24B0E0D0), shape)
                .padding(horizontal = 20.dp, vertical = 18.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(L.t("诊断报告", "Diagnostics"), color = Color(0xFFEEF7F3), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Box(Modifier.height(48.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onDismiss).padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                    Text(L.t("完成", "Done"), color = FAccent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                L.t("提交反馈时会自动附带以下信息，仅用于问题排查。", "The following information is attached automatically when you submit feedback and is used only for troubleshooting."),
                color = FMuted, fontSize = 12.sp, lineHeight = 18.sp,
            )
            Spacer(Modifier.height(14.dp))
            val cardShape = RoundedCornerShape(16.dp)
            Column(Modifier.fillMaxWidth().clip(cardShape).background(Color(0xFF0D1412)).border(1.dp, Color(0x1AB0E0D0), cardShape).padding(horizontal = 14.dp, vertical = 4.dp)) {
                DiagValueRow(L.t("设备型号", "Device model"), device)
                Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x14FFFFFF)))
                DiagValueRow(L.t("App 版本", "App version"), appVersion)
                Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x14FFFFFF)))
                DiagValueRow(L.t("当前节点", "Current node"), node)
                Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0x14FFFFFF)))
                DiagValueRow(L.t("最近连接错误", "Last connection error"), errorText)
            }
            Spacer(Modifier.height(14.dp))
            Row(verticalAlignment = Alignment.Top) {
                Icon(Icons.Rounded.Lock, contentDescription = null, tint = Color(0xFF6AA991), modifier = Modifier.padding(top = 1.dp).size(11.dp))
                Spacer(Modifier.width(7.dp))
                Text(L.t("不会上传浏览记录、定位或其他相册图片。", "We never upload browsing history, location or other photos."), color = Color(0xFF61776D), fontSize = 10.5.sp, lineHeight = 15.5.sp)
            }
        }
    }
}

@Composable
private fun DiagValueRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 11.dp), verticalAlignment = Alignment.Top) {
        Text(label, color = FMuted, fontSize = 12.sp, modifier = Modifier.weight(0.40f))
        Spacer(Modifier.width(10.dp))
        Text(value, color = Color(0xFFEEF7F3), fontSize = 12.sp, fontWeight = FontWeight.Medium, textAlign = TextAlign.End, modifier = Modifier.weight(0.60f))
    }
}

// ───────────────────────── 附件读取 ─────────────────────────

/**
 * 读取待发送的文件/视频：先看 ContentProvider 声明的 SIZE，再流式读取并在超限时立刻中止，
 * 避免把超过上限的大文件整个读进内存（上限来自当前会话的 fileMaxMB / videoMaxMB）。
 */
private fun readFeedbackFile(context: Context, uri: Uri, limitBytes: Long, tooLarge: String): Pair<ByteArray, String> {
    val resolver = context.contentResolver
    var name: String? = null
    var declaredSize = -1L
    runCatching {
        resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME, android.provider.OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                name = cursor.getString(0)
                declaredSize = if (cursor.isNull(1)) -1L else cursor.getLong(1)
            }
        }
    }
    if (declaredSize > limitBytes) error(tooLarge)
    val out = ByteArrayOutputStream()
    val input = resolver.openInputStream(uri) ?: error(L.t("无法读取文件", "Unable to read file"))
    input.use { stream ->
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            val read = stream.read(buffer)
            if (read <= 0) break
            total += read
            if (total > limitBytes) error(tooLarge)
            out.write(buffer, 0, read)
        }
    }
    return out.toByteArray() to (name?.takeIf { it.isNotBlank() } ?: "attachment")
}

/**
 * 相册选图统一转成 JPEG 并压到 3MB 以内（对齐 iOS prepareImage / DESIGN_SPEC §5.5）：
 * 服务端只接受 JPG / PNG / WebP，而相册里常见 PNG / WebP / HEIC / 带 EXIF 旋转的原图，原样上传会出现
 * 「字节是 PNG 却声明 image/jpeg」、方向躺倒或后台无法预览。这里一律：解码（按需降采样防 OOM）→ 按 EXIF 摆正
 * → 最长边缩到 ≤2048 → JPEG 质量阶梯 86..36 直到 ≤3MB。返回的字节与文件名/媒体类型（image/jpeg、image.jpg）一致。
 */
private fun prepareFeedbackImage(context: Context, uri: Uri): Pair<ByteArray, String> {
    val limit = 3 * 1024 * 1024
    val resolver = context.contentResolver
    val bytes = resolver.openInputStream(uri)?.use { it.readBytes() } ?: error(L.t("无法读取所选图片，请重新选择", "Couldn't read the selected image. Please choose another one."))
    val orientation = runCatching {
        resolver.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
    }.getOrNull() ?: ExifInterface.ORIENTATION_NORMAL

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    val badImage = L.t("读取图片失败，请重试", "Couldn't read the image. Please try again.")
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) error(badImage)
    // 降采样到大致 [1280, 2560) 区间再精缩到 2048，兼顾清晰度与内存峰值
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= 1280 || bounds.outHeight / (sample * 2) >= 1280) sample *= 2
    val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: error(badImage)
    var current = applyExifOrientation(decoded, orientation)
    if (current !== decoded) decoded.recycle()
    val maxDim = 2048
    val longest = max(current.width, current.height)
    if (longest > maxDim) {
        val scale = maxDim.toFloat() / longest
        val target = Bitmap.createScaledBitmap(current, max(1, (current.width * scale).roundToInt()), max(1, (current.height * scale).roundToInt()), true)
        if (target !== current) current.recycle()
        current = target
    }
    try {
        for (quality in intArrayOf(86, 76, 66, 56, 46, 36)) {
            val output = ByteArrayOutputStream()
            current.compress(Bitmap.CompressFormat.JPEG, quality, output)
            if (output.size() <= limit) return output.toByteArray() to "image.jpg"
        }
    } finally {
        current.recycle()
    }
    error(L.t("图片压缩后仍超过 3MB，请重新选择", "The image is still over 3 MB after compression. Please choose another one."))
}

/** 按 EXIF Orientation 摆正位图；无需变换时原样返回（不复制）。 */
private fun applyExifOrientation(source: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> { matrix.setRotate(180f); matrix.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.setRotate(90f); matrix.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.setRotate(-90f); matrix.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
        else -> return source
    }
    return Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
}

// ───────────────────────── 通知轮询 ─────────────────────────

object FeedbackNotifier {
    fun poll(context: Context) {
        val app = context.applicationContext
        // task-18：客户端反馈本地缓存定期清理（保留天数来自后台 feedbackClientCacheDays；0=永久不清理）
        runCatching { FeedbackLocalCache.runScheduledPrune(app) }
        runCatching {
            val deviceId = DeviceHeartbeat.deviceId(app)
            val request = Request.Builder().url(Net.BACKEND + "/api/feedback/unread?deviceId=" + java.net.URLEncoder.encode(deviceId, "UTF-8")).build()
            val client = OkHttpClient.Builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(8, TimeUnit.SECONDS).build()
            val text = client.newCall(request).execute().use { if (!it.isSuccessful) return; it.body?.string() ?: "{}" }
            val items = JSONObject(text).optJSONArray("items") ?: return
            val prefs = app.getSharedPreferences("feedback_notify", Context.MODE_PRIVATE)
            var last = prefs.getLong("last_id", 0L)
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val id = item.optLong("id"); if (id <= last) continue
                if (id > last) last = id
                // 已结束（closed）会话不再推送「管理员回复」通知：兼容服务端在 item 上带 status / threadStatus / closed / thread.status 任一形态
                val itemStatus = item.optString("status").ifBlank { item.optString("threadStatus") }.ifBlank { item.optJSONObject("thread")?.optString("status").orEmpty() }
                val nestedStatus = item.optJSONObject("thread")?.optString("status").orEmpty()
                val itemClosed = itemStatus.trim().equals("closed", true) || item.optBoolean("closed", false) || nestedStatus.trim().equals("closed", true)
                if (itemClosed) continue
                val threadId = item.optInt("threadId"); val body = item.optString("body").ifBlank { L.t("[图片或附件]", "[Image or attachment]") }
                Notifications.post(app, (60000 + (id % 10000)).toInt(), Notifications.CHANNEL_ANNOUNCEMENTS, L.t("MyVPN 管理员回复", "MyVPN Support replied"), body.take(120), feedbackThreadId = threadId)
            }
            prefs.edit().putLong("last_id", last).apply()
        }
    }
}
