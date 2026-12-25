# Android 反馈模块 · UI 评审与整改清单（对照 iOS 新版与设计基线）

| 项目 | 内容 |
|---|---|
| 评审角色 | UI 设计（`ui-design`） |
| 评审日期 | 2026-12-25（证据截止 **20:55:18**，代码快照 **T1 = 20:53:34**） |
| 评审对象 | Android `android/app/src/main/java/com/myvpn/android/Feedback.kt` 对应的反馈 UI（会话页 + 新建反馈 + 状态） |
| 对照基准 | ① 设计稿 `design/feedback-ui.png`、`design/feedback-chat-ui.png` 与只读 HTML；② 规范 `design/DESIGN_SPEC.md` **v1.1**（§13 跨端对照、§14 全状态）；③ iOS 新版 `App/Features/Feedback/FeedbackView.swift`（只读，代码级对照） |
| 证据 | Android 实拍 `_verify/android-shots/`；iOS 仅代码（CI 模拟器截图 artifact 本次未取得，见 §2.3） |
| 结论 | **新构建实拍 `zz-fb1/2/3`（20:52–20:53）与正式命名图 `50–55`（20:54–20:55）已实拍验证：状态栏裁切修好、会话头字号/发光点/状态行收敛、普通会话的「权限胶囊 + 明文脚注」、已读回执、管理员正在输入、聚焦描边、新版错误横幅、用户图片去壳、点暗工具提示全部到位。仍未闭环的高优先项：零会话误报「加载失败」（代码）、权限全开文案/视频与文件顺序/右下状态行（代码）、加载态红点（实拍 `zz-fb1/2`）、旧会话原始机型串（实拍 `zz-fb3`）、英文态验收（无新图）。表单空态假缩略图、无密钥/解密失败提示、EmptyHint、明文确认框等已在 T1 代码落盘但仍缺实拍。** |

---

## v1.2 状态更新（2026-12-25 21:18，正式销项）—— **以本节为准，§1–§11 中「未修/待实拍」字样均为 20:56 历史记录**

**新证据**：`_verify/android-shots-all/MANIFEST.md`（冻结 21:18）+ `10-feedback-01…45` 共 **45 张反馈状态真实截图**（构建 B/C；B=20:58–21:00、C=21:04:47；APK 52,281,067 B / sha256 `B7E62BB7…DC96`；截图来自 `_verify/android-shots/56–103`，全部 `adb exec-out screencap` 原始整屏）。代码已提交 `39e496e feat(android): align feedback UI/state with DESIGN_SPEC v1.1 and harden E2EE`；`Feedback.kt` 当前 mtime 21:20:32。`DESIGN_SPEC.md` 已同步升至 v1.2 状态口径。**反馈模块 v1.1 整改清单全部销项：**

| 旧编号 | 旧问题 | 新证据（`_verify/android-shots-all/`） | 新状态 |
|---|---|---|---|
| P0-1 | 状态栏裁切 | `zz-fb1/2/3`、`50–55`、`10-feedback-01…45` 全部时钟/图标完整 | **关闭（早已实拍）** |
| P0-2 | 空表单假缩略图 | `10-feedback-05-form-empty-zh.png`：无缩略图，上传槽撑满；`07` 才有真缩略图 | **关闭** |
| P1-1 | 零会话误报加载失败 | `10-feedback-01-welcome-empty-zh.png`：气泡图标 +「遇到问题了吗？」+「新建问题反馈」+「重新加载」；`04-load-fail-zh` 才是加载失败页 | **关闭** |
| P1-2 | 权限文案/工具顺序/右下状态行 | `19`（111 全开：图片、视频和文件 / 工具 图→视→文 / 可发送图片/视频/文件）、`21`（000）、`23`（001）、`24`（101）、`25`（110）、`26`（011）、`27`（010）、`28`（111 EN）、`33/34`（明文原因）；当前 `permissionNote`/`composerRightNote` 按真值表实现 | **关闭** |
| P1-3 | 加载态头部红点 | `10-feedback-02-loading-zh`：无红点无副标题；`03-slow-loading-zh` 追加「加载较慢，请检查网络」 | **关闭** |
| P1-4 | 旧会话原始机型串 | `10-feedback-35/41`：诊断卡「Android 模拟器 / Android Emulator」；`Display` 侧已归一（`DiagnosticCard`/弹层） | **关闭** |
| P1-5 | 英文态未验收/混排 | `10-feedback-42`（英文空表单五类型全英文）、`20`（英文普通会话：Connection failed / Diagnostics attached / Last error: Node handshake timed out）、`28`（111 EN）、`41`（E2EE EN roundtrip）；其余 EN 见 `99b` | **关闭** |
| P2-1 | 会话字号残留 | `Feedback.kt` 当前：头标题 15/副标题 10/胶囊 10；时间 8.5；署名 9/头像字母 9；E2EE 徽章 9；状态行 9；`FFooter #4D6358`；`10-feedback-19/36/45` 实拍层级接近 iOS | **关闭** |
| P2-2 | 诊断卡夹在首条消息后 | `10-feedback-19/45`：诊断卡固定在流末尾；MANIFEST 第 62/88 行明示 | **关闭** |
| P2-3 | 图标偏粗/偏大/+ 钮非 accent | 当前代码：返回 18、新建 + 14 accent、`Icons.Outlined.*` 全套（Image/AttachFile/Videocam/ErrorOutline/Wifi/Schedule…），发送 33 按钮；`10-feedback-05/19` 实拍 | **关闭** |
| P2-4 | 提交中按钮变暗 | `10-feedback-17-form-submitting-zh`：全亮渐变 + spinner +「提交中…」 | **关闭** |
| P2-5 | 选图仍用 GetContent | 当前代码 `PickVisualMedia()` + `PickVisualMediaRequest(ImageOnly/VideoOnly)`（707–736 行）；修复 | **关闭** |
| P2-6 | 小控件触控热区 | 圆形返回/新建/诊断完成已包 48dp；**但** `ToolButton` 31dp、发送 33dp、附件移除 22dp、错误条 × 32dp 仍直接以视觉尺寸 `clickable`，未见 `minimumInteractiveComponentSize` | **部分保留（唯一遗留，无障碍项，不阻塞视觉验收）**；主界面改版时一并给工具/发送/移除加 48dp 热区 |
| P2-7 | 次级色残留 | 当前 `FPlaceholder #61786D`（输入占位）、`FFooter #4D6358`、`FDanger #FF8B8B`、日期 `#52685E`、E2EE 脚注 `#6B9385`、`10-feedback-19/21` | **关闭** |
| P2-8 | 「已读」扩展未登记 | 已登记 DESIGN_SPEC §14.8；`_verify/android-shots/52-typing-read.png`、`53-typing-input.png`（构建 A 实拍「已读 20:50」）；MANIFEST 注 A 之后逻辑未改故未重拍 | **关闭（登记为扩展；iOS 后续对齐）** |
| P2-9 | 图片失败占位 | `10-feedback-29-chat-image-fail-zh`（暗底圆角 + 警示图标 +「图片加载失败，点击重试」）→ `30-chat-image-retry-ok-zh` 点击重试成功 | **关闭** |

**§7 销项表（D-1…D-18）**：全部由 `10-feedback-*` 新批次覆盖并实拍验证，包括此前未拍的 D-5 图片失败重试（29/30）、D-8 解密失败/无密钥（`37-e2ee-decrypt-fail`、`38-e2ee-nokey`）、D-11 明文二次确认（`13/14/15/16`：图片降级/无密钥/取密钥失败/取消保留草稿）、D-13 离线重连（`43-chat-offline`、`44-chat-reconnected`）、D-15 表单全套（`05–12、18`：空/已填/已选图/带图琥珀加密/纯文字 E2EE ready/500 字变红/无密钥/密钥服务不可用/提交中/提交失败）、D-17 新会话友好机型（`35/41`）。**唯一未单独出现在 `10-feedback-*` 清单的 D-9「新会话空消息 EmptyHint」**：代码在（`EmptyHint`），但无单独空消息截图，登记为补充回归项，不作为未关闭缺陷。

**同期文档勘误/归并**

1. **截图命名冲突**：§10 曾要求 `50-form-empty-zh`、`56-…` 等命名，实际 Android 负责人采用 `_verify/android-shots/56–103` 源文件 + `_verify/android-shots-all/10-feedback-01…45` 归档名。**以 `android-shots-all/MANIFEST.md` 为准**；§10 清单仅保留作回归对照，不再要求旧命名。
2. **编号分界**：本文件所有 `§13/§14` 均指 `DESIGN_SPEC.md`；新增的主界面规范 `ui-polish-android.md` 自带 §1–§7，不沿用 DESIGN_SPEC 编号，避免交叉错引。
3. **状态口径**：本文件头部表格、§1 结论、§4–§7 的「未修/待实拍/未验证」为 20:56 历史快照，已由本节表格替代；保留用于溯源，不再作为当前待办。
4. **旧错引**：§4 P0-1 曾写「新构建 `zz-fb1/2/3`、50–55」正确；`zz-*` 为开发自查图，已由正式 `10-feedback-*` 替代。旧 §2.2 表中 Feedback.kt T1 值（130,968 B @20:53:34）为当时快照，当前为 21:20 版（已含上述全部整改）。
5. **iOS 状态**：iOS T1 之后已提交 `e96188e feat(ios): align feedback states with DESIGN_SPEC v1.1`（21 点前），本文件 §8 对 iOS 的条目基于 20:49:32 快照，可能已有更新；待 iOS `ios-ui-screenshots` artifact 到场后另出 iOS 复核，不在本次 Android 结论内。

> 以下 §1–§11 为 20:56 版历史评审正文（保留溯源）。

---

> 阅读提示（历史）：Android 负责人正在并行整改（20:44→20:50 文件从 106,954 B 增到 130,320 B）。本评审严格区分三种状态，**不把「代码改了」当成「已修复」**：
> - **[已修复·实拍]**：最新构建截图可见，可销项；
> - **[代码已改·待实拍]**：T1 代码已有实现，但没有任何一张新构建截图证明，验收前不算关闭；
> - **[未修]** / **[部分修复]**：T1 代码或最新实拍仍存在。
> 上一版评审（20:41 截图 + 20:43 代码）中的状态栏裁切、会话头 17sp 标题等，已在 20:50–20:53 修复/改善；请勿把旧结论当现状。

---

## 1. 结论摘要

1. **表单 v2 是新做的最好部分**：旧版英文表单（`28-newform-en.png`：大文本域、类型胶囊没本地化、上传槽单行）已被 `40–45` 的重写取代——Hero「问题」accent、三列带图标类型胶囊、选中绿渐变、描述计数、联系方式提示、两列附件、诊断卡、隐私两句、禁用/可用渐变 CTA 都已对齐基线。`41-form-empty-zh-v2.png` 里唯一刺眼的是**空表单却显示一张带「截图预览」角标的假缩略图**（P0-2，代码已改待实拍）。
2. **新构建（20:52–20:55）把会话页的「粗」修掉了一大半**：状态栏时钟/图标完整（P0-1 已实拍销项）；会话头标题从 17sp 收到 15sp、在线点有光晕、状态行变暗变小、气泡 82% 宽/16·5 圆角、用户图片不再套假气泡框。正式命名图 `50–55` 进一步实拍了普通会话全套：权限胶囊下新增琥珀明文脚注「未启用端到端加密 · 消息由服务器加密存储」、用户气泡「已读 20:50」、管理员「管理员正在输入…」小气泡、输入框聚焦绿描边 + 光晕、新版红色错误横幅「管理员尚未开放文件发送权限」、发送后自动滚底。对比 20:41 的 `46/47` 与 20:53–20:55 的 `zz-fb3 / 50–55`，观感差距明显缩小。
3. **真正还没做完的是「状态」与「文案」**：零会话（首次使用）会落到「加载失败 / 请检查网络后重试」；普通会话整组附件权限的文案/顺序/右下状态行仍与 v1.1 真值表不一致；加载中头部显示红点 +「实时会话」；旧会话的诊断卡仍显示 `unknown Android SDK built for x86_64`，且诊断卡仍夹在首条消息后面而不是流末尾。
4. **已由 `50–55` 实拍销项的新状态**：明文脚注（含权限胶囊并存）、「已读」扩展回执、管理员正在输入、输入聚焦态、新版错误横幅、用户图片去壳、发送后滚动。**代码已落盘但仍无任何新构建截图的状态**：无密钥/解密失败琥珀提示条与异常脚注、明文提交二次确认框、新会话空消息 EmptyHint、图片加载失败可重试、空表单无假缩略图、描述满 500 字变红、新提交会话的友好机型。这些仍是验收缺口，不算「已修复」；下一轮实拍必须覆盖（§7、§10）。

---

## 2. 评审范围、证据与局限

### 2.1 时间线（同一天 2026-12-25，本地时间）

| 时间 | 事件 | 对本评审的意义 |
|---|---|---|
| 20:31–20:35 | 旧一轮实拍（`00–30`） | 只作「旧问题」与状态覆盖的补充证据；多张与文件名不符（见 2.4） |
| 20:39–20:41 | 新一轮命名实拍 `40–49`（表单 v2、E2EE 创建/回复/输入、诊断弹层、选图器） | **正式实拍证据集**；`46–49` 是重写后 E2EE 真机往返 |
| 20:46:08 | `zz-current.png`（Android 修复中自查图） | 与 `49` 几乎相同；状态栏仍裁切 |
| 20:46:15–38 | `zz-launcher*.png`、`zz-top-crop.png`（自查裁切图） | 显示同一模拟器桌面状态栏是完整的（1080×170 裁切里「8:46」完整），佐证裁切是 App 窗口/Insets 问题而非模拟器 |
| 20:40–20:53:34 | Android 代码连续整改（106,954 → 130,320 → 130,968 B） | **T1 代码快照 = 20:53:34**，新增大量状态实现；不得与 20:41 截图混用 |
| 20:49:32 | iOS `FeedbackView.swift` 更新（109,594 B） | iOS 侧 T1 快照；会话头已改为按 socket 状态显示、会话列表 sheet 已绑定 |
| 20:52:07–20:53:22 | 新构建自查实拍 `zz-launch.png`、`zz-fb1.png`、`zz-fb2.png`、`zz-fb3.png` | **新构建**：状态栏完整；`zz-fb1/2` 为加载中/慢加载；`zz-fb3` 为 E2EE 会话 |
| 20:54:42–20:55:18 | 新构建正式命名实拍 `50-normal-chat-v2`、`51-normal-top-v2`、`52-typing-read`、`53-typing-input`、`54-after-send`、`55-tool-hint` | **新构建普通会话全套**：权限胶囊+明文脚注、已读、正在输入、聚焦、错误横幅、发送后；`51` 仍见诊断卡在首条消息后 |
| 截至 20:56 | `_verify/ios-artifacts/` 仍只有 19:02 的旧产物 | iOS 新版模拟器截图未取得（2.3） |

### 2.2 文件指纹（sha256 前 12 位，供复核）

| 文件 | 大小 (B) | 修改时间 | sha256-12 |
|---|---|---|---|
| `android/.../Feedback.kt`（T1，20:50:46 中间版 130,320 B `dc7957912993` 之后仅 +648 B，标红项复核未变） | 130,968 | 20:53:34 | `9fbcb5874e1f` |
| `App/Features/Feedback/FeedbackView.swift`（T1） | 109,594 | 20:49:32 | `61cfeb48c92c` |
| `design/feedback-ui.png`（基线，只读） | 385,152 | 16:51:50 | `aea2e61e5a07` |
| `design/feedback-chat-ui.png`（基线，只读） | 405,789 | 17:55:59 | `168f33777add` |
| `_verify/android-shots/41-form-empty-zh-v2.png` | 772,792 | 20:40:17 | `5bf68272f20a` |
| `_verify/android-shots/44-form-image-selected-zh.png` | 775,991 | 20:40:46 | `a78bffce49a5` |
| `_verify/android-shots/45-form-filled-zh.png` | 774,890 | 20:40:59 | `c87f5bcfa688` |
| `_verify/android-shots/46-e2ee-created-real.png` | 422,866 | 20:41:08 | `60c481d82aa9` |
| `_verify/android-shots/47-e2ee-admin-reply.png` | 482,351 | 20:41:17 | `3d52609d0235` |
| `_verify/android-shots/48-e2ee-typing.png` | 523,322 | 20:41:27 | `6b9bab0c54bb` |
| `_verify/android-shots/21-allpermissions.png` | 461,845 | 20:34:28 | `6d741e918d6b` |
| `_verify/android-shots/25-tool-hint.png` | 424,845 | 20:34:58 | `f1b41f6886ac` |
| `_verify/android-shots/30-regress-connected.png` | 628,088 | 20:35:55 | `aa9d8ec65400` |
| `_verify/android-shots/zz-current.png` | 527,806 | 20:46:08 | `ed0673662a88` |
| `_verify/android-shots/zz-fb1.png` | 282,898 | 20:52:20 | `3693b5cd8cc3` |
| `_verify/android-shots/zz-fb2.png` | 293,500 | 20:52:45 | `9178254772c4` |
| `_verify/android-shots/zz-fb3.png` | 561,861 | 20:53:22 | `5e8ecfd8cb13` |
| `_verify/android-shots/50-normal-chat-v2.png` | 614,685 | 20:54:42 | `eef39e33be58` |
| `_verify/android-shots/51-normal-top-v2.png` | 677,582 | 20:54:50 | `c56cb2b7186a` |
| `_verify/android-shots/52-typing-read.png` | 624,326 | 20:54:56 | `0c04a003c20a` |
| `_verify/android-shots/53-typing-input.png` | 514,879 | 20:55:05 | `e694766913b6` |
| `_verify/android-shots/54-after-send.png` | 631,209 | 20:55:12 | `9c62fd22d998` |
| `_verify/android-shots/55-tool-hint.png` | 632,846 | 20:55:18 | `514f0fb932d1` |

> 代码在评审期间持续变化；T1 之后的改动不在本报告覆盖范围。所有引用的函数名以 T1 源码为准，行号可能随编辑漂移，故以符号名为准。

### 2.3 iOS 模拟器截图：本次未取得

- 任务指定的 CI artifact `ios-ui-screenshots` 由 iOS 负责人触发/下载；截至 20:55 工作区**没有**该 artifact，也没有任何 `feedback-*` 的 iOS 新版截图。
- 本地 `_verify/ios-artifacts/ios-ui-test-results`（xcresult，19:02:40）是更早一次 run。解包 `Data/` 后仅两张 JPEG（1206×2622）：一张是 MyVPN 首页（未连接、底部 4 Tab），一张是「节点」列表页——**都不含问题反馈页**，不能作为反馈 UI 的 iOS 实拍。已核对、不纳入 Android 对照证据。
- 因此本报告的 iOS 对照是**代码级**（SwiftUI 里的显式 pt/色值/布局常量，可与 Android sp/dp 一一对应，精度足够判定字号/颜色/文案/顺序差异）；**视觉观感（阴影、连续圆角、毛玻璃、SF Symbols 光学粗细）未经 iOS 实拍核验**。iOS artifact 到位后应补一轮并排审阅，重点复核：会话头实际观感、气泡内时间叠放、图片气泡去壳后的阴影、描述/联系方式的玻璃卡观感。
- iOS 代码在评审期间也有变动：20:43 版头部曾是写死在线文案、`showThreadList` 无 sheet；**20:49:32 T1 已修**（`socketSubtitle` 按连接态、`.sheet(isPresented: $showThreadList)` 已绑定）。凡旧快照问题不列入本报告。

### 2.4 证据质量与命名问题

- 实拍分辨率 1080×2400，约 411dp 宽（密度 ≈2.625），与 iOS 常见 393–430pt 接近，字号换算可直接比。
- **文件名与内容不符的两张**（不得当作反馈状态证据）：
  - `10-normal.png`：实为 App 首页 + 系统通知权限弹窗（「Allow MyVPN to send you notifications?」），不是普通反馈会话；
  - `16-closed.png`：实为「设置」页截图，不是「会话已关闭」状态。
- `28-newform-en.png`、`27-normal-en.png`、`30-regress-connected.png` 是 20:35 之前的英文态，**早于表单 v2 重写（40–45）与 T1**；只能证明「旧构建英文态有中英混排」，不能证明新构建仍如此。新构建没有英文截图（验收缺口）。
- `20-allpermissions.png`、`21-allpermissions.png` 文件名都叫 allpermissions，但 `20` 实为 E2EE 会话（附件被锁），只有 `21` 是普通会话全权限（三工具亮、琥珀胶囊、状态行「文件权限已开启」）。引用时须区分。
- `24-after-submit.png` 是 20:34 的普通会话（当时 E2EE 自动创建尚未接通，无加密徽章），不能代表 T1 的提交成功去向；T1 提交默认走 E2EE 或二次确认。
- 自查图 `zz-*` 不是正式状态命名截图，但时间最新、是真实模拟器截图，可作为「最新构建现状」证据；正式验收仍需按 §7 重拍。

---

## 3. 总评（实拍 vs 基线 vs iOS 新版）

| 维度 | 设计基线 | iOS 新版（T1 代码） | Android 最新构建实拍 | 评级 |
|---|---|---|---|---|
| 表单·版式与视觉 | `feedback-ui.png` | Hero 27 heavy、卡 13/19、深框在 iOS 被做成玻璃卡（偏离基线） | v2 重写后：gutter 22 / Hero 28 / 玻璃卡 16·16·15 / 深框 α.52 / 三段渐变 CTA / 52 高（`41/44/45` 旧 v2 已很接近，T1 又对回基线数值） | **A−**（结构/层级已达标；空态假缩略图待新实拍销项） |
| 会话·结构 | `feedback-chat-ui.png` 左 | 返回 + 标题 + 副标题 + 类型胶囊 + 列表/新建两圆钮；气泡、诊断卡、权限/明文/加密脚注、输入栏、状态行 | 返回 + 标题 + 副标题 + 类型胶囊 + 一个「+」；气泡/诊断卡/脚注（T1 新增明文与异常脚注）/输入栏/状态行；`zz-fb3` 头部与状态行明显收敛 | **B+**（结构齐；字号残留偏大、诊断卡位置、+ 钮图标未对齐） |
| 会话·E2EE 呈现 | 绿色徽章 + 绿色脚注 | 徽章/脚注；无密钥时行内方括号占位 + 琥珀脚注；明文会话权限胶囊 + 明文脚注 | 徽章 ✓；T1 新增异常琥珀提示条+琥珀脚注（无实拍）；明文脚注（无实拍） | **A−（代码）/ 未实拍** |
| 状态完整性 | 基线未画，v1.1 §14 定义 | 加载/空/错误/无密钥/离线多数有；缺空会话提示、慢加载提示、图片重试、Typing、已读 | T1 代码覆盖最全（含慢加载实拍、EmptyHint、Typing、已读、图片重试、明文确认、500 字变色、离线禁发）；**空列表仍误报加载失败**、加载中红点 | **B**（代码广度 A−，闭环 C；零会话 bug 拉低） |
| 文案一致性 | §9 / §14.4 | 权限真值表/明文脚注/状态行已按 v1.1 口径 | 附件全组仍用旧顺序；右下状态行旧逻辑；英文态未验收 | **B−** |
| 次级文字/图标精度 | 小字 8–10、线性图标 | SF Symbols 17/13/12、8–9pt 元信息 | 元信息仍普遍大 0.5–1.5sp；Rounded 实心图标偏粗；返回 21dp、+ 19dp、发送 16dp | **B−** |
| 安全区/系统栏 | 设计稿 9:41 完整 | ZStack 忽略安全区 + VStack 自动避让 | **20:53 新构建 `zz-fb1/2/3` 状态栏完整（已修复）**；旧 `41–49` 仍裁切 | **已修复（以新图为准）** |

---

## 4. P0 级（阻断验收 / 首屏破相 / 误导用户）

### P0-1 状态栏时钟与系统图标被纵向裁切 —— **[已修复·实拍，20:53 销项]**

| 项 | 内容 |
|---|---|
| 旧证据 | `41/44/45/46/47/48/49`、`30`、`24`、`zz-current`：顶部 1080×2400 截图里时钟只露下半截（「8:41」像「0.41」）、Wi‑Fi/信号/电池同被横向切掉上半；`zz-launcher2-top.png` 同一模拟器桌面状态栏完整（可读「8:46」+ 盾牌），排除模拟器本身问题 |
| 对照 | 设计稿状态栏完整显示 9:41；iOS 背景 `.ignoresSafeArea()`、内容在安全区内自动避让；§13.1 第 7 条 |
| 修复情况 | T1 `FeedbackScreen` 根 `Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.ime)))`；**新构建 `zz-fb1/2/3`（20:52–20:53）与正式图 `50–55`（20:54–20:55）状态栏「8:52 / 8:53 / 8:54 / 8:55」、Wi‑Fi、信号、电池完整可见**，顶部是多出一条与页面背景衔接的绿色安全区 |
| 结论 | **关闭**。但正式命名图集 `40–49` 仍是旧构建（裁切），必须用新构建重拍；任何后续改动如再动 `MainActivity` 主题/Insets，需回归此项 |
| 验收截图 | 新 `form-empty-zh`、`chat-e2ee`、`settings` 顶部时钟完整；三键导航与手势导航各一张 |

### P0-2 空表单显示「已选截图预览」的假缩略图 —— **[代码已改·待实拍]**

| 项 | 内容 |
|---|---|
| 证据 | `41-form-empty-zh-v2.png`（空表单）、`40`、`44/45`（无图/有图对比）：未选任何图片时，附件卡左侧仍渲染 112×108 的示意缩略图（绿条 + 空框骨架）并在左下角标「截图预览」，右侧才是「添加图片」槽。用户会误以为已经附带了一张截图 |
| 对照 | 基线 `feedback-ui.png` 画的是**已选态**；§5.5 未选图【补充】：「**只显示上传槽，横向撑满卡片（或保持同高 108）**」；iOS 新版 `attachmentCard`：`if !attachments.isEmpty { attachmentPreview }`，空态只有上传槽撑满；§14.3 F-03/F-08 |
| 改法（T1 已落盘） | `FormAttachmentCard`：`if (image != null) { FormAttachmentThumb(...) }`，`FormUploadSlot(modifier = Modifier.weight(1f))` 自动撑满 |
| 现状 | T1 代码已改；**20:40–20:41 之后没有任何表单新截图**，无法确认新构建视觉 |
| 验收截图 | 新 `form-empty-zh`：附件卡内**没有**缩略图、没有「截图预览」角标；只有一枚横向撑满卡片的虚线槽（高 108、主字「添加图片」）。选图后出现 112×108 真图 + 角标 + × + 「更换图片」 |

---

## 5. P1 级（状态错误 / 文案与规范冲突 / 明显跨端差距）

### P1-1 零会话（首次使用）被显示成「加载失败」—— **[未修·T1 代码仍存在]**

- **位置**：`FeedbackScreen` 的 `when` 分支（T1 第 905 行附近 `else -> FeedbackLoadError(message = error, …)`）。
- **触发**：`loadInitial()` 成功返回、`threads` 为空、`activeThread == null`、`error == null`、`loadFailed == false`。此时落入 `else`，渲染 `FeedbackLoadError(message=null)` → 图标 + 标题「加载失败」+「请检查网络后重试」+「重新加载」。首次安装 / 清数据 / 还没有任何反馈的用户，一进反馈就被告知网络出错。
- **对照**：iOS `content` 在 `didLoad && !showNew && activeThread == nil` 时显示 `startView`（气泡图标 36 accent、标题「遇到问题了吗？」18 bold、说明 12 muted、「新建问题反馈」渐变按钮 44 高 +「重新加载」）——空态是欢迎与入口，不是错误；§14.2.2 空态表、§14.3 F-02。
- **改法**：
  1. 增加独立 `WelcomeEmpty` 组件（照 §14.2.2 / iOS startView 值），条件：`!loadFailed && error == null && threads.isEmpty() && activeThread == null && !showNew`；
  2. 只有 `loadFailed == true`（或 `error != null` 且无任何可展示数据）才走 `FeedbackLoadError`；
  3. 「新建问题反馈」按钮 → `openNewFeedback()`；「重新加载」→ `loadInitial(); refreshE2EEStatus()`。
- **验收**：mock 返回 `threads: []` 且 HTTP 200 的截图：显示「遇到问题了吗？/ 新建问题反馈」，不出现「加载失败」；再 mock 500：才显示「加载失败/重新加载」。两条都要截图。
- **备注**：`zz-fb1/2` 的加载失败分支未触发，不能作为已修证据；该 bug 是代码路径确定存在，非推测。

### P1-2 附件权限文案、工具顺序、右下状态行仍未对齐 v1.1 真值表 —— **[部分修复·T1]**

**实拍对照**

| 项 | 设计 / v1.1 / iOS 新版 | Android 实拍与 T1 代码 | 判定 |
|---|---|---|---|
| 全关胶囊 | 管理员尚未开放附件 · 当前仅支持文字消息 | `24-after-submit` 旧实拍：「管理员尚未开放附件发送」（旧）；T1 `permissionNote` 已改「管理员尚未开放附件 · 当前仅支持文字消息」 | T1 已修，待实拍 |
| 仅图片 | 管理员已允许发送图片 · 文件发送未开启 | 旧 `11/13/30` 与**新构建 `50/54/55`** 均显示「管理员已允许发送图片 · 文件发送未开启」✓，工具 图片亮 / 文件暗 / 无视频 ✓，右下「文件权限未开启」✓ | 一致（新旧构建都过） |
| 图片+文件 | 管理员已允许发送图片和文件（≤{fileMaxMB}MB） | T1：`管理员已允许发送图片和文件（≤${maxMB}MB）` ✓ | T1 一致（旧实拍未覆盖） |
| 全开 | **管理员已允许发送图片、视频和文件**（顺序 图→视→文） | `21-allpermissions.png`（旧构建）：「管理员已允许发送图片、文件、视频」；T1 20:53:34 中文仍是 `"管理员已允许发送图片、文件、视频"`，英文 `"images, files and videos"`；新图 `50–55` 只覆盖「仅图片」权限，未复拍全开 | **未改**（仍旧顺序；需 111 新实拍） |
| 视频+文件（无图） | **管理员已允许发送视频、文件**（不写上限） | T1：`"管理员已允许发送文件和视频（≤${maxMB}MB）"`；英文 `"files (up to …) and videos"` | **未改** |
| 图片+视频 | 管理员已允许发送图片、视频 | T1 一致 ✓ | 一致（待实拍） |
| 仅视频 | 管理员已允许发送视频 | T1 一致 ✓ | 一致（待实拍） |
| 仅文件 | 管理员已允许发送文件（≤{fileMaxMB}MB） · 图片发送未开启 | T1 一致 ✓ | 一致（待实拍） |
| 工具顺序 | **图片 → 视频（仅授权且非 E2EE 时出现）→ 文件**；视频未授权不占位 | `21`：三枚顺序 图片、回形针、摄像机；T1 `FeedbackComposer` 仍依次 `ToolButton(Image)`、`ToolButton(AttachFile)`、`if (canVideo) ToolButton(Videocam)` | **未改**（视频仍在最后） |
| 右下状态行（普通会话） | 全关/仅图片 →「文件权限未开启」；仅视频→「可发送视频」；仅文件→「可发送文件」；图+文→「可发送图片/文件」；图+视→「可发送图片/视频」；视+文→「可发送视频/文件」；全开→「可发送图片/视频/文件」 | `21`：「文件权限已开启」；T1 仍是 `if (thread.filePermissionFile) "文件权限已开启" else "文件权限未开启"`；例如仅图片时正确显示未开启，但仅视频（file=false, video=true）会显示「文件权限未开启」、全开只显示「文件权限已开启」 | **未改** |
| E2EE 覆盖 | 不显示琥珀胶囊；图片/文件暗、视频不显示；右下「端到端加密已启用」 | `46/47/zz-fb3`：无琥珀胶囊 ✓、图片/回形针暗 ✓、无视频 ✓、右下「端到端加密已启用」✓ | 一致 |

- **依据**：§14.4 真值表（8 组合完整中英文）、§6.4、iOS 新版 `permissionSummary` / `composerRightNote`（顺序 图片、视频、文件）。
- **改法**：① `permissionNote` 的 `img && file && video` 改为「管理员已允许发送图片、视频和文件」/ "Support has enabled images, videos and files"；`file && video` 改为「管理员已允许发送视频、文件」/ "Support has enabled videos and files"；英文列表顺序统一 images→videos→files。② `FeedbackComposer` 工具顺序改为 图片、`if (canVideo) 视频`、文件。③ 右下状态行按 `composerRightNote` 逻辑：E2EE→端到端加密已启用；否则构建 allowed 列表 `[图片,视频,文件]`；若列表为空或既无文件又无视频 →「文件权限未开启」；否则「可发送」+ 以「/」连接。
- **验收**：至少截 000 / 100 / 001 / 111 / 101 五组；111 必须看到三枚工具顺序为 图片、摄像机、回形针，胶囊「图片、视频和文件」，右下「可发送图片/视频/文件」。

### P1-3 初始加载态头部显示**红点** +「实时会话」—— **[未修·新构建实拍可见]**

- **证据**：`zz-fb1.png`（20:52:20 加载中）、`zz-fb2.png`（20:52:45 慢加载）顶部：返回钮 +「问题反馈」+ 一个**粉红/红色小圆点** +「实时会话」；内容区是 spinner +「正在加载反馈…」/「加载较慢，请检查网络」。同一构建连上后 `zz-fb3` 才变绿点 +「管理员在线 · 实时会话」。
- **问题**：`socketState == Idle`（还没有会话、还没开始连接）被 `liveDot` 的 `else -> Color(0xFFFF8B8B)` 染成错误红，副标题还是「实时会话」。冷启动第一眼就是「红点 + 实时会话」，像掉线/异常；与 iOS 新版加载时只显示居中标题 + 返回（无状态点、无副标题）不一致。
- **对照**：§14.6 C-15：圆点三态 在线 accent / 连接中 `#E0C786` / 断开 `#FF8B8B`；Idle 不属于任何连接态，应**不显示圆点**或中性 `#61766D`。加载阶段（`loading==true && activeThread==null`）头部应为无状态版本。
- **改法**：`FeedbackScreen` 在 `loading && activeThread == null` 时改渲染 `FeedbackFormHeader(showAction = false, …)`（与 iOS 加载态一致，只保留返回 + 居中「问题反馈」）；或至少 `liveDot = if (socketState == Idle) null else …` 且 Idle 副标题不写「实时会话」（可空或「正在加载…」）。连接中 `#E0C786`、断开 `#FF8B8B` 保持。
- **验收**：冷启动加载中截图：头部无红点；慢加载同样；连上后绿点 +「管理员在线 · 实时会话」；断网重连中黄点 +「正在连接…/断开重连」文案。

### P1-4 旧会话/既有数据仍显示原始模拟器机型 `unknown Android SDK built for x86_64` —— **[部分修复·新会话已友好映射，旧数据仍原样可见]**

- **证据**：最新构建 `zz-fb3.png` 诊断卡正文第一行仍是 `unknown Android SDK built for x86_64 · Android 1.0.42 · 节点：US-Reality-186.244.214.24 · 最近错误：无`；旧实拍 `46/47`、`42`（诊断弹层）、`24/25` 同样出现原始串。
- **T1 已做**：新增 `fbDeviceModel()`（模拟器判定：model 含 sdk/emulator/emu64、hardware ranchu/goldfish、fingerprint generic、厂商 Genymotion →「Android 模拟器」/ "Android Emulator"；无厂商/型号以厂商开头 → 型号；空 →「安卓设备」），已接到 `FeedbackApi.create / createE2EE` 的 `deviceModel` 字段与 `DiagnosticsDialog`。E2EE 线程 `nodeName` 也已补进诊断卡（`zz-fb3` 可见「节点：…」）。
- **为何仍可见**：诊断卡正文读的是服务端 `thread.deviceModel`；像 `46` 那条 20:41 创建的旧线程，服务端已存下 `unknown Android SDK built for x86_64`，`zz-fb3` 重开仍原样显示。`fbDeviceModel()` 只影响新提交。
- **对照**：§6.3.6 / §14.8 明确「型号不得出现 unknown Android SDK built for x86_64 这类模拟器原始串，做友好映射『Android 模拟器』」，`zz-fb3` 为最新实拍仍违反。
- **改法**：在**展示侧**再做一次归一化：`DiagnosticCard` 与（服务端下发的）`thread.deviceModel` 先经 `friendlyDeviceModel(raw)`：若包含 `unknown`、`sdk built for`、`sdk_gphone`、`emulator`、`Android SDK` 等 →「Android 模拟器」；空 →「安卓设备」；其余原样。后端可另起数据清洗（非 UI 范围）。这样旧线程与新线程都干净。
- **验收**：`zz-fb3` 同一条旧 E2EE 会话重开，诊断卡显示「Android 模拟器 · Android 1.0.42 · 节点：US-Reality-186.244.214.24 · 最近错误：无」；新提交线程诊断弹层显示「Android 模拟器」。

### P1-5 英文态自 v2 重写后从未重新验收；旧实拍存在中英混排，动态诊断值仍为中文 —— **[待验证·无新实拍]**

- **旧证据**（20:33–20:35，早于 v2/T1）：
  - `30-regress-connected.png` / `27-normal-en.png`：界面标题 "Feedback"、副标题 "Live chat · Connected"、状态行 "WebSocket connected / File sharing off"、英文权限胶囊，但**右上类型胶囊是「连接失败」**；诊断卡 "Pixel 6 · Android 1.0.42 · Node: US-Reality · Last error: 节点握手超时"——标签英文、错误值中文；权限胶囊 "Support has enabled images · file sharing is off" 大小写也与 §9 不一致。
  - `28-newform-en.png`：旧版表单英文标签下，五个类型胶囊全部是中文「连接失败 / 速度慢 / 节点不可用 / 通知问题 / 其他」；标题下方副标题还是 "We'll review it as soon as possible"（把底栏说明错放到顶栏）。该截图已被 `41` 中文 v2 取代设计，但英文 v2 没有任何截图。
- **T1 代码已做**：`fbTypeLabel(name)` 把服务端中文类型名映射为 Connection failed / Slow speed / Node unavailable / Notifications / Other；`L.en` 时 `FormTypeChip` 用英文标签并对长标签降字号；`FeedbackHeader` 的 pill 也走 `fbTypeLabel`；诊断卡标签用 `L.t`；副标题在线态改为 "Support online · Live chat"（`zz-fb3` 中文对应「管理员在线 · 实时会话」）。
- **仍存疑**：`DiagnosticCard` 里 `thread.lastError` 是服务端存的错误字符串（客户端 `VpnState.error` 生成，中文如「节点握手超时」），T1 只是把标签换成 "Last error: "，**值仍是中文**；`thread.nodeName` 通常英文；旧线程 `categoryName` 由 `fbTypeLabel` 兜底，但未知类型名（服务端新增）会原样显示中文。英文态未有任何新构建截图，无法判定是否还有其他残留（如 `PlainFooter` 英文、诊断弹层、图片错误）。
- **改法**：① 错误串在生成侧按当前 App 语言本地化（或存错误码、展示时再翻译）；② 验收英文态全套（见 §7 S-02/S-11）；③ 对 `L.t` 未覆盖的新增文案逐条补 EN（T1 新增状态大多已有英文，需以实拍核对）。
- **验收**：英文新建表单（五个类型全英文、Hero "What can we help with?" 中 "help" accent）、英文普通会话（类型胶囊与诊断卡全英文、含错误值）、英文 E2EE 会话、英文权限胶囊 111、英文明文/异常脚注。

---

## 6. P2 级（细节打磨 / 一致性 / 无障碍）

| ID | 问题 | 对照（规范 / iOS） | Android 现状（T1 代码 / 实拍） | 建议改法 |
|---|---|---|---|---|
| P2-1 | **会话 typography 仍普遍大 0.5–1.5sp**，层级比 iOS 重 | 正文 13（用户 medium / 管理员 regular）、时间 8、管理员署名 9 semibold、头像字母 9 heavy、E2EE 徽章 9 semibold、脚注 9、日期 9 medium `#52685E`、权限胶囊 9 medium、诊断卡标题 10 bold/正文 10、状态行 9 `#4D6358`、输入正文 13 | T1：正文 13.5sp/行高 21.5；时间 9.5；署名 10sp SemiBold；头像 9.5 ExtraBold；E2EE 徽章 10sp Medium；E2EE/明文脚注 10sp；日期 10sp `#5E766C`；权限胶囊 10.5sp；诊断标题 10.5/正文 10.5；状态行 9.5sp `FFooter #5B7368`；输入正文 13.5sp。`zz-fb3` 可见气泡、脚注仍比 iOS 代码值胖一圈（较 46/47 已改善） | 批量对齐 §13.3 目标列：13 / 8.5或8 / 9 / 9 / 9 / 9 / 9 / 9 / 10 / 9 / 13sp；状态行 #4D6358；日期 #52685E。字号差 ≤0.5 可保留，但两端须同值 |
| P2-2 | **消息内诊断卡位置**在首条消息之后，不在流末尾 | §14.6 顺序：徽章→日期→全部消息→**诊断卡**→权限胶囊→脚注；iOS `chatDiagnostics(thread)` 在 `ForEach(messages)` 之后 | T1 `ChatPane` 的 `itemsIndexed` 内 `if (index == 0 && showDiagnostics) DiagnosticCard(thread)`；`zz-fb3` 诊断卡夹在「E2EE roundtrip check」与管理员回复之间；新构建正式图 `51-normal-top-v2` 同样在首条用户气泡后立即出现诊断卡，再是管理员回复、用户消息；空消息时已单独补 `diag-empty` ✓ | 把 `DiagnosticCard` 从 item 循环移出，放在消息项之后、`TypingIndicator`/权限胶囊之前，固定一个 `item(key="diag")` |
| P2-3 | **图标仍偏粗/偏大，且 + 钮不是 iOS 的强调色语义** | iOS：返回 chevron 17 semibold；+ 为 `square.and.pencil` 13 semibold accent、30×30 圆钮、底色 white .055；发送 `paperplane.fill` 13 bold；工具 15 semibold；图片失败 `exclamationmark.triangle` 12 细线 | T1：`FbRoundIconButton` 48 热区内 36 圆钮，chevron **21dp**、+ **19dp** 白/灰 `#D6E6DF`（非 accent）；发送 `Rounded.Send` **16dp**；工具仍 `Rounded.Image/AttachFile/Videocam` 15.5dp；图片失败 `Rounded.BrokenImage` **22dp** 粉红；`zz-fb3` 返回/加号仍比标题抢眼。返回热区 48dp ✓ | 返回 18dp；+ 改 14dp accent（或换 `Outlined.EditSquare`）；发送 14dp；工具换 Outlined 15dp；图片失败换 `Outlined.WarningAmber/ErrorOutline` 14dp + 11sp 文案。详见 §13.6 |
| P2-4 | 表单「提交中」按钮变暗，像被禁用 | §14.3 F-12：Loading 保持全亮渐变与投影、图标换 spinner、文字「提交中…」；iOS 现 `opacity(enabled ? 1 : 0.45)` 也会在 sending 时变暗（两端同病，v1.1 目标为保持活跃） | T1 `canSubmit = !sending && …`；按钮 `.alpha(if (canSubmit) 1f else 0.45f)`，sending 时 spinner 出现但整钮半透明 | `.alpha(if (sending || canSubmit) 1f else 0.45f)`，或单独 `loading` 视觉；实拍验证 |
| P2-5 | 选图仍是 `GetContent("image/*")`，不是明确的单张 Photo Picker 契约 | §5.5 / §13.8：仅系统照片选择器单选、只读用户选中的那一张；iOS `PhotosPicker(selection:matching:.images)` | T1 `NewFeedbackForm` 用 `ActivityResultContracts.GetContent()`；`43-image-picker.png` 实际弹出了系统 Photo Picker（"This app can only access the photos you select"），但这取决于系统解析，不保证 | 改 `PickVisualMedia`（ImageOnly，单选）；仍是系统 UI，浅色不算破版 |
| P2-6 | 小控件触控热区不足 48dp | §1.6 / §13.1(6)：视觉照基线，热区 iOS ≥44、Android ≥48 | T1 圆形返回/+/完成已包 48dp ✓；但工具按钮 31dp、发送 33dp、附件移除 × 22dp、错误条关闭 32dp、缩略图移除 22dp 仍是自身尺寸可点 | `Modifier.minimumInteractiveComponentSize()` 或外层透明 padding/`clickable` 扩大；不得放大视觉图形 |
| P2-7 | 次级色仍有残留偏差（取整容差内，可排后） | `FDanger #FF8B8B`；输入占位 `#61786D`；状态行 `#4D6358`；日期 `#52685E` | T1：`FDanger = #FF9B9B`；输入占位已 `#61786D` ✓；状态行 `#5B7368`（较旧 #6F8A7D 改善）；日期 `#5E766C`；`FPlaceholder #6B8478` 仍定义但他处可能未用 | 统一 FDanger `#FF8B8B`；状态行 `#4D6358`；日期 `#52685E`；清理未用 token |
| P2-8 | 「已读」回执是新扩展，规范未登记 | §12 扩展登记表 / §14.8 | T1 `MessageRow`：仅当 `message.adminReadAt != null` 时在用户气泡时间左侧显示「已读」9sp SemiBold `#0A4635@65%`；`zz-fb3` 该消息无已读故未出现；iOS 未见 | 视觉可保留；已补登记到 DESIGN_SPEC §14.8；需一条实拍（管理员读过后的用户气泡），并确认不对旧消息误显示 |
| P2-9 | 图片失败占位仍是 190×104 深绿底 + BrokenImage | §14.6 C-11e：失败卡底 `#0D1412`、描边 `line`、图标 14 `#FF9999` + 文案 11、整卡可点重试 | T1 可点重试 ✓、文案「图片加载失败，点击重试」✓、颜色 `#FF9999` ✓；但底仍是 `#0F1B17`、BrokenImage 22dp、圆角 12 | 底 `#0D1412` + 描边 `#B0E0D0@11%`，图标换 WarningAmber/ErrorOutline 14dp；文案与点击已达标 |

---

## 7. 销项表：T1 代码已改 + 新构建 `50–55` 实拍验证（标注「已见」者已实拍销项；其余仅代码已改、待实拍复核）

| # | 项 | T1 代码证据（符号） | 实拍状态 | 需要的验收截图 |
|---|---|---|---|---|
| D-1 | 状态栏/IME Insets | `FeedbackScreen` 根 `windowInsetsPadding(systemBars ∪ ime)` | **已见：`zz-fb1/2/3` 时钟完整** | 重拍全部正式图集 |
| D-2 | 空表单不再画假缩略图 | `FormAttachmentCard` `if (image != null)` | 未见新表单图 | 新 `form-empty-zh` |
| D-3 | 会话头收敛：标题 15sp、发光在线点、返回/+ 48dp 热区 | `FeedbackHeader`、`FbRoundIconButton` | **已见：`zz-fb3`、`50–55` 标题 15sp、绿点发光、头部间距接近 iOS；红点在加载态仍现（P1-3 未在 D 内关闭）；+ 仍白色 19dp（P2-3）** | 加载态（修 P1-3 后） |
| D-4 | 气泡 82% 宽、16/5 尾角、图片去壳 radius13 max230×205、时间 9.5 | `MessageRow`（BoxWithConstraints） | **已见：`50/51/52/54/55` 气泡形状/宽度、真实图片无外框、图片下时间 20:50；`zz-fb3` E2EE 同理**。字号残留见 P2-1 | 长文本换行 + 图片失败重试（C-11e） |
| D-5 | 图片失败可点重试 | `FeedbackImage` `attempt++` +「图片加载失败，点击重试」 | 未见 | 断网图片消息：失败卡→点重试→成功 |
| D-6 | 普通会话明文脚注（含原因） | `PlainFooter(reason)`：默认「未启用端到端加密 · 消息由服务器加密存储」，有原因「未启用端到端加密：{原因}」；底 amber .07/描边 .14/圆角 12 | **已见（默认态）：`50-normal-chat-v2`、`54-after-send` 在权限胶囊下方显示带开锁的琥珀脚注「未启用端到端加密 · 消息由服务器加密存储」，圆角 12、居中**；带原因版（图片降级提交）仍未拍 | 带原因版：`未启用端到端加密：图片附件不支持端到端加密` |
| D-7 | E2EE 正常脚注色 `#6B9385` | `E2eeFooter(false)` | **已见：`zz-fb3` 脚注变暗为 `#6B9385` 档；正式图仍待拍 E2EE 新构建** | 新 `chat-e2ee` |
| D-8 | 无密钥/解密失败：居中琥珀提示条 + 琥珀异常脚注 | `EncryptedUnavailableNote(noKey)`、`E2eeFooter(true)`、`hasDecryptIssue` | 未见 | 清掉本机 key 重开 E2EE 会话（无密钥）；篡改一条密文/换密钥（解密失败）各一张 |
| D-9 | 新会话空消息提示 | `EmptyHint()`：气泡图标 +「反馈已提交，管理员会尽快回复你」，白 4% 底/圆角 12 | 未见 | 新建后尚无回复的空会话 |
| D-10 | 管理员正在输入 | `TypingIndicator()`：「管理员正在输入…」+ spinner 11，深色管理员气泡左对齐 | **已见：`52-typing-read`、`53-typing-input` 在流末尾出现深色左对齐小气泡 + 青色 spinner +「管理员正在输入...」，位于权限胶囊之前** | 无 typing 事件时确认不出现（`50/54/55` 已证不出现） |
| D-11 | 明文提交二次确认框 | `PlaintextConfirmDialog(reason…)`：深色圆角 20、琥珀锁开、标题「本次不使用端到端加密」、取消绿色描边 / 继续提交琥珀 | 未见 | 管理员无密钥时提交、带图提交各一张弹窗；点取消停留、点继续成功进入普通会话并显示原因脚注 |
| D-12 | 文本错误横幅新版 tokens | `FeedbackErrorBar`：高 ≥44、底 `#FF8B8B@9%`、描边 `@22%`、图标 15 `#FE9A9A`、字 12 `#FFB3B3`、右侧 32dp × | **已见：`55-tool-hint` 点暗的回形针后出现红色圆角 12 横幅「管理员尚未开放文件发送权限」+ 感叹号图标 + 右侧 ×，下压输入栏上方**；发送失败/提交失败版仍待拍 | 发送失败、提交失败两种横幅各一张 |
| D-13 | 离线禁发、三处连接状态同步 | `canSend = online && …`；`FeedbackComposer` 状态文案「正在连接…/连接已断开，正在重连…」；点工具离线走横幅 | 仅 `zz-fb3` 在线态；`zz-fb1/2` 加载态红点（P1-3） | 断网：黄点/红点 + 副标题 + 状态行 + 发送钮暗；恢复重连后回在线 |
| D-14 | 输入栏聚焦态 | `FeedbackComposer` focused：描边 accent .40 + 外圈 accent .10 | **已见：`53-typing-input` 输入「Hello from Android」时输入栏亮绿描边 + 外圈柔光，发送钮亮起** | 键盘 / 失焦回归各一张（失焦见 `50`） |
| D-15 | 表单数值回到基线 | T1 `NewFeedbackForm`：gutter 22 / Hero 28 / 卡 16·16·15 / 描述底 α.52 / 计数到 500 变 `FDanger` / 联系方式 max 64、提示 `#52685E` / 隐私 `#61776D` / 底栏 22·12·20 / 按钮字 14.5 ExtraBold | `41/44/45` 是 20:40–41 旧 v2（gutter 20、Hero 27、卡 13、计数不变色） | 新 `form-empty/filled/image`，并加一张输入到 500 字的截图 |
| D-16 | 诊断卡带节点、不截断、底色半透明 | `DiagnosticCard`：`thread.nodeName` 追加、无 maxLines、底 `0x175967FF`（§13.2.2 指定的 rgba(89,103,255,.09)） | **已见：`zz-fb3` 节点已出现；`51-normal-top-v2` 长错误「节点握手超时」完整换到第二行未截断、底为半透明靛蓝；种子会话机型 Pixel 6 正常**；旧会话原始机型串仍原样（P1-4） | 旧会话机型归一后复拍（`76-diagnostics-legacy`） |
| D-17 | 新会话/诊断弹层机型友好 | `fbDeviceModel()` 接 create/createE2EE、`DiagnosticsDialog` | `zz-fb3` 是旧线程仍原始串；新提交未见 | 新提交一条 E2EE，诊断弹层与气泡诊断卡均显示「Android 模拟器」 |
| D-18 | 用户消息「已读」回执（扩展，Android 先行） | `MessageRow`：`message.adminReadAt != null` 时时间左侧显示「已读」9sp SemiBold `#0A4635@65%`；已登记 DESIGN_SPEC §14.8 | **已见：`52-typing-read`、`53-typing-input`、`54-after-send`、`55-tool-hint` 用户气泡右下「已读 20:50」；未读消息 `50` 仅显示时间** | 保持；iOS 后续对齐（§8 未列，属可选扩展） |

---

## 8. 给 iOS 负责人的对照反馈（不影响 Android 整改；供 iOS 对标 v1.1）

> 依据 iOS `FeedbackView.swift` T1（20:49:32，sha `61cfeb48c92c`）代码级审阅；未经模拟器实拍核验。以下只列「iOS 与 v1.1 规范 / Android 新实现」的差，不含已修项（20:49 已修：头部在线文案写死、会话列表按钮无 sheet）。

1. **无密钥/解密失败的行内占位仍是带方括号的纯文本**（`FBAES.decrypt` 返回 `"[端到端加密消息，本机密钥不可用]"` / `"[无法解密该消息]"`，直接作为普通气泡正文）。Android T1 已改为居中琥珀提示条并保留琥珀脚注。建议 iOS 对齐 §14.5 E-04/E-05：不把开发占位串当正文，用琥珀系统条说明「端到端加密消息 · 本机缺少会话密钥，无法解密」/「无法解密这条消息 · 密钥不匹配或内容已损坏」，脚注保持琥珀。
2. **普通会话缺少「权限胶囊 + 明文脚注」中的收尾位置核对**：iOS 代码有 `permissionNote` 与 `serverEncryptionPill`，请实拍确认二者同时显示且间距 12、明文脚注圆角 12 非胶囊 999；文案「未启用端到端加密：{原因}」与 Android `PlainFooter` 的默认英文 "Not end-to-end encrypted · Stored with server-side encryption" 保持同源。
3. **iOS 缺 Android T1 已有的四项状态**（均属 v1.1 §14 要求）：新会话空消息提示 `EmptyHint`；慢加载 >10s 提示「加载较慢，请检查网络」；图片失败可点重试（iOS 现仅 `exclamationmark.triangle` +「图片加载失败」，无 `.onTapGesture` 重试、文案缺「点击重试」）；管理员正在输入 `TypingIndicator`（iOS 只发 typing、不显示对方输入）。建议排期补齐，至少在验收清单标注为已知缺口。
4. **图片消息失败卡底色/图标/文案**：iOS 现为粉字 `#FF9999` 12pt 三角 + 11pt 文案，无重试；目标为圆角 12 `#0D1412` 底 + `line` 描边 + 「图片加载失败，点击重试」11pt 可点。
5. **表单的描述框、联系方式行在 iOS 被做成了 glassCard**，与基线 `feedback-ui.png`（内嵌深框 `rgba(4,10,8,.5)`）不一致；Android 与基线一致。v1.1 口径「基线优先」：建议 iOS 改回深框（或由产品书面接受 iOS 变体）。
6. **英文态**：iOS 反馈模块的文案目前大量硬编码中文（无 `L.t` 等价物）；若 iOS 也提供英文界面，需与 Android `L.en` 同源（§9 / §14.7），否则同一账号两端口径不同。
7. **iOS 实拍 artifact 未提供**：请导出最新 `ios-ui-screenshots`（至少 `feedback-screen`、`feedback-screen-scrolled`、`feedback-chat-server`、`feedback-chat-e2ee`，以及新增的明文/无密钥/解密失败/空态若已实现），UI 设计需补并排视觉复核（连续圆角、阴影、SF Symbols 光学尺寸只能在实拍上判断）。

---

## 9. 超出反馈模块的观感观察（Android 主界面，供统一参考，不计入本清单）

> 用户对「安卓巨丑」的感受不只来自反馈模块。以下来自 `16-closed.png`（实为设置页，20:33）与旧 iOS artifact 里的首页/节点页（19:02，旧构建，仅作风格参照）。

- **Android 设置页（16-closed）**：左上「设置」超大标题（约 34–36sp 粗体）与下面内容间距松；卡片圆角大（≈20dp）但底部两个卡片「清除本地数据」和「MyVPN 版本」几乎贴在一起；选中态大量使用**淡紫填充描边胶囊**（分流模式「规则」、语言「简体中文」、更新按钮描边），与反馈模块的青绿 accent 不是一套色；底部导航是**整条实心深色栏**，仅选中项图标变绿。
- **iOS（旧截图）**：首页/节点页使用青绿强调，胶囊选中是青绿描边 + 低透明绿底，底部是**悬浮式半透明圆角 Tab 胶囊**，选中项有整体浅色底；标题字号更克制。两者并排像两个产品。
- **建议（交 Android 负责人选项，不阻塞反馈验收）**：主界面 Token 向 §2 靠拢——强调色统一 `#3BE3A4`；选中胶囊改「accent 描边 + accent 8–10% 底 + accent 字」，去掉紫色选中填充（紫色只留管理员头像/后台）；底部导航可改悬浮圆角容器（半透明 `rgba(15,23,20,.85)`、描边 `line`、选中项 accent 底 12% + accent 字/图标）；标题层级与卡片间距沿用 §13.5。一次只改一个页面并实拍对比。

---

## 10. 验收重拍清单（Android，按此出下一轮命名截图；请勿再复用 `40–49` 旧构建）

> `50–55`（20:54–20:55）已由 Android 负责人拍出，属**新构建**，已销项 D-3/D-4/D-6(默认态)/D-7/D-10/D-12/D-14/D-16/D-18（见 §7）；它们覆盖了本表 S-11 中文普通会话、S-19、S-13 的「仅图片」与点暗工具、S-21 的聚焦态、图片去壳视觉。后续建议命名 `56-…` 起，放 `_verify/android-shots/`；旧图保留不覆盖。截图前确认时钟完整（P0-1 回归）。

| 编号 | 截图 | 验收要点 |
|---|---|---|
| S-01 | `50-form-empty-zh` | 无假缩略图（P0-2）；上传槽撑满；CTA 禁用 α.45；时钟完整 |
| S-02 | `51-form-empty-en` | 五类型全英文、Hero "help" accent、无中文残留 |
| S-03 | `52-form-filled-zh` | 描述计数、联系方式、CTA 全亮渐变 + 投影、底部说明可见 |
| S-04 | `53-form-500` | 计数变红、第 500 字后不可再输入；CTA 可用 |
| S-05 | `54-form-image-selected` | 真缩略图 + 截图预览 + × + 更换图片；加密行变「本次使用普通加密存储」（F-10e） |
| S-06 | `55-form-enc-states`（4 张连拍） | 检查中 / 已启用 / 管理员无密钥 / 取密钥失败（F-10a–d） |
| S-07 | `56-form-plain-confirm` | 二次确认框（无密钥、带图两种触发）；取消停留、继续提交进入普通会话 |
| S-08 | `57-form-submitting` / `58-form-submit-fail` | 提交中全亮 spinner；失败保留草稿 + 错误横幅 |
| S-09 | `59-chat-empty-welcome` | 零会话空态：遇到问题了吗？+ 新建问题反馈（P1-1）；绝不出现「加载失败」 |
| S-10 | `60-chat-loading` / `61-chat-load-fail` | 加载头部无红点（P1-3）；失败显示 14.2.4；空/错两张分明 |
| S-11 | `62-chat-normal-zh` / `63-chat-normal-en` | 普通会话：无绿徽章；诊断卡在流末尾；权限胶囊 + 明文脚注都在；英文态无混排 |
| S-12 | `64-chat-perm-111` | 工具顺序 图片→视频→文件；胶囊「管理员已允许发送图片、视频和文件」；右下「可发送图片/视频/文件」（P1-2） |
| S-13 | `65-chat-perm-000/100/001/101` | 真值表其余组合；点暗工具出错误横幅 |
| S-14 | `66-chat-e2ee-normal` | 绿徽章 + 绿脚注；附件全暗无视频；右下「端到端加密已启用」 |
| S-15 | `67-chat-e2ee-nokey` | 无密钥：琥珀提示条（无方括号）+ 琥珀异常脚注；不出现乱码 |
| S-16 | `68-chat-e2ee-decrypt-fail` | 单条解密失败只降级该条；其余正常；脚注同琥珀 |
| S-17 | `69-chat-new-empty` | 新会话空消息：EmptyHint「反馈已提交，管理员会尽快回复你」 |
| S-18 | `70-chat-image-fail-retry` | 图片失败卡（新 tokens）→ 点重试成功；不出现破图图标/文件名 |
| S-19 | `71-chat-typing` / `72-chat-read` | 管理员正在输入气泡；管理员读后「已读」回执（扩展） |
| S-20 | `73-chat-offline` / `74-chat-reconnected` | 断网：圆点/副标题/状态行/发送钮禁用、草稿保留；重连恢复 |
| S-21 | `75-chat-keyboard` | 输入栏在键盘上方、状态行可见、消息不被遮 |
| S-22 | `76-diagnostics-legacy` | 旧 E2EE 会话机型显示「Android 模拟器」；诊断弹层同样（P1-4） |
| S-23 | `77-nav-gesture` / `78-nav-3button` | 手势导航与三键导航顶/底均不重叠（P0-1 回归） |

---

## 11. 证据索引（截图 → 用途）

| 截图 | 时间 | 能证明什么 | 不能证明什么 |
|---|---|---|---|
| `41-form-empty-zh-v2.png` | 20:40:17 | 表单 v2 空态：Hero/类型/描述/联系方式/附件/诊断/隐私/CTA 禁用；**假缩略图（P0-2）**；旧构建状态栏裁切 | T1 的表单数值、加密状态行、空态去缩略图 |
| `44-form-image-selected-zh.png` | 20:40:46 | 已选图态：真缩略图 + 截图预览 + × + 更换图片；加密状态行尚未出现（旧构建） | 新构建已选图 |
| `45-form-filled-zh.png` | 20:40:59 | 已填态：计数「已输入 20 字」、CTA 全亮渐变 + 投影 | 500 字变色、提交中/失败 |
| `42-form-diagnostics-dialog.png` | 20:40:24 | 诊断弹层版式；**原始机型串** | 新构建 `fbDeviceModel()` 结果 |
| `43-image-picker.png` | 20:40:37 | 系统 Photo Picker（浅色系统 UI 不算破版） | `PickVisualMedia` 契约已改 |
| `46-e2ee-created-real.png` | 20:41:08 | E2EE 创建成功、徽章/脚注/工具暗、节点缺失且原始机型、旧构建裁切 | T1 之后仍如此 |
| `47-e2ee-admin-reply.png` | 20:41:17 | 管理员深色气泡 + 紫 M + 署名；诊断卡夹在首条消息后 | 解密失败/无密钥状态 |
| `48-e2ee-typing.png` | 20:41:27 | 键盘弹起输入栏贴键盘、发送钮高亮、E2EE 附件禁用；状态行仍可见 | 管理员「正在输入」气泡（那是另一功能） |
| `49-e2ee-user-sent.png` | 20:41:35 | 发送后用户气泡追加、自动滚底 | — |
| `zz-current.png` | 20:46:08 | 修复中构建：状态栏仍裁切；两条用户消息 | 最终修复 |
| `zz-fb1.png` / `zz-fb2.png` | 20:52:20 / 20:52:45 | **状态栏已完整**；加载中 spinner「正在加载反馈…」；慢加载追加「加载较慢，请检查网络」；**加载态头部红点（P1-3）** | 表单/会话正常态 |
| `zz-fb3.png` | 20:53:22 | 最新构建 E2EE 会话：头部 15sp/光晕绿点/状态行变暗、气泡 16·5、诊断卡含节点但旧机型原始串、诊断卡位置仍在首条后 | 明文脚注、无密钥、其他 T1 新状态 |
| `21-allpermissions.png` | 20:34:28 | 普通会话全权限：三工具亮（图/回形针/摄像机）、胶囊旧顺序「图片、文件、视频」、右下「文件权限已开启」（P1-2） | 新构建是否已改顺序（T1 未改） |
| `25-tool-hint.png` | 20:34:58 | 旧版红条「管理员尚未开放文件发送权限」+ 权限胶囊旧文案；旧构建 | T1 新错误横幅 tokens |
| `30-regress-connected.png` | 20:35:55 | 旧英文态混排（类型胶囊中文、Last error 值中文） | 新英文态（无新图） |
| `11/13/15/17/21` | 20:33–20:34 | 普通会话滚动、实时推送、键盘态、发送后、权限胶囊「仅图片」等状态覆盖 | 20:40 之后的改动 |
| `14-typing.png` | 20:33:27 | 键盘态输入「Hello Android」发送钮高亮 | 新聚焦描边 |
| `16-closed.png` / `10-normal.png` | 20:33 | **误命名**：设置页 / 首页+通知权限弹窗 | 任何反馈状态 |
| `zz-launcher2-top.png` | 20:46:38 | 同模拟器桌面状态栏完整，佐证旧裁切是 App 问题 | — |
| `50-normal-chat-v2.png` | 20:54:42 | **新构建**普通会话底部：权限胶囊「仅图片」+ 明文琥珀脚注、状态行、图片去壳；时钟完整 | 全开权限、英文态 |
| `51-normal-top-v2.png` | 20:54:50 | **新构建**普通会话顶部：日期胶囊、用户气泡、诊断卡（种子机 Pixel 6、错误完整换行）、管理员回复；**诊断卡仍在首条消息后（P2-2）** | T1 新状态（无密钥/失败等） |
| `52-typing-read.png` | 20:54:56 | **新构建**：用户气泡「已读 20:50」；「管理员正在输入...」深色小气泡 + spinner；权限胶囊 + 明文脚注；时钟完整 | 无 typing 时不显示（见 50/54/55） |
| `53-typing-input.png` | 20:55:05 | **新构建**：输入框聚焦亮绿描边 + 光晕、发送钮高亮、键盘弹起输入栏贴键盘、状态行可见；已读回执 | 发送中 spinner、发送失败 |
| `54-after-send.png` | 20:55:12 | **新构建**：发送「Hello from Android」后新用户气泡出现、自动滚底、权限胶囊 + 明文脚注仍在 | — |
| `55-tool-hint.png` | 20:55:18 | **新构建**：点暗态回形针 → 新版红色错误横幅「管理员尚未开放文件发送权限」+ ×；权限胶囊「仅图片」；已读；时钟完整 | 发送失败/提交失败横幅、E2EE 附件提示 |

---

*本评审由 UI 设计会话产出，仅写入 `design/`。规范目标值见 `design/DESIGN_SPEC.md` v1.1 §13/§14。**当前状态：v1.2（21:18）——反馈模块 P0/P1/P2 全部整改项已由 `_verify/android-shots-all` 的 `10-feedback-01…45` 实拍销项（唯一保留 P2-6 小控件热区为无障碍待办，D-9 空消息提示为补充回归项）；主界面全 App 美化另见 `design/ui-polish-android.md` 与 `design/polish-android/` 高保真稿。***
