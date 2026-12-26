# 节点页「来源分类框」· iOS / Android 高保真设计标注（v1.0 · 2026-12-26）

> 任务：客户端「节点」页顶部新增来源分类框，区分 **平台节点（平台免费，后台下发）** 与 **我的订阅（用户订阅导入）**，手动添加节点单列为 **手动**。本目录只出设计稿与标注，不改实现代码。
> 参考现状：iOS `_verify/ios-r2/run-51930742629/named/nodes-with-node.png`（1206×2622）与 `App/Features/Nodes/NodesView.swift`；Android `_verify/android-speedtest-impl/01-nodes-before-speedtest.png`（1080×2400）与 `MainUi.kt` `UiNodesScreen`；Android 玻璃绿语言沿用 `../DESIGN_SPEC.md` v1.2 + `../ui-polish-android.md` + `../polish-android/`。

## 1. 预览文件

| 文件 | 平台 | 状态 | 画布 |
|---|---|---|---|
| `ios-01-all.png` | iOS | 全部 6（4 来源混合） | 402×874 pt @3x → 1206×2622 |
| `ios-02-platform.png` | iOS | 平台节点 2 选中 | 同上 |
| `ios-03-subscription.png` | iOS | 我的订阅 3 选中 | 同上 |
| `ios-04-subscription-empty.png` | iOS | 我的订阅 0 空态 | 同上 |
| `ios-05-overlay.png` | iOS | 我的订阅 3 + 协议 VLESS + 搜索「香港」→ 显示 1 / 3 | 同上 |
| `android-01-all.png` | Android | 全部 6（4 来源混合） | 390×844 dp @2x → 780×1688 |
| `android-02-platform.png` | Android | 平台节点 2 选中 | 同上 |
| `android-03-subscription.png` | Android | 我的订阅 3 选中 | 同上 |
| `android-04-subscription-empty.png` | Android | 我的订阅 0 空态 | 同上 |
| `android-05-overlay.png` | Android | 我的订阅 3 + 协议 VLESS + 搜索「香港」→ 显示 1 / 3 | 同上 |

- 可编辑源：`ios.html` + `ios.css`（402×874，`:target` 切换 `#all/#platform/#subs/#empty/#overlay`）；`android.html` + `android.css`（复用 `../polish-android/mock.css` 的玻璃绿/毛玻璃 Dock，再叠加来源框样式；`#all/#platform/#subs/#empty/#overlay`）。
- 示例数据：全部 6 = 平台 2（JP-Tokyo-Reality 已选、US-LosAngeles）+ 我的订阅 3（香港 01 · IPLC、新加坡 02 · Trojan、日本 03 · Hysteria2）+ 手动 1（自建-东京-Reality）；延迟数值/地址/节点名为稿内演示数据，真实界面取实际节点、实际延迟与真实订阅名。
- 重渲染：Edge headless。iOS：`--window-size=402,874 --force-device-scale-factor=3 --screenshot=ios-0X-….png "file:///D:/vpn/design/nodes-source-filter/ios.html#all"`；Android：`--window-size=390,844 --force-device-scale-factor=2 … android.html#all`（id 见上）。样式默认 Windows 字体回退，真机按平台系统字体渲染。

## 2. 位置与信息层级

```
[状态栏]
[页面标题/工具栏]  iOS：← 测速圆钮 · 居中「节点」· 更多圆钮   ｜ Android：大标题「节点」 + 批量测速(Ghost) + 添加(Accent Soft)
┌ 来源分类框（新增，页面标题/工具栏下、搜索上方） ─────────────────────────────┐
│  [ 全部 6 ]   [ 平台节点 2 ]   [ 我的订阅 3 ]   [ 手动 1 ]                     │
└──────────────────────────────────────────────────────────────────────────────┘
[搜索框：搜索节点名称或地址]
[协议 Chips：全部 / VLESS / VMess / Hysteria2 / Trojan / …（横向滚动，次级筛选）]
[计数行：显示 A / B 个节点        iOS 右：批量测速按钮 ｜ Android 右：已选 X 个；批量测速在页头]
[节点列表：…]
[悬浮 Dock]
```

- 两个筛选维度**分层**：来源（主分类，唯一的实心 accent 药丸）> 协议（次级，现有深绿/描边小 Chips）。搜索与协议不再抢主焦点。
- 来源框是**独立玻璃容器**（一颗胶囊槽），与搜索框、协议 Chips 之间各留 10–12dp；不可把它并进搜索框或做成下拉菜单（两个核心来源必须一屏可见、一次点达）。
- 顺序固定：**全部 → 平台节点 → 我的订阅 → 手动**（手动在最后）。

## 3. 数据口径（两端一致）

| 分类 | 判定（基于现有字段） | 示例 | 可删除/编辑 |
|---|---|---|---|
| 平台节点 | `isFree == true`（Android `free == true` / `sourceName == "平台免费"`），来自后台平台免费节点 | JP-Tokyo-Reality、US-LosAngeles | 否（不显示删除/编辑） |
| 我的订阅 | `!isFree && sourceName == "订阅"`（订阅导入；若后续支持多订阅/档案名，归入所有订阅来源的节点） | 香港 01 · IPLC 等 | 可（现有非免费规则） |
| 手动 | `!isFree && sourceName` 为空（手动添加/剪贴板解析） | 自建-东京-Reality | 可 |
| 全部 | 以上三类并集，**保持 Store 原顺序**，不按分类重排、不去重、不改变当前选中节点 | 6 | — |

- **不要**用节点名/地址/协议推断来源；只认来源字段。若后续模型增加 `origin`/`subscriptionId` 等权威字段，以权威字段优先，现有映射作兼容兜底。
- 计数：`全部 = 平台节点 + 我的订阅 + 手动` 的节点总数；各分类数字是**该来源全量**，**不随搜索/协议筛选变化**。数字为 0 也显示（如「我的订阅 0」），方便用户进入空态了解原因。
- **「手动」显示策略**：`手动 > 0` 时显示；`手动 == 0` 时隐藏该药丸（其余三枚可等宽铺满或保持内容宽，二选一固定即可）。若用户正在「手动」分类删除最后一个手动节点，自动切回「全部」。`平台节点`、`我的订阅`、`全部` 始终显示。
- 若产品希望更简，可把「手动」并入「我的订阅」并把第三枚改名为「我的」；**本稿推荐单列**，因为来源标签与删除/编辑语义不同（订阅随刷新替换，手动永久保留）。

## 4. 来源分类框组件规格

| 属性 | iOS（对齐现有 deep dark + mint 语言） | Android（玻璃绿语言） |
|---|---|---|
| 容器 | 高 **58pt**、圆角 **20pt**、内边距 6pt、左右与页面同边距 16pt；底 180° `rgba(34,40,46,.74) → rgba(18,22,28,.86)` + `ultraThinMaterial` 观感（稿用 blur 24）；描边 1pt `rgba(255,255,255,.085)`；顶内高光白 9% + 底内暗 22%；投影 `black@30%, y12, blur26` | 高 **58dp**、圆角 **22dp**、内边距 6dp、页面 gutter 20dp；底 150° `rgba(30,48,41,.72) → rgba(15,26,22,.80) 46% → rgba(8,14,12,.90)`；描边 1dp `rgba(176,224,208,.115)`；内高光白 8.5%；投影 `black@32%, y14, blur30` + `y2 blur6 black@20%`；可用时叠 18dp 背景模糊 |
| 药丸（未选） | 高 **44pt**、圆角 **15pt**、左右 padding 10pt、gap 5pt；透明底、无描边；文字 **13pt / 600** `rgba(255,255,255,.64)`；数量徽标 高 19、minWidth 19、r999、padding 0 5、**11pt/700** `rgba(255,255,255,.60)` on `white@7.5%` | 高 **44dp**、圆角 **16dp**、左右 padding 9dp、gap 5dp；透明底；文字 **12.5sp / 600** `#A9BCB3`；数量徽标 高 19、minWidth 19、r999、padding 0 5、**10.5sp/750** `#9CB0A7` on `white@7%` |
| 药丸（选中） | 实心薄荷渐变 135° **`#67EABE → #4CD1A0 48% → #33C996`**；文字/数字 `#042017`；文字 700、数量徽标 `rgba(4,32,23,.16)` 底 `#042017` 800；描边 `white@24%`；内高光白 44%；投影 `rgba(76,209,160,.28) y5 blur14` + 柔光 10% | 实心青绿三段 135° **`#65EFBC → #32D99C 62% → #24C38D`**（与 Android 主按钮同源）；文字 `#042017` 750、数量徽标 `rgba(4,32,23,.16)` 底 800；描边 `white@24%`；内高光白 44%；投影 `rgba(46,216,158,.26) y6 blur16` + 柔光 12% |
| 按压 / 切换 | 按压缩放 .97（120ms ease-out）+ 轻微压暗；松手回弹；选中切换文字色/背景 160ms 过渡；不用大涟漪 | 按压缩放 .97、indication=null（120ms）；切换 160ms `animateColorAsState`/`animateDpAsState`；不再使用 Material 默认 ripple |
| 排布 / 溢出 | 4 枚按内容宽（flex none），间距 4；中文 + 单数字在 402pt 下全部一屏可见（稿内总宽约 352pt ≤ 可用 356pt）；英文或 ≥2 位数字超宽时**整行横向滚动**，禁止换行/省略 label；滚动条隐藏，右侧可露半枚作为提示 | 同上；390dp 下中文 4 枚总宽约 330dp ≤ 可用 336dp；超宽横向滚动；不截断标签 |
| 命中区 | 视觉高 44pt，热区整枚 ≥44×44；VoiceOver 朗读「平台节点，2 个节点，已选中」 | 视觉高 44dp，热区 ≥48dp（外层 `minimumInteractiveComponentSize`）；TalkBack「平台节点，2 个节点，已选中」；`Role.Tab` + `selected` 语义 |
| 禁用态 | 无（不会禁用）；父级节点为空时整个来源框不渲染（沿用现有全空态） | 无 |

## 5. 交互行为

1. **默认与记忆**：进入节点页默认选中「全部」。同一页面存活期间（切到其它底部 Tab 再回来）保留上次来源选择（Android `rememberSaveable`；iOS `@State`/`@SceneStorage` 二选一，两端一致即可）；冷启动回「全部」。切换来源不改变当前连接、不切换当前选中节点、不触发测速/刷新、不修改节点顺序。
2. **点击来源药丸**：单选互斥，立即过滤列表并**滚动回列表顶部**；选中项变为实心 accent，其余回未选。若该分类总数为 0 → 进入对应**来源空态**（§6），隐藏搜索框、协议 Chips、计数行与列表。
3. **与搜索叠加（交集）**：搜索只在**当前来源**内匹配 `名称 / 服务器地址 / 协议标签 / 来源名`（iOS 现还匹配 `sourceName`，Android 建议补齐）；输入实时过滤（防抖 ≤200ms 或即时）。**切换来源时保留搜索词与协议选择**，不自动清空；若因此得到 0 条 → 显示「没有匹配的节点」次级空态（§6），用户可点「清空筛选」或搜索框右侧 ×。清空搜索只清关键词，不动来源与协议。
4. **与协议 Chips 叠加**：协议为次级单选（「全部」= 不限制）；选项列表按当前可用/全局协议派生，横向可滚；切换来源时若当前协议在该来源下不存在 → 列表自然为空并显示次级空态与「清空筛选」，不静默改协议。来源框选中是实心 accent；协议 Chips 选中保持各自现有样式（iOS 深绿底+accent 描边文字；Android 玻璃 tint + accent 描边），**两者不可互换样式**。
5. **计数语义**：分类药丸上的数字 = 该来源全量（不受搜索/协议影响）；计数行「显示 A / B 个节点」：`A = 当前来源 ∩ 搜索 ∩ 协议` 的最终可见数，`B = 当前来源全量`（= 选中药丸上的数字）。无搜索/协议时 A = B。示例：我的订阅 3 + VLESS + 「香港」→ 药丸仍显示 3，计数行「显示 1 / 3 个节点」。
6. **与批量测速的关系**：批量测速永远作用于**当前最终可见列表（A 个）**，不是全量 B，也不是所有来源；测速目标在启动瞬间快照（`NodeSpeedTest.start(context, filtered)` / iOS `runLatencyTest` 取当前 visible），运行中切换来源或改搜索**不改变已启动的批次**，进度/结果照常回填到对应节点；每个节点的结果（延迟/吞吐/超时/失败）绑定节点 id，切回任何来源都能显示。**A = 0 时批量测速禁用**（α .38–.40、无投影、不可点）：Android 页头「批量测速」变暗；iOS 左上测速圆钮与计数行「批量测速」按钮同时变暗。Android 卡片内「单测」只测该节点，不受筛选影响。测速进行中按钮文案沿用现有「取消测速 / 正在测速 done/total」。
7. **选中态（已选节点）**：全局唯一选中，与来源筛选无关；若当前选中的节点不在可见列表里，仅是不显示 ✓，不改变选中。Android 计数行右侧「已选 X 个」= 当前可见列表内的选中数（全部/平台=1，订阅/手动=0，叠加后按可见结果）；iOS 布局无此文案，保持测速按钮。
8. **删除/刷新**：平台节点不可删；订阅/手动可删（现有规则）。删除节点后计数即时更新；若删除的是当前来源最后一个节点：我的订阅 → 来源空态（药丸仍为 0）；手动 → 自动回「全部」；全部归零 → 退出筛选界面显示全空态（沿用「还没有节点」）。订阅刷新替换节点后，若停留在「我的订阅」列表实时更新；平台节点后台刷新同理。
9. **返回/滚动**：切换来源重置列表滚动位置到顶部；键盘弹起时搜索过滤，收起键盘后保留结果；无网络时来源计数仍基于本地 Store 已有节点。
10. **空态按钮**：我的订阅空态主按钮「去订阅页」→ Android 调用现有 `openSubscription()`（切到订阅 Tab）；iOS 切到 Root Tab 的订阅页（`selection = .subscriptions`）。平台节点空态「重新加载」→ 触发 `fetchFreeNodes()` / 对应刷新。返回节点页后保留「我的订阅」选中状态，若已有数据立即显示列表。

## 6. 空态与文案（中 / 英）

| 场景 | 结构 | 中文 | English |
|---|---|---|---|
| 我的订阅 = 0（预览 `*-04`） | 隐藏搜索/协议/计数行；来源框下居中空态：76dp 圆角 24 图标底座（链接/导入图标，accent 玻璃柔光）→ 标题 → 说明 → 主按钮（高 46、圆角 14、accent 渐变、ink 字）；底部可选锁图标小字 | 标题：**还没有导入订阅**；说明：在「订阅」页粘贴订阅链接，导入成功后节点会自动出现在这里。；按钮：**去订阅页**；小字：订阅地址仅保存在此设备 | Title: **No subscription imported yet**; Message: Paste a subscription link on the Subscription page. Imported nodes will show up here.; Button: **Go to Subscription**; Footnote: Your subscription URL stays on this device. |
| 平台节点 = 0（规范） | 同上结构，图标用 `cloud_off / server` 语义；主按钮触发重新拉取 | 标题：**暂时没有可用的平台节点**；说明：平台免费节点未下发或获取失败，请检查网络后重试。；按钮：**重新加载** | Title: **No platform nodes available**; Message: Platform nodes haven't been delivered or couldn't be loaded. Check your connection and try again.; Button: **Reload** |
| 手动 = 0 | 药丸隐藏，无空态（若产品坚持常显，则标题「还没有手动添加的节点」/ 主按钮「手动添加节点」→ 打开添加弹窗） | — | — |
| 某来源有节点，但搜索/协议叠加后 A = 0 | 保留来源框、搜索框、协议 Chips、计数行；列表区域居中：64dp 圆形浅底 + 放大镜 25 → 标题 → 说明 → Ghost 按钮「清空筛选」（只清搜索+协议，保留来源） | 标题：**没有匹配的节点**；说明：换个关键词，或清空筛选重试；按钮：**清空筛选** | Title: **No matching nodes**; Message: Try another keyword or clear the filters.; Button: **Clear filters** |
| 全部节点 = 0（三类都为 0） | 不渲染来源框/搜索/协议；沿用现有全空态 | 还没有节点 / 从订阅链接一键导入，或手动添加节点。/ 手动添加节点 / 去订阅页导入 | No nodes yet / Import from a subscription or add a node manually. / Add manually / Import from subscription |

- 空态垂直位置：来源框底向下约 90dp 开始（iOS 与 Android 稿一致），整体略高于屏幕几何中心；底部 Dock 不动，仍高亮「节点」。
- 空态时工具栏：Android「添加」保持可用（空态也可手动添加），「批量测速」禁用；iOS 左测速圆钮禁用、右「更多」菜单保持可用（可手动添加/剪贴板导入）。

## 7. 节点卡片上的来源标签（保留并强化）

- **结论：保留，且三类来源都用来源标签明示**——即使在「全部」里也能一眼分辨。位置：协议标签之后（iOS `TagBadge` 行；Android `UiTag` 行），不替代协议标签、不把「已选」挤进标签行（iOS 已选仍是右侧 `✓ 已选`；Android 仍是右侧渐变 ✓ +「已选」）。
- 文案与样式：
  - 平台节点：**平台免费**（iOS 原已有；Android 原 `accent=false` 中性灰 → 改为青绿软标签）；绿色软底，如 iOS `#4CD1A0` on `rgba(76,209,160,.09)` + 16% 内描边；Android `#7EF2C4` on `rgba(59,227,164,.10)` + 17% 描边。
  - 我的订阅：显示**订阅名**——当前 `sourceName == "订阅"` 即显示「**订阅**」；后续支持档案名/多订阅时显示档案名（如「机场 A」），过长时中间省略或截断但保留前 6 字；柔蓝标签：iOS `#8FC6FF` on `rgba(127,178,255,.11)` + 17% 内描边；Android `#9AD8FF` on `rgba(111,211,255,.09)` + 19% 描边。
  - 手动：**手动添加** / "Manual"；中性标签：文字 `rgba(255,255,255,.62)` / `#A9BCB3`，底 `white@6%`，内描边 `white@7–11%`。
- 协议标签保持各自协议色（iOS VLESS mint、Trojan 蓝、Hysteria2 橙）或 Android 现有 accent 青绿；来源标签与协议标签并排，最多 2 枚（+ Android「单测」按钮）。长节点名/长订阅名截断省略，不撑破卡片。
- 筛选到某一来源时标签**不隐藏**（保持稳定，不跳动；也便于未来多订阅）。

## 8. iOS ↔ Android 差异对照（同信息不同语言）

| 维度 | iOS（`ios-*.png`） | Android（`android-*.png`） |
|---|---|---|
| 画布/色调 | 402×874 @3x；底 `#090C10` 近黑，顶部极淡 mint 辉光；accent `#4CD1A0`；卡片 `r14` 深灰玻璃 `rgba(29,34,39,.88)→rgba(17,21,26,.94)`；描边 `white@8.5%` | 390×844 @2x；底 `#050807` + 顶部 `#07100D` 绿渐变 + accent 辉光；accent `#3BE3A4`；卡片 `r20` 深绿玻璃 `#1E3029→#080E0C`，选中带 accent 柔光；描边 `#B0E0D0@11%` |
| 顶部 | 居中 inline 标题「节点」18/600；左测速圆钮、右更多圆钮 40×40 r50% 深玻璃 + accent 图标（空态时测速圆钮禁用） | 左大标题「节点」30/800；右「批量测速」Ghost 玻璃胶囊（h40 r999）+「添加」Accent Soft 胶囊（h40 r999，accent 字/图标，空态测速禁用、添加可用） |
| 来源框 | 高 58 / r20 / 玻璃灰黑 / 药丸高 44 r15，13pt；选中渐变 `#67EABE→#4CD1A0→#33C996` | 高 58 / r22 / 玻璃绿 / 药丸高 44 r16，12.5sp；选中渐变 `#65EFBC→#32D99C→#24C38D`；额外门径发光略强 |
| 搜索/协议 | 搜索 44/r16 `#0E1217` 15pt；协议 Chips h34 r999，选中 accent 深绿底+accent 描边；顺序 全部/VLESS/VMess/Hysteria2/Trojan/… | 搜索 46/r16 深绿玻璃 13.5sp；协议 Chips h34 r999 选中 accent 玻璃；顺序 全部/VLESS/Trojan/Hysteria2/VMess…（按实际协议） |
| 计数/测速 | 计数行左「显示 A / B 个节点」12pt 白 50%；右「批量测速」次级玻璃按钮 h34 r10（带 speedometer 图标）；测速进行时出现「取消」+「正在测速 done/total」 | 计数行左「显示 A / B 个节点」+ 右「已选 X 个」；批量测速在页头；测速进度/结果汇总行沿用现有 `UiNodesScreen`；卡片内「单测」胶囊 |
| 节点卡 | 高约 87–91pt；圆形 40pt 头像按协议着色（VLESS mint、Trojan 蓝、Hysteria2 橙）；右侧竖排：延迟胶囊（58 宽、`62 ms` 绿 / `176 ms` 橙 / `待测` 灰）→「✓ 已选」→「测速」小胶囊；左滑编辑/删除、长按菜单 | 高约 100dp；圆角方形 44 r14 头像（accent 青绿）；标签行含「协议 + 来源 + 单测」；非平台节点右侧 16dp 垃圾桶；已选右侧 24dp 渐变 ✓ +「已选」；测速结果（延迟/下行/上行）出现后加在标签行下方（现有实现） |
| 空态 | 76pt r24 玻璃图标底座 + 标题 18/700 + 说明 13/20 白 60% + 主按钮 h46 r14 `#67EABE→#4CD1A0→#2FCB97` ink 字 + 右箭头；底部锁 11pt 小字 | 76dp r24 accent 玻璃底座 + 标题 19/750 + 说明 12.5/20 `#8FA39B` + 主按钮 h46 r14 三段青绿渐变 + link 图标；底部锁小字；居中起点略同 |
| Dock | 浮空胶囊左右 20、底 20、高 64、r32，毛玻璃灰蓝，选中药丸为亮玻璃+accent 图标/字 | 浮空胶囊左右 16、底 22（+导航 inset）、高 68、r34，玻璃绿，选中药丸为 accent 22%→8.5% 底+accent 描边/发光 |
| 状态栏 | iOS 样式（时间 10:16 居中留白区域两侧） | Android 样式（9:41 + 信号/Wi‑Fi/电池右置） |

## 9. 实现落点提示（给两端负责人）

- **iOS `NodesView.filterControls`**：在 `AppSearchField` 之前插入来源框视图（`SourceFilterBar`）；状态 `@State private var selectedSource: NodeSource = .all`；`filteredNodes` 变为 `source → protocol → search` 三级过滤；计数 `filteredNodes.count / sourceNodes.count`；空态分两种：`sourceNodes.isEmpty`（来源空态，隐藏搜索/协议/计数）与 `filteredNodes.isEmpty`（次级空态，保留筛选控件与「清空筛选」）；`runLatencyTest` 继续用 `filteredNodes` 快照，空则禁用；`sourceName`/`isFree` 分类；「去订阅页」回调切 `RootView` selection。
- **Android `MainUi.kt UiNodesScreen`**：新增 `var source by rememberSaveable { mutableStateOf(NodeSource.ALL) }`；`sourceNodes = nodes.filter { ... }`；`filtered = sourceNodes.filter { proto && query }`；来源框 `Row` 用 `UiSourceChip` 新组件（实心 accent 选中态见 §4）；`nodes.isEmpty()` 保留现有全空态，来源空态单独分支隐藏 `UiSearchField`/协议行/计数行；页头 `NodeSpeedTest.start(context, filtered)` 已以 filtered 为参数（天然满足「测速=当前可见」），当 `filtered.isEmpty()` 时禁用批量测速（现有 `ClientConfig.speedTestEnabled` 条件再加 `&& filtered.isNotEmpty()`）；卡片 `UiTag` 新增来源标签分支：`!free && sourceName=="订阅"` → 蓝「订阅」标签；`!free && sourceName.isNullOrBlank()` → 中性「手动添加」；`free` 标签改青绿软态；删除后若 `source == MANUAL` 且手动数为 0 则 `source = ALL`。
- **文案**：全部 `L.t(zh, en)`（iOS 用 `LocalizedStringKey` / `appLocalized` 同源翻译）；英文标签：全部 All、平台节点 Platform、我的订阅 My Subscriptions（计数过长时可缩写 My subs 但需唯一）、手动 Manual；空态详见 §6。
- 本目录仅设计稿与标注；请勿在未获用户确认前直接按稿改两端代码（lead 会再派实现任务）。
