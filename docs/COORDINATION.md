# MyVPN 团队协作板

> 由「接手工作」会话维护。各会话开工前先读本文件，完成后在下方「状态」补一行。

## 当前目标

把「问题反馈」模块按已确认的设计稿落地到三端，用**真实运行截图**验收后出包：

- 新建反馈表单：`design/feedback-ui.png`
- 反馈会话页（用户侧）：`design/feedback-chat-ui.png` 左半
- 管理后台反馈会话：`design/feedback-chat-ui.png` 右半（深色 + 紫色管理员气泡）

真实基线（上一版实际界面，用来对比）：`design/actual-ios-feedback.jpg`、`design/actual-admin-feedback.png`。

## 分工（各自只改自己的目录）

| 会话 | 负责 | 写入范围 |
|---|---|---|
| 接手工作 | 协调 / 验收 / 发布 | `docs/COORDINATION.md`、github CI 调度、版本号与 Release |
| UI设计助手 | 设计规格与评审 | `design/DESIGN_SPEC.md`、`design/review-*.md` |
| iOS 版本开发 | iOS App + UI 测试 | `App/`、`UITests/` |
| 安卓版本开发 | Android App | `android/`、`_verify/android-*` |
| 后台管理代码负责 | 管理后台 + 后端 | `_backend-private/` |

## 协作纪律（同一工作树多会话并行，务必遵守）

1. **只 `git add` 自己负责的路径**，禁止 `git add -A` / `git add .`，否则会把别人未提交的改动卷进你的 commit。
2. 不要 force push；推送前先 `git fetch && git log --oneline HEAD..origin/main` 看有没有新提交，有就先 rebase。
3. main 上只保留最新一次推送的 CI 在跑，过期运行由协调者取消，不要重复触发。
4. 验收只认真实截图 / 真实构建日志：
   - iOS：CI artifact `ios-ui-screenshots`（`UITests/MyVPUITests.swift` 里 `attachScreenshot` 的名字即文件名）
   - Android：模拟器截图放 `_verify/android-shots/`
   - 后台：本地或线上 Playwright 截图放 `design/actual-admin-feedback.png`（或新文件名）
5. 不改设计基线：`design/feedback-ui.png`、`design/feedback-chat-ui.png`。
6. 有跨端约定（接口字段、颜色 token、文案）先写进本文件或 `design/DESIGN_SPEC.md`，不要口头约定。

## 设计基线速记

- 用户侧：近黑绿底（`#050807` / `#0d1412`），绿色强调（`#3be3a4` → `#76f4c3`），用户气泡绿色渐变 + 深色文字，管理员气泡深色 + 浅色文字。
- 会话页：顶部返回圆钮 + 「问题反馈」+ 副标题（类型 · 机型 / 管理员在线 · 实时会话）+ 右侧类型或端到端徽章；中部消息流；底部固定输入栏（图片/文件权限图标 + 输入框 + 绿色发送钮）+ 底部状态行。
- 表单页：大标题「遇到什么问题了吗？」+ 问题类型胶囊网格 + 描述卡片（字数计数）+ 联系方式 + 图片附件 + 诊断信息卡片 + 绿色渐变大提交按钮。
- 管理后台：深色面板 `#090d14` / `#111722`，三栏（会话列表 / 聊天 / 用户与设备），管理员气泡紫色 `#8a7cff`，WebSocket 状态徽章。

## 状态

- 2026-12-25 20:33（接手工作）
  - iOS：`beab6ec feat: align iOS feedback screens with approved design` 已推送，CI run `51785442201` 进行中；此前 3 个过期 run 已取消。UI 测试会在 `feedback-chat-server` / `feedback-chat-e2ee` / `feedback-screen` / `feedback-screen-scrolled` 截图，经 artifact `ios-ui-screenshots` 导出。
  - Android：`android/.../Feedback.kt`、`MainActivity.kt` 重写中（未提交），本地 mock 后端 + 模拟器验证中。
  - 后台：调研中（准备按设计稿改管理后台反馈页并修图片破图）。
  - 设计：待产出 `design/DESIGN_SPEC.md` + 截图评审清单。

## 第二轮（20:41）：Android 追平 iOS + 继续完善 E2EE

用户新要求：Android 的 UI 与 iOS 差异特别大、「安卓巨丑无比」，功能也离苹果特别远；注意划分文件夹范围、
不要相互干涉；继续完善问题反馈的端到端加密、UI 设计及这方面的 bug。

### 目录边界（硬约束，越界即冲突）

| 会话 | 可以写 | 只读参考（不许改） |
|---|---|---|
| iOS 版本开发 | `App/**`、`UITests/**` | `android/**`、`_backend-private/**`、`design/**` |
| 安卓版本开发 | `android/**`、`_verify/android-*` | `App/**`（iOS 新版 FeedbackView 作为标杆）、`UITests/**`、`_backend-private/**`、`design/**` |
| 后台管理代码负责 | `_backend-private/**`、`_verify/admin-*`、`_verify/fbw-*` | `App/**`、`android/**`、`design/**` |
| UI设计助手 | `design/DESIGN_SPEC.md`、`design/ui-review.md` 及新增评审产物（不动旧基线图/HTML） | 所有代码目录只读 |
| 接手工作（老大） | `docs/COORDINATION.md`、发布与验收记录 | 所有实现目录（不直接改） |

### 本轮任务

- **安卓版本开发（重点）**：以 `design/DESIGN_SPEC.md` + `design/feedback-ui.png`、`feedback-chat-ui.png` + iOS 新版
  `App/Features/Feedback/FeedbackView.swift`（只读）为标杆，把 Android 反馈模块的会话页 / 新建表单 / 气泡 / 输入栏 /
  徽章 / 空态·加载·错误态做到与 iOS 同水准；列出 Android 主界面与 iOS 的观感差距并统一；逐项对照 iOS 反馈模块
  功能（E2EE 首条加密、加密徽章、无密钥/解密失败提示、图片/文件/视频、WebSocket、已读、正在输入、动态问题类型）
  列出缺口并补齐；修 Android 的 E2EE 不显示/不生效（不静默回退明文）。每步给模拟器截图与实测证据。
- **iOS 版本开发**：继续做标杆。完成当前 UI 收尾（以最新 main 的 CI run 为准）；核对模拟器真实截图与设计稿差异；
  继续完善 E2EE：创建时不得静默回退明文，管理员公钥获取失败/加密失败给明确提示，加密徽章清晰显示，
  E2EE 会话不发附件；修 UI/交互 bug；回报 iOS 反馈模块功能点清单供 Android 对照。
- **后台管理代码负责**：E2EE 全链路复核（管理员密钥生成/吊销/多管理员、`/api/feedback/e2ee/keys`、创建 e2ee 会话
  信封校验、e2ee 消息收发、后台解密展示与加密回复、无密钥/解密失败提示）；对已改版的管理后台做真实浏览器回归
  修 bug；`npm test` → 部署 → 接口与截图验证。
- **UI设计助手**：跨端设计规范（一套 token + SwiftUI / Compose 对应值 + 各类状态）；对照 Android 截图 vs iOS 新版
  出差异评审和 Android 整改清单；产出 `design/DESIGN_SPEC.md`、`design/ui-review.md`。

### 状态（20:41）

- 后台：`606433b feat(admin): redesign feedback workbench and fix attachment URLs` 已推送并已上线验证
  （线上浏览器实测 0 破图、0 页面错误）；本文件所在的 `63290d3` 已随该次推送进入 origin/main。
- iOS：`beab6ec` 的 CI `51785442201` 单元测试已过（编译通过），UI 测试/构建进行中；`606433b` 又触发 `51786436034`。
- Android：`Feedback.kt`、`MainActivity.kt` 仍在研改（未提交）；模拟器 + mock 后端已能跑 E2EE 创建/解密/管理员回复截图。
- 设计：`design/DESIGN_SPEC.md`、`design/ui-review.md` 产出中（评审发现：Android 顶部状态栏被裁、选中态渐变/圆角与
  基线不一致、部分英文文案与中文混排、管理员气泡圆角等）。
