# MyVPN Android · 全局美化设计规范与整改清单（v1.0）

| 项目 | 内容 |
|---|---|
| 版本 / 日期 | v1.0 · 2026-12-25 |
| 设计负责人 | UI 设计（`ui-design`） |
| 适用范围 | **Android 整个 App 的用户侧界面**：首页（未连接/已连接/连接中）、节点（列表/空态/选中/删除）、订阅、设置（全部区块）、底部导航、弹窗（添加节点/清除数据/更新提示）、Snackbar / 页内提示；反馈模块沿用 `DESIGN_SPEC.md` v1.1，共享本文 token |
| 高保真视觉稿 | `design/polish-android/01-home.png` … `11-nodes-empty.png`（全部 780×1688，即 390×844 @2x，Edge headless 真实截图）；可编辑源：同目录 `mock.html` + `mock.css` |
| 实拍评审对象 | `_verify/android-shots-all/`（冻结于 2026-12-25 21:18，构建 C：21:04:47 debug APK；源码 = `MainActivity.kt` 20:29:19 + `Feedback.kt` 21:20；主界面代码 `MainActivity.kt` 747 行） |
| 对照标杆 | ① iOS 设计语言：`App/DesignSystem/Theme.swift`、`Components.swift`（`glassEffect(.regular)` / `cardStyle` / 控件 token）、`RootView.swift`、`HomeView.swift`、`NodesView.swift`、`SettingsView.swift`、`NodeEditorView.swift`、`ForceUpdateView.swift`；② 反馈模块已落地的深绿玻璃语言（`feedback-ui` 基线、`DESIGN_SPEC.md` v1.1） |
| 现状结论 | **反馈模块已在 commit `39e496e` 基本完成 v1.1 对齐（见 `ui-review.md` v1.2 状态更新）；主界面仍是「深色底 + Material 3 默认组件」的混搭**：节点「添加」是 Material 紫色 tonal 胶囊 `#4B4559`，设置分流/语言选中是 Material 紫色 `#4A4458`，添加/清除/更新弹窗是默认灰紫 `#2B2930` 的 `AlertDialog`，底部导航是通栏实心 `NavigationBar`（`#0A100D`），Snackbar 是默认 Material 条。这正是用户说「安卓巨丑」的主因，也是本次整改重点。 |

> **一句话方向**：把反馈模块已经验证过的「近黑深绿底 + 青绿 accent + 半透明玻璃卡 + 大圆角 + 克制的字级」推广到全 App，**用户侧彻底移除紫色填充、默认灰底 Material 弹窗、Material 默认涟漪与通栏底栏**；交互密度对齐 iOS（Liquid Glass 的深色转译），而不是照搬 iOS 的中性灰底色。
>
> 编号说明：本文 §1–§7 为独立文档编号；引用 `DESIGN_SPEC.md §13/§14`、`ui-review.md §4–§7` 时均为外部文档的既有编号，不混用。

---

## 1. 设计原则（做任何一屏前先对齐）

1. **一个品牌色**：用户侧只认青绿 `#3BE3A4`（亮端 `#76F4C3`）。紫色 `#8A7CFF/#B0A6FF/#4A4458` **只属于管理后台/管理员头像**；Android 主界面任何选中态、按钮、图标都不得出现紫调。Material 3 的 `primary/secondaryContainer/inverseSurface` 默认是紫灰阶，必须换掉 colorScheme（§3.1 止血方案）。
2. **深绿近黑，不是纯黑也不是灰**：底色 `#050807`；页面背景 = 顶部偏右极淡的 accent 辉光（15%）+ 纵向 `#07100D → #050807` 渐变；卡片必须是**带色相的深绿玻璃**（`#1E3029 → #0F1A16 → #080E0C` 半透明渐变），不是 Material 的 `Surface`/`SurfaceVariant` 灰。
3. **玻璃质感四件套**：① 左上到右下的半透明渐变底；② 1dp 描边 `#B0E0D0@11%`；③ 顶缘内高光 `white@7.5–16%`；④ 柔和大投影 `black@34% y16 blur34` + 可选 accent 外发光（只给选中/激活）。缺任何一项都会退回「普通深色卡片」。
4. **形状语言统一**：大卡片/行卡 `22dp`、列表条目 `20dp`、输入框 `14–16dp`、按钮 `14dp`（大）/ `999dp`（胶囊工具钮）、选中指示 `999dp`、弹窗 `26dp`、图标底座 `12–14dp`（方形）或圆形。**不要再出现方角输入框、圆角 6 的徽章、白描边胶囊按钮三种形状混用。**
5. **iOS Liquid Glass 的 Android 转译**：iOS 26 `glassEffect(.regular)` 在 Android 上 = 半透明深绿渐变 + 高光描边 + 背景模糊（可用时）+ 柔和投影；首版用「半透明渐变 + 高光 + 投影」即可达到视觉稿 90% 观感，**不把真实背景模糊作为验收硬条件**（Compose 的 `Modifier.blur` 只模糊自身内容，不能直接做背景毛玻璃；真需求可后续用 API 31+ `RenderEffect` 快照层或成熟库）。
6. **层级靠字重/明度，不靠更多颜色**：主文字 `#EEF7F3`；次文字 `#9CB0A7`；三级/说明 `#70867C`；彩色只用于 accent（行动/选中/已连接）、down/up 数据色（`#6FD3FF/#F5A56B`）、amber 警示 `#EEBE5C`、danger `#FF8B8B`。禁用态用降透明/降明度，不变紫不变红。
7. **克制的动效**：按压缩放 `.96–.97`（120ms ease-out），选中切换 160ms 淡入/交叉，连接成功只做「柔和的呼吸光晕」不弹跳，不用 Material 默认大涟漪。尊重系统「移除动画」。
8. **触控热区 ≥48dp**：图标视觉尺寸按稿，热区外扩（`minimumInteractiveComponentSize()` 或透明 padding），尤其 22dp 的移除 ×、31dp 的工具、33dp 的发送、圆形返回钮。
9. **深色固定**：不跟随系统浅色；系统弹层（照片选择器、输入法、VPN 授权、通知权限）可浅色，不算破版。
10. **一屏一亮點**：每页只允许一个视觉焦点（首页=连接球、节点=选中卡、订阅=刷新按钮、设置=当前选中分段），其余退后。

---

## 2. Design Tokens（与高保真稿、`mock.css` 一一对应）

### 2.1 颜色

| 语义 | Token | 值 | 用途 |
|---|---|---|---|
| 背景 | `bg` | `#050807` | 页面底 |
| 背景顶 | `bgTop` | `#07100D` | 纵向渐变起点 |
| 表面 | `surface` | `#0D1412` | 输入框底、内嵌槽 |
| 表面抬升 | `surfaceRaised` | `#121B18`（稿内玻璃高光端 `#1E3029@70%`） | 玻璃渐变亮端 |
| 主文字 | `text` | `#EEF7F3` | 标题、正文、数值 |
| 次文字 | `text2` | `#9CB0A7` | 说明、未选标签、副标题 |
| 三级文字 | `text3` | `#70867C` | 计数、提示、未选图标 `#7E948A` |
| 描边 | `line` | `#B0E0D0@11%` | 卡片/按钮/输入框描边；弱描边 `@8.5%` |
| accent | `accent` | `#3BE3A4` | 主行动、选中、已连接、图标高亮 |
| accent 亮端 | `accent2` | `#76F4C3` | 渐变高光、成功文字、发光 |
| on-accent（深墨） | `accentInk` | `#042017` | 青绿底上的文字/图标 |
| 柔和 accent 文字 | `accentSoftText` | `#C9F8E6` / `#A9F5D8` | 玻璃/次按钮上的 accent 字 |
| accent 玻璃底 | `accentTint` | `#3BE3A4@10–12%` | 选中胶囊、icon tile、柔和按钮底 |
| accent 描边 | `accentLine` | `#3BE3A4@28–46%` | 选中/柔和按钮描边 |
| danger | `danger` | `#FF8B8B`（文字亮端 `#FFB3B3`） | 清除数据、错误 |
| warning/amber | `amber` | `#EEBE5C` | 等待、提示、更新可选项 |
| 下行数据 | `down` | `#6FD3FF` | 下行箭头/折线 |
| 上行数据 | `up` | `#F5A56B` | 上行箭头/折线 |
| 主按钮渐变 | `ctaGradient` | 135° `#65EFBC → #32D99C 62% → #24C38D` | 页面唯一主按钮 |
| 主按钮投影 | — | `0 10 24 rgba(46,216,158,.22)` + inset top `rgba(255,255,255,.38)` | 主按钮 |
| 玻璃卡渐变 | `glassGradient` | 150° `rgba(30,48,41,.70) → rgba(15,26,22,.78) 46% → rgba(8,14,12,.88)` | 所有标准玻璃卡 |
| 危险卡渐变 | `dangerGlass` | 150° `rgba(46,29,28,.58) → rgba(15,20,18,.82) 52% → rgba(8,14,12,.90)` | 清除数据入口/危险弹窗 |
| 弹窗底 | `dialogBg` | 160° `rgba(28,44,38,.975) → rgba(13,23,19,.985) 48% → rgba(7,12,11,.992)` | 弹窗 |
| 遮罩 | `scrim` | `rgba(2,6,5,.74)` + 3dp 模糊（可选） | 所有弹窗 |
| 底栏底 | `dockBg` | 180° `rgba(22,36,31,.76) → rgba(9,16,13,.88)` | 悬浮 Dock |
| Dock 选中 | `tabOnBg` | 180° `rgba(59,227,164,.22) → rgba(59,227,164,.085)`，描边 `rgba(59,227,164,.32)` | 选中药丸 |
| Dock 未选 | `tabOff` | `#7E948A` | 图标+标签 |
| 选中滑块（分段） | `segOnBg` | 180° `rgba(59,227,164,.27) → rgba(59,227,164,.115)`，描边 `rgba(59,227,164,.46)`，字 `#E9FFF5` | 分流/语言选中 |
| 分段槽底 | `segTrack` | `rgba(4,10,8,.55)`，描边 `rgba(176,224,208,.085)`，内阴影 | 分段控件轨道 |

> **Compose 颜色写法**：`Color(0xFF3BE3A4)`；带透明度用 `Color(0x1F3BE3A4)`（0x1F≈12%）或 `Accent.copy(alpha = 0.12f)`。主界面目前 `Bg/Surface/Raised/Accent/TextPrimary/TextSecondary/TextTertiary/Danger/Warning`（`MainActivity.kt` 51–59 行）要并入统一 token：`TextPrimary #F0F5F2→#EEF7F3`、`TextSecondary #93A19B→#9CB0A7`、`TextTertiary #64736C→#70867C`、`Danger #FF6B6B→#FF8B8B`、`Warning #FFC661→#EEBE5C`、`Surface #111716→#0D1412`、`Raised #18211F→#121B18`。

### 2.2 字级（sp；字重为 Compose `FontWeight` 最近档）

| 角色 | 字号 / 字重 | 行高 | 颜色 | 出现处 |
|---|---|---|---|---|
| 页面大标题 | 30 / 800（ExtraBold），字距 −0.6 | 40 | `#F4FAF7` | 节点 / 订阅 / 设置 左上标题 |
| 品牌字标 | 24 / 800，字距 −0.3 | 28 | `#F4FAF7` | 首页「MyVPN」（现有 24 保留） |
| 品牌副标题 | 11.5 / 400 | 16 | `#7F958B` | 「私有连接，本地管理」 |
| 卡片主标题 | 16 / 700 | 21 | `#F3FAF6` | 当前节点名；节点名 15.5/700；行卡标题 14.5/650 |
| 正文 / 数值 | 14 / 400–500；大数字 28 / 800（tabular） | 20 / 34 | `#EEF7F3` | 输入文本、速率「2.4 MB/s」 |
| 按钮主 | 14 / 750 | 20 | `#042017` | 主按钮；次按钮 13–13.5 / 650 |
| 小标题 / 卡片标签 | 12–13.5 / 600–650 | 18 | `#A9BCB3` / `#EAF5EF` | 「实时流量」「订阅地址」「分流模式」 |
| 说明 / 副标题 | 11.5–12 / 400–500 | 17–18 | `#8FA39B` / `#9CB0A7` | 卡片副文、列表地址、关于版本 |
| 微标签 / 徽章 | 10–10.5 / 600–650 | 14 | accent 或 `#A9BCB3` | 胶囊、徽章、TagBadge |
| 计数 / 三级 | 10.5–11.5 / 500 | 16 | `#70867C` | 「共 3 个节点」「最近 60 秒」 |
| Dock 标签 | 10 / 600，字距 .2 | 12 | 选中 accent / 未选 `#7E948A` | 底部四项 |
| 弹窗标题 | 18.5–19 / 750 | 26 | `#F4FAF7` | 添加节点/更新/清除 |
| 弹窗正文 / 字段标签 | 13 / 400 · 11.5 / 600 | 21 / 16 | `#B6C8BF` · `#9CB0A7` | 清除说明、表单 label |

### 2.3 圆角 / 间距 / 描边 / 投影

| Token | 值 | 用途 |
|---|---|---|
| `r-dialog` | 26dp | 所有弹窗 |
| `r-card` | 22dp | 首页节点卡/流量卡、订阅卡、设置卡 |
| `r-list` | 20dp | 节点列表条目 |
| `r-input` | 14–16dp（搜索 16、弹窗输入 14、订阅多行 16、分段槽 16） | 输入框、分段轨道 |
| `r-button` | 14–15dp | 常规按钮（主/次/危险）；Dock/胶囊 999dp |
| `r-tile` | 12–14dp | 方形图标底座（首页 14、列表 13、弹窗 12） |
| 间距阶梯 | 4 / 6 / 8 / 10 / 12 / 14 / 16 / 18 / 20 / 24 / 32 | 4pt 基准 |
| 页面横向 gutter | 20dp | 四页统一（现状已 20） |
| 内容顶（状态栏下） | 状态栏 44 + 10 | 大标题距顶约 54；首页品牌区 top +2 |
| 卡片间距 | 12dp（设置/首页节点→流量 12，首页品牌→球 14→球 264→节点卡 20） | 统一节奏 |
| 卡片内边距 | 标准 15–16；行卡 13–15；弹窗 20–22 | 稿内实际 |
| 描边 | 1dp（细线） | 卡片 `line`、主按钮 `white@20%`、选中 accent 30–46% |
| 投影 | 卡片 `y16 blur34 black@34%` + `y2 blur6 black@22%`；Dock `y22 blur46 black@56%`；主按钮绿光；弹窗 `y30 blur70 black@66%` | Compose 用 `Modifier.shadow` + drawBehind 渐隐；不要 Material tonal elevation 灰雾 |

### 2.4 图标

- 风格：线性圆头（1.7–1.9dp stroke，视觉 24 网格）；品牌盾牌、已选 ✓、发送等关键实心图形可用 `Icons.Rounded.*`。主界面现大量 `Icons.Default.*`（即 Filled）24dp：`Shield/Dns/Sync/Settings/Add/Search/QrCodeScanner/DeleteOutline` 等 → 统一改 `Icons.Outlined.*`（`Dns/Sync/Settings/Add/Search/QrCodeScanner/Refresh/OpenInNew/DeleteOutline/Bookmark/Info/Link/Globe/...`）或自绘 vector（色值用 tint）。
- 尺寸：Dock 22dp；首页品牌 23dp（底座 42）；卡片图标 20–21dp（底座 40–44）；列表协议字 11.5/800 或图标；按钮内图标 15–16dp；微图标（标签、微章）12–14dp；搜索 18dp；Dock 选中图标加 `drop-shadow(accent@55%, r7)` 等效发光（Compose 可用 `Modifier.shadow`/`drawBehind` 柔光，或简化为更亮 tint + 药丸底发光）。
- 颜色：默认继承；accent 图标只用于主行动/选中/激活；三级别用 `#7E948A`；危险 `#FF9A9A`。**不要**每个图标都染 accent（现在首页盾、节点图标、订阅扫一扫都 accent，需按层级取舍：首页品牌盾/连接球可发光；普通列表图标降为次色）。

### 2.5 动效

| 场景 | 时长 / 曲线 | 实现提示（Compose） |
|---|---|---|
| 按钮/卡片/Dock 按压 | 120ms ease-out，scale `.97`（Dock `.96`），松手回 1；可叠 6% 黑 | `animateFloatAsState(if (pressed) .97f else 1f, tween(120, easing = FastOutSlowInEasing))` + `graphicsLayer { scaleX = s; scaleY = s }`；`indication = null` |
| 分段/标签选中切换 | 颜色/背景 160ms ease-out；滑块可 `animateFloatAsState` 位移 | `animateColorAsState(tween(160))`；`animateDpAsState` 指示器偏移 |
| Tab 切换 | 160ms 交叉淡入；Dock 药丸状态随 `selected` 动画 | `Crossfade(targetState = tab, animationSpec = tween(160))` 或 `AnimatedContent` |
| 连接成功/已连接 | 光晕呼吸 2.4s ease-in-out 循环（透明度 .55↔1 或 scale .98↔1.02），断开立即停止并回静态 | `rememberInfiniteTransition().animateFloat(...)`；`LocalMotionDurationScale`/系统动画关闭时静止 |
| 速率曲线 | 新采样 200ms 线性推进；不弹跳 | 自绘 `Canvas`/`Path` |
| 弹窗进出 | 系统默认 200ms；遮罩淡入；内容 scale .98→1 + 淡入（可选） | `Dialog` 默认 + `AnimatedVisibility` |
| Snackbar | 进 180ms 上移 8dp + 淡入；出 160ms 淡出；停留 3.5–4s；同屏只留一条 | `AnimatedVisibility(enter = slideInVertically { it/2 } + fadeIn(), exit = fadeOut())` |
| 刷新/加载 | 系统 spinner 1s 线性；按钮内 16dp stroke 2；刷新按钮保持宽度 | `CircularProgressIndicator(size 16.dp, strokeWidth 2.dp, color = accentInk)` |
| 减弱动态 | 系统 `ANIMATOR_DURATION_SCALE == 0` 或 `LocalMotionDurationScale.scaleFactor == 0f`：全部落到终态，不做呼吸/位移 | — |

---

## 3. 通用组件规范（全 App 复用）

### 3.1 止血：先换掉 Material 3 的紫灰默认色

`MainActivity` 的 `MaterialTheme(colorScheme = darkColorScheme(primary=Accent, …))` 只改了 `primary`；`FilledTonalButton` 用 `secondaryContainer`、`FilterChip` 选中也用 `secondaryContainer`、`AlertDialog`/`Snackbar` 用 `surfaceContainerHigh`/`inverseSurface`——这些没被覆盖，所以漏出 `#4A4458/#4B4559/#2B2930`。**第一步**把 scheme 补全（即使后面全部换成自定义组件，也能兜底）：

```kotlin
private val AppScheme = darkColorScheme(
    primary = Accent, onPrimary = AccentInk, primaryContainer = Color(0xFF123D2F), onPrimaryContainer = Color(0xFFC9F8E6),
    secondary = Accent, onSecondary = AccentInk, secondaryContainer = Color(0xFF163B30), onSecondaryContainer = Color(0xFFD9FFEF),
    tertiary = Accent, onTertiary = AccentInk,
    background = Bg, onBackground = TextPrimary, surface = Surface, onSurface = TextPrimary,
    surfaceVariant = Raised, onSurfaceVariant = TextSecondary, outline = Color(0xFF2A3D35),
    surfaceContainerLow = Color(0xFF0B1310), surfaceContainer = Color(0xFF0E1714), surfaceContainerHigh = Color(0xFF111C18), surfaceContainerHighest = Color(0xFF14221D),
    inverseSurface = Color(0xFF15231E), inverseOnSurface = Color(0xFFEAF5EF), inversePrimary = Accent,
    error = Danger, onError = Color(0xFF2A0E0E)
)
```

> 但**不要停在换色**：`FilledTonalButton`、默认 `FilterChip`、`OutlinedTextField`、`AlertDialog`、`Snackbar`、`NavigationBar` 的 Material 形态（直角/胶囊混用、默认灰底、大涟漪）仍与高保真稿不符，必须按下文自定义或指定形状。

### 3.2 GlassCard（玻璃卡）

- 圆角 `22dp`（列表条目 20、弹窗 26）；底渐变 `glassGradient`；1dp 描边 `line`；顶缘内高光 `white@7.5%`；外部柔影 `black@34%, y16, blur34`。可选 `Modifier.blur` 不用于背景；不要给每张卡套 `Modifier.shadow` 默认灰 elevation（会发灰）。
- **Compose 建议**（保留 Feedback 现有风格，抽成公共 `GlassCard`）：

```kotlin
@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(22.dp),
    borderColor: Color = LineColor,
    colors: List<Color> = listOf(Color(0xFF1E3029).copy(alpha = .70f), Color(0xFF0F1A16).copy(alpha = .78f), Color(0xFF080E0C).copy(alpha = .88f)),
    contentPadding: PaddingValues = PaddingValues(16.dp),
    content: @Composable ColumnScope.() -> Unit
) {
    Column(
        modifier.clip(shape)
            .background(Brush.linearGradient(colors, start = Offset.Zero, end = Offset.Infinite))
            .border(1.dp, borderColor, shape)
            .shadow(16.dp, shape, ambientColor = Color.Black.copy(alpha = .18f), spotColor = Color.Black.copy(alpha = .34f))
            .padding(contentPadding),
        content = content
    )
}
```

> 注：`Modifier.shadow` 必须在 `clip/background` 之前使用（链式顺序影响绘制）；若不明显，用外层 Box `drawBehind` 画柔影或降级为边框+inset 高光即可，**不允许**出现 Material tonal elevation 那种整块变灰。顶缘高光可用 `drawWithCache` 画一条 1dp 白 7% 的顶部圆角线，或省略。

### 3.3 IconTile（图标底座）

- 方形：`42/44dp` 圆角 `14dp`（小 40→13、弹窗 38→12、26→9）；底 `accent@20%→7%` 渐变 + 描边 `accent@20%` + 内高光 `white@16%`；图标 `20–23dp` accent，带柔光（`drop-shadow accent@35%`，Compose 可用 `drawBehind` 径向光或略亮 tint）。
- 危险版：底 `danger@16%→6.5%`、描边 `danger@22%`、图标 `#FF9A9A`，无绿光。
- 中性版（iOS IconTile tint: textSecondary）：底 `white@5%`、描边 `line`、图标 `#9CB0A7`。

### 3.4 按钮族（五式，形状/高度统一）

| 样式 | 底 / 描边 / 字色 | 高度·圆角 | 用途 |
|---|---|---|---|
| Primary（主） | 135° `#65EFBC→#32D99C 62%→#24C38D`；描边 `white@20%`；字/图标 `#042017` 750；阴影 `0 10 24 accent@22%` + inset 白 38% | 46–52dp / 14–16dp（表单提交 52/16、页面内 46/14、弹窗 48/15） | 每屏唯一主行动：刷新订阅、保存节点、立即更新、手动添加节点 |
| Accent Soft（青绿次主） | 底 180° `accent@15%→7.5%`；描边 `accent@30%`；字 `#C9F8E6` 650；图标 accent；内高光白 14% | 40–46dp / 14dp 或 999dp 胶囊（节点「添加」=40dp 胶囊） | 检查更新、保存、次要但推荐的操作 |
| Ghost / Glass（中性次） | 底 `white@5%`；描边 `line@11%`；字 `#E6F2EC` 600；图标 `#A9BCB3`；内高光白 8% | 40–46dp / 14dp 或胶囊 | GitHub Releases、取消、稍后、次级操作 |
| Quiet（安静） | 底 transparent/white@3%；无描边或 `line@8%`；字 `text2` | 44dp / 14dp | 卡片内轻量按钮（如「知道了」文字动作） |
| Danger Tonal（危险） | 底 180° `danger@19%→9%`；描边 `danger@34%`；字 `#FFC0C0` 750；内高光白 12% | 48dp / 15dp | 清除数据确认；**不用大红实心**，克制但明确 |

- 统一按压：`scale .97` + 透明度 .85，120ms；禁用：整体 α .38–.45、无投影、不可点；加载中：保持原尺寸/原底色，图标位换 16dp spinner（主按钮用 `accentInk`，次按钮用 accent），文字可换「刷新中…/保存中…」，不可重复点击。
- **现有 Material `Button/OutlinedButton/FilledTonalButton/TextButton` 全部替换**；临时过渡可用 `ButtonDefaults.*Colors(containerColor = …, contentColor = …)` + `shape = RoundedCornerShape(14.dp)`，但轮廓/高光/按压仍建议自定义。

### 3.5 胶囊与分段

- **FilterChip（单枚胶囊）**：高 34dp、圆角 999、水平 padding 14；未选 `white@3.5%` 底 + `line@10%` 描边 + `#A9BCB3` 字 12.5/600；选中 `accent@25%→11%` 渐变底 + `accent@46%` 描边 + `#D9FFEF` 字 12.5/700 + 外发光 `accent@11% r18` + 顶高光白 17%。用于节点协议筛选、语言/分流等**横向独立选择**（若保留分段样式见下）。
- **SegmentedControl（分段药丸槽，推荐设置页用）**：轨道高 46dp（内边距 4dp + 项 36dp + 描边），圆角 16dp，底 `rgba(4,10,8,.55)`、描边 `rgba(176,224,208,.085)`、内阴影 `black@36%`；每项 flex 等宽、高 36、圆角 11、字 13/600；选中用 `segOnBg` 渐变 + `accent@46%` 描边 + `#E9FFF5` 700 + 内高光白 17% + 柔光；未选文字 `#8FA39B`。**绝不再用 `FilterChip` 默认的紫色 `secondaryContainer` 填充**（实拍 `#4A4458`）。
- **Badge/MiniTag**：高 21dp、圆角 999、padding 0 8、字号 10.5/650；主徽章 `#7EF2C4` on `accent@10%` + 描边 `accent@15%`；柔和徽章 `#9AD9C3` on `accent2@6.5%` + 描边 `accent2@11%`。不再是圆角 6 的方块。
- **StatusPill**：高 30dp、圆角 999、padding 0 12（左 10）；6dp 圆点 + 12sp/650。未连接：底 `white@5.5%`、描边 `line@11%`、字 `#B3C5BC`、点 `#7E948A`；已连接：底 `accent@11.5%`、描边 `accent@28%`、字 accent、点 accent + `box-shadow accent@90% r8` + 外发光；连接中/重连用 amber 同构；错误用 danger 同构。

### 3.6 输入框（搜索 / 订阅 URL / 弹窗字段）

- 统一圆角：搜索 16、订阅多行 16、弹窗字段 14；高：搜索 46、弹窗 46、订阅 78（多行）。
- 底 `rgba(8,14,12,.66)`（搜索）/`rgba(4,10,8,.55)`（弹窗/订阅）；描边 `rgba(176,224,208,.10)`；内阴影上方暗 `black@34%`；占位 `#71867C`（弹窗 `#6F857B`）；正文 `#EEF7F3` 13–14sp；聚焦：描边 `accent@46%` + 外圈 3dp `accent@9%`，前置图标转 accent，光标 1.5dp accent。
- 弹窗字段采用「**小标签在上**（11.5/600 `#9CB0A7`，前置 12dp 图标）+ 输入行」，不再用 Material outlined 浮动标签压边框；端口默认 `443`，右侧灰字 `1 – 65535`；UUID 为单行等宽（可 `FontFamily.Monospace`），不自动大写。
- 搜索框可用 `OutlinedTextField(shape = RoundedCornerShape(16.dp), colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = accent.copy(.46f), unfocusedBorderColor = line, focusedContainerColor = Color(0x1F080E0C)…))`，但必须去掉默认 white 描边和方角；或直接用 `BasicTextField` + 外层玻璃 Box 实现与稿一致。

### 3.7 EmptyState（空态）

- 结构：76×76 圆角 24 accent 玻璃图标底座（软发光）→ 上距 18；标题 19/750 `#F2FAF6`；说明 12.5/1.5 `#8FA39B` 居中、最大宽 250；操作按钮 230 宽、竖排 gap 10（主按钮 46/14 + Ghost 46/14）。
- 文案：节点空态标题「还没有节点」/ "No nodes yet"；说明「从订阅链接一键导入，或手动添加节点。」/ "Import from a subscription or add a node manually."；主按钮「手动添加节点」/ "Add manually"；次按钮「去订阅页导入」/ "Import from subscription"（`tab = 2`）。参考稿 `11-nodes-empty.png`。
- 筛选无结果（节点搜索）：「没有匹配的节点」+ 说明 + Ghost「清空筛选」。

### 3.8 Dialog（统一弹窗外壳）

| 属性 | 规格 |
|---|---|
| 遮罩 | `Color(0xBD020605)`（≈74%）整屏覆盖（含状态栏、Dock），可叠 blur 3dp（可选）；点遮罩：确认类可取消（返回键同），清除/强制更新不可点外取消 |
| 容器 | 左右 20dp（危险款 30dp），上下按内容居中/略偏上；圆角 26dp；底 `dialogBg`；描边 `rgba(176,224,208,.15)`（危险 `rgba(255,139,139,.21)`）；投影 `0 30 70 black@66%`；内边距 20–22；禁止默认 `AlertDialog` 灰底 `#2B2930` |
| 头部 | 38×38 r12 accent IconTile（危险 52×52 r17 居中 danger tile）+ 标题 18.5–19/750 `#F4FAF7` + 右侧 32dp 圆形 Ghost 关闭 ×（危险款绝对定位右上） |
| 正文 | 13sp `#B6C8BF` 行高 21；辅助说明 12sp `#8FA39B`；可配内嵌信息框（更新 notes、危险警示条：圆角 13–15、tint 底 7.5%、描边 tint 16%、内边距 10–12、图标 15 tint） |
| 按钮行 | 底部两枚，高 48、圆角 15、gap 10；取消在左（Ghost，权重 .78–1），主行动在右（Primary 或 Danger Tonal，权重 1.15–1.22）；文字 14；按钮内可带 16dp 图标 |
| 动效 | 系统 Dialog 进出；遮罩淡入；不弹跳。键盘弹起时容器上移/内部滚动，按钮始终可达（添加节点 4 字段在小屏需 `verticalScroll` + `imePadding`） |

**三种弹窗的具体文案/结构**见 §4.6。

### 3.9 Snackbar / 页内提示

- **GlassSnackbar（全局单例）**：左右 16dp；位于 Dock 上方 12dp（`bottom = 104dp + navigationBars inset`，即 Dock 68 + 底部 22 + 间距 14 ≈ 104）；最小高 54dp；圆角 16dp；底 160° `rgba(26,42,36,.965) → rgba(12,21,18,.975) 55% → rgba(8,14,12,.985)`；描边 `rgba(176,224,208,.15)`；投影 `0 20 44 black@56%` + `0 4 10 black@34%` + inset 白 13% + 可选 tint 外发光 5.5%。结构：30×30 r10 语义图标底座（tint 12% 底 + 18% 描边 + 16dp 图标）→ 正文 12.5/550 `#EAF5EF` 行高 18，最多 2 行 → 右侧动作胶囊（高 34、圆角 10、tint 10% 底 + tint 20% 描边 + `#C9FFEA`/tint 字 12.5/700；如「知道了」）。进入 180ms 上移 8dp+淡入，出 160ms 淡出；3.5–4s 自动消失；同屏只留一条，新消息顶替旧消息。
- **语义色**：info=accent（图标 `info`）；success=`#76F4C3`（`check_circle`）；warn=amber `#EEBE5C`（`warning_amber`）；error=danger `#FF8B8B`（`error_outline`，容器描边 `danger@20%`）。成功/信息型可自动消失；错误型建议停留更久或手动关闭（若带动作）。
- **页内 InlineNotice**：用于首页连接失败/停止原因、订阅更新失败等非瞬态提示：圆角 14、tint 8% 底、tint 16% 描边、内边距 12、图标 14–15 `#EEBE5C/#FF8B8B`、正文 12 `#B6C8BF`、可选右侧 24dp ×。放在相关卡片下方，不遮内容，不叠 Snackbar 重复同一条错误。
- 替换 `MainActivity` 中 `Snackbar(...)` 默认组件；可保留一个 `SnackbarHostState` 思路，但必须自定义 `SnackbarHost { data -> GlassSnackbar(...) }` 或直接用状态变量在根 `Box` 渲染 `GlassSnackbar`，放在 Dock 之上。
- 文案示例：分流切换「分流已切换为「全局」，重连后生效」/ "Routing set to Global · Reconnect to apply"；保存订阅「订阅地址已保存」；更新成功「已更新 {n} 个节点」；错误「订阅更新失败：{原因}」。`message` 状态应带 tone（INFO/SUCCESS/WARN/ERROR）。

---

## 4. 每屏规格（对照高保真稿，逐项可执行）

> 所有尺寸为 390dp 宽基准；`@2x` 稿像素 = 数值 ×2。颜色/圆角/字级引用 §2，不重复。

### 4.1 首页（`01-home.png` 未连接 / `02-home-connected.png` 已连接）

**纵向结构（间距从状态栏下 44dp 起）**

| 区块 | 规格 |
|---|---|
| 品牌行 | 顶距 2 + 高 44；左 42×42 r14 accent IconTile（盾 23 实心，柔光）+ gap 12；`MyVPN` 24/800 + `私有连接，本地管理` 11.5 `#7F958B`；右 StatusPill（§3.5），`margin-left:auto`；未连接文案「未连接」/ "Disconnected"，已连接「已连接」/ "Connected" |
| 连接球区 | 高 264、上距 14，水平居中：halo 268 圆（径向 accent 10%→0）；外轨 238（1dp `accent@10%`）；内轨 208（`white@5.5%`）；主球 178 圆，玻璃径向高光（左上 34%/24% 白 17%）+ 渐变 `#1E322B→#13231D→#09120F`，描边 `white@16%`，投影 `black@52% y26 blur52` + 内高光/内底暗。未连接：电源图标 40 `#B9CCC3` + 「点击连接」13/600 `#A9BDB4`（同现状结构，但玻璃质感/高光加强、外圈光更柔）。已连接：盾牌 40 accent + 柔光 `accent@65% r12`，文字「点击断开」`#D6FBEB`；球描边 `accent@58%`，外发光 `accent@23% y0 blur72` + `accent@16% blur22`；halo 提到 22%，外轨 `accent@24%`，内轨 `accent@13%`；可加 2.4s 呼吸（§2.5） |
| 当前节点卡 | 上距 20，高约 90（内边距 15/13），r22 玻璃；左 44 r14 IconTile（server 21）+ gap 12；小标题「当前节点」10.5/600 `#82988E` 字距 .55；节点名 16/700 `#F3FAF6`；meta `VLESS · 203.0.113.10:443` 11.5/500 `#8FA39B` tabular；右侧 28dp 圆形 accent 玻璃 chevron（accent@8.5% 底 + @13% 描边 + 14dp chevron）。空节点：名「未选择节点」、meta 空；仍可点进节点页 |
| 实时流量卡 | 上距 12，r22 玻璃，内边距 15/16/13。头部：26 r9 accent 玻璃小方块（wave 14）+「实时流量」12.5/600 `#B7C9C0`；右 Tag「最近 60 秒」10.5 `#8FA39B`（白 4.5% 底 + line 描边，胶囊）。速率行 margin-top 13：两列等分，中缝 1dp 渐变竖线；标签（↓ 下行 `#6FD3FF` / ↑ 上行 `#F5A56B`，箭头 13dp + 11.5/600），数值 28/750 `#F3FAF6` tabular，未连接 `0 B/s`，已连接示例 `2.4 MB/s` / `386 KB/s`。图表 margin-top 10、高 50、圆角 12：未连接=3 条虚线网格 + 居中「连接后显示实时速率」10.5 `#61786D`；已连接=下行/上行两条平滑曲线 + 面积渐变（down@30%→0 / up@18%→0），线宽 1.6–1.8，端点圆头，无坐标轴/无弹跳 |
| 底部留白 | 内容末项距 Dock 顶 ≥24；整页 `padding bottom ≥118dp`（Dock 68 + bottom 22 + 间距） |

**状态**：连接中（starting）：球保持未连接玻璃外观，外圈改 amber 细环/缓慢转圈可选，球下文案「正在启动 VPN…」13 accent，点击忽略；错误/无节点：球下方 InlineNotice（amber 或 danger，§3.9），不要只放一行 12sp 裸文字；当前 `message` 用 Snackbar，`error` 用页内卡均可，但同一条不双显。**现状差距**：首页结构已不错（`GlassCard` 24/18、球 250/184），但流量卡只有两行数字没有图表/时间标签，已连接球只有 1.2dp accent 描边无外发光，品牌文字 24 已对；改后观感见稿。

**Compose 实现提示**：球区用 `Box(240.dp?)` 内三层 `Box`；光晕用 `Brush.radialGradient`；曲线用 `Canvas` 绘制，采样 `LaunchedEffect(running)` 每 1s 收集 `VpnState.uplink/downlink` 最近 60 点（或 30 点），未连接/全 0 时画虚线底与提示；无采样数据时不要伪造速率。

### 4.2 节点（`03-nodes.png` 列表 / `11-nodes-empty.png` 空态）

| 区块 | 规格 |
|---|---|
| 页头 | 高 44、上距 4；左「节点」30/800（同订阅/设置）；右「+ 添加」胶囊：高 40、圆角 999、左 padding 11 右 15、gap 5、+ 16 accent、「添加」13.5/650 `#C9F8E6`；底 180° `accent@16%→7.5%`、描边 `accent@30%`、投影 `black@26% y8 blur18` + accent 外光 + 内高光白 16%。**替换 Material `FilledTonalButton`（实拍紫 `#4B4559`）**。长按/主行动不另加；非免费节点才显示删除入口（右侧 Ghost 垃圾桶 40dp 热区，或长按菜单） |
| 搜索框 | 上距 14、高 46、r16、底 `rgba(8,14,12,.66)`、描边 `rgba(176,224,208,.10)`、内阴影；放大镜 18 `#7E948A` gap 9 + placeholder「搜索节点名称或地址」13.5 `#71867C`；有内容时右侧 16dp 清除 ×（`#7E948A`）。不再用 `OutlinedTextField` 默认白描边小圆角 |
| 协议筛选 | 上距 12，横向可滚、隐藏滚动条；高 34、圆角 999、padding 0 14、gap 8；「全部」默认选中（`on`：accent 渐进底 + `accent@46%` 描边 + `#D9FFEF` 700 + 外光）；其余 `VLESS / VMess / Trojan / Hysteria2 / Shadowsocks` 未选（白 3.5% 底 + `line@10%` 描边 + `#A9BCB3` 600）。仅当节点非空显示；右侧露出半枚提示可滚。筛选逻辑：按 `node.proto.label` 匹配（协议枚举存在），搜索同时匹配 name/server/proto |
| 列表元信息 | 上距 14、下距 9、左右 2；左「共 **3** 个节点」11.5 `#7E948A`（数字 650 `#B7C9C0`）；右「已选 1 个」11.5。若暂不做筛选，把协议 Chips 隐藏也需保留此计数行，版面才稳 |
| 节点卡 | 卡片间距 10；r20；未选：标准玻璃、内边距 14；选中：`on` 态（§2.1 选中卡渐变 `rgba(34,70,58,.64)→rgba(13,26,21,.86)→rgba(8,15,13,.92)`；描边 `accent@42%`；外圈 3dp `accent@6%` 光环 + 柔光 `accent@7% blur30` + 内发光 `accent@5.5%`；顶高光白 11%）。左侧 44 圆协议徽：accent@10% 底 + accent@17% 描边 + 11.5/800 accent 字（`VL`/`Tr`；选中时底 24%→9% 渐变更亮）。中间：节点名 15.5/700 `#F3FAF6`；地址 `203.0.113.10:443` 12/500 `#8FA39B` tabular（过长中间省略）；徽章行 margin-top 8：协议徽 `VLESS`（mini 主）+「平台免费」soft（§3.5）。选中态右侧：24dp 实心渐变圆 ✓（`#76F4C3→#3BE3A4`，✓ 13 深墨 `#042017`，外发光 `accent@40% r14`）+ 下方「已选」10/650 accent；**不再把「已选」做成标签行第三枚徽章**。未选右侧留空（后续有延迟数据时显示 latency 胶囊，位置同 iOS）。按压缩放 .985/.97；禁用不适用 |
| 空态 | 见 §3.7 与 `11-nodes-empty.png`：标题+图标+说明+两枚按钮；**替换现状两行裸灰字** |
| 列表底部 | LazyColumn `contentPadding = PaddingValues(bottom = 118.dp)`，最后一项不贴 Dock |

### 4.3 订阅（`04-subscription.png`）

| 区块 | 规格 |
|---|---|
| 页头 | 同节点页头；右 QR 扫描 = 40dp 圆形 Ghost 玻璃钮（`white@5%` 底 + `line@11%` 描边 + 内高光白 8% + 19dp `qr` accent 图标），圆角 50%，热区 48dp；不再裸 `IconButton` |
| 订阅地址卡 | 上距 14、r22 玻璃、内边距 16。头部：26 r9 accent 玻璃小方块（link 14）+「订阅地址」13.5/650 `#EAF5EF`。输入框：上距 12、高 78、r16、底 `rgba(4,10,8,.55)`、描边 `rgba(176,224,208,.10)`、内阴影；占位 `https://…` 13 `#6F857B`，光标 accent；左下辅助行「仅保存在本机」10.5 `#61786D` + 锁 11。已填时显示 URL 文本（超长换行/末尾省略，保护 token 可见性） |
| 操作行 | 上距 12、gap 10、各 flex1、高 46、r14：**保存** = Accent Soft（`accent@15→7.5%` 底、`accent@30%` 描边、`#C9F8E6` 13.5/650、书签图标 16 accent）；**刷新订阅** = Primary 渐变、ink 字 14/750、refresh 16 + 可选绿投影。两者同高同圆角（现状为 OutlinedButton 白描边胶囊 + Button 实心胶囊两种形状，需统一）。Loading：`刷新中…` + 16dp ink spinner，两按钮禁用、保持宽度；busy 期间不可编辑/重复请求 |
| 订阅状态卡 | 上距 12、r22 玻璃、内边距 16。头部：26 方块（sync 14）+「订阅状态」13.5/650 + 右状态胶囊「未配置」/「已导入」/「更新失败」（24dp 高、圆角 999、10.5/600、中性 `#9CB0A7`/accent/amber）；数量行 margin-top 13：`已导入` 13 `#9CB0A7` + 数字 32/800 accent（tabular，发光 `accent@28% r18`）+ `个节点` 13；示例 0；分隔线 1px 渐变 上距 14；「支持的格式」10.5/600 `#70867C` 字距 .6，下方 6dp 色胶囊：VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / Clash YAML（高 24、r999、白 4% 底、line@9% 描边、`#A9BCB3` 10.5/550、padding 0 9） |
| 底部隐私行 | 上距 18 居中：锁 11 `#6AA991` +「订阅地址仅保存在此设备」10.5 `#61786D` |
| 文案/校验 | 空地址点刷新 → 现有 Snackbar「请先填写订阅地址」tone=warn；成功「已更新 n 个节点」tone=success；失败「订阅更新失败：{原因}」tone=error；QR 非订阅链接 tone=warn。英文对应 `L.t` 同步补全 |

### 4.4 设置（`05-settings.png`，全部 6 块 + Dock）

**版式**：标题「设置」30/800 → 下距 14 → `Column gap 12` 六块，全部 r22 玻璃，左右 gutter 20，底部留 118dp。稿中六块在 844 高度内完整显示、最后一块距 Dock ≥40dp（实测稿：关于卡底约 y=670dp，Dock 顶 754dp）。

| # | 区块 | 规格 |
|---|---|---|
| 1 | 问题反馈入口 | 行卡 r22 玻璃，内边距 13/13/13/15，高约 66；40 r13 accent IconTile（消息 20）+ gap 12；标题「问题反馈」14.5/650 `#F0F8F4`；副文「遇到问题？发送反馈与诊断信息」11.5 `#8FA39B` 上距 2；右 26dp 圆形 accent 玻璃 chevron（替代现有 accent 文字「进入」；可点热区整卡 48+）。点击进入反馈（现有 `showFeedback=true`） |
| 2 | 分流模式 | sec-card r22 玻璃，内边距 14/15/15；头部 `branch` 13 accent +「分流模式」12/650 `#A9BCB3`，下距 10；**SegmentedControl** 三段：规则 / 全局 / 直连（`segTrack` + `segOnBg`，§3.5）。切换后现有 Snackbar 提示「分流已切换为「{模式}」，重连后生效」tone=info/success；不整页刷新闪烁 |
| 3 | 语言 | 同结构；`globe` 13 accent +「语言」；三段：跟随系统 / 简体中文 / English；选中「简体中文」（稿）；切换后立即应用 `L.en` 与 `refresh()`，Snackbar「语言已切换」可选。注意「跟随系统」选中态同样用 accent 药丸（稿 `06b` 的紫色也要消失） |
| 4 | 更新与补丁 | sec-card r22 玻璃；`sync` 13 accent +「更新与补丁」；按钮行 margin-top 10、gap 10：左「检查更新」= Accent Soft（高 44、r14、refresh 16 + 13/650），右「GitHub Releases」= Ghost（高 44、r14、open_in_new 15 `#A9BCB3`、13/600 `#E6F2EC`），右略宽（flex 1.12）。检查中状态：文字「检查中…」+ spinner；结果行：新版本→accent 文字或 amber 提示胶囊「发现新版本 vX」/「当前已是最新版本 vX」；错误→danger 行内提示。若检查到新版本，弹 §4.6 更新弹窗 |
| 5 | 清除本地数据 | 独立危险行卡：`dangerGlass` 渐变 + 描边 `danger@17%`，内边距 13/13/13/15；38 r12 danger IconTile（trash 18 `#FF9A9A`）；标题 14/650 `#FF9A9A` + 副文「删除订阅、节点、设置与 VPN 配置」11.5 `#8A9F95`；右侧 26dp danger 玻璃 chevron（`#FF9A9A`）。整卡可点 → §4.6 清除确认；不再是普通玻璃卡里孤零零一个红色 TextButton |
| 6 | 关于 MyVPN | 行卡 r22 玻璃，内边距 14/15，gap 12：40 r13 accent IconTile（盾 20）+「MyVPN」15/750 +「版本 1.0.42 (43)」11.5 `#8FA39B` +「sing-box Libbox · Android」11 `#6F857B`。版本号用实际 `versionName (versionCode)`，不写死稿中示例 |

- 过渡期兼容：`06` 的 `updateText/updateNotes` 直接以 12sp 灰字堆在按钮下方，改为上方的一行状态文本（accent/amber/danger），`updateNotes` 过长时截 3 行或改入更新弹窗。
- 设置页内容不可滚动的问题：稿在 844dp 内可容纳全部区块；若系统字体放大或小屏（<380dp 高）需允许滚动并保证底栏留白（`verticalScroll` 已存在；不要写死高度裁切）。

### 4.5 底部导航 · Liquid Glass Dock（`08-navbar.png` 组件板）

| 项 | 规格 |
|---|---|
| 形态 | **悬浮**在内容之上，不再通栏：左右各 16dp；距屏幕底 22dp（另加 `navigationBarsPadding()`，手势条/三键导航均不重叠）；高 68dp；圆角 34dp；`padding 6dp`；四等分 |
| 材质 | 底 180° `rgba(22,36,31,.76) → rgba(9,16,13,.88)`；描边 1dp `rgba(255,255,255,.115)`；内高光顶部 `white@17%`、底内阴影 `black@42%`；外投影 `0 22 46 black@56%` + `0 3 8 black@32%`；顶部再叠一层 `white@5%→0` 的玻璃反光；可选背景模糊（见 §1.5 说明：首版半透明即可） |
| 标签项 | 每项 flex1、高 54dp、左右 margin 2dp、圆角 27dp、列排（图标 22dp + gap 3 + 标签 10sp/600 字距 .2）。未选：图标/文字 `#7E948A`，透明底 + 透明边框。选中：图标/文字 `#3BE3A4`，填充 `tabOnBg`（180° accent@22%→8.5%），描边 `accent@32%`，外发光 `accent@10% r20`，内高光白 19%，text-shadow accent@38%；图标柔光 `accent@55% r7`。按压：scale `.96`，120ms；可叠 `accent@14%` 底，松手回弹到选中/未选。切换选中：颜色/药丸 160ms；内容 160ms Crossfade。**不再给未选/选中项加 Material 默认 ripple 大圆**（`indication = null` + 缩放，保留 `Role.Tab` 语义） |
| 图标语义 | 首页 `shield`（选中实心/Rounded，未选 Outlined 或同形降色）、节点 `server/Dns`、订阅 `sync/autorenew`、设置 `settings/gear`；均 22dp、stroke ≈1.7–2。标签：首页 / 节点 / 订阅 / 设置（英文 Home / Nodes / Subscription / Settings） |
| 行为 | 点击切换 `tab`；保留各 Tab 状态（`rememberSaveable`）；若 `uiHideSubscriptions` 隐藏则剩 3 项仍等分；反馈全屏页不显示 Dock；IME 弹起时 Dock 可被键盘遮挡（首页/节点/订阅无输入，仅弹窗有输入；模态弹窗遮罩覆盖 Dock）。**页面底部 contentPadding ≥118dp**，并考虑 `navigationBarsPadding()` 后的实际高度，列表/滚动末项不被盖住 |
| Compose 骨架 | 去掉 `Scaffold(bottomBar = { NavigationBar(...) })`；改为根 `Box(Modifier.fillMaxSize()) { …tab内容(Modifier.fillMaxSize().padding(bottom = 118.dp))…; FloatingDock(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(horizontal = 16.dp).padding(bottom = 22.dp), tab, setTab) }`；`FloatingDock` 用 `Row(Modifier.height(68.dp).clip(RoundedCornerShape(34.dp)).background(Brush.verticalGradient(listOf(Color(0xC01A2A25), Color(0xE00A120F)))).border(1.dp, Color(0x1DFFFFFF), RoundedCornerShape(34.dp)).shadow(22.dp, RoundedCornerShape(34.dp), ambientColor = Color.Black.copy(alpha=.28f), spotColor = Color.Black.copy(alpha=.56f)).padding(6.dp))`；每项 `Box(Modifier.weight(1f).height(54.dp).clip(RoundedCornerShape(27.dp)).then(if (selected) Modifier.background(Brush.verticalGradient(listOf(Color(0x383BE3A4), Color(0x163BE3A4)))).border(1.dp, Color(0x523BE3A4), RoundedCornerShape(27.dp)) else Modifier).clickable(interactionSource = …, indication = null) { onSelect(index) })`；选中色用 `animateColorAsState`；按压缩放用 `collectIsPressedAsState` + `animateFloatAsState`。 |
| 验收 | 首页/节点/订阅/设置四张实拍各显示 Dock 正确选中项；三键导航与手势导航下均悬浮不贴系统栏；列表滚到底最后一项完整可见；点按无 Material 大涟漪 |

### 4.6 弹窗（`06-add-node-dialog.png` / `07-clear-data-dialog.png` / `09-update-dialog.png`）

统一外壳见 §3.8。三种稿：

**A. 添加节点（`06-add-node-dialog.png`）**

- 遮罩 + 居中对话框：左右 20dp、顶部距屏幕约 168dp（内容自适应垂直居中亦可）、内边距 20、圆角 26、`dialogBg`。
- 头部：38 r12 accent IconTile（`+`）→「添加节点」18.5/750 → 右 32dp Ghost ×（点击等同取消，保留已输入？v1 取消直接关；建议同草稿保留）。
- 副题：「手动填写节点信息，保存后仅存于本机。」12 `#8FA39B`；上距 10。
- 字段（§3.6）：名称（tag 图标，placeholder「给节点起个名字」，聚焦示例：描边 `accent@46%` + 外圈 3dp accent@9% + 光标）/ 服务器地址（globe，「域名或 IP 地址」）/ 端口（hash，预填 `443`，右侧 `1 – 65535`）/ UUID（key，「粘贴 VLESS UUID」，单行等宽）；label 11.5/600 `#9CB0A7` + 12dp icon；字段间距 11。
- 校验：名称、服务器、UUID 非空才可保存；端口非法回退 443 或禁用保存（建议：保存按钮 `enabled = name.isNotBlank() && server.isNotBlank() && uuid.isNotBlank() && port in 1..65535`，禁用态 Primary α .38；空字段不弹错，聚焦第一个空项）。错误提示放字段下方 11.5 danger 行内（如 UUID 格式）。
- 底部按钮：取消（Ghost，flex .78，48dp，r15，`#DCEBE4`）+「保存节点」（Primary 含 ✓ 图标，flex 1.22，48dp r15）；间距 10；上距 18。
- 键盘：`Dialog` 内容 `verticalScroll` + `imePadding()`；键盘弹起容器可上移，按钮可达。
- 现状：默认灰紫 `AlertDialog #2B2930` + 4 个默认 OutlinedTextField（白描边直角）+ 绿色文字按钮「取消/保存」，见 `08-add-node-dialog.png` → 换稿。

**B. 清除本地数据（`07-clear-data-dialog.png`）**

- 遮罩 + 居中 Dialog：左右 30dp、顶距约 246dp（居中），内边距 22/22/20，圆角 26，底危险玻璃渐变，描边 `danger@21%`，柔红内光 `danger@5% blur44`。
- 顶部居中：52×52 r17 danger 图标底座（trash 24 `#FF9A9A`，红柔光）；标题「清除本地数据？」19/750 `#F4FAF7` 上距 13；正文两行：`将删除订阅、节点、设置和 VPN 配置，`（`#B6C8BF` 13/21）换行 `此操作无法恢复。`（`#FF9A9A` 650）。
- 警示条（稿新增，建议）：上距 14、r13、底 `danger@7.5%`、描边 `danger@16%`、内边距 10×12、左 15dp 三角警告 `#FF9A9A` + 文案 11.5/16 `#FFB3B3`：「若正在连接，会同时断开 VPN。建议先确认已保存订阅地址。」；若不想增加文案，可保留现有「将删除…无法恢复。」两句，但字号/断行按稿。
- 按钮：取消（Ghost，flex 1，48/r15）+「清除数据」（Danger Tonal：底 `danger@19→9%` 渐变、描边 `danger@34%`、字 `#FFC0C0` 750、48/r15、flex 1.15）。取消在左为默认安全项。
- 交互：点遮罩/×/取消 → 关闭；确认 → 若 running 先 `MyVpnService.stop`，`Store.clear()`，刷新，关闭；成功 Snackbar「本地数据已清除」tone=success；按钮点击后短暂 spinner/禁用防连点。文案保留 `L.t` 英文：`Clear local data?` / `This deletes subscriptions, nodes, settings and VPN configuration. This cannot be undone.` / 按钮 `Cancel` / `Clear data`。

**C. 更新提示（`09-update-dialog.png`，实拍未覆盖，按代码 `AlertDialog` 现状设计）**

- 普通更新（有可用新版）：可关闭；左右 20dp、顶部约 150dp，r26 `dialogBg`，内边距 20。
- 头部：38 r12 accent IconTile（`update`）→「发现新版本」18.5/750 → 右 ×（=稍后）。
- 版本行：上距 15、gap 8：中性胶囊「当前 1.0.42」+ chevron `#61786D` + accent 胶囊「最新 **1.0.43**」（高 32、r999、11.5/600；新版本 accent@10% 底 + accent@30% 描边 + `#C9FFEA` 数字 750 + 柔光）。
- 更新内容框：上距 14、r15、底 `rgba(4,10,8,.52)`、描边 `rgba(176,224,208,.09)`、内阴影、内边距 12/13；小标题 11/650 `#9CB0A7` + 13dp accent `doc` 图标「更新内容」；列表 12.5/19 `#C4D5CD`，圆点 4dp accent@70% 柔光；显示 release notes 清洗后的纯文本（最多 4–5 条，超出内部滚动或折叠）。
- 说明行：上距 12、锁 13 accent + 11 `#7E948A`「更新包来自官方发布渠道，安装前请保持网络畅通」（可按产品文案调整，不夸大）。
- 按钮：稍后（Ghost flex .78）+「立即更新」（Primary 含 ↓ 16，flex 1.22），48/r15。下载中：主按钮文字「下载中 {progress}%」+ 16dp ink spinner，禁用；下载完成切安装提示；失败：按钮恢复 + 行内 danger 文案「下载失败，请重试」/ Snackbar tone=error；不自动关闭除非不可逆强制。
- **强制更新变体**（最低支持版本策略触发）：标题「需要更新」/ "Update Required"；无 ×、无「稍后」；正文说明当前版本已停止支持 + 最新版本；唯一 Primary「立即更新」；点击遮罩/返回不可关闭（现有 `onDismissRequest = {}` 保留）；仍用同一玻璃弹窗外壳，不用 Material 灰底。
- 现状：`MainActivity.kt` 299–316 行 `AlertDialog(title="需要更新", confirmButton=TextButton("下载更新"))` 无版本胶囊/内容框/进度；`SettingsScreen.checkUpdate()` 结果只写 12sp 灰字 → 改为状态行 + 触发更新弹窗。**更新弹窗与 Snackbar 无实拍证据，只有代码；改后需补拍。**

### 4.7 反馈模块（已有，不重复设计）

- commit `39e496e` 已把反馈模块做到 `DESIGN_SPEC.md` v1.1：深绿玻璃卡 19–22、accent 胶囊、输入栏、头像、E2EE 状态、自定义弹窗 `PlaintextConfirmDialog`、新错误横幅等，视觉与本文同源。本次主界面改造只需复用相同 token；**不要**把主界面 Material 默认色带进反馈模块，也不要回退反馈已验收的样式。
- 共用的组件：GlassCard、IconTile、Primary/Soft/Ghost/Danger 按钮、Icon 线框、错误横幅、Snackbar（反馈内已有自己的错误横幅，可保持；主界面全局 Snackbar 用 §3.9）。
- 反馈模块结论与销项见 `design/ui-review.md`（v1.2）。

---

## 5. 实拍评审（`_verify/android-shots-all`，构建 C，冻结 21:18）

### 5.1 证据与取样（真实像素）

| 截图 | 观察 | 取样色（1080×2400 实拍） |
|---|---|---|
| `03-nodes.png` | 标题 28、右「+ 添加」为 Material `FilledTonalButton` 紫灰实心胶囊；搜索框为 `OutlinedTextField`（近直角、灰白细描边、黑底）；节点卡 `GlassCard` r24；选中仅 1dp accent 50% 描边 + 第三枚「已选」徽章；徽章 r6 实心深绿；删除只对非免费节点，`IconButton` 默认 | 添加按钮 `#4B4559`；卡片面 `#0E1513`；页面外 `#050807` |
| `04-nodes-empty-zh.png` / `en` | 空态仅两行 16sp 灰字「还没有节点 / 去订阅页导入，或点击添加」，无图标、无按钮；搜索与添加仍保留紫色/方角 | — |
| `06-settings-1.png` / `06b` | 六张 r24 玻璃卡；分流/语言用 Material `FilterChip`，选中为紫灰实心（`06b` 中「跟随系统」同样变紫）；「检查更新 / GitHub Releases」为白灰描边胶囊；清除数据卡为整张玻璃卡里左侧红字 `TextButton`；关于卡紧贴底栏 | 选中 `#4A4458`；卡片 `#131716/#141817`；底栏 `#0A100D` |
| `05-subscription.png` | 标题 28；QR 为裸 `IconButton` accent；`OutlinedTextField` 白灰描边方框（minLines 2）；保存=白描边胶囊、刷新=实心胶囊（形状不统一）；订阅状态卡仅三行文字 | — |
| `01-home.png` / `02-home-connected.png` | 结构已接近设计（品牌头/球/节点卡/流量卡）；流量卡只有两行数字无图表、无「最近 60 秒」；已连接球描边 accent 55%、无外发光/呼吸；已连接胶囊底色仍是中性白 6%，仅文字变 accent，未按状态使用 accent 玻璃底 + 描边；首页品牌 MyVPN 24 vs 其余页 28 | 球面 `#192220/#131C1A`；卡片 `#0E1513`；底栏 `#0A100D` |
| `08-add-node-dialog.png` | Material `AlertDialog` 灰紫底 `#2B2930`，标题白、四个 `OutlinedTextField` 灰白描边，底部绿色文字按钮 取消/保存 | 弹窗底 `#2B2930`；遮罩下背景 `#070908` |
| `09-clear-data-confirm.png` | 同为默认 `AlertDialog` 灰紫底；标题「清除本地数据?」（半角 ?），灰字说明，底部「取消」绿 / 「清除」红文字按钮 | 弹窗底 `#2B2930` |
| 更新弹窗 / Snackbar | **无实拍**；代码 `MainActivity.kt` 299–322 行：`AlertDialog` 默认 + 单 TextButton；`Snackbar` 默认（深色主题 inverseSurface 灰调）+ `TextButton("知道了")`；`message` 无 tone 区分 | —（代码证据） |

### 5.2 整改清单（P0 / P1 / P2）

#### P0 — 品牌破相 / QA 点名 / 必须首轮完成

| ID | 问题 | 证据（实拍 + 代码） | 应改成（本规范） |
|---|---|---|---|
| **P0-1** | **紫色 Material 选中/按钮泄漏** | 节点页「+ 添加」`FilledTonalButton` 实拍 `#4B4559`（默认 `secondaryContainer`）；设置页分流「规则」/语言「简体中文」`FilterChip` 选中实拍 `#4A4458`；`06b` 跟随系统同样紫。代码 `MainActivity.kt` 467、637–662 行 | §3.1 先换全 colorScheme；节点添加→Accent Soft 玻璃胶囊（高40/r999/accent 字与图标）；分流/语言→自定义 SegmentedControl（`segOnBg` + accent@46% 描边 + `#E9FFF5` 字）；**全 App 用户侧禁止紫色填充**。验证截图：03-nodes / 05-settings 重拍无紫 |
| **P0-2** | **弹窗仍是默认灰底 Material 风格** | `08-add-node-dialog.png`、`09-clear-data-confirm.png` 弹窗底实拍 `#2B2930`；代码 `AddNodeDialog`（713–733）、`SettingsScreen` AlertDialog（691–702）、强制更新 AlertDialog（300–316） | §3.8 + §4.6：全部换自定义 `Dialog`（`dialogBg` 深绿渐变 r26 + 描边 15% + 遮罩 74%）；添加节点→玻璃字段 46dp/r14 + 取消 Ghost + 保存 Primary；清除→居中危险玻璃 + Danger Tonal；更新→统一弹窗（版本胶囊/notes/进度），强制版仅单按钮。禁止默认 `AlertDialog` |
| **P0-3** | **底部导航是通栏深色条 + Material 默认指示药丸** | `01/03/05` 实拍通栏 `#0A100D`；代码 `Scaffold(bottomBar = NavigationBar(containerColor = 0xEE0B100E, tonalElevation=0.dp))` + `NavigationBarItem`（264–284 行） | §4.5 + `08-navbar.png`：改 `FloatingDock`，左右 16 / 距底 22+inset / 高 68 / r34 / 玻璃渐变 + 高光 + 投影；图标 22 Outlined、标签 10/600；选中药丸 54/r27 accent 渐变 + 发光，按压缩放 .96；所有 Tab 内容底部留 ≥118dp；去掉 Material 默认指示器/大涟漪 |

#### P1 — 观感/体验明显落后于 iOS，第二轮完成

| ID | 问题 | 证据 | 应改成 |
|---|---|---|---|
| **P1-1** | 首页流量卡信息贫瘠、状态区分弱 | `01/02-home`：仅「实时流量」标题 + 两行 0 B/s，无时间标签/图表；已连接球只有细描边无光晕；`HomeScreen` 373–448 行 | §4.1：流量卡加 26dp 图标 +「最近 60 秒」Tag + 分色箭头标签（down/up）+ 28/750 数值 + 50dp 曲线/虚线占位（未连接提示「连接后显示实时速率」）；已连接球加 accent 外发光/轨道提亮/呼吸（可选）；状态胶囊按 §3.5；错误/无节点用 InlineNotice 而非裸文字 |
| **P1-2** | 节点页信息层级/选中表达弱，空态只有两行裸字 | `03-nodes.png`：选中态靠第三枚「已选」徽章 + 1dp 描边，缺 ✓ 与柔光差异；无协议筛选/计数行；徽章是圆角 6 方块；`04-nodes-empty` 无图标/按钮；`NodesScreen` 458–517 行 | §4.2 / §3.7 / `11-nodes-empty.png`：选中卡强玻璃 + ✓ 渐变圆 +「已选」独立右列，移除标签行第三枚；搜索圆角 16 玻璃；协议 FilterChips + 计数行；徽章改胶囊 21dp；空态改 76dp 图标 + 标题 + 说明 + 主/次按钮；非免费节点删除改 40dp Ghost 图标或长按菜单 |
| **P1-3** | 设置页控件形状/选中色不统一，清除数据不醒目，关于卡贴底 | `06-settings`、`06b`；`SettingsScreen` 595–705 行 | §4.4 / `05-settings.png`：六块统一 r22 玻璃、gap 12；分流/语言 SegmentedControl；检查更新 Accent Soft + GitHub Releases Ghost；清除数据独立危险玻璃行卡（danger icon tile + 副文 + chevron）；关于卡 icon+三行；整页在 844 内完整显示且距 Dock ≥40dp |
| **P1-4** | 订阅页输入框/按钮形状混搭 | `05-subscription.png`：`OutlinedTextField` 方角白描边；`OutlinedButton` 白描边胶囊 + `Button` 实心胶囊；QR 裸图标；`SubscriptionScreen` 528–592 行 | §4.3 / `04-subscription.png`：QR 40dp 圆形 Ghost 玻璃钮；URL 输入 78/r16 玻璃多行 + 锁提示；保存 Accent Soft 与刷新 Primary 同为 46/r14 flex1；订阅状态卡大数字 32/800 accent + 状态胶囊 + 格式胶囊；底部隐私行；busy 时按钮 spinner/禁用 |
| **P1-5** | Snackbar 仍是默认 Material 条；更新提示是裸 AlertDialog 且无版本/内容/进度 | 代码 299–322 行（AlertDialog + Snackbar），无实拍 | §3.9 / §4.6C / `09-update-dialog.png`、`10-snackbar.png`：GlassSnackbar 浮于 Dock 上 104dp、r16、语义图标/色、动作胶囊、tone 化；更新弹窗版本胶囊 + 更新内容框 + 稍后/立即更新 + 下载中/失败态 + 强制版；`message` 改为带 tone 的数据类 |
| **P1-6** | 图标语言粗重且风格混杂 | `MainActivity.kt` 使用 `Icons.Default.*`（Filled 24dp）：Shield/Dns/Sync/Settings/Add/Search/QrCodeScanner/DeleteOutline；实拍中图标粗、填充感强，与反馈模块 Outlined 细线不一致 | §2.4：主界面全面换 `Icons.Outlined.*`（品牌盾/选中/发送等实心图形保留 Rounded），按稿控 14–23dp；三级别用 `#7E948A`，避免全屏图标都染 accent；与反馈模块同一套线性圆头语言 |

#### P2 — 打磨项（第三轮，不阻塞首轮验收）

| ID | 问题 | 现状 | 改法 |
|---|---|---|---|
| P2-1 | Token 分散、色值漂移 | `MainActivity` 常量：`Surface #111716`、`Raised #18211F`、`TextPrimary #F0F5F2`、`TextSecondary #93A19B`、`TextTertiary #64736C`、`Danger #FF6B6B`、`Warning #FFC661`；反馈模块另一套 `F*` | 抽公共 `UiTokens`（§2.1）供 MainActivity 与 Feedback 共用；统一 `#EEF7F3/#9CB0A7/#70867C/#FF8B8B/#EEBE5C` |
| P2-2 | 卡片圆角/内边距不统一 | `GlassCard` r24/pad18；稿标准 r22/pad15–16，列表 20，弹窗 26；首页品牌球/流量卡与节点卡间距节奏不均（20/34/30/14/28 等硬编码） | 按 §2.3 与 §4 每屏数值替换；去掉随意 `Spacer(height=…)`，改用统一节奏 |
| P2-3 | Material 默认涟漪与无按压反馈 | `Modifier.clickable` 默认 indication；无按压缩放；卡片不可按压反馈 | §2.5：`indication = null` + 缩放 .97/.96 + 120ms；保留 `Role.Button/Tab` 语义与 `contentDescription` |
| P2-4 | 徽章/标签形状与字号不统一 | `Badge()` r6、10sp、实心 accent@9%；`TagBadge` 目标 21dp/r999/10.5；协议徽、已选、免费混在一行 | §3.5 `MiniTag`/`Badge` 统一胶囊；「已选」移出标签行 |
| P2-5 | 暗色对比与文字层级 | 次级文字 `#93A19B/#64736C` 偏灰；首页/设置次级信息层级弱 | 改用统一 `#9CB0A7/#70867C`；正文 ≥4.5:1；重要说明 12sp 以上 |
| P2-6 | 触控热区 | `IconButton` 40/48 尚可；节点删除为默认 48 IconButton；新增自定义小按钮（26dp chevron、移除 ×、Dock 项）易小于 48dp | §1.8 全部加 `minimumInteractiveComponentSize()` 或透明 padding；Dock 项高 54+外扩；链接类卡片整卡可点 |
| P2-7 | 关于卡/危险卡贴底与高度 | `06-settings` 关于卡底紧邻底栏；改悬浮 Dock 后底部更需留白 | 内容 `padding bottom 118dp`；稿中六块在 844 内完整显示；小屏可滚动并 `navigationBarsPadding` |
| P2-8 | 输入法/键盘与弹窗 | 添加节点 4 字段默认 Dialog 在键盘弹起可能遮挡按钮 | §4.6A：`Dialog` 内容 `verticalScroll` + `imePadding()`；字段聚焦滚动可见；端口数字键盘提供「完成」 |
| P2-9 | 更新/订阅加载状态文案与禁用态 | 检查更新「检查中...」三个半角点、结果直接 12sp 灰字；订阅刷新 busy spinner 白色（在 accent 底反差不足） | 统一省略号「…」；结果用状态胶囊/行内色；按钮内 spinner 用 `accentInk`；禁用 α.38–.45；文案见 §4 |
| P2-10 | 英文态未验收 | `MainActivity` 混用 `L.t` 与个别硬编码中文（如 `"该设备已被后台禁止连接"`、`updateText = "检查中..."`、`"当前已是最新版本"` 部分已 L.t）；主界面未拍英文实拍 | 主界面所有可见串走 `L.t`，补英文实拍：home/nodes/sub/settings + 三个弹窗 + Snackbar「知道了/OK」 |

**主界面整改完成定义**：03-nodes/05-settings 无紫（取样不再出现 #4A4458/#4B4559）；弹窗不再出现 #2B2930；Tab 栏为悬浮玻璃 Dock；四页 + 三种弹窗 + Snackbar 新实拍全部对齐高保真稿（允许平台字体/抗锯齿差异）。

---

## 6. 高保真稿清单与再生成

| PNG（`design/polish-android/`） | 屏 | 验收看什么 |
|---|---|---|
| `01-home.png` | 首页·未连接 | 品牌/状态胶囊、玻璃连接球、当前节点卡、带「最近 60 秒」与虚线占位的实时流量卡、悬浮 Dock 选中首页 |
| `02-home-connected.png` | 首页·已连接 | 青绿盾牌 + 外发光/双轨提亮、状态「已连接」accent 胶囊、下行 2.4 MB/s / 上行 386 KB/s、双曲线面积图（0 B/s 示例仅稿内演示） |
| `03-nodes.png` | 节点列表 | Accent 玻璃「+ 添加」、圆角搜索、协议 Chips 选中 accent、计数行、选中卡柔光+✓+「已选」、未选卡、胶囊徽章 |
| `04-subscription.png` | 订阅 | 圆形 QR、r16 玻璃 URL 框、保存 Accent Soft / 刷新 Primary 同形、状态卡大数字 0 + 格式胶囊、隐私行 |
| `05-settings.png` | 设置 | 六块全显示：反馈入口、分流/语言 accent 分段、更新两按钮、危险玻璃行、关于卡；选中设置 Dock |
| `06-add-node-dialog.png` | 添加节点弹窗 | 深绿玻璃 r26、accent 标题、r14 玻璃字段含聚焦态、端口 443、取消 Ghost / 保存节点 Primary |
| `07-clear-data-dialog.png` | 清除数据确认 | 危险玻璃、居中危险 tile、两行正文（无法恢复标红）、警示条、取消 Ghost / 清除数据 Danger Tonal |
| `08-navbar.png` | 底部导航组件板 | Dock 实际渲染 + 尺寸/色彩 Token + 默认/选中/按压三态 + 材质/动效/留白说明 |
| `09-update-dialog.png`（附加） | 更新提示 | 版本胶囊 1.0.42 → 1.0.43、更新内容框、稍后/立即更新；强制版见 §4.6C |
| `10-snackbar.png`（附加） | Snackbar | 设置页上浮于 Dock 的玻璃提示「分流已切换为「全局」，重连后生效」+ 动作「知道了」 |
| `11-nodes-empty.png`（附加） | 节点空态 | 76 图标底座、标题/说明、主按钮「手动添加节点」+ Ghost「去订阅页导入」 |

- 规格：全部 780×1688 PNG（390×844 CSS px @2x），Edge 159 headless 真实渲染，无后期拼图；源 `mock.html` 以 `:target` 切换屏（`mock.html#home` 等），`mock.css` 为唯一 token 来源。
- 再生成命令（PowerShell，输出路径可改）：

```powershell
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$map = @{ home='01-home'; 'home-on'='02-home-connected'; nodes='03-nodes'; sub='04-subscription'; settings='05-settings';
          addnode='06-add-node-dialog'; clear='07-clear-data-dialog'; navbar='08-navbar'; update='09-update-dialog';
          snackbar='10-snackbar'; 'nodes-empty'='11-nodes-empty' }
foreach ($k in $map.Keys) {
  & $edge --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=390,844 `
    --no-first-run --disable-extensions "--user-data-dir=$env:TEMP\edge-polish-$($k)" `
    "--screenshot=$PWD\design\polish-android\$($map[$k]).png" "file:///$($PWD -replace '\\','/')/design/polish-android/mock.html#$k"
}
```

- 稿中的示例数据（JP-Tokyo-Reality / 203.0.113.10:443、2.4 MB/s、386 KB/s、版本 1.0.42(43)→1.0.43）仅用于展示，真实界面取实际节点/速率/版本；稿中的 9:41 状态栏/仅手势条为展示，Android 真机需实际 `statusBarsPadding`/`navigationBarsPadding`（三键导航下 Dock 上移，不压导航栏）。

---

## 7. 落地顺序建议（android-dev）

1. **Wave 1（P0，先止血）**：换 `AppScheme`（§3.1）→ 节点「添加」改 Accent Soft 胶囊、设置分流/语言改 SegmentedControl（紫消失）→ 底部 `NavigationBar` 换 `FloatingDock` + 各页底部 118dp 留白 → `AddNodeDialog`/清除确认/更新提示换玻璃 `Dialog` 外壳。完成后先截图 03/05/08/09 对照。
2. **Wave 2（P1）**：首页流量卡加标签/曲线/占位与连接态发光；节点页搜索/筛选 Chips/计数行/选中 ✓/空态；订阅页输入与按钮/状态卡；设置危险行卡/更新按钮/关于卡；GlassSnackbar + `message` 带 tone；图标换 Outlined。
3. **Wave 3（P2）**：统一 token/圆角/图标尺寸/按压动效/热区/英文态与文案细节；全页实拍回归（手势/三键导航）。
4. 反馈模块不动（已对齐），但公共 token 改动时回归反馈 4 个代表状态即可。

*本规范与高保真稿由 UI 设计维护，仅写入 `design/`。反馈模块评审与销项见 [ui-review.md](ui-review.md)；反馈跨端 token 见 [DESIGN_SPEC.md](DESIGN_SPEC.md) §13–§14。*
