# 问题反馈附件 · 阿里云 OSS 直传约定（v1，lead 定稿 22:13）

> 目标：反馈里的图片 / 文件 / 视频由客户端**直传阿里云 OSS**，不经过后端中转；后端只负责签发预签名上传 URL、校验、记录、生成读取签名 URL 与过期清理。

## 资源与凭据（只在服务端）

- Bucket：`myvpn1`　地域：中国香港　Endpoint：`https://oss-cn-hongkong.aliyuncs.com`
- 读写权限：私有 + 阻止公共访问（只能靠签名 URL 读写）
- 本机凭据文件（**gitignored，不入 git、不下发客户端**）：`D:\vpn\_verify\oss.env`
  - `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` / `OSS_BUCKET=myvpn1` / `OSS_REGION=oss-cn-hongkong` / `OSS_ENDPOINT=oss-cn-hongkong.aliyuncs.com` / `OSS_PREFIX=feedback/`
- 服务端新增同名 env；部署时写入远端 `/opt/myvpn` 的 `.env`（不要进 git、不要进日志）。
- 客户端**不持有**任何 AK/SK，只使用后端下发的预签名 URL。

## 1) 申请上传预签名

`POST {backendBase}/api/feedback/attachments/presign`，JSON：

```json
{ "deviceId": "...", "purpose": "thread|message", "threadId": 123, "kind": "image|video|file", "filename": "photo.jpg", "mime": "image/jpeg", "size": 123456 }
```

- `purpose=thread`：新建反馈时随首条消息发图。仅 `kind=image`（jpeg/png/webp，≤3MB）。
- `purpose=message`：已有会话里发附件。需要 `threadId`，thread 必须属于该 deviceId，必须是**明文会话**（e2ee 会话拒绝），且对应权限位开启：
  - `image` → `filePermissionImage`，jpeg/png/webp ≤ 3MB
  - `video` → `filePermissionVideo`，mp4/quicktime/webm ≤ `videoMaxMB`（默认 30MB）
  - `file` → `filePermissionFile`，其它 ≤ `fileMaxMB`（默认 5MB）
- 校验失败返回 4xx（`badRequest` 风格错误信息，中文可读）。

成功返回：

```json
{ "objectKey": "feedback/202612/<uuid>.jpg", "uploadUrl": "https://myvpn1.oss-cn-hongkong.aliyuncs.com/feedback/202612/<uuid>.jpg?OSSAccessKeyId=...&Expires=...&Signature=...", "method": "PUT", "headers": { "Content-Type": "image/jpeg" }, "expiresAt": "2026-12-25T14:30:00.000Z" }
```

- `objectKey`：`OSS_PREFIX + yyyyMM + "/" + <uuid>.<ext>`；扩展名按 mime（jpg/png/webp / mp4/mov/webm / 其它按原文件扩展名清洗）。
- `uploadUrl`：OSS 预签名 **PUT**（建议有效期 10 分钟）。客户端按 `method` + `headers`（Content-Type 必须与签名一致）把原始字节 PUT 到 `uploadUrl`，**不要**再加 `Authorization`。OSS 返回 200 即上传成功。
- 单次 PUT ≤ 60MB（现有上限 30MB 足够，无需分片）。

## 2) 提交附件引用（替换原来的 multipart 传文件）

新会话（JSON，非 multipart）：

```
POST /api/feedback/threads
{ deviceId, categoryId, description, contact, platform, appVersion, deviceModel, nodeName, lastError,
  attachmentKey?: "feedback/202612/<uuid>.jpg" }
```

发消息（JSON）：

```
POST /api/feedback/threads/:id/messages
{ deviceId, body, attachmentKey?: "feedback/202612/<uuid>.jpg" }
```

- 服务端拿到 `attachmentKey` 后：校验 key 形如 `OSS_PREFIX + yyyyMM/uuid.ext`（不许路径穿越/任意 key）→ 对 OSS 发 `HEAD` 校验对象存在、大小合规（≤ 对应上限）→ 入库：`attachment_path = <objectKey>`、`attachment_name` 用 key 的 basename 或客户端 filename 清洗、`attachment_size = HEAD Content-Length`、`attachment_type` 由扩展名推断 image/video/file。校验不通过返回 4xx。
- **兼容**：旧的 multipart 上传接口继续保留（老版本客户端还在用），新客户端（iOS/Android 1.0.4x 起）一律走 presign。
- （v1 原文）E2EE 会话仍然禁止附件。——**已由 v2 升级取代：E2EE 会话使用端到端加密附件，见下方「v2」章节；E2EE 不再接受明文附件/multipart 文件。**

## 3) 读取

- `messageItem().attachmentUrl`：对 OSS 存储的附件返回**短时签名 GET URL**（直接 OSS 域名，建议有效期 ≥1 小时；现有 `feedbackMessage` 使用方要能直接用绝对 URL）。
- 旧附件（本地磁盘）继续返回 `/api/feedback/attachments/<name>`，老路由保留不动，老数据不坏。
- 管理后台 `app.js` 里若给 attachmentUrl 拼 backend 前缀，需要兼容绝对 URL（否则会拼出坏的 https 地址）。

## 4) 过期清理

`cleanupOldFeedback()` 删除 30 天前会话时：OSS 对象（attachment_path 为 objectKey）调用 OSS DeleteObject；本地文件维持 `fs.unlink`。失败不阻塞清理。

## 5) 配置与部署（backend-dev）

- 新增 env：`OSS_ACCESS_KEY_ID` `OSS_ACCESS_KEY_SECRET` `OSS_BUCKET` `OSS_REGION` `OSS_ENDPOINT` `OSS_PREFIX`。
- 本地从 `D:\vpn\_verify\oss.env` 读取后注入 `deploy_live.py` 的部署环境；确认远端 `.env` 写入且不打印 secret、不进日志、不进 git。
- 实现建议：可用 `ali-oss` SDK（服务端 `_backend-private/server` 里 `npm i ali-oss`），或自己用 Node `crypto` 做 OSS 签名。上线前先用真实凭据做一次最小 live 冒烟：presign → PUT 1 张小图 → HEAD/GET 签名 → 建一条测试反馈（带图）→ 后台能看到签名 URL 的图 → 清理测试数据（thread + OSS 对象）。

## v2（E2EE 端到端加密附件，2026-12-25 升级定稿，取代 v1 中「E2EE 禁止附件」）

> 目标：E2EE 会话的附件先由客户端用**线程 AES-256-GCM 密钥**加密，再把密文直传 OSS；OSS 只存密文。文件名、原 MIME、原始字节一起封装加密（文件名隐私）。服务端不解析内容、不校验明文类型，只校验签发凭证、objectKey、声明大小、权限位。
> 明文（非 E2EE）会话的附件完全沿用 v1（presign 明文直传 / 旧 multipart）。

### v2.0 范围

- **明文会话**（`encryptionMode != "e2ee"`）：沿用 v1。`purpose=thread` 仅明文新会话首图（`kind=image`，mime `image/jpeg|image/png|image/webp`）；`purpose=message` 按权限位明文直传；`file` 类型签名 GET 带 `response-content-disposition=attachment`。
- **E2EE 会话**（`encryptionMode == "e2ee"`）：**只允许加密附件**（`purpose=message`，需 `threadId` 属于该 deviceId 且对应 `filePermission*` 已开启）。不再接受明文附件或 multipart 文件上传；旧的「E2EE 会话拒绝附件」限制已移除，改为「E2EE 会话必须带合法 `attachmentNonce` 的加密附件」。
- **E2EE 新会话首条消息**（`POST /api/feedback/threads/e2ee`）仍只支持文本；新会话初始所有 `filePermission* = 0`，需管理员在后台开启对应权限后，再通过消息接口发送加密附件。`purpose=thread` 不支持加密首图（v2.0）。

### v2.1 线程密钥与加密算法（与现有文本加密完全一致）

- 线程密钥：创建 E2EE 会话时随机生成的 **AES-256 (32 字节)** 密钥；管理员用 RSA-OAEP-256 私钥解开封套里的线程密钥。附件加密**复用同一把线程密钥**。
- 算法：**AES-256-GCM**；`nonce` 每个附件独立随机 **12 字节**，通过 `attachmentNonce` 以**标准 Base64（带 = 填充）**传输。
- 密文格式：`ciphertext = AES-GCM 输出（密文 || 16 字节认证 tag）`，即：
  - WebCrypto：`crypto.subtle.encrypt({name:"AES-GCM", iv: nonce12}, threadKey, bundleBytes)` 的结果直接作为待上传字节；
  - iOS CryptoKit：`sealedBox.ciphertext + sealedBox.tag`；
  - Android：`Cipher.getInstance("AES/GCM/NoPadding").doFinal(...)` 输出。
- 被加密的对象不是裸文件，而是下面的 **MVFB v1 附件封装**。因此密文字节数 = `9 + headerLen + 原始文件字节数 + 16`。**presign 的 `size` 是最终 PUT 的密文字节数**（不是原始文件大小），并且该密文长度要计入权限位/大小上限（见 v2.3）。

### v2.2 MVFB v1 附件明文封装（文件名 + MIME + 原始字节，整体加密）

加密前的 bundle 明文布局（多字节整数一律**大端 big-endian**）：

| 偏移 | 长度 | 内容 |
|---|---|---|
| 0 | 4 | ASCII 魔数 `MVFB`（字节 `4D 56 46 42`） |
| 4 | 1 | 版本号 `0x01` |
| 5 | 4 | `headerLen`：header JSON 的 UTF-8 字节数，uint32 big-endian |
| 9 | headerLen | header JSON 文本（UTF-8，无 BOM） |
| 9 + headerLen | 剩余全部 | 原始附件字节（明文 payload，不截断/不再压缩） |

header JSON 字段（必填）：

```json
{"name":"photo.jpg","mime":"image/jpeg","type":"image","size":123456}
```

- `name`：展示用原始文件名（建议只保留 basename，去掉路径，≤255 字符；任意 Unicode）。
- `mime`：原始明文 MIME（小写，如 `image/jpeg`、`video/quicktime`、`application/pdf`）。
- `type`：`"image" | "video" | "file"`，必须与提交消息时的 `attachmentType` 一致；服务端只按声明的 `attachmentType` 做权限位/UI 类型，不解析内容。
- `size`：原始 payload（原始文件）字节数，必须等于 `bundle总长 - (9 + headerLen)`。
- JSON 序列化请紧凑输出（不要换行/缩进；解析端不依赖空白）。headerLen 必须与 UTF-8 字节数一致（不是字符数）。

示例（示意，非精确长度）：`4D 56 46 42 | 01 | 00 00 00 3A | 7B 22 6E 61 6D 65 22 3A ... 7D | <原始文件字节>`。
解密端必须校验：magic=`MVFB`、version=`1`、`9 + headerLen <= bundle长度`、JSON 可解析、`name/mime/type/size` 字段合法、`size === payload长度`；任一不符视为解密/解析失败。

### v2.3 用户端流程（E2EE 会话发送加密附件）

1. 构造 `bundleBytes`（MVFB v1）→ 用线程密钥 + 随机 12 字节 nonce 做 AES-256-GCM → 得到 `cipherBytes`（长度 = bundle 长度 + 16）。
2. **presign**：`POST /api/feedback/attachments/presign`（JSON）：

```json
{ "deviceId": "...", "purpose": "message", "threadId": 123, "kind": "image", "filename": "photo.jpg", "mime": "application/octet-stream", "size": 123907 }
```

   - `threadId` 必须是该 `deviceId` 的会话；会话必须是 `e2ee`。
   - `kind`：声明类型，`image | video | file`；对应权限位必须开启：`image → filePermissionImage`、`video → filePermissionVideo`、`file → filePermissionFile`。
   - **`mime` 必须为 `"application/octet-stream"`**（不透明密文；不得发送真实 MIME，真实 MIME 在加密 header 里）。`filename` 仅作申请占位，可传原名或省略，服务端不落库/不使用。
   - **`size` = `cipherBytes.length`（密文字节数，含 tag 与封装头）**，必须是整数且 ≤ 对应上限：`image` ≤ 3MB；`video` ≤ min(`videoMaxMB`, 60)MB；`file` ≤ min(`fileMaxMB`, 60)MB。单次 PUT 硬上限 60MB，权限配置超过 60MB 时按 60MB 截断。
   - 返回：`{ objectKey, uploadUrl, method:"PUT", headers:{"Content-Type":"application/octet-stream"}, expiresAt }`；E2EE 的 `objectKey` 固定以 `.bin` 结尾：`feedback/yyyyMM/<uuid>.bin`。上传 URL 有效期 10 分钟，仅 https。
3. **PUT**：把 `cipherBytes` 作为 body 原样 PUT 到 `uploadUrl`，只带返回的 `headers`（`Content-Type: application/octet-stream` 必须与签名一致），不要加 `Authorization`；OSS 返回 200 即成功。
4. **提交消息**：`POST /api/feedback/threads/:id/messages`（JSON）：

```json
{ "deviceId": "...", "attachmentKey": "feedback/202612/<uuid>.bin", "attachmentNonce": "<base64 12字节 nonce>", "attachmentType": "image" }
```

   - 纯附件：不要带 `body`，也不要带文本的 `ciphertext`/`nonce`（二者省略或空串）。
   - 文本 + 附件：在以上字段基础上再加文本密文 `ciphertext`、`nonce`（沿用现有文本加密；文本 nonce 与 `attachmentNonce` 必须各自独立随机生成，不能复用）。
   - `attachmentKey` 必须等于 presign 返回的 `objectKey`；`attachmentNonce` 必须是标准 Base64 解码后 **12 字节**；`attachmentType` 必须与 presign 的 `kind` 一致。**没有 `attachmentName` 字段**（名字在加密 header 内）。
   - E2EE 会话中仍禁止非空明文 `body`、禁止 multipart 文件；发送 `body` 会返回 400。
5. 服务端校验（失败均返回 4xx 中文可读信息、不落任何消息、不核销凭证）：
   - `feedback_uploads` 中存在该 `objectKey`、`device_id` 相同、`purpose=message`、`used_at IS NULL`、`expires_at > now`；`kind === attachmentType`；`mime === application/octet-stream`；
   - 权限位与 `kind` 匹配，`upload.size` ≤ 上限；
   - 对 OSS `HEAD`：对象存在、`Content-Length === 申请时 size`、`Content-Type` 为 `application/octet-stream`。**不检查明文类型/内容**（服务端拿不到明文）。
   - 成功后在事务内插入消息并 `UPDATE feedback_uploads SET used_at = now WHERE object_key=? AND used_at IS NULL`（只能使用一次；并发重复提交只有一个成功）。
6. 服务端入库：`attachment_path = objectKey`、`attachment_size = HEAD Content-Length（密文字节数）`、`attachment_type = attachmentType`（声明值）、`attachment_name = ""`、`attachment_nonce = attachmentNonce`、`attachment_encrypted = 1`、消息 `encryption_mode='e2ee'`；纯附件消息的文本列 `ciphertext=''`、`nonce=''`、`body=''`。

### v2.4 `messageItem` 附件字段（用户端 / 管理端相同）

| 字段 | 说明 |
|---|---|
| `attachmentUrl` | OSS 对象：**短时（1 小时）https 签名 GET 绝对 URL**，只指向密文（E2EE 附件取到的也是密文，不能直接当图片/视频 URL 用）；旧本地附件仍为 `/api/feedback/attachments/<name>`；无附件为 `""` |
| `attachmentName` | 旧明文附件：原始文件名；**加密附件为 `""`**（真实名字在加密 header，客户端解密后显示；缺失时可显示「附件」） |
| `attachmentSize` | OSS 对象字节数；加密附件 = 密文字节数（= 申请时 size） |
| `attachmentType` | `image | video | file`（加密附件为提交时的声明 `attachmentType`，用于 UI/权限） |
| `attachmentNonce` | 加密附件：12 字节 GCM nonce 的标准 Base64；非加密附件 / 无附件：`""` |
| `attachmentEncrypted` | 布尔；E2EE 加密附件为 `true`，明文附件与旧数据为 `false` |

文本字段 `ciphertext`/`nonce`/`encryptionMode` 语义不变（只描述文本）；纯附件 E2EE 消息的 `ciphertext=""`、`nonce=""`、`encryptionMode="e2ee"`。
客户端展示加密附件：用线程密钥解密 `GET attachmentUrl` 得到的密文字节（AES-GCM，`iv=base64decode(attachmentNonce)`，密文=密文||tag16）→ 得到 MVFB bundle → 解析 `name/mime/type/size` 与原始字节 → 按 `attachmentType` 显示/下载。

### v2.5 管理员端：加密解密展示 + 加密回复（含附件）

- **解密展示**：管理员私钥解出线程密钥后，对 `attachmentEncrypted=true` 的消息不能直接把 `attachmentUrl` 塞进 `<img>/<video>`。管理后台走同源管理员接口 `GET /api/admin/feedback/attachments/object?key=<objectKey>`（需管理员 Bearer；只允许读取被消息引用且 `attachment_encrypted=1` 的对象，返回 `application/octet-stream` 密文字节、`Cache-Control: no-store`）→ 用 `attachmentNonce`（12 字节）做 AES-GCM 解密 → 校验 MVFB v1 → 用解密出的 `mime` 创建 `Blob` / `URL.createObjectURL` → `<img>` / `<video controls>`；`file` 类型或不在安全内联白名单内的 MIME（html/svg/js 等）一律用 Blob URL 的 `<a download="name">` 下载，不内联渲染。明文会话的 OSS 附件仍直接用 `attachmentUrl`。
- **管理员加密回复（带附件）**：后台用同一把线程密钥、同样的 MVFB v1 封装 + AES-256-GCM（独立随机 12 字节 nonce）加密文件；上传流程与用户端相同：
  1. `POST /api/feedback/attachments/presign`（管理员带自己的管理员令牌调用；`deviceId` 填该会话的 `thread.deviceId`，`purpose:"message"`, `threadId`, `kind`, `mime:"application/octet-stream"`, `size: ciphertextBytes.length`, `filename` 占位）。**同样受该会话对应权限位与大小上限约束**（管理员需先在后台右侧开启对应「允许发送图片/文件/视频」）。
  2. 把密文字节 PUT 到返回的 `uploadUrl`（headers 带 `Content-Type: application/octet-stream`）。
  3. `POST /api/admin/feedback/threads/:id/messages`（管理员 Bearer）：

```json
{ "ciphertext": "<可选：文本密文 base64>", "nonce": "<可选：文本 nonce base64 12字节>", "attachmentKey": "feedback/202612/<uuid>.bin", "attachmentNonce": "<base64 12字节>", "attachmentType": "image" }
```

  - 纯附件回复：省略 `ciphertext`/`nonce`（或空串），不能带明文 `body`；文本+附件：三个 nonce/密文各自独立。返回的 `message` 与 `messageItem` 字段同上（`sender="admin"`、`attachmentEncrypted=true`、`attachmentNonce`、`attachmentUrl` 为密文签名 GET URL）。上传凭证仍按会话的 `device_id`、`purpose=message`、`kind=attachmentType`、未使用、未过期校验并核销。

### v2.6 明文会话 / 旧数据兼容 / 清理

- 明文会话：继续 v1（presign 明文直传或旧 multipart）；`messageItem.attachmentEncrypted=false`、`attachmentNonce=""`；`file` 类型明文附件的 OSS 签名 GET URL 带 `response-content-disposition=attachment`。
- 旧本地附件（`/api/feedback/attachments/<name>`）、旧 multipart 路由、旧数据字段全部不变；增量迁移只新增 `feedback_uploads` 表与 `feedback_messages.attachment_nonce / attachment_encrypted` 列。
- 清理不变：30 天清理删除会话时，OSS 对象（`attachment_path` 匹配 objectKey 白名单）调用 OSS DeleteObject，本地文件仍 `fs.unlink`，失败不阻塞；控制台生命周期规则由用户自行配置。

### v2.7 安全加固（服务端已实现）

- `feedback_uploads`：`object_key` 唯一、`device_id`、`purpose`、`kind`、`mime`、`size`、`expires_at`、`used_at`；提交时校验同 device / 用途 / 未使用 / 未过期，成功入库事务内核销 `used_at`。
- `objectKey` 严格白名单正则：`^feedback/[0-9]{6}/[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|[a-z0-9]{1,10})$`（加密附件固定 `.bin`）；不接受任意 key / 路径穿越。
- 明文附件 HEAD 校验 `Content-Length === 申请 size` 且 ≤ 上限，类型按扩展名/Content-Type 白名单（image 仅 jpeg/png/webp；video 仅 mp4/quicktime/webm；file 拒绝 html/svg/js 等可执行类型）；加密附件 HEAD 只校验存在、长度一致、`Content-Type=application/octet-stream`，不解析明文。
- presign 每 device 10 次/分钟（滑动窗口，超出返回 429 `RATE_LIMITED`）；PUT 预签名 10 分钟；GET 签名 1 小时；全部只签发 `https://` URL。
- AK/SK 只从服务端 env 读取，不下发客户端、不写日志、不入 git；signed URL 不写后端日志，管理后台不打印 signed URL。

## 6) 客户端验收（ios-dev / android-dev）

- 图片：选图 → presign(thread/message) → PUT → 提交 → 对方（管理员后台）能显示，自己消息里也能显示。
- 文件 / 视频：按各自现有能力走 presign(message, kind=file/video) → PUT → 提交 → 显示/下载正常；受对应权限位与大小限制。
- 失败提示：presign 被拒/OSS PUT 失败/超大小，要有中文可读提示，草稿不丢。
- 更新 UI 里的提示文案（如「上传中…」「上传失败，重试」），不要显示「通过服务器上传」类说法。
