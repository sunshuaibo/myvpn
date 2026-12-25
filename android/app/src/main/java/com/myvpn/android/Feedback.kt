package com.myvpn.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.PublicKey
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.RSAPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec
import java.util.concurrent.TimeUnit

private val FBg = Color(0xFF050807)
private val FCard = Color(0xFF0D1412)
private val FLine = Color(0xFF22332D)
private val FText = Color(0xFFEAF5EF)
private val FMuted = Color(0xFF8FA59B)
private val FAccent = Color(0xFF3BE3A4)
private val FUserBubble = Color(0xFF49E1AE)
private val FAdminBubble = Color(0xFF16221E)

private data class FbType(val id: Int, val name: String)
private data class FbThread(
    val id: Int, val categoryName: String, val deviceModel: String, val status: String,
    val filePermissionImage: Boolean, val filePermissionFile: Boolean, val filePermissionVideo: Boolean,
    val fileMaxMB: Int, val videoMaxMB: Int,
    val lastMessage: String, val unreadAdmin: Int, val updatedAt: String, val encryptionMode: String,
)
data class FbMessage(
    val id: Int, val sender: String, val body: String, val attachmentUrl: String,
    val attachmentName: String, val attachmentType: String, val createdAt: String, val userReadAt: String?,
    val ciphertext: String, val nonce: String,
)

private object FeedbackApi {
    private val http = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build()
    private val json = "application/json; charset=utf-8".toMediaTypeOrNull()

    fun types(): List<FbType> = JSONObject(get("/api/feedback/types")).optJSONArray("items").objects().map { FbType(it.optInt("id"), it.optString("name")) }
    fun threads(deviceId: String): List<FbThread> = JSONObject(get("/api/feedback/threads?deviceId=${enc(deviceId)}")).optJSONArray("items").objects().map(::thread)
    fun ticket(deviceId: String): String {
        val body = JSONObject().put("deviceId", deviceId).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/ws-ticket").post(body).build()
        return JSONObject(http.newCall(request).execute().use { it.body?.string() ?: "{}" }).optString("ticket")
    }
    fun threadDetail(id: Int, deviceId: String): Pair<FbThread, List<FbMessage>> {
        val root = JSONObject(get("/api/feedback/threads/$id?deviceId=${enc(deviceId)}"))
        return thread(root.getJSONObject("thread")) to root.optJSONArray("messages").objects().map(::message)
    }
    fun create(deviceId: String, categoryId: Int, description: String, contact: String, image: Pair<ByteArray, String>?): Int {
        val base = JSONObject().put("deviceId", deviceId).put("categoryId", categoryId).put("description", description).put("contact", contact)
            .put("platform", "android").put("appVersion", appVersion)
            .put("deviceModel", "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}")
            .put("nodeName", Store.selected()?.name ?: "").put("lastError", VpnState.error.value ?: "")
        val request = if (image == null) {
            Request.Builder().url(Net.BACKEND + "/api/feedback/threads").post(base.toString().toRequestBody(json)).build()
        } else {
            val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
            for ((key, value) in listOf("deviceId" to deviceId, "categoryId" to categoryId.toString(), "description" to description, "contact" to contact, "platform" to "android", "appVersion" to appVersion, "deviceModel" to "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}", "nodeName" to (Store.selected()?.name ?: ""), "lastError" to (VpnState.error.value ?: ""))) multipart.addFormDataPart(key, value)
            multipart.addFormDataPart("file", image.second, image.first.toRequestBody("image/jpeg".toMediaTypeOrNull()))
            Request.Builder().url(Net.BACKEND + "/api/feedback/threads").post(multipart.build()).build()
        }
        val response = http.newCall(request).execute()
        val text = response.use { it.body?.string() ?: "{}" }
        val root = runCatching { JSONObject(text) }.getOrElse { error("提交失败（${response.code}）") }
        if (!response.isSuccessful) error(root.optString("message", "提交失败（${response.code}）"))
        return root.optJSONObject("thread")?.optInt("id") ?: error(root.optString("message", "提交失败"))
    }
    fun send(id: Int, deviceId: String, body: String, attachment: Pair<ByteArray, String>?, mime: String) {
        if (attachment == null) {
            val payload = JSONObject().put("deviceId", deviceId).put("body", body).toString().toRequestBody(json)
            val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id/messages").post(payload).build()
            http.newCall(request).execute().use { if (!it.isSuccessful) error("发送失败") }
            return
        }
        val multipart = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("deviceId", deviceId).addFormDataPart("body", body)
            .addFormDataPart("file", attachment.second, attachment.first.toRequestBody(mime.toMediaTypeOrNull())).build()
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id/messages").post(multipart).build()
        http.newCall(request).execute().use { if (!it.isSuccessful) error("发送失败") }
    }
    fun read(id: Int, deviceId: String) {
        val payload = JSONObject().put("deviceId", deviceId).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$id/read").post(payload).build()
        http.newCall(request).execute().close()
    }
    fun adminE2EEKeys(): List<Pair<Int, String>> {
        val arr = JSONObject(get("/api/feedback/e2ee/keys")).optJSONArray("items") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { obj -> obj.optInt("id") to obj.optString("publicKey") } }
    }
    fun createE2EE(deviceId: String, categoryId: Int, description: String, contact: String, aes: SecretKey): Int {
        val envelopes = E2EECrypto.envelopes(aes)
        val payload = JSONObject().put("deviceId", deviceId).put("categoryId", categoryId).put("contact", contact)
            .put("platform", "android").put("appVersion", "1.0.42").put("deviceModel", "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}")
            .put("nodeName", Store.selected()?.name ?: "").put("lastError", VpnState.error.value ?: "")
            .put("envelopes", envelopes)
        val (cipher, nonce) = E2EECrypto.encryptWith(aes, description); payload.put("ciphertext", cipher).put("nonce", nonce)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/e2ee").post(payload.toString().toRequestBody(json)).build()
        val root = JSONObject(http.newCall(request).execute().use { it.body?.string() ?: "{}" })
        return root.optJSONObject("thread")?.optInt("id") ?: error("创建加密反馈失败")
    }
    fun enableE2EE(threadId: Int, deviceId: String, envelopes: JSONArray) {
        val payload = JSONObject().put("deviceId", deviceId).put("envelopes", envelopes).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$threadId/e2ee").post(payload).build()
        http.newCall(request).execute().use { if (!it.isSuccessful) error("开启端到端加密失败：${it.code}") }
    }
    fun sendEncrypted(threadId: Int, deviceId: String, ciphertext: String, nonce: String) {
        val payload = JSONObject().put("deviceId", deviceId).put("ciphertext", ciphertext).put("nonce", nonce).toString().toRequestBody(json)
        val request = Request.Builder().url(Net.BACKEND + "/api/feedback/threads/$threadId/messages").post(payload).build()
        http.newCall(request).execute().use { if (!it.isSuccessful) error("发送失败：${it.code}") }
    }
    private fun get(path: String): String {
        val request = Request.Builder().url(Net.BACKEND + path).build()
        return http.newCall(request).execute().use { if (!it.isSuccessful) error("请求失败：${it.code}"); it.body?.string() ?: "{}" }
    }
    private fun enc(value: String) = URLEncoder.encode(value, "UTF-8")
    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
    private fun thread(o: JSONObject) = FbThread(o.optInt("id"), o.optString("categoryName"), o.optString("deviceModel"), o.optString("status"), o.optBoolean("filePermissionImage"), o.optBoolean("filePermissionFile"), o.optBoolean("filePermissionVideo"), o.optInt("fileMaxMB", 5), o.optInt("videoMaxMB", 30), o.optString("lastMessage"), o.optInt("unreadAdmin"), o.optString("updatedAt"), o.optString("encryptionMode", "server"))
    private fun message(o: JSONObject) = FbMessage(o.optInt("id"), o.optString("sender"), o.optString("body"), o.optString("attachmentUrl"), o.optString("attachmentName"), o.optString("attachmentType"), o.optString("createdAt"), if (o.isNull("userReadAt")) null else o.optString("userReadAt"), o.optString("ciphertext"), o.optString("nonce"))
    private val appVersion: String get() = "1.0.42"
}

object E2EECrypto {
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
        val admins = FeedbackApi.adminE2EEKeys(); if (admins.isEmpty()) error("管理员尚未配置加密密钥")
        val envelopes = JSONArray()
        for ((id, pub) in admins) {
            val encrypted = rsaCipher(Cipher.ENCRYPT_MODE, rawPublic(pub)).doFinal(key.encoded)
            envelopes.put(JSONObject().put("adminKeyId", id).put("ephemeralKey", "rsa-oaep-256").put("nonce", b64.encodeToString(ByteArray(12).also { SecureRandom().nextBytes(it) })).put("ciphertext", b64.encodeToString(encrypted)))
        }
        return envelopes
    }
    fun store(context: Context, threadId: Int, key: SecretKey) { context.getSharedPreferences("feedback_e2ee", Context.MODE_PRIVATE).edit().putString("thread_$threadId", b64.encodeToString(key.encoded)).apply() }
    fun enable(context: Context, threadId: Int, deviceId: String, key: SecretKey) { FeedbackApi.enableE2EE(threadId, deviceId, envelopes(key)); store(context, threadId, key) }
    fun encryptWith(key: SecretKey, text: String): Pair<String, String> {
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        return b64.encodeToString(c.doFinal(text.toByteArray(Charsets.UTF_8))) to b64.encodeToString(iv)
    }
    private fun keyFor(context: Context, threadId: Int): SecretKey? { val s = context.getSharedPreferences("feedback_e2ee", Context.MODE_PRIVATE).getString("thread_$threadId", null) ?: return null; return SecretKeySpec(b64d.decode(s), "AES") }
    fun encrypt(context: Context, threadId: Int, text: String): Pair<String, String> {
        val key = keyFor(context, threadId) ?: error("本机缺少会话密钥，无法加密")
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        return b64.encodeToString(c.doFinal(text.toByteArray(Charsets.UTF_8))) to b64.encodeToString(iv)
    }
    fun decrypt(context: Context, threadId: Int, list: List<FbMessage>): List<FbMessage> {
        val key = keyFor(context, threadId); if (key == null) return list.map { if (it.ciphertext.isNotEmpty()) it.copy(body = "[端到端加密消息，本机密钥不可用]") else it }
        return list.map { m -> if (m.ciphertext.isEmpty()) m else runCatching { val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, b64d.decode(m.nonce))); m.copy(body = String(c.doFinal(b64d.decode(m.ciphertext)), Charsets.UTF_8)) }.getOrElse { m.copy(body = "[无法解密该消息]") } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedbackScreen(onClose: () -> Unit, initialThreadId: Int = 0) {
    val context = LocalContext.current
    val deviceId = remember { DeviceHeartbeat.deviceId(context) }
    var types by remember { mutableStateOf<List<FbType>>(emptyList()) }
    var threads by remember { mutableStateOf<List<FbThread>>(emptyList()) }
    var activeId by remember { mutableStateOf(initialThreadId) }
    var activeThread by remember { mutableStateOf<FbThread?>(null) }
    var messages by remember { mutableStateOf<List<FbMessage>>(emptyList()) }
    var showNew by remember { mutableStateOf(initialThreadId == 0) }
    var error by remember { mutableStateOf<String?>(null) }
    var reply by remember { mutableStateOf("") }
    var typing by remember { mutableStateOf(false) }
    var attachedImage by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var attachedFile by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var attachedVideo by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var attachedMime by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var socket by remember { mutableStateOf<WebSocket?>(null) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()

    suspend fun reload() { withContext(Dispatchers.IO) { runCatching { FeedbackApi.threads(deviceId) }.onSuccess { threads = it }.onFailure { error = it.message } } }
    suspend fun openThread(id: Int) {
        withContext(Dispatchers.IO) { runCatching { FeedbackApi.threadDetail(id, deviceId) } }.onSuccess { (t, m) ->
            val plain = withContext(Dispatchers.IO) { if (t.encryptionMode == "e2ee") E2EECrypto.decrypt(context, id, m) else m }
            activeId = id; activeThread = t; messages = plain; showNew = false; error = null
            withContext(Dispatchers.IO) { runCatching { FeedbackApi.read(id, deviceId) } }
        }.onFailure { error = it.message }
    }
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) { runCatching { FeedbackApi.types() }.onSuccess { types = it }.onFailure { error = it.message } }
        reload(); if (initialThreadId > 0) openThread(initialThreadId) else if (threads.isNotEmpty()) openThread(threads.first().id)
    }
    LaunchedEffect(activeId, showNew) {
        socket?.close(1000, null); socket = null
        if (activeId <= 0 || showNew) return@LaunchedEffect
        val ticket = withContext(Dispatchers.IO) { runCatching { FeedbackApi.ticket(deviceId) }.getOrNull() } ?: return@LaunchedEffect
        val base = Net.BACKEND.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
        val request = Request.Builder().url("$base/ws/feedback?ticket=${URLEncoder.encode(ticket, "UTF-8")}").build()
        val ws = OkHttpClient().newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val data = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (data.optString("type")) {
                    "message.new" -> if (data.optInt("threadId") == activeId) scope.launch { openThread(activeId) }
                    "thread.read" -> if (data.optInt("threadId") == activeId) scope.launch { openThread(activeId) }
                    "thread.permissions" -> if (data.optInt("threadId") == activeId) scope.launch { openThread(activeId) }
                }
            }
        })
        socket = ws
    }
    LaunchedEffect(activeId, showNew, socket) {
        if (activeId <= 0 || showNew || socket == null) return@LaunchedEffect
        while (true) {
            socket?.send(JSONObject().put("type", "presence").put("threadId", activeId).put("inChat", true).toString())
            kotlinx.coroutines.delay(5000)
        }
    }
    DisposableEffect(Unit) { onDispose { socket?.send(JSONObject().put("type", "presence").put("threadId", activeId).put("inChat", false).toString()); socket?.close(1000, null) } }

    MaterialTheme(colorScheme = darkColorScheme(background = FBg, surface = FCard, primary = FAccent, onPrimary = Color(0xFF041D14))) {
        Scaffold(containerColor = FBg, topBar = { TopAppBar(title = { Text(if (showNew) L.t("问题反馈", "Feedback") else L.t("反馈会话", "Conversation")) }, navigationIcon = { TextButton(onClick = onClose) { Text(L.t("返回", "Back"), color = FAccent) } }, colors = TopAppBarDefaults.topAppBarColors(containerColor = FBg, titleContentColor = FText)) }) { padding ->
            Column(Modifier.padding(padding).fillMaxSize().background(FBg)) {
                error?.let { Text(it, color = Color(0xFFFF9B9B), fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) }
                if (showNew) {
                    NewFeedbackForm(context, types, onCancel = { if (threads.isNotEmpty()) { showNew = false } else onClose() }, onSubmit = { category, description, contact, image ->
                        scope.launch {
                            sending = true; error = null
                            val result = withContext(Dispatchers.IO) { runCatching {
                                if (image == null && FeedbackApi.adminE2EEKeys().isNotEmpty()) {
                                    val aes = E2EECrypto.generateAes()
                                    val id = FeedbackApi.createE2EE(deviceId, category, description, contact, aes)
                                    E2EECrypto.store(context, id, aes); id
                                } else FeedbackApi.create(deviceId, category, description, contact, image)
                            } }
                            sending = false
                            result.onSuccess { id -> reload(); openThread(id) }.onFailure { error = it.message }
                        }
                    }, sending = sending)
                } else if (activeThread != null) {
                    val thread = activeThread!!
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("${thread.categoryName} · ${thread.deviceModel}" + if (thread.encryptionMode == "e2ee") "  🔒 端到端加密" else "", color = FText, fontSize = 13.sp, modifier = Modifier.weight(1f))
                        TextButton(onClick = { showNew = true; activeId = 0; activeThread = null; messages = emptyList() }) { Text(L.t("新建反馈", "New feedback"), color = FAccent, fontSize = 12.sp) }
                    }
                    LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                        items(messages, key = { it.id }) { message ->
                            val mine = message.sender == "user"
                            Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                                Column(Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(14.dp)).background(if (mine) FUserBubble else FAdminBubble).padding(horizontal = 12.dp, vertical = 9.dp)) {
                                    if (message.body.isNotBlank()) Text(message.body, color = if (mine) Color(0xFF042017) else FText, fontSize = 13.sp, lineHeight = 19.sp)
                                    if (message.attachmentUrl.isNotBlank()) {
                                        if (message.attachmentType == "image") RemoteFeedbackImage(Net.BACKEND + message.attachmentUrl)
                                        else Text("附件：${message.attachmentName}", color = Color(0xFFB9D8FF), fontSize = 12.sp, modifier = Modifier.padding(top = 5.dp))
                                    }
                                }
                                Text((if (mine) L.t("我", "Me") else L.t("管理员", "Admin")) + " · " + message.createdAt.take(16).replace("T", " "), color = FMuted, fontSize = 9.sp, modifier = Modifier.padding(top = 3.dp, start = 4.dp, end = 4.dp))
                            }
                        }
                        if (typing) item { Text(L.t("管理员正在输入…", "Admin is typing…"), color = FAccent, fontSize = 11.sp) }
                    }
                    activeThread?.let { t ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                when { t.filePermissionImage && t.filePermissionFile -> L.t("可发送图片/文件", "Images & files allowed"); t.filePermissionImage -> L.t("可发送图片", "Images allowed"); t.filePermissionFile -> L.t("可发送文件（最多 ${t.fileMaxMB}MB）", "Files allowed (max ${t.fileMaxMB}MB)"); else -> L.t("仅支持文字消息", "Text only") },
                                color = FMuted, fontSize = 10.sp, modifier = Modifier.weight(1f)
                            )
                        }
                    }
                    (attachedImage ?: attachedFile ?: attachedVideo)?.let { item ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(L.t("已选择附件", "Attachment selected") + " · ${item.second}", color = FAccent, fontSize = 11.sp, modifier = Modifier.weight(1f))
                            TextButton(onClick = { attachedImage = null; attachedFile = null; attachedVideo = null }) { Text(L.t("移除", "Remove"), color = Color(0xFFFF9B9B), fontSize = 11.sp) }
                        }
                    }
                    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> if (uri != null) scope.launch { withContext(Dispatchers.IO) { runCatching { prepareFeedbackImage(context, uri) }.onSuccess { attachedImage = it; attachedFile = null; attachedVideo = null; attachedMime = "image/jpeg" }.onFailure { error = it.message } } } }
                    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> if (uri != null) scope.launch { withContext(Dispatchers.IO) { runCatching { readFeedbackFile(context, uri) }.onSuccess { attachedFile = it; attachedImage = null; attachedVideo = null; attachedMime = "application/octet-stream" }.onFailure { error = it.message } } } }
                    val videoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> if (uri != null) scope.launch { withContext(Dispatchers.IO) { runCatching { val item = readFeedbackFile(context, uri); val limit = (activeThread?.videoMaxMB ?: 30) * 1024 * 1024; if (item.first.size > limit) error(L.t("视频超过大小限制", "Video exceeds size limit")); item }.onSuccess { attachedVideo = it; attachedImage = null; attachedFile = null; attachedMime = context.contentResolver.getType(uri) ?: "video/mp4" }.onFailure { error = it.message } } } }
                    Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (activeThread?.filePermissionImage == true) FilledTonalIconButton(onClick = { imagePicker.launch("image/*") }) { Text("图", fontSize = 11.sp) }
                        if (activeThread?.filePermissionFile == true) FilledTonalIconButton(onClick = { filePicker.launch("*/*") }) { Text("件", fontSize = 11.sp) }
                        if (activeThread?.filePermissionVideo == true) FilledTonalIconButton(onClick = { videoPicker.launch("video/*") }) { Text("视", fontSize = 11.sp) }
                        OutlinedTextField(reply, { value -> reply = value; socket?.send(JSONObject().put("type", "typing").put("threadId", activeId).put("isTyping", value.isNotEmpty()).toString()) }, modifier = Modifier.weight(1f), placeholder = { Text(L.t("输入消息…", "Message…"), color = FMuted, fontSize = 12.sp) }, maxLines = 4)
                        Button(onClick = {
                            if (reply.isBlank() && attachedImage == null && attachedFile == null && attachedVideo == null) return@Button
                            scope.launch {
                                sending = true
                                val att = attachedImage ?: attachedFile ?: attachedVideo
                                val result = withContext(Dispatchers.IO) { runCatching { if (activeThread?.encryptionMode == "e2ee") { if (att != null) error("端到端加密会话暂不支持附件"); val (cipher, nonce) = E2EECrypto.encrypt(context, activeId, reply.trim()); FeedbackApi.sendEncrypted(activeId, deviceId, cipher, nonce) } else FeedbackApi.send(activeId, deviceId, reply.trim(), att, attachedMime) } }
                                sending = false
                                result.onSuccess { reply = ""; attachedImage = null; attachedFile = null; attachedVideo = null; socket?.send(JSONObject().put("type", "typing").put("threadId", activeId).put("isTyping", false).toString()); openThread(activeId) }.onFailure { error = it.message }
                            }
                        }, enabled = !sending) { Text(L.t("发送", "Send"), fontSize = 12.sp) }
                    }
                } else {
                    Button(onClick = { showNew = true }, modifier = Modifier.padding(16.dp)) { Text(L.t("新建问题反馈", "New feedback")) }
                }
            }
        }
    }
}

@Composable
private fun NewFeedbackForm(context: Context, types: List<FbType>, onCancel: () -> Unit, onSubmit: (Int, String, String, Pair<ByteArray, String>?) -> Unit, sending: Boolean) {
    var category by remember { mutableStateOf(types.firstOrNull()?.id ?: 0) }
    var description by remember { mutableStateOf("") }
    var contact by remember { mutableStateOf("") }
    var image by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    var formError by remember { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> if (uri != null) kotlinx.coroutines.GlobalScope.launch { runCatching { prepareFeedbackImage(context, uri) }.onSuccess { image = it }.onFailure { formError = it.message } } }
    LaunchedEffect(types) { if (category == 0) category = types.firstOrNull()?.id ?: 0 }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(11.dp)) {
        Text(L.t("问题类型", "Problem type"), color = FMuted, fontSize = 12.sp)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) { types.forEach { type -> FilterChip(selected = category == type.id, onClick = { category = type.id }, label = { Text(type.name, fontSize = 12.sp) }) } }
        OutlinedTextField(description, { description = it.take(500) }, modifier = Modifier.fillMaxWidth().height(130.dp), label = { Text(L.t("问题描述", "Description"), fontSize = 12.sp) }, placeholder = { Text(L.t("请描述一下具体现象…", "Describe the issue…"), fontSize = 12.sp) })
        OutlinedTextField(contact, { contact = it.take(120) }, modifier = Modifier.fillMaxWidth(), singleLine = true, label = { Text(L.t("联系方式（可选）", "Contact (optional)"), fontSize = 12.sp) })
        OutlinedButton(onClick = { picker.launch("image/*") }) { Text(if (image == null) L.t("添加一张图片（可选，≤3MB）", "Add one image (optional, ≤3MB)") else L.t("重新选择图片", "Change image"), fontSize = 12.sp) }
        image?.let { Text("已选择图片 · ${it.second} · ${it.first.size / 1024} KB", color = FAccent, fontSize = 11.sp) }
        formError?.let { Text(it, color = Color(0xFFFF9B9B), fontSize = 12.sp) }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { OutlinedButton(onClick = onCancel) { Text(L.t("取消", "Cancel")) }; Button(enabled = !sending && category > 0 && description.isNotBlank(), onClick = { onSubmit(category, description.trim(), contact.trim(), image) }) { Text(if (sending) L.t("提交中…", "Sending…") else L.t("提交反馈", "Submit")) } }
    }
}

@Composable
private fun RemoteFeedbackImage(url: String) {
    val bitmap by produceState<Bitmap?>(null, url) { value = withContext(Dispatchers.IO) { runCatching { val stream = java.net.URL(url).openStream(); BitmapFactory.decodeStream(stream).also { stream.close() } }.getOrNull() } }
    bitmap?.let { Image(it.asImageBitmap(), contentDescription = "附件图片", modifier = Modifier.padding(top = 6.dp).widthIn(max = 220.dp).heightIn(max = 180.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Fit) }
}

private fun readFeedbackFile(context: Context, uri: Uri): Pair<ByteArray, String> {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error(L.t("无法读取文件", "Unable to read file"))
    val name = context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null } ?: "attachment"
    return bytes to name
}

private fun prepareFeedbackImage(context: Context, uri: Uri): Pair<ByteArray, String> {
    val original = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error(L.t("无法读取图片", "Unable to read image"))
    if (original.size <= 3 * 1024 * 1024) return original to "image.jpg"
    val bitmap = android.graphics.BitmapFactory.decodeByteArray(original, 0, original.size) ?: error(L.t("图片无法解码", "Invalid image"))
    var quality = 88
    while (quality >= 45) {
        val output = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)
        if (output.size() <= 3 * 1024 * 1024) return output.toByteArray() to "image.jpg"
        quality -= 10
    }
    error(L.t("图片压缩后仍超过 3MB，请重新选择", "Image still exceeds 3MB after compression"))
}


object FeedbackNotifier {
    fun poll(context: Context) {
        val app = context.applicationContext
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
                val threadId = item.optInt("threadId"); val body = item.optString("body").ifBlank { "[图片或附件]" }
                Notifications.post(app, (60000 + (id % 10000)).toInt(), Notifications.CHANNEL_ANNOUNCEMENTS, "MyVPN 管理员回复", body.take(120), feedbackThreadId = threadId)
                if (id > last) last = id
            }
            prefs.edit().putLong("last_id", last).apply()
        }
    }
}
