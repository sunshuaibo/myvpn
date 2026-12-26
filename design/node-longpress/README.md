# 节点卡片「长按」操作菜单 · iOS / Android 高保真设计标注（v1.0 · 2026-12-26）

> 任务：单个节点卡片长按操作菜单（Ping 延迟 / 吞吐量测试 / 设为当前节点 / 编辑 / 复制分享链接 / 删除）。**先设计稿，不写实现**；延续 `design/nodes-source-filter/`（来源分类框背景页）与 `design/polish-android/`（Android 玻璃绿）的设计语言。
> 参考现状：iOS `App/Features/Nodes/NodesView.swift`（当前已有：点击选中、右侧延迟胶囊/已选/测速、contextMenu「设为当前节点/编辑/删除」、swipeActions）；Android `MainUi.kt` `UiNodesScreen`/`UiNodeCard`（点击选中、右/行内「单测」、卡片垃圾桶删除、`NodeSpeedTest` 有延迟与吞吐结果字段 `delayMs/downMbps/upMbps`）。本稿只定义视觉与交互，不规定后端测速实现。

## 1. 预览文件（`design/node-longpress/`）

| PNG | 平台 | 状态 | 画布 |
|---|---|---|---|
| `ios-01-menu-platform.png` | iOS | ① 长按**平台免费·当前节点** `JP-Tokyo-Reality` → contextMenu 浮起卡片预览 + 菜单只有 `Ping 延迟 / 吞吐量测试 / ✓ 当前节点(禁用)`，**无编辑、无分享、无删除** | 402×874 pt @3x → 1206×2622 |
| `ios-02-menu-subscription.png` | iOS | ① 长按**我的订阅** `香港 01 · IPLC` → 完整 6 项菜单（测速组 / 节点操作组 / 红色删除） | 同上 |
| `ios-03-testing-ping.png` | iOS | ② 进行中：该行右侧状态胶囊 `◌ Ping 中…`（卡片 accent 描边高亮） | 同上 |
| `ios-04-testing-throughput.png` | iOS | ② 进行中：`◌ 测速中 ↓ 42%` + 78×3 进度条 | 同上 |
| `ios-05-result.png` | iOS | ③ 结果：右侧延迟胶囊 `48 ms` + 标签行下 `↓ 86.4 Mbps ↑ 24.7 Mbps`（下拉/上行分色） | 同上 |
| `android-01-menu-platform.png` | Android | ① 长按**平台免费·当前节点** → 底部玻璃 Action Sheet：头部节点摘要（含 `平台免费` 标签）+ `Ping 延迟 / 吞吐量测试 / ✓ 当前节点(禁用)`，**无编辑、无分享、无删除** | 390×844 dp @2x → 780×1688 |
| `android-02-menu-subscription.png` | Android | ① 长按**我的订阅** `香港 01 · IPLC` → 完整 6 项底部玻璃 Sheet（分区标题行、分隔线、蓝色编辑/复制图标、红色删除） | 同上 |
| `android-03-testing-ping.png` | Android | ② 进行中：标签行内状态胶囊 `◌ Ping 中…`（测试行 accent 描边/微光） | 同上 |
| `android-04-testing-throughput.png` | Android | ② 进行中：标签行内 `◌ 测速中 ↓ 42%` + 168×3 进度条 +「下行吞吐」小字 | 同上 |
| `android-05-result.png` | Android | ③ 结果：标签行下两行 `延迟 48 ms`（accent）+ `下行 86.4 Mbps · 上行 24.7 Mbps`（分色） | 同上 |

- 可编辑源：`ios.html` + `ios-longpress.css`（叠加 `../nodes-source-filter/ios.css`，`:target` 切 `#menu-platform/#menu-sub/#testing-ping/#testing-throughput/#result`）；`android.html` + `android-longpress.css`（叠加 `../polish-android/mock.css` + `../nodes-source-filter/android.css`）。
- 重渲染（Edge headless）：iOS `--window-size=402,874 --force-device-scale-factor=3 … ios.html#menu-platform`；Android `--window-size=390,844 --force-device-scale-factor=2 … android.html#menu-platform`。
- 示例数据与 task-20 一致：全部 6 = 平台 2（JP-Tokyo-Reality 当前已选、US-LosAngeles）+ 我的订阅 3（香港 01 · IPLC、新加坡 02 · Trojan、日本 03 · Hysteria2）+ 手动 1；稿中 `48 ms / 86.4 Mbps / 24.7 Mbps` 为演示数值，真实界面取测速实际返回值（测速中百分比取现有任务进度，不造假数据）。

## 2. 菜单项与可见性矩阵（按节点来源）

| 菜单项 | 图标（iOS SF 语义 / Android Outlined 语义） | 平台免费节点 | 我的订阅 | 手动添加 | 备注 |
|---|---|---|---|---|---|
| **Ping 延迟** | `dot.radiowaves.left.and.right` / `Sensors` 或自绘声波 | ✓ | ✓ | ✓ | 单节点延迟测试；成功后写右侧延迟胶囊 |
| **吞吐量测试** | `arrow.up.arrow.down` / `SwapVert` 或自绘 ↓↑ | ✓ | ✓ | ✓ | 测下载/上行 Mbps；iOS 为 `.arrow.up.arrow.down` 风格，Android 稿用 ↓↑ 双箭头 |
| **设为当前节点** | `checkmark.circle` / `CheckCircleOutline` | ✓（若已当前 → 显示禁用行「当前节点 ✓」） | ✓ | ✓ | 仅切换当前节点，不自动连接/测速 |
| **编辑** | `pencil` / `Edit` | **✗ 不出现** | ✓ | ✓ | 平台节点不可编辑 |
| **复制分享链接**（可选） | `doc.on.doc` / `ContentCopy` | **✗ 不出现**（不暴露平台凭证） | ✓（有可生成/保留的分享链接时） | ✓ | 无分享链接时隐藏该行；标签可为「复制分享链接」；仅复制 vless:// 等标准链接 |
| **删除**（destructive） | `trash` / `DeleteOutline` | **✗ 不出现** | ✓ | ✓ | 平台节点不可删除；仅非平台节点；红色危险项、独立分组置底 |

- **分组**：① 测速组（Ping 延迟、吞吐量测试）→ 分隔线 → ② 节点组（设为当前节点、编辑、复制分享链接）→ 分隔线 → ③ 危险组（删除）。
- **动态可见**：整组测速受 `SpeedTestConfig.enabled` 控制——关闭时 **Ping/吞吐量两项都隐藏**（与现有批量测速按钮同一开关）；某协议不支持吞吐时「吞吐量测试」不可用（置灰/副文案「该协议暂不支持」，Ping 仍可用）。节点无分享链接时「复制分享链接」隐藏。**平台节点（`isFree == true` / `free == true` / `sourceName == "平台免费"`）永不出现编辑、复制分享链接、删除。**
- 稿中 iOS 平台节点为当前节点 → 第 3 行为禁用「当前节点 ✓」；非当前平台节点则显示可点的「设为当前节点」。订阅/手动节点若已是当前节点，同样显示禁用「当前节点 ✓」。

## 3. iOS 规格（contextMenu 风格）

| 项 | 数值 / 行为 |
|---|---|
| 触发 | 长按节点卡片 ≥ **0.5s**（SwiftUI `.contextMenu` 系统手势）；原生 contextMenu 自带背景模糊 + 卡片预览浮起；Haptic：`UIImpactFeedbackGenerator(style: .medium)` 触发一次（或 `.sensoryFeedback(.impact(weight: .medium), trigger:)`） |
| 背景 | 页面内容（导航/搜索/来源框/列表/Dock）整体模糊 `blur 13pt` + `brightness .56` + `saturate .82` + `scale 1.035`；**状态栏保持清晰**在最上层 |
| 卡片预览 | 左右各 26pt、顶部 `160pt`（完整菜单）/`214pt`（平台短菜单）；按原卡片放大 `1.035`；圆角 **18pt**、内边距 14；底 `#27322F → #141C1B` 155°；描边 `white@16%`（若该节点已选则 `accent #4CD1A0 @52%` + 淡外发光）；投影 `black@58%, y28 blur54`；内容与原卡片一致（协议头像/名/地址/来源标签/右侧延迟+测速） |
| 菜单容器 | 宽 **256pt**、水平居中；顶部 `276pt`（完整）/`332pt`（平台短）；圆角 **19pt**；内边距上下 6；底 180° `rgba(58,62,68,.80) → rgba(42,45,50,.84)` + 背景模糊 32 + 饱和 180%；描边 `white@12%`；投影 `black@55%, y28 blur56` + `y3 blur10 black@32%` + 内顶高光白 14% |
| 菜单行 | 高 **44pt**、左右内边距 16、图标 19pt + gap 12、文字 **15pt / Medium(500)** 字距 .2；普通行文字 `rgba(255,255,255,.96)`、图标 **薄荷 `#4CD1A0`**；右侧可选尾部（当前节点 ✓） |
| 分隔线 | 1pt `white@10%`，上下各 6pt；两组分隔（测速组后、节点组后） |
| 删除行 | 文字与图标 **`#FF6B6B`**（iOS 系统 destructive 红，与 App 深色主题适配）、位于最底独立组 |
| 禁用行（当前节点） | 文字/图标 `rgba(255,255,255,.40)`；尾部 ✓ 为 `accent@62%`；不可点、无按压反馈；VoiceOver 标注「当前节点，已选中，不可操作」 |
| 按压反馈 | 系统 contextMenu 行按下高亮（可自实现 `rgba(255,255,255,.08)` 圆角 10 内高亮）；选择动作触发 `UISelectionFeedbackGenerator().selectionChanged()`；删除用 `UINotificationFeedbackGenerator().notificationOccurred(.warning)` |
| 关闭/取消 | 点击菜单外任意位置 / 再次点按 / 下拉 / 系统返回手势 → 菜单收起，**不选中节点、不触发任何动作**；菜单展开期间页面不可滚动、不可点卡片；原长按 release **不会**触发 `onTapGesture` 选中 |

- 来源标签：卡片预览上保留（平台免费 mint / 订阅柔蓝 / 手动中性），与 `nodes-source-filter` 稿一致。
- 完整菜单 6 行高度：6×44 + 2×(1+12) + 上下 12 ≈ **302pt** → 顶部 276 底约 578pt，位于 Dock（顶约 790pt）之上不遮挡。
- 辅助功能：VoiceOver 将菜单朗读为「操作菜单」，每行读标题 + 角色（删除为 destructive）；支持 VoiceOver 激活；「减弱动态效果」时不做背景缩放动画。

## 4. Android 规格（玻璃底部 Action Sheet）

| 项 | 数值 / 行为 |
|---|---|
| 形态选择 | 长按 → **底部玻璃 Action Sheet**（Material bottom sheet 习惯 + 现有玻璃绿语言）；比 popup 更易单手点按、可放节点摘要与分组说明；与 App 的玻璃 Dialog 同一材质体系 |
| 遮罩 | `rgba(2,6,5,.66)` 覆盖整页（含状态栏与 Dock），可叠 2.5dp 背景模糊（稿有效果）；点遮罩/按返回键收起；遮罩出现 180ms 淡入 |
| 容器 | 贴底、左右 0，顶部圆角 **28pt**，底部延伸至屏幕底（内容避开手势条）；内边距顶 8；底 180° 渐变 `rgba(28,45,38,.985) → rgba(13,24,20,.992) 36% → rgba(6,11,9,.998)`；描边 `#B0E0D0@14%`（仅上/左右）+ 内顶高光白 14%；投影 `black@60%, y-24 blur60`；`backdrop blur 28` 可选；进入动画 220ms ease-out 自底上滑（`translateY 100%→0`），退出 180ms 下滑；`drag handle` 可下拉关闭 |
| 拖拽条 | 36×4dp r99 `white@22%`，顶部居中，距下 8dp |
| 头部节点摘要 | 左右 padding 20（上 4 / 下 14）；协议方块 42×42 r13 青绿玻璃底（同卡片头像）；gap 12；节点名 **15.5sp / Bold 700** `#F3FAF6` + 行内来源标签（平台免费 mint / 订阅柔蓝 / 手动中性，高 20 r999）；地址 12sp / Medium `#8FA39B` tabular；右侧 30dp 圆形 Ghost 关闭 ×（`white@5.5%` 底 + `line@11%` 描边，`#9CB0A7` 13dp 图标）。头部下分隔线 1px `B0E0D0@13%` 渐变（左右 20，下距 8） |
| 行容器 | 左右 10dp，行间 2dp；每行高 **54dp**、圆角 16dp、左右内边距 12dp、gap 12dp；按压态缩放 .985 / 叠白 5%（120ms），`indication = null`（无 Material 大涟漪） |
| 图标底座 | 34×34 r11：测速/当前节点组 `accent@10%` 底 + `accent@16%` 描边 + `#3BE3A4` 18dp 图标；编辑/复制分享组柔蓝 `rgba(111,211,255,.09)` 底 + `@18%` 描边 + `#9AD8FF` 图标；删除组 `danger@10%` 底 + `@20%` 描边 + `#FF9A9A` 图标 |
| 标题 / 尾注 | 行标题 **14.5sp / SemiBold 600** `#EEF7F3` 字距 .15；右侧辅助文字 10.5sp/550 `#70867C`（Ping 行 `ms`、吞吐行 `↓ / ↑ Mbps`）；删除行标题 `#FFA2A2`；禁用「当前节点」行：标题 `#8FA39B`/550、图标底座降亮（accent@6%）、右侧 16dp accent ✓（@85%），不可点 |
| 分组 | 测速两项后分隔线；节点组三项后分隔线；删除单独最后；分隔线 1px `B0E0D0@8.5%`，margin 6×12 |
| 底部 | 底部安全留白 30dp（手势条/导航条上方）+ 系统手势条 z 最上层 |
| 高度估算 | 平台短菜单约 **286dp**（顶部约 558dp）；完整 6 项约 **432dp**（顶部约 412dp），均不遮挡顶部节点摘要 |
| 取消 | 点遮罩 / 关闭 × / 下拉拖拽条 / 系统返回键（`BackHandler`）→ 收起无动作；展开时背景不可点/不可滚动；长按识别后消费手势，抬手不触发卡片 `onClick` 选中。`HapticFeedbackConstants.LONG_PRESS`（打开）、`CONFIRM`（选择行/删除）、`CLOCK_TICK`（测速状态变化可选） |

## 5. 测速进行中 / 结果态规格

### 5.1 触发与阶段

- 菜单位置选择 **Ping 延迟**：关闭菜单 → 该行立即进入 `Ping 中…`（不关闭/不改当前节点）；Ping 成功（拿到 ms）后 **自动继续吞吐量测试**：先下行（`测速中 ↓ xx%`）再上行（`测速中 ↑ xx%`），完成后回结果态。选择 **吞吐量测试**：同样先做 Ping（用于结果胶囊），再直接进入吞吐阶段；若已有本次会话的 Ping 结果可复用，否则显示 `Ping 中…`（顺序为 Ping → ↓ → ↑，同一状态机两种入口）。
- 同一时刻只跑 **一个** 单节点测试任务：测试进行中页头/计数行「批量测速」禁用；再次长按该节点或其他节点的测速项禁用（或先取消当前，二选一固定实现；推荐禁用并保持当前进度）。批量测速进行中，菜单的 Ping/吞吐量测试置灰并副文案「批量测速进行中」。
- 测试与节点 `id` 绑定：**切换来源分类 / 搜索 / 协议筛选 / 滚动 / 点选其它节点都不取消**测试；结果随节点保留并随时显示（即使该节点被筛选隐藏）。离开节点页再回来，若仍在测显示进度，已完成显示结果。
- 进度百分比来自实际吞吐阶段进度（`NodeSpeedTest` 现有 running/completed 字段）；本稿 42% 为示意。

### 5.2 进行中（行内）

| 平台 | 位置与样式 |
|---|---|
| iOS | 卡片右侧列替换（不再显示旧的延迟/测速按钮）：状态胶囊高 **27pt**、r999、padding 0 10、gap 6：spinner 10pt（1.5pt 环，`accent@26%` + 顶弧 `#76F4C3`）+ 文案 **11pt / 600** `#8FF5CB` on `rgba(76,209,160,.11)`、描边 `accent@25%`、内顶高光白 6%。Ping：`◌ Ping 中…`（无进度条）。吞吐：`◌ 测速中 ↓ 42%` / `◌ 测速中 ↑ 18%`，下方 78×3pt r99 进度条（底 `white@10%`，填充 42% 宽，渐变 `#4CD1A0→#76F4C3` + 柔光）。测试行卡片描边 `accent@32%`、微绿底；其余行不变 |
| Android | 标签行（协议 + 来源标签之后）追加状态胶囊：高 **26dp**、r999、padding 0 9、gap 5：spinner 11dp + 文案 **10.5sp / 650** `#C9FFEA` on `accent@11%`、描边 `accent@26%`。Ping：`◌ Ping 中…`。吞吐：`◌ 测速中 ↓ 42%`，标签行下方 168×3dp 进度条（底 `white@10%`，填充 42% 渐变 `#3BE3A4→#76F4C3`）+ 右侧 10sp `#9AD9C3`「下行吞吐」（上行阶段显示「上行吞吐」）。测试行卡片描边 `accent@34%` + `accent@8.5%` 柔光；该行右侧垃圾桶隐藏（防误删），完成后恢复；主内容与其它行对齐 |
| 取消 | **点按进度胶囊 = 取消本次单节点测试**（热区 ≥44/48，a11y「取消测试」；无需确认）→ 立即停止并恢复该节点**上一次已确认的结果/原状态**（不保留半截进度）；系统返回键在无菜单时不取消测试（仅页面返回）；切页不取消；应用进程结束自动取消 |

### 5.3 结果态

| 平台 | 延迟 | 吞吐量（Mbps，保留 1 位小数） |
|---|---|---|
| iOS | 右侧延迟胶囊（沿用现有）：minWidth 58pt、高 24pt、r999、11pt/700 tabular；`48 ms` 用 mint `#4CD1A0` on `accent@10%`；中延迟（如 176 ms）amber `#F2B25C` on `amber@10%`；未测「待测」灰 `white@50%` on `white@7.5%` | **标签行下方**新增一行 `.iresult`：margin-top 6、gap 12、11.5pt/600 tabular；`↓ 86.4 Mbps`（下箭头 + 数值 + 小号单位 10pt/82%）颜色 **`#65AEF6`**；`↑ 24.7 Mbps` 颜色 **`#F29E6A`**；卡片高度随内容自然增加 18–20pt；右侧仍保留延迟胶囊 + 小「测速」按钮（可重测） |
| Android | **标签行下方**结果区：margin-top 7；第一行 `延迟 48 ms` **11.5sp / 650 accent `#3BE3A4`** tabular（超时 amber `#FFB86B`、失败 danger `#FF8A80`、不支持/未测 `#7E948A`）；第二行 11sp/550 `#B7C9C0`：`下行 86.4 Mbps · 上行 24.7 Mbps`，下行数值 `#8FD5FF`、上行数值 `#FFC08A`（其余分隔/单位保持 `#B7C9C0`）；右侧垃圾桶恢复、「单测」按钮仍在标签行（可重测） |

**状态枚举与文案**

| 状态 | 显示 |
|---|---|
| Ping 成功（≤120 ms） | `48 ms`（绿 mint / accent） |
| Ping 中等（121–300 ms） | `176 ms`（amber `#F2B25C` iOS / `#FFB86B` Android） |
| Ping 较慢（>300 ms） | 数值仍显示，danger 色（iOS `#F26868` 档 / Android `#FF8A80`） |
| Ping 超时 | 胶囊/首行「**超时**」amber；**不再进入吞吐阶段**；无吞吐行（清掉旧吞吐结果） |
| Ping 失败 | 「**失败**」danger；不进入吞吐；无可执行/不可达提示不额外弹窗 |
| Ping 不支持 | 「**不支持**」灰；不进入吞吐 |
| Ping 成功、吞吐失败 | 延迟胶囊/首行保留成功值；吞吐行显示 `↓ — Mbps · ↑ — Mbps` + 次行/尾部小字「吞吐量测试失败」（danger 11sp）或仅 `↓ —  ↑ —`；可重测 |
| 吞吐成功 | `↓ 86.4 Mbps ↑ 24.7 Mbps`（iOS）/ `下行 86.4 Mbps · 上行 24.7 Mbps`（Android）；上行缺失显示 `↑ — Mbps` / `上行 — Mbps` |
| 未测/被清除 | iOS「待测」灰胶囊；Android 无结果行（若之前有旧结果则保留旧结果直至新测试完成/失败覆盖） |
| 取消 | 恢复测试前状态（旧延迟/旧吞吐保留）；不写入新结果 |

- 结果写入现有 `NodeSpeedTest.results[node.id]`（`SpeedStatus` / `delayMs` / `downMbps` / `upMbps`），不新增持久化；Ping 阶段值可在 throughput 阶段继续展示/最终以 `delayMs` 为准。
- 测速中不弹 Snackbar/Toast 干扰；完成/失败只在行内呈现（可选完成时轻触觉）。

## 6. 长按 vs 点击 / 触觉 / 取消（两端统一）

1. **点击（短按抬手）= 选中节点**：保持现有行为——把该节点设为当前节点（正在连接时沿用现有重选/重连策略）。阈值：按下到抬起 **< 0.5s** 且位移 < 约 10pt。绝不弹菜单、绝不触发测速。
2. **长按（≥0.5s）= 打开操作菜单**：达到阈值即刻触发触觉（iOS medium impact / Android `LONG_PRESS`）并弹出菜单/Sheet；**手势被消费**，随后手指抬起不触发 `onClick`/选中；菜单打开前若手指位移超过滚动阈值（~10pt）则取消长按识别，交给列表滚动（不弹菜单、不选中）。
3. **菜单内点击**：执行该项并立即收起菜单（Android Sheet 220→180ms 下滑退出；iOS 菜单淡出/缩放）。执行动作前后保持卡片可见（测试项不改变滚动位置；编辑打开现有编辑页；复制/删除收菜单）。
4. **取消**：a) 菜单外点击/遮罩/关闭 ×/下拉 Sheet/系统返回 → 仅收起，不改变任何状态；b) 测速中 → 点按该行进度胶囊取消；c) 长按不足或移动 → 视为点击或滚动；d) 不提供“撤销删除”弹窗（立即删除 + 轻提示，若产品加确认则复用玻璃确认框）。
5. **动作语义**：
   - **设为当前节点**：仅切换选中（当前已是该节点时菜单项为禁用「当前节点 ✓」，不显示可点项）；不自动开始连接，不关闭其它正在进行的筛选；收起菜单后该行出现 ✓ 已选、上一选中行取消。
   - **编辑**：仅订阅/手动节点；以现有编辑弹层打开并预填该节点；保存后名称/地址/协议/标签即时刷新，来源标签保持（订阅/手动）。平台免费节点无此项。
   - **复制分享链接**：仅当节点有可生成/保留的链接时显示（平台节点永不显示）；点击后写系统剪贴板（含凭证，避免在 toast 中回显链接），收起菜单 + 成功轻提示「已复制分享链接」/ 失败「复制失败，请重试」。可选项：iOS 也可用系统 ShareLink，但两端默认“复制到剪贴板”更一致。
   - **删除**：仅非平台节点（订阅/手动）；红色危险行独立置底；点击即执行现有 `store.delete(node)` / `Store.delete(node)`，收起菜单 + 轻提示「已删除节点」；若是当前选中节点回退逻辑沿用现有实现；订阅节点在下次刷新订阅时会重新出现（现有语义，可在确认/说明中提示）。
   - **Ping 延迟 / 吞吐量测试**：见 §5；菜单关闭后该行进入进行中态；测速期间该行仍可被短按选中（不影响任务），但不可再次打开测速菜单项/不能重复启动；批量测速与单节点测试互斥（启动一方禁用另一方相应入口）。
6. **触觉反馈汇总**：打开菜单：iOS `UIImpactFeedbackGenerator(.medium)` / Android `HapticFeedbackConstants.LONG_PRESS`（Android 系统长按默认触觉，可由 `performHapticFeedback` 触发）；点击菜单项：iOS `.selectionChanged()` / Android `CLOCK_TICK` 或 `CONFIRM`；删除执行：iOS `.notificationOccurred(.warning)` / Android `REJECT` 或 `CONFIRM`（以系统设置开启触觉为准；系统关闭触觉时全部静默）。
7. **无障碍**：卡片 `accessibilityHint` 改为「轻点选为当前节点，长按打开更多操作」；Android `Role.RadioButton` 保留选中语义并加 `onLongClickLabel="更多操作"`；菜单项 `Role.Button`（删除加 destructive 描述）；进度胶囊 `contentDescription="取消测试，测速中，Ping 阶段"` 等；动态字号放大时 Sheet 内容可滚动（最大高度 ~屏幕 80%），行高自适应 ≥54。
8. **手势冲突**：卡片在 `LazyColumn`/`List` 中支持纵向滚动，长按不阻断滚动；长按识别后背景禁止滚动；Android Sheet 拖拽条下滑关闭与内部滚动协调（内容超过最大高度时先滚内容，到顶再拖拽关闭）。

## 7. 文案表（中文为稿内用词；英文同源）

| Key / 场景 | 中文 | English |
|---|---|---|
| 菜单 · Ping | Ping 延迟 | Ping latency |
| 菜单 · 吞吐量 | 吞吐量测试 | Throughput test |
| 菜单 · 设为当前 | 设为当前节点 | Set as current |
| 菜单 · 已当前（禁用） | 当前节点 | Current node |
| 菜单 · 编辑 | 编辑 | Edit |
| 菜单 · 复制链接 | 复制分享链接 | Copy share link |
| 菜单 · 删除 | 删除 | Delete |
| 进行中 · Ping | Ping 中… | Pinging… |
| 进行中 · 下行吞吐 | 测速中 ↓ 42% | Testing ↓ 42% |
| 进行中 · 上行吞吐 | 测速中 ↑ 18% | Testing ↑ 18% |
| 进行中 · 阶段小字（Android） | 下行吞吐 / 上行吞吐 | Downloading / Uploading |
| 结果 · 延迟 | 48 ms ／ 延迟 48 ms | 48 ms ／ Latency 48 ms |
| 结果 · 吞吐（iOS 紧凑） | ↓ 86.4 Mbps ↑ 24.7 Mbps | ↓ 86.4 Mbps ↑ 24.7 Mbps |
| 结果 · 吞吐（Android 行文） | 下行 86.4 Mbps · 上行 24.7 Mbps | Down 86.4 Mbps · Up 24.7 Mbps |
| 结果 · 待测/超时/失败/不支持 | 待测 ／ 超时 ／ 失败 ／ 不支持 | Not tested ／ Timeout ／ Failed ／ Unsupported |
| 结果 · 吞吐失败 | 吞吐量测试失败 | Throughput test failed |
| 提示 · 复制成功/失败 | 已复制分享链接 ／ 复制失败，请重试 | Share link copied ／ Couldn't copy. Try again. |
| 提示 · 已删除 | 已删除节点 | Node deleted |
| 提示 · 批量进行中 | 批量测速进行中 | Batch test in progress |
| 提示 · 协议不支持吞吐 | 该协议暂不支持 | Not supported for this protocol |
| 无障碍 · 卡片提示 | 轻点选为当前节点，长按打开更多操作 | Tap to select, long-press for more actions |
| 无障碍 · 取消测试 | 取消测试 | Cancel test |

## 8. iOS ↔ Android 设计差异（同语义不同平台习惯）

| 维度 | iOS（`ios-*.png`） | Android（`android-*.png`） |
|---|---|---|
| 菜单形态 | 原生 `contextMenu` 风格：背景模糊压暗 + **卡片预览浮起** + 居中 256pt 玻璃菜单（r19，行高 44pt，15pt Medium） | 底部玻璃 **Action Sheet**：遮罩 blur + 圆角 28 顶底滑入；头部是**节点摘要行**（头像/名/来源标签/地址/关闭 ×），不是卡片预览；行高 54dp、图标带 34dp 底座的列表式菜单 |
| 图标风格 | 线性 SF Symbols 语义图标 19pt，直接着色（正常 mint `#4CD1A0`、删除 `#FF6B6B`、禁用灰） | Material Outlined 线性图标 18dp，放在 34dp r11 半透明 tint 底座中（测速青绿 / 编辑复制柔蓝 / 删除 danger 红） |
| 尾注 | 无尾注（当前节点行尾部 ✓） | Ping 行尾注 `ms`、吞吐行 `↓ / ↑ Mbps`（`#70867C` 10.5sp）；删除行独立红字无尾注 |
| 触发/取消 | 长按 0.5s 系统手势；点外面/下拉/返回手势取消；系统自动处理触觉 | 长按 0.5s + `HapticFeedbackConstants.LONG_PRESS`；遮罩/×/拖拽条/返回键取消；`BackHandler` 拦截 |
| 进行中 | 状态显示在卡片**右列**（替换旧延迟+测速）：`Ping 中…` / `测速中 ↓ 42%` 胶囊高 27pt + 78×3 进度条；卡片 accent 描边 + 轻微绿底 | 状态显示在**标签行内**（协议/来源标签后）：胶囊高 26dp + 168×3 进度条 +「下行吞吐」小字；测试中隐藏垃圾桶；卡片 accent 描边 + 柔光 |
| 结果 | 右列延迟胶囊（mint / amber / 待测灰）+ 标签行下方 `↓ 86.4 Mbps`（`#65AEF6`）`↑ 24.7 Mbps`（`#F29E6A`） | 标签行下方两行：`延迟 48 ms`（accent）+ `下行 86.4 Mbps · 上行 24.7 Mbps`（数值分别 `#8FD5FF`/`#FFC08A`，其余 `#B7C9C0`）；垃圾桶回到右侧 |
| 背景 | 深色 `#090C10` + mint `#4CD1A0` 系统语言；来源分类框与节点卡片沿用 task-20 iOS 稿 | 深绿玻璃 `#050807/#07100D` + 青绿 `#3BE3A4`；来源分类框、毛玻璃卡、悬浮 Dock 沿用 task-20 Android 稿 |
| 画布 | 402×874pt @3x（1206×2622） | 390×844dp @2x（780×1688） |

## 9. 实现落点提示（后续实现任务用，本次不写代码）

- **iOS `NodesView`**：给 `row(node)` 的卡片加 `.contextMenu`（SwiftUI 自动产生预览/背景模糊/触觉）——菜单内容按 §2 条件构建 `Button { … } label: { Label("Ping 延迟", systemImage: "dot.radiowaves.left.and.right") }`；`Button(role: .destructive)` 用于删除；已当前节点用 `Button` + `.disabled(true)` 显示 `Label("当前节点", systemImage: "checkmark.circle")`；平台节点 `isFree == true` 时不加编辑/分享/删除。行内状态读现有 `LatencyTester` / 吞吐结果/进度（新增单节点任务状态或在 `NodeSpeedTest` 等价物中暴露 per-node phase/progress），右列按 §5 替换；结果行放在 `itags` 下方。已有 swipeActions/contextMenu 的旧项与新菜单统一，避免重复入口。
- **Android `MainUi.kt UiNodesScreen / UiNodeCard`**：卡片 `Modifier.combinedClickable(onClick = onSelect, onLongClick = { menuNode = node; haptic… }, onLongClickLabel = …)`；`menuNode != null` 时显示底部 `Dialog(properties = DialogProperties(usePlatformDefaultWidth=false, decorFitsSystemWindows=false, dismissOnClickOutside=true))` 或 `ModalBottomSheet`，按 §4 画玻璃 Sheet；行按 §2 条件显示（`node.free` 时仅 Ping/吞吐/设为当前或当前节点）；`NodeSpeedTest` 已能对单节点 `start(context, listOf(node))` 并产出 `SpeedTestResult(delayMs, downMbps, upMbps, status)`，将其映射到 `UiNodeCard` 的进行中/结果 UI；测试中隐藏删除与「单测」、显示胶囊与进度；`onDelete` 仍只对 `!node.free` 提供。注意长按消费后不触发 `onClick`（`combinedClickable` 已处理）。
- 文案统一 `L.t(zh, en)` / iOS `LocalizedStringKey`；本目录仅设计稿与标注，不在本次任务改两端代码。
