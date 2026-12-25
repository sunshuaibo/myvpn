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
- E2EE 会话仍然禁止附件（服务端拒绝；附件是明文对象存储，不进端到端加密）。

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

## 6) 客户端验收（ios-dev / android-dev）

- 图片：选图 → presign(thread/message) → PUT → 提交 → 对方（管理员后台）能显示，自己消息里也能显示。
- 文件 / 视频：按各自现有能力走 presign(message, kind=file/video) → PUT → 提交 → 显示/下载正常；受对应权限位与大小限制。
- 失败提示：presign 被拒/OSS PUT 失败/超大小，要有中文可读提示，草稿不丢。
- 更新 UI 里的提示文案（如「上传中…」「上传失败，重试」），不要显示「通过服务器上传」类说法。
