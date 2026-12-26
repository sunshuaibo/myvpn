package com.myvpn.android

import android.content.Intent
import android.net.Uri
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.PowerSettingsNew
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Route
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.ShowChart
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.SystemUpdateAlt
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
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
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// ───────────── 全局视觉 token（ui-polish-android.md §2 / DESIGN_SPEC §13 同一套） ─────────────
private val UBg = Color(0xFF050807)
private val UAccent = Color(0xFF3BE3A4)
private val UAccent2 = Color(0xFF76F4C3)
private val UInk = Color(0xFF042017)
private val UText = Color(0xFFEEF7F3)
private val UTextStrong = Color(0xFFF3FAF6)
private val UTextSoft = Color(0xFFEAF5EF)
private val UMuted = Color(0xFF9CB0A7)          // text2
private val UDim = Color(0xFF70867C)            // text3
private val UNavIdle = Color(0xFF7E948A)
private val ULine = Color(0x1CB0E0D0)           // #B0E0D0 @ 11%
private val UAccentSoftText = Color(0xFFC9F8E6)
private val UChipText = Color(0xFFA9BCB3)
// 玻璃卡三段渐变：rgba(30,48,41,.70) → rgba(15,26,22,.78) → rgba(8,14,12,.88)
private val UGlassTop = Color(0xB31E3029)
private val UGlassMid = Color(0xC70F1A16)
private val UGlassBottom = Color(0xE0080E0C)
// 选中节点卡：rgba(34,70,58,.64) → rgba(13,26,21,.86) → rgba(8,15,13,.92)
private val USelTop = Color(0xA322463A)
private val USelMid = Color(0xDB0D1A15)
private val USelBottom = Color(0xEB080F0D)
private val UDanger = Color(0xFFFF8B8B)
private val UDangerBright = Color(0xFFFF9A9A)
private val UDangerText = Color(0xFFFFB3B3)
private val UDangerTextStrong = Color(0xFFFFC0C0)
private val UWarn = Color(0xFFEEBE5C)
private val UDown = Color(0xFF6FD3FF)
private val UUp = Color(0xFFF5A56B)
private val USoftBody = Color(0xFFB6C8BF)
private val UInputBg = Color(0xFF0C1311)

private val UGlassBrush get() = Brush.linearGradient(listOf(UGlassTop, UGlassMid, UGlassBottom))
private val USelCardBrush get() = Brush.linearGradient(listOf(USelTop, USelMid, USelBottom))

/** 按压缩放：120ms ease-out 到 .96–.97，配合 indication=null 去掉 Material 大涟漪。 */
@Composable
private fun Modifier.pressScale(interaction: MutableInteractionSource, pressedScale: Float = 0.97f, enabled: Boolean = true): Modifier {
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed && enabled) pressedScale else 1f,
        animationSpec = tween(durationMillis = 120, easing = FastOutSlowInEasing),
        label = "pressScale",
    )
    return this.graphicsLayer { scaleX = scale; scaleY = scale }
}

/** 深绿玻璃卡 r22：三段半透明渐变 + #B0E0D0@11% 描边 + 柔影；可点整卡时带 .985 按压反馈。 */
@Composable
private fun UiGlassCard(
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(22.dp),
    padding: PaddingValues = PaddingValues(16.dp),
    glow: Boolean = false,
    onClick: (() -> Unit)? = null,
    onClickLabel: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    var m = modifier.fillMaxWidth()
        .shadow(
            16.dp, shape, clip = false,
            ambientColor = if (glow) Color(0x2E3BE3A4) else Color(0x2E000000),
            spotColor = if (glow) Color(0x2E3BE3A4) else Color(0x57000000),
        )
        .clip(shape)
        .background(if (glow) USelCardBrush else UGlassBrush)
        .border(
            1.dp,
            Brush.linearGradient(
                listOf(
                    if (glow) Color(0x6B3BE3A4) else Color(0x24B0E0D0),
                    if (glow) Color(0x3D3BE3A4) else Color(0x14B0E0D0),
                    if (glow) Color(0x293BE3A4) else Color(0x0DB0E0D0),
                )
            ),
            shape,
        )
    if (onClick != null) {
        val interaction = remember { MutableInteractionSource() }
        m = m.pressScale(interaction, 0.985f)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClickLabel = onClickLabel, onClick = onClick)
    }
    Column(m.padding(padding), content = content)
}

/** 卡片标题：26dp r9 accent 玻璃小方块（14dp 图标）+ 13.5/650 标题（订阅/详情卡用）。 */
@Composable
private fun UiCardTitle(icon: ImageVector, title: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(26.dp).clip(RoundedCornerShape(9.dp))
                .background(Brush.linearGradient(listOf(Color(0x333BE3A4), Color(0x143BE3A4))))
                .border(1.dp, Color(0x333BE3A4), RoundedCornerShape(9.dp)),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, contentDescription = null, tint = UAccent, modifier = Modifier.size(14.dp)) }
        Spacer(Modifier.width(9.dp))
        Text(title, color = UTextSoft, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** 设置分区小标题：13dp accent 线性图标 + 12.5/650 #A9BCB3。 */
@Composable
private fun UiSectionLabel(icon: ImageVector, title: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, tint = UAccent, modifier = Modifier.size(14.dp))
        Spacer(Modifier.width(7.dp))
        Text(title, color = ColorsSectionText, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.2.sp)
    }
}

private val ColorsSectionText = Color(0xFFA9BCB3)

/** 主按钮 Primary：三段渐变 + ink 字 + 白 20% 内描边 + 绿投影；禁用 α.4；loading 图标位换 16dp spinner。 */
@Composable
private fun UiPrimaryButton(
    text: String, modifier: Modifier = Modifier, enabled: Boolean = true, loading: Boolean = false,
    height: Dp = 48.dp, radius: Dp = 15.dp, icon: ImageVector? = null, onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(radius)
    val interaction = remember { MutableInteractionSource() }
    val active = enabled && !loading
    Row(
        modifier.height(height)
            .shadow(if (active) 12.dp else 0.dp, shape, clip = false, ambientColor = Color(0x3A2ED89E), spotColor = Color(0x3A2ED89E))
            .clip(shape).alpha(if (enabled) 1f else 0.4f)
            .background(Brush.linearGradient(listOf(Color(0xFF65EFBC), Color(0xFF32D99C), Color(0xFF24C38D))))
            .border(1.dp, Color(0x33FFFFFF), shape)
            .pressScale(interaction, 0.97f, active)
            .clickable(interactionSource = interaction, indication = null, enabled = active, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        if (loading) {
            CircularProgressIndicator(color = UInk, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
        } else if (icon != null) {
            Icon(icon, contentDescription = null, tint = UInk, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(7.dp))
        }
        Text(text, color = UInk, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Accent Soft（青绿次主）：accent@15→7.5% 竖向渐变底 + accent@30% 描边 + #C9F8E6 字；loading 用 accent spinner。 */
@Composable
private fun UiSecondaryButton(
    text: String, modifier: Modifier = Modifier, enabled: Boolean = true, loading: Boolean = false, height: Dp = 46.dp,
    radius: Dp = 14.dp, fontSize: Int = 13, icon: ImageVector? = null, onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(radius)
    val interaction = remember { MutableInteractionSource() }
    val active = enabled && !loading
    Row(
        modifier.height(height).alpha(if (enabled) 1f else 0.4f).clip(shape)
            .background(Brush.verticalGradient(listOf(Color(0x263BE3A4), Color(0x133BE3A4))))
            .border(1.dp, Color(0x4D3BE3A4), shape)
            .pressScale(interaction, 0.97f, active)
            .clickable(interactionSource = interaction, indication = null, enabled = active, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        if (loading) {
            CircularProgressIndicator(color = UAccent, strokeWidth = 1.8.dp, modifier = Modifier.size(15.dp))
            Spacer(Modifier.width(7.dp))
        } else if (icon != null) {
            Icon(icon, contentDescription = null, tint = UAccent, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(text, color = UAccentSoftText, fontSize = fontSize.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Ghost / Glass（中性次按钮）：white@5% 底 + line@11% 描边 + #E6F2EC 字。 */
@Composable
private fun UiGhostButton(
    text: String, modifier: Modifier = Modifier, enabled: Boolean = true, height: Dp = 46.dp, radius: Dp = 14.dp,
    fontSize: Int = 13, icon: ImageVector? = null, onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(radius)
    val interaction = remember { MutableInteractionSource() }
    Row(
        modifier.height(height).alpha(if (enabled) 1f else 0.4f).clip(shape)
            .background(Color(0x0DFFFFFF)).border(1.dp, Color(0x1CB0E0D0), shape)
            .pressScale(interaction, 0.97f, enabled)
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = Color(0xFFA9BCB3), modifier = Modifier.size(15.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(text, color = Color(0xFFE6F2EC), fontSize = fontSize.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Danger Tonal（克制危险按钮）：danger@19→9% 渐变底 + danger@34% 描边 + #FFC0C0 字。 */
@Composable
private fun UiDangerButton(text: String, modifier: Modifier = Modifier, height: Dp = 48.dp, radius: Dp = 15.dp, onClick: () -> Unit) {
    val shape = RoundedCornerShape(radius)
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier.height(height).clip(shape).background(Brush.verticalGradient(listOf(Color(0x30FF8B8B), Color(0x17FF8B8B))))
            .border(1.dp, Color(0x57FF8B8B), shape)
            .pressScale(interaction, 0.97f)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = UDangerTextStrong, fontSize = 13.5.sp, fontWeight = FontWeight.Bold, maxLines = 1) }
}

/** 分段药丸槽（分流模式 / 语言）：轨道 rgba(4,10,8,.55) + line@8.5%、r16、padding 4；选中 segOnBg 渐变 + accent@46% 描边 + #E9FFF5。 */
@Composable
private fun UiSegmented(options: List<Pair<String, String>>, selectedKey: String?, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
    val slotShape = RoundedCornerShape(16.dp)
    Row(
        modifier.fillMaxWidth().clip(slotShape).background(Color(0x8C040A08)).border(1.dp, Color(0x16B0E0D0), slotShape).padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        options.forEach { (key, label) ->
            val selected = selectedKey == key
            val interaction = remember { MutableInteractionSource() }
            val shape = RoundedCornerShape(11.dp)
            Box(
                Modifier.weight(1f).height(36.dp)
                    .shadow(if (selected) 8.dp else 0.dp, shape, clip = false, ambientColor = Color(0x553BE3A4), spotColor = Color(0x553BE3A4))
                    .clip(shape)
                    .background(if (selected) Brush.verticalGradient(listOf(Color(0x453BE3A4), Color(0x1D3BE3A4))) else SolidColor(Color.Transparent))
                    .border(1.dp, if (selected) Color(0x753BE3A4) else Color.Transparent, shape)
                    .pressScale(interaction, 0.97f)
                    .clickable(interactionSource = interaction, indication = null, role = Role.RadioButton, onClick = { onSelect(key) }),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label, color = if (selected) Color(0xFFE9FFF5) else Color(0xFF8FA39B),
                    fontSize = 13.sp, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                    maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** 独立筛选胶囊（节点协议筛选）：高 34、r999；选中 accent 渐变 + 外光，未选 white 3.5% + line。 */
@Composable
private fun UiFilterChip(text: String, selected: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(999.dp)
    val interaction = remember { MutableInteractionSource() }
    Box(
        Modifier.height(34.dp)
            .shadow(if (selected) 8.dp else 0.dp, shape, clip = false, ambientColor = Color(0x3D3BE3A4), spotColor = Color(0x3D3BE3A4))
            .clip(shape)
            .background(if (selected) Brush.verticalGradient(listOf(Color(0x403BE3A4), Color(0x1C3BE3A4))) else SolidColor(Color(0x09FFFFFF)))
            .border(1.dp, if (selected) Color(0x753BE3A4) else Color(0x1AB0E0D0), shape)
            .pressScale(interaction, 0.97f)
            .clickable(interactionSource = interaction, indication = null, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = if (selected) Color(0xFFD9FFEF) else UChipText, fontSize = 12.5.sp, fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold, maxLines = 1) }
}

/** 统一玻璃输入框（单行，小标签在上，r14 / 高 46；聚焦 accent@46% 描边，可等宽字体）。 */
@Composable
private fun UiFormField(
    label: String, value: String, onValueChange: (String) -> Unit, placeholder: String,
    modifier: Modifier = Modifier, keyboardType: KeyboardType = KeyboardType.Text, mono: Boolean = false,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    Column(modifier) {
        Text(label, color = UMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 2.dp, bottom = 6.dp))
        BasicTextField(
            value = value, onValueChange = onValueChange, singleLine = true,
            modifier = Modifier.fillMaxWidth().height(46.dp)
                .onFocusChanged { focused = it.isFocused }
                .clip(shape).background(Color(0x8C040A08))
                .border(1.dp, if (focused) Color(0x753BE3A4) else Color(0x1AB0E0D0), shape),
            textStyle = TextStyle(color = UText, fontSize = 13.5.sp, lineHeight = 19.sp, fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default),
            cursorBrush = SolidColor(UAccent),
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType, imeAction = ImeAction.Next),
            decorationBox = { inner ->
                Box(Modifier.fillMaxSize().padding(horizontal = 13.dp), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) Text(placeholder, color = Color(0xFF6F857B), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    inner()
                }
            },
        )
    }
}

/** 玻璃搜索框：高 46、r16、底 rgba(8,14,12,.66)、描边 line，聚焦 accent；有内容时右侧 × 清空。 */
@Composable
private fun UiSearchField(value: String, onValueChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier.fillMaxWidth().height(46.dp).clip(shape).background(Color(0xA8080E0C))
            .border(1.dp, if (focused) Color(0x753BE3A4) else Color(0x1AB0E0D0), shape).padding(start = 13.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Search, contentDescription = null, tint = if (focused) UAccent else UNavIdle, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(9.dp))
        BasicTextField(
            value = value, onValueChange = onValueChange, singleLine = true,
            modifier = Modifier.weight(1f).onFocusChanged { focused = it.isFocused },
            textStyle = TextStyle(color = UText, fontSize = 13.5.sp, lineHeight = 19.sp),
            cursorBrush = SolidColor(UAccent),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Search),
            decorationBox = { inner ->
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) Text(placeholder, color = Color(0xFF71867C), fontSize = 13.5.sp)
                    inner()
                }
            },
        )
        if (value.isNotEmpty()) {
            val interaction = remember { MutableInteractionSource() }
            Box(
                Modifier.size(38.dp).clip(CircleShape)
                    .clickable(interactionSource = interaction, indication = null, role = Role.Button) { onValueChange("") },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Close, contentDescription = L.t("清除搜索", "Clear search"), tint = UNavIdle, modifier = Modifier.size(15.dp)) }
        }
    }
}

/** 胶囊徽章（高 21、r999）：主徽章 accent@10% 底 + accent@15% 描边 + #7EF2C4；柔和徽章 white@4% + line + #9CB0A7。 */
@Composable
private fun UiTag(text: String, accent: Boolean = true) {
    val shape = RoundedCornerShape(999.dp)
    Box(
        Modifier.height(21.dp).clip(shape).background(if (accent) Color(0x1A3BE3A4) else Color(0x0AFFFFFF))
            .border(1.dp, if (accent) Color(0x263BE3A4) else Color(0x17B0E0D0), shape).padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = if (accent) Color(0xFF7EF2C4) else UMuted, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1) }
}

// ───────────── 根布局：背景 + 悬浮 Dock + 玻璃消息条 + 弹窗 ─────────────

@Composable
internal fun MyVpnUi(
    tab: Int, onTabChange: (Int) -> Unit,
    running: Boolean, starting: Boolean, serviceError: String?, uplink: Long, downlink: Long, nodesLoading: Boolean = false,
    revision: Int, message: String?, onMessage: (String?) -> Unit,
    onToggleVpn: () -> Unit, onRefresh: () -> Unit,
    showAdd: Boolean, onShowAdd: (Boolean) -> Unit,
    forceUpdate: Net.AndroidUpdate?, currentVersion: String,
    updateRequest: Int = 0,
    onOpenFeedback: () -> Unit = {},
    onDownloadUpdate: (Net.AndroidUpdate) -> Unit = {},
    onTunnelSettingsChanged: (String) -> Unit = {},
    onSelectNode: (Node) -> Unit = {},
    onReloadFreeNodes: () -> Unit = {},
) {
    // 语言在根组合里按 Store 当前值实时求值：清除本地数据 / 切换语言后立即生效
    L.en = Store.settings.language == "en" || (Store.settings.language == "system" && Locale.getDefault().language == "en")
    var lastMessage by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(message) { if (message != null) lastMessage = message }

    Box(
        Modifier.fillMaxSize().drawWithCache {
            val base = Brush.verticalGradient(listOf(Color(0xFF07100D), UBg), startY = 0f, endY = size.height)
            val glow = Brush.radialGradient(listOf(Color(0x263BE3A4), Color.Transparent), center = Offset(size.width * 0.82f, -size.height * 0.01f), radius = size.width * 1.05f)
            onDrawWithContent { drawRect(base); drawRect(glow); drawContent() }
        }
    ) {
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.ime))) {
            // 页面内容：底部留出 Dock 高度（68）+ 底部外边距（22）+ 间距（14）≈ 104dp
            Box(Modifier.fillMaxSize().padding(bottom = 104.dp)) {
                when (tab) {
                    0 -> UiHomeScreen(running, starting, serviceError, uplink, downlink, revision, onToggleVpn, { onTabChange(1) }, nodesLoading = nodesLoading)
            1 -> UiNodesScreen(revision, onRefresh, { if (!ClientConfig.uiHideAddNode) onShowAdd(true) }, openSubscription = { onTabChange(2) }, message = onMessage, onSelectNode = onSelectNode, reloadFreeNodes = onReloadFreeNodes)
                    // key(revision)：设置/订阅的选中态与计数来自 Store 普通对象，refresh() 后强制重建子树，保证点选立即生效
                    2 -> key(revision) { UiSubscriptionScreen(revision, onRefresh, message = onMessage) }
                    else -> key(revision) {
                        UiSettingsScreen(
                            revision, onRefresh, running, updateRequest = updateRequest,
                            onOpenFeedback = onOpenFeedback, message = onMessage,
                            starting = starting, onTunnelSettingsChanged = onTunnelSettingsChanged,
                        )
                    }
                }
            }
            // key(revision)：Dock 文案取自全局 L.en；语言切换/清数据后随 refresh 一起重建，避免被跳过而残留旧语言
            key(revision) {
                UiBottomDock(tab, onTabChange, Modifier.align(Alignment.BottomCenter).padding(start = 16.dp, end = 16.dp, bottom = 22.dp))
            }
            AnimatedVisibility(
                visible = message != null,
                enter = fadeIn(tween(180)) + slideInVertically(tween(180)) { it / 3 },
                exit = fadeOut(tween(160)) + slideOutVertically(tween(160)) { it / 3 },
                modifier = Modifier.align(Alignment.BottomCenter).padding(start = 16.dp, end = 16.dp, bottom = 104.dp),
            ) {
                lastMessage?.let { UiMessageBar(it, onDismiss = { onMessage(null) }) }
            }
        }
        if (showAdd) {
            UiAddNodeDialog(onClose = { onShowAdd(false) }, onAdd = { node ->
                Store.add(listOf(node)); onRefresh(); onShowAdd(false)
            })
        }
        forceUpdate?.let { update ->
            UiForceUpdateDialog(currentVersion = currentVersion, update = update, onDownload = { onDownloadUpdate(update) })
        }
    }
}

/** Liquid Glass Dock：悬浮、左右 16、距底 22（根已消费 navigationBars inset）、高 68、r34；选中项整枚 54dp 药丸 accent 渐变 + 描边 + 柔光。 */
@Composable
private fun UiBottomDock(selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val items = listOf(
        Triple(0, "首页" to "Home", Icons.Outlined.Shield),
        Triple(1, "节点" to "Nodes", Icons.Outlined.Dns),
        Triple(2, "订阅" to "Subscription", Icons.Outlined.Sync),
        Triple(3, "设置" to "Settings", Icons.Outlined.Settings),
    ).filter { !(it.first == 2 && ClientConfig.uiHideSubscriptions) }
    val shape = RoundedCornerShape(34.dp)
    Row(
        modifier.height(68.dp)
            .shadow(22.dp, shape, clip = false, ambientColor = Color(0x57000000), spotColor = Color(0x8F000000))
            .clip(shape)
            .background(Brush.verticalGradient(listOf(Color(0xC2162420), Color(0xE009100D))))
            .border(1.dp, Brush.verticalGradient(listOf(Color(0x2BFFFFFF), Color(0x1DFFFFFF), Color(0x0AFFFFFF))), shape)
            .padding(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items.forEach { item ->
            val index = item.first
            val label = L.t(item.second.first, item.second.second)
            val isSelected = selected == index
            val interaction = remember { MutableInteractionSource() }
            val itemShape = RoundedCornerShape(27.dp)
            Column(
                Modifier.weight(1f).fillMaxHeight().padding(horizontal = 2.dp)
                    .shadow(if (isSelected) 10.dp else 0.dp, itemShape, clip = false, ambientColor = Color(0x333BE3A4), spotColor = Color(0x333BE3A4))
                    .clip(itemShape)
                    .background(if (isSelected) Brush.verticalGradient(listOf(Color(0x383BE3A4), Color(0x163BE3A4))) else SolidColor(Color.Transparent))
                    .border(1.dp, if (isSelected) Color(0x523BE3A4) else Color.Transparent, itemShape)
                    .pressScale(interaction, 0.96f)
                    .clickable(interactionSource = interaction, indication = null, role = Role.Tab) { onSelect(index) },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                val icon = if (index == 0 && isSelected) Icons.Rounded.Shield else item.third
                Icon(icon, contentDescription = null, tint = if (isSelected) UAccent else UNavIdle, modifier = Modifier.size(22.dp))
                Spacer(Modifier.height(3.dp))
                Text(
                    label, color = if (isSelected) UAccent else UNavIdle, fontSize = 10.sp,
                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium, letterSpacing = 0.2.sp, maxLines = 1,
                )
            }
        }
    }
}

/** 悬浮玻璃消息条（替换 Material Snackbar）：圆角 16、三段深绿玻璃、语义图标/色、动作胶囊；约 4s 自动消失。 */
@Composable
private fun UiMessageBar(message: String, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val error = message.contains("失败") || message.contains("failed", true) || message.contains("不可用") || message.contains("错误")
    val warn = message.contains("请先") || message.contains("无效") || message.contains("不是订阅")
    val success = !error && !warn && (message.startsWith("已") || message.contains("成功") || message.contains("Updated", true) || message.contains("updated", true))
    val tone = when {
        error -> UDanger
        warn -> UWarn
        success -> UAccent2
        else -> UAccent
    }
    val toneIcon = when {
        error -> Icons.Outlined.ErrorOutline
        warn -> Icons.Outlined.WarningAmber
        success -> Icons.Outlined.CheckCircle
        else -> Icons.Outlined.Info
    }
    val actionText = when {
        error -> Color(0xFFFFC7C7)
        warn -> Color(0xFFFFE3AE)
        else -> Color(0xFFC9FFEA)
    }
    LaunchedEffect(message) { delay(if (error) 6000 else 4200); onDismiss() }
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier.fillMaxWidth().heightIn(min = 54.dp)
            .shadow(20.dp, shape, clip = false, ambientColor = Color(0x4D000000), spotColor = Color(0x8F000000))
            .clip(shape)
            .background(Brush.linearGradient(listOf(Color(0xF61A2A24), Color(0xF90C1512), Color(0xFB080E0C))))
            .border(1.dp, Color(0x26B0E0D0), shape)
            .padding(start = 12.dp, end = 8.dp, top = 11.dp, bottom = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(30.dp).clip(RoundedCornerShape(10.dp)).background(tone.copy(alpha = 0.12f)).border(1.dp, tone.copy(alpha = 0.20f), RoundedCornerShape(10.dp)),
            contentAlignment = Alignment.Center,
        ) { Icon(toneIcon, contentDescription = null, tint = tone, modifier = Modifier.size(16.dp)) }
        Spacer(Modifier.width(10.dp))
        Text(message, color = UTextSoft, fontSize = 12.5.sp, lineHeight = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Spacer(Modifier.width(6.dp))
        val interaction = remember { MutableInteractionSource() }
        Box(
            Modifier.height(34.dp).clip(RoundedCornerShape(10.dp)).background(tone.copy(alpha = 0.10f)).border(1.dp, tone.copy(alpha = 0.20f), RoundedCornerShape(10.dp))
                .pressScale(interaction, 0.96f)
                .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onDismiss)
                .padding(horizontal = 12.dp),
            contentAlignment = Alignment.Center,
        ) { Text(L.t("知道了", "OK"), color = actionText, fontSize = 12.5.sp, fontWeight = FontWeight.Bold, maxLines = 1) }
    }
}

// ───────────── 首页 ─────────────

@Composable
private fun UiHomeScreen(
    running: Boolean, starting: Boolean, error: String?, uplink: Long, downlink: Long,
    revision: Int, toggle: () -> Unit, openNodes: () -> Unit, nodesLoading: Boolean = false,
) {
    // 正在运行时优先展示启动时的节点快照：平台免费节点下架移除后，隧道继续运行且首页仍显示当前节点
    val node = remember(revision, running) { if (running) MyVpnService.currentRunningNode() ?: Store.selected() else Store.selected() }
    // 开箱即连（task-16）：用户已点连接、正在等待免费节点到达（pendingConnect）；按钮/状态胶囊显示明确的加载态
    val fetchingNodes = nodesLoading && !running && !starting
    val orbInteraction = remember { MutableInteractionSource() }
    val pulse: Float = if (running) {
        val transition = rememberInfiniteTransition(label = "orbPulse")
        val value by transition.animateFloat(
            initialValue = 1f, targetValue = 0.55f,
            animationSpec = infiniteRepeatable(animation = tween(1600, easing = LinearEasing), repeatMode = RepeatMode.Reverse),
            label = "orbPulseAlpha",
        )
        value
    } else 1f
    // 最近 60 秒速率采样（30 点 × 2s）；不伪造数据：仅记录 VpnState 推送的真实值
    val downSamples = remember { mutableStateListOf<Float>() }
    val upSamples = remember { mutableStateListOf<Float>() }
    val downNow by rememberUpdatedState(downlink)
    val upNow by rememberUpdatedState(uplink)
    LaunchedEffect(running) {
        downSamples.clear(); upSamples.clear()
        if (running) {
            while (true) {
                downSamples.add(downNow.coerceAtLeast(0L).toFloat()); upSamples.add(upNow.coerceAtLeast(0L).toFloat())
                if (downSamples.size > 30) downSamples.removeAt(0)
                if (upSamples.size > 30) upSamples.removeAt(0)
                delay(2000)
            }
        }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(8.dp))
        // 品牌行：42 r14 accent 玻璃盾 + MyVPN 24/800 + 副标题；右 StatusPill
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(42.dp).clip(RoundedCornerShape(14.dp))
                    .background(Brush.linearGradient(listOf(Color(0x403BE3A4), Color(0x143BE3A4))))
                    .border(1.dp, Color(0x333BE3A4), RoundedCornerShape(14.dp)),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Shield, contentDescription = null, tint = UAccent, modifier = Modifier.size(22.dp)) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text("MyVPN", color = UText, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.2).sp)
                Spacer(Modifier.height(2.dp))
                Text(L.t("私有连接，本地管理", "Private connection, locally managed"), color = Color(0xFF7F958B), fontSize = 11.5.sp)
            }
            val statusShape = RoundedCornerShape(999.dp)
            Row(
                Modifier.height(30.dp).clip(statusShape)
                    .background(if (running) Color(0x1D3BE3A4) else if (fetchingNodes) Color(0x1FEEBE5C) else Color(0x0EFFFFFF))
                    .border(1.dp, if (running) Color(0x473BE3A4) else if (fetchingNodes) Color(0x3DEEBE5C) else ULine, statusShape)
                    .padding(start = 10.dp, end = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(6.dp).clip(CircleShape).background(if (running) UAccent else if (fetchingNodes) UWarn else UNavIdle))
                Spacer(Modifier.width(6.dp))
                Text(
                    if (running) L.t("已连接", "Connected") else if (fetchingNodes) L.t("获取节点中", "Fetching nodes") else L.t("未连接", "Disconnected"),
                    color = if (running) UAccent else if (fetchingNodes) Color(0xFFF0CE86) else Color(0xFFB3C5BC), fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        // 连接球区：halo + 外轨 + 主球（玻璃径向高光 + 按压回弹）；已连接时外发光/轨道提亮 + 呼吸
        Box(
            Modifier.size(262.dp).drawBehind {
                val c = center
                val r = size.minDimension / 2f
                // halo（径向 accent 10%→0；已连接 22%）
                drawCircle(brush = Brush.radialGradient(listOf(UAccent.copy(alpha = if (running) 0.22f * pulse else 0.10f), Color.Transparent), center = c, radius = r), radius = r)
                // 外轨 238 / 1dp accent@10%（已连接 accent@24%）
                drawCircle(color = UAccent.copy(alpha = if (running) 0.24f * pulse else 0.10f), radius = 119.dp.toPx(), style = Stroke(width = 1.dp.toPx()))
                // 内轨 208 / 1dp white@5.5%（已连接 accent@13%）
                drawCircle(color = if (running) UAccent.copy(alpha = 0.13f) else Color(0x0EFFFFFF), radius = 104.dp.toPx(), style = Stroke(width = 1.dp.toPx()))
            },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier.size(178.dp).pressScale(orbInteraction, 0.96f).clip(CircleShape)
                    .background(
                        Brush.linearGradient(
                            listOf(
                                if (running) Color(0xFF21443A) else Color(0xFF1E322B),
                                Color(0xFF13231D),
                                Color(0xFF09120F),
                            )
                        )
                    )
                    .border(
                        1.2.dp,
                        Brush.linearGradient(
                            listOf(
                                if (running) UAccent.copy(alpha = 0.62f) else Color(0x29FFFFFF),
                                if (running) UAccent.copy(alpha = 0.30f) else Color(0x0FFFFFFF),
                            )
                        ),
                        CircleShape,
                    )
                    .clickable(interactionSource = orbInteraction, indication = null, role = Role.Button, onClick = { if (!starting && !fetchingNodes) toggle() }),
                contentAlignment = Alignment.Center,
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    if (fetchingNodes) {
                        // 加载态：主按钮图标位换 accent spinner（按钮文字同步为「正在获取节点…」）
                        CircularProgressIndicator(color = UAccent, strokeWidth = 2.dp, modifier = Modifier.size(30.dp))
                    } else {
                        Icon(
                            if (running) Icons.Outlined.Shield else Icons.Outlined.PowerSettingsNew,
                            contentDescription = null,
                            tint = if (running) UAccent else Color(0xFFB9CCC3),
                            modifier = Modifier.size(40.dp),
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                    Text(
                        if (running) L.t("点击断开", "Tap to Disconnect") else if (fetchingNodes) L.t("正在获取节点…", "Fetching nodes…") else L.t("点击连接", "Tap to Connect"),
                        color = if (running) Color(0xFFD6FBEB) else if (fetchingNodes) Color(0xFFD6FBEB) else Color(0xFFA9BDB4), fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
        if (starting && !running) {
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(color = UAccent, strokeWidth = 1.8.dp, modifier = Modifier.size(13.dp))
                Spacer(Modifier.width(7.dp))
                Text(L.t("正在启动 VPN…", "Starting VPN…"), color = UAccent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        if (!starting && !running && !fetchingNodes && node == null) {
            Spacer(Modifier.height(4.dp))
            UiInlineBanner(Icons.Outlined.WarningAmber, L.t("未获取到节点：请检查网络，进节点页刷新", "No node loaded: check network and refresh Nodes"), UWarn)
        }
        if (!starting && !running && error != null) {
            Spacer(Modifier.height(4.dp))
            UiInlineBanner(Icons.Outlined.ErrorOutline, error, UDanger)
        }
        Spacer(Modifier.height(18.dp))
        // 当前节点卡 r22
        UiGlassCard(onClick = openNodes, onClickLabel = L.t("打开节点页", "Open Nodes"), padding = PaddingValues(start = 15.dp, end = 13.dp, top = 13.dp, bottom = 13.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(44.dp).clip(RoundedCornerShape(14.dp))
                        .background(Brush.linearGradient(listOf(Color(0x333BE3A4), Color(0x143BE3A4))))
                        .border(1.dp, Color(0x333BE3A4), RoundedCornerShape(14.dp)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.Dns, contentDescription = null, tint = UAccent, modifier = Modifier.size(21.dp)) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(L.t("当前节点", "Current Node"), color = Color(0xFF82988E), fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.55.sp)
                    Spacer(Modifier.height(3.dp))
                    Text(node?.name ?: L.t("未选择节点", "No node selected"), color = UTextStrong, fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (node != null) {
                        Spacer(Modifier.height(3.dp))
                        Text(
                            "${node.proto.label} · ${node.endpoint}", color = Color(0xFF8FA39B), fontSize = 11.5.sp, fontWeight = FontWeight.Medium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.size(28.dp).clip(CircleShape).background(Color(0x163BE3A4)).border(1.dp, Color(0x213BE3A4), CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = UAccent, modifier = Modifier.size(16.dp)) }
            }
        }
        Spacer(Modifier.height(12.dp))
        // 实时流量卡 r22：图标小方块 + 标题 +「最近 60 秒」Tag + 双列速率（down/up 分色）+ 50dp 速率曲线/虚线占位
        if (!ClientConfig.uiHideHomeStats) UiGlassCard(padding = PaddingValues(start = 16.dp, end = 16.dp, top = 15.dp, bottom = 13.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(26.dp).clip(RoundedCornerShape(9.dp)).background(Color(0x1F3BE3A4)).border(1.dp, Color(0x263BE3A4), RoundedCornerShape(9.dp)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.ShowChart, contentDescription = null, tint = UAccent, modifier = Modifier.size(14.dp)) }
                Spacer(Modifier.width(9.dp))
                Text(L.t("实时流量", "Live Traffic"), color = Color(0xFFB7C9C0), fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier.height(22.dp).clip(RoundedCornerShape(999.dp)).background(Color(0x0BFFFFFF)).border(1.dp, Color(0x14B0E0D0), RoundedCornerShape(999.dp)).padding(horizontal = 8.dp),
                    contentAlignment = Alignment.Center,
                ) { Text(L.t("最近 60 秒", "Last 60s"), color = Color(0xFF8FA39B), fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1) }
            }
            Spacer(Modifier.height(13.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                UiTrafficStat(Icons.Outlined.ArrowDownward, L.t("下行", "Download"), downlink, UDown, Modifier.weight(1f))
                Box(Modifier.width(1.dp).height(46.dp).background(Brush.verticalGradient(listOf(Color(0x00B0E0D0), Color(0x26B0E0D0), Color(0x00B0E0D0)))))
                Spacer(Modifier.width(16.dp))
                UiTrafficStat(Icons.Outlined.ArrowUpward, L.t("上行", "Upload"), uplink, UUp, Modifier.weight(1f))
            }
            Spacer(Modifier.height(10.dp))
            val maxV = maxOf(1f, (downSamples.maxOrNull() ?: 0f), (upSamples.maxOrNull() ?: 0f))
            Box(Modifier.fillMaxWidth().height(50.dp).clip(RoundedCornerShape(12.dp)).background(Color(0x52040A08)), contentAlignment = Alignment.Center) {
                Canvas(Modifier.fillMaxSize()) {
                    val w = size.width; val h = size.height
                    // 3 条虚线网格
                    for (i in 1..3) {
                        drawLine(
                            color = Color(0x14B0E0D0), start = Offset(0f, h * i / 4f), end = Offset(w, h * i / 4f),
                            strokeWidth = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(7.dp.toPx(), 7.dp.toPx()), 0f),
                        )
                    }
                    if (running && downSamples.size >= 2) {
                        for ((values, color) in listOf(downSamples to UDown, upSamples to UUp)) {
                            val line = buildSparkPath(values, maxV, w, h, 5.dp.toPx(), 5.dp.toPx())
                            val area = Path().apply {
                                addPath(line)
                                lineTo((values.size - 1) * (w / 29f), h)
                                lineTo(0f, h)
                                close()
                            }
                            drawPath(area, Brush.verticalGradient(listOf(color.copy(alpha = 0.22f), Color.Transparent), startY = 0f, endY = h))
                            drawPath(line, color, style = Stroke(width = 1.7.dp.toPx(), cap = StrokeCap.Round))
                        }
                    }
                }
                if (!running) {
                    Text(L.t("连接后显示实时速率", "Live speed appears when connected"), color = Color(0xFF61786D), fontSize = 10.5.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
        if (error != null) {
            Spacer(Modifier.height(12.dp))
            UiGlassCard(padding = PaddingValues(14.dp)) {
                Row(verticalAlignment = Alignment.Top) {
                    Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(Color(0x24EEBE5C)), contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = UWarn, modifier = Modifier.size(15.dp))
                    }
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(L.t("连接诊断", "Diagnostics"), color = UWarn, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.height(3.dp))
                        Text(error, color = USoftBody, fontSize = 12.sp, lineHeight = 18.sp)
                    }
                }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

private fun buildSparkPath(values: List<Float>, maxV: Float, width: Float, height: Float, topPad: Float, bottomPad: Float): Path {
    val path = Path()
    if (values.isEmpty()) return path
    val step = width / 29f
    val usable = (height - topPad - bottomPad).coerceAtLeast(1f)
    values.forEachIndexed { i, v ->
        val x = i * step
        val y = height - bottomPad - (v / maxV).coerceIn(0f, 1f) * usable
        if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    return path
}

@Composable
private fun UiTrafficStat(icon: ImageVector, label: String, bytesPerSecond: Long, tint: Color, modifier: Modifier = Modifier) {
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(13.dp))
            Spacer(Modifier.width(5.dp))
            Text(label, color = tint, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(6.dp))
        Text(
            formatRateUi(bytesPerSecond),
            style = TextStyle(fontFeatureSettings = "tnum", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = UTextStrong, letterSpacing = (-0.4).sp),
            maxLines = 1,
        )
    }
}

/** 页内提示条 InlineNotice：tint 8% 底 + tint 16% 描边 + 圆角 14，用于首页无节点/连接错误（不再裸文字）。 */
@Composable
private fun UiInlineBanner(icon: ImageVector, text: String, tint: Color, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier.fillMaxWidth().clip(shape).background(tint.copy(alpha = 0.08f)).border(1.dp, tint.copy(alpha = 0.16f), shape).padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(15.dp))
        Spacer(Modifier.width(7.dp))
        Text(text, color = if (tint == UDanger) UDangerText else Color(0xFFD8C69A), fontSize = 12.sp, lineHeight = 17.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
    }
}

// ───────────── 节点 ─────────────

/** 来源分类（严格按 design/nodes-source-filter：仅认 free/sourceName 字段，不按名称/地址/协议推断）。 */
private enum class NodeSource { ALL, PLATFORM, SUBSCRIPTION, MANUAL }

private fun nodeSourceOf(node: Node): NodeSource = when {
    node.free || node.sourceName == "平台免费" -> NodeSource.PLATFORM
    node.sourceName == "订阅" -> NodeSource.SUBSCRIPTION
    else -> NodeSource.MANUAL
}

private fun nodeSourceLabel(node: Node): String = when (nodeSourceOf(node)) {
    NodeSource.PLATFORM -> L.t("平台免费", "Free")
    NodeSource.SUBSCRIPTION -> if (node.sourceName == "订阅" || node.sourceName.isNullOrBlank()) L.t("订阅", "Subscription") else node.sourceName.orEmpty()
    NodeSource.MANUAL -> L.t("手动添加", "Manual")
    NodeSource.ALL -> ""
}

@Composable
private fun UiSourceTag(node: Node) {
    val src = nodeSourceOf(node)
    val shape = RoundedCornerShape(999.dp)
    val fg: Color
    val bg: Color
    val border: Color
    when (src) {
        NodeSource.PLATFORM -> { fg = Color(0xFF7EF2C4); bg = Color(0x1A3BE3A4); border = Color(0x2B3BE3A4) }
        NodeSource.SUBSCRIPTION -> { fg = Color(0xFF9AD8FF); bg = Color(0x176FD3FF); border = Color(0x306FD3FF) }
        else -> { fg = Color(0xFFA9BCB3); bg = Color(0x0FFFFFFF); border = Color(0x1CFFFFFF) }
    }
    Box(
        Modifier.height(21.dp).widthIn(max = 108.dp).clip(shape).background(bg).border(1.dp, border, shape).padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) { Text(nodeSourceLabel(node), color = fg, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) }
}

@Composable
private fun UiSourceChip(label: String, count: Int, selected: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.97f else 1f, tween(120), label = "sourceChipScale")
    Row(
        Modifier.height(44.dp).graphicsLayer { scaleX = scale; scaleY = scale }
            .shadow(
                if (selected) 10.dp else 0.dp, shape, clip = false,
                ambientColor = Color(0x422ED89E), spotColor = Color(0x422ED89E),
            )
            .clip(shape)
            .then(
                if (selected) Modifier.background(Brush.linearGradient(listOf(Color(0xFF65EFBC), Color(0xFF32D99C), Color(0xFF24C38D))))
                    .border(1.dp, Color(0x3DFFFFFF), shape)
                else Modifier
            )
            .semantics { this.selected = selected }
            .clickable(interactionSource = interaction, indication = null, role = Role.Tab, onClick = onClick)
            .padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label, color = if (selected) Color(0xFF042017) else Color(0xFFA9BCB3),
            fontSize = 12.5.sp, fontWeight = if (selected) FontWeight.ExtraBold else FontWeight.SemiBold, maxLines = 1, softWrap = false,
        )
        Spacer(Modifier.width(5.dp))
        Box(
            Modifier.height(19.dp).widthIn(min = 19.dp).clip(RoundedCornerShape(999.dp))
                .background(if (selected) Color(0x29042017) else Color(0x12FFFFFF)).padding(horizontal = 5.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                "$count", color = if (selected) Color(0xFF042017) else Color(0xFF9CB0A7),
                fontSize = 10.5.sp, fontWeight = FontWeight.ExtraBold, maxLines = 1, style = TextStyle(fontFeatureSettings = "tnum"),
            )
        }
    }
}

@Composable
private fun UiSourceFilterBar(selected: NodeSource, counts: Map<NodeSource, Int>, onSelect: (NodeSource) -> Unit) {
    val shape = RoundedCornerShape(22.dp)
    Box(
        Modifier.fillMaxWidth().height(58.dp)
            .shadow(14.dp, shape, clip = false, ambientColor = Color(0x52000000), spotColor = Color(0x52000000))
            .clip(shape)
            .background(Brush.linearGradient(listOf(Color(0xB81E3029), Color(0xCC0F1A16), Color(0xE6080E0C))))
            .border(1.dp, Color(0x1DB0E0D0), shape)
            .padding(6.dp),
    ) {
        Row(
            Modifier.fillMaxSize().horizontalScroll(rememberScrollState()),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            UiSourceChip(L.t("全部", "All"), counts[NodeSource.ALL] ?: 0, selected == NodeSource.ALL) { onSelect(NodeSource.ALL) }
            UiSourceChip(L.t("平台节点", "Platform"), counts[NodeSource.PLATFORM] ?: 0, selected == NodeSource.PLATFORM) { onSelect(NodeSource.PLATFORM) }
            UiSourceChip(L.t("我的订阅", "My Subscriptions"), counts[NodeSource.SUBSCRIPTION] ?: 0, selected == NodeSource.SUBSCRIPTION) { onSelect(NodeSource.SUBSCRIPTION) }
            if ((counts[NodeSource.MANUAL] ?: 0) > 0) {
                UiSourceChip(L.t("手动", "Manual"), counts[NodeSource.MANUAL] ?: 0, selected == NodeSource.MANUAL) { onSelect(NodeSource.MANUAL) }
            }
        }
    }
}

@Composable
private fun UiSourceEmptyState(icon: ImageVector, title: String, body: String, buttonText: String, onClick: () -> Unit, footnote: String? = null) {
    Column(Modifier.fillMaxSize().padding(top = 64.dp, bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.size(76.dp).shadow(14.dp, RoundedCornerShape(24.dp), clip = false, ambientColor = Color(0x403BE3A4), spotColor = Color(0x403BE3A4))
                .clip(RoundedCornerShape(24.dp))
                .background(Brush.linearGradient(listOf(Color(0x333BE3A4), Color(0x143BE3A4))))
                .border(1.dp, Color(0x2E3BE3A4), RoundedCornerShape(24.dp)),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, contentDescription = null, tint = UAccent, modifier = Modifier.size(32.dp)) }
        Spacer(Modifier.height(18.dp))
        Text(title, color = Color(0xFFF2FAF6), fontSize = 19.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(body, color = Color(0xFF8FA39B), fontSize = 12.5.sp, lineHeight = 19.sp, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 280.dp))
        Spacer(Modifier.height(20.dp))
        UiPrimaryButton(buttonText, modifier = Modifier.width(230.dp), height = 46.dp, icon = icon, onClick = onClick)
        if (footnote != null) {
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Lock, contentDescription = null, tint = UDim, modifier = Modifier.size(12.dp))
                Spacer(Modifier.width(5.dp))
                Text(footnote, color = UDim, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun UiNodeMenuAction(title: String, subtitle: String?, tint: Color = UTextStrong, enabled: Boolean = true, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.38f).clip(shape)
            .background(Color(0x0AFFFFFF)).border(1.dp, Color(0x1AB0E0D0), shape)
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = tint, fontSize = 14.5.sp, fontWeight = FontWeight.Bold)
            if (!subtitle.isNullOrBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(subtitle, color = Color(0xFF8FA39B), fontSize = 11.5.sp)
            }
        }
    }
}

@Composable
private fun UiNodeActionMenu(
    node: Node,
    onDismiss: () -> Unit,
    onPing: () -> Unit,
    onThroughput: () -> Unit,
    onUse: () -> Unit,
    onCopy: () -> Unit,
    onEdit: (() -> Unit)?,
    onDelete: (() -> Unit)?,
) {
    UiDialogCard(onDismiss = onDismiss, horizontalPadding = 24.dp) {
        UiDialogHeader(Icons.Outlined.Dns, UAccent, L.t("节点操作", "Node actions"), onClose = onDismiss)
        Spacer(Modifier.height(10.dp))
        Text(node.name, color = Color(0xFFF4FAF7), fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(2.dp))
        Text("${node.proto.label} · ${node.endpoint}", color = Color(0xFF8FA39B), fontSize = 12.sp, style = TextStyle(fontFeatureSettings = "tnum"))
        Spacer(Modifier.height(14.dp))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            UiNodeMenuAction(
                L.t("Ping（延迟）", "Ping (latency)"),
                L.t("只测该节点延迟", "Measure latency only"),
                enabled = true, onClick = onPing,
            )
            UiNodeMenuAction(
                L.t("吞吐量测试（下载/上行 Mbps）", "Throughput test (download/upload Mbps)"),
                L.t("走该节点真实流量测下行/上行", "Measure real download/upload through this node"),
                enabled = true, onClick = onThroughput,
            )
            UiNodeMenuAction(
                L.t("设为当前节点", "Set as current"),
                if (node.id == Store.selectedId) L.t("当前已选", "Currently selected") else L.t("连接中会自动切换并重启隧道", "When connected, VPN restarts automatically"),
                tint = UAccentSoftText, enabled = node.id != Store.selectedId, onClick = onUse,
            )
            UiNodeMenuAction(
                L.t("复制分享链接", "Copy share link"),
                null,
                enabled = true, onClick = onCopy,
            )
            if (onEdit != null) {
                UiNodeMenuAction(L.t("编辑节点", "Edit node"), null, onClick = onEdit)
            }
            if (onDelete != null) {
                UiNodeMenuAction(L.t("删除节点", "Delete node"), null, tint = UDangerTextStrong, onClick = onDelete)
            }
        }
        Spacer(Modifier.height(12.dp))
        UiGhostButton(L.t("取消", "Cancel"), modifier = Modifier.fillMaxWidth(), height = 44.dp, radius = 14.dp, onClick = onDismiss)
    }
}

@Composable
private fun UiNodesScreen(
    revision: Int, refresh: () -> Unit, add: () -> Unit,
    openSubscription: () -> Unit = {}, message: (String) -> Unit,
    reloadFreeNodes: () -> Unit = {},
    onSelectNode: (Node) -> Unit = {},
) {
    val nodes = remember(revision) { Store.nodes.toList() }
    val nodesKey = remember(nodes) { nodes.joinToString("|") { it.id + ":" + it.name + ":" + it.server + ":" + it.port + ":" + it.proto.name } }
    // 离开节点页：取消批次并清空进度/延迟/排序；节点列表刷新（id/名称/地址/协议变化）同样清空恢复原顺序
    DisposableEffect(Unit) { onDispose { NodeSpeedTest.leaveNodesPage() } }
    LaunchedEffect(nodesKey) { NodeSpeedTest.leaveNodesPage() }
    var query by rememberSaveable { mutableStateOf("") }
    var protoFilter by rememberSaveable { mutableStateOf<String?>(null) }
    var sourceKey by rememberSaveable { mutableStateOf(NodeSource.ALL.name) }
    val source = runCatching { NodeSource.valueOf(sourceKey) }.getOrDefault(NodeSource.ALL)
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val platformNodes = remember(nodes) { nodes.filter { nodeSourceOf(it) == NodeSource.PLATFORM } }
    val subscriptionNodes = remember(nodes) { nodes.filter { nodeSourceOf(it) == NodeSource.SUBSCRIPTION } }
    val manualNodes = remember(nodes) { nodes.filter { nodeSourceOf(it) == NodeSource.MANUAL } }
    val sourceCounts = mapOf(
        NodeSource.ALL to nodes.size,
        NodeSource.PLATFORM to platformNodes.size,
        NodeSource.SUBSCRIPTION to subscriptionNodes.size,
        NodeSource.MANUAL to manualNodes.size,
    )
    val sourceNodes = when (source) {
        NodeSource.ALL -> nodes
        NodeSource.PLATFORM -> platformNodes
        NodeSource.SUBSCRIPTION -> subscriptionNodes
        NodeSource.MANUAL -> manualNodes
    }
    val protos = remember(revision) { nodes.map { it.proto.label }.distinct() }
    val activeProto = protoFilter?.takeIf { it in protos }
    val filtered = sourceNodes.filter { node ->
        (activeProto == null || node.proto.label == activeProto) &&
            (query.isBlank() || node.name.contains(query, true) || node.server.contains(query, true) ||
                node.proto.label.contains(query, true) || (node.sourceName?.contains(query, true) == true) ||
                nodeSourceLabel(node).contains(query, true))
    }
    val sortedVisible = if (NodeSpeedTest.sortByLatency.value) {
        val res = NodeSpeedTest.results
        filtered.sortedWith(
            compareBy<Node> { node ->
                val r = res[node.id]
                when {
                    r == null || r.status == SpeedStatus.UNTESTED -> 3
                    r.status == SpeedStatus.OK && r.delayMs != null -> 0
                    r.status == SpeedStatus.OK -> 1
                    else -> 2
                }
            }.thenBy { node -> res[node.id]?.delayMs ?: Int.MAX_VALUE }
        )
    } else filtered
    LaunchedEffect(manualNodes.size) {
        if (source == NodeSource.MANUAL && manualNodes.isEmpty()) sourceKey = NodeSource.ALL.name
    }
    val speedConfigTick = ClientConfig.speedTestConfigTick.value
    val speedRunning = NodeSpeedTest.running.value
    val speedTotal = NodeSpeedTest.total.value
    val speedCompleted = NodeSpeedTest.completed.value
    val speedPhase = NodeSpeedTest.phase.value
    val speedError = NodeSpeedTest.error.value
    val speedSortActive = NodeSpeedTest.sortByLatency.value
    var menuNodeId by remember { mutableStateOf<String?>(null) }
    val menuNode = menuNodeId?.let { id -> nodes.firstOrNull { it.id == id } }
    var editNodeId by remember { mutableStateOf<String?>(null) }
    val editNode = editNodeId?.let { id -> nodes.firstOrNull { it.id == id } }

    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(L.t("节点", "Nodes"), color = UText, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp, modifier = Modifier.weight(1f))
            if (ClientConfig.speedTestEnabled) {
                UiGhostButton(
                    text = if (speedRunning) L.t("取消测速", "Cancel test") else L.t("批量测速", "Batch test"),
                    height = 40.dp, radius = 999.dp, fontSize = 12,
                    enabled = speedRunning || filtered.isNotEmpty(),
                    onClick = {
                        if (speedRunning) NodeSpeedTest.cancel()
                        else NodeSpeedTest.start(context, filtered, SpeedTestMode.LATENCY_ONLY, sortAfter = true)
                    },
                )
                Spacer(Modifier.width(6.dp))
            }
            if (!ClientConfig.uiHideAddNode) UiAddButton(onClick = add)
        }
        if (nodes.isEmpty()) {
            // 全部节点为空：不渲染来源框/搜索/协议，沿用现有全空态
            Column(Modifier.fillMaxSize().padding(bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Box(
                    Modifier.size(76.dp).shadow(14.dp, RoundedCornerShape(24.dp), clip = false, ambientColor = Color(0x403BE3A4), spotColor = Color(0x403BE3A4))
                        .clip(RoundedCornerShape(24.dp))
                        .background(Brush.linearGradient(listOf(Color(0x333BE3A4), Color(0x143BE3A4))))
                        .border(1.dp, Color(0x2E3BE3A4), RoundedCornerShape(24.dp)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.Dns, contentDescription = null, tint = UAccent, modifier = Modifier.size(32.dp)) }
                Spacer(Modifier.height(18.dp))
                Text(L.t("还没有节点", "No nodes yet"), color = Color(0xFFF2FAF6), fontSize = 19.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                Text(
                    L.t("从订阅链接一键导入，或手动添加节点。", "Import from a subscription or add a node manually."),
                    color = Color(0xFF8FA39B), fontSize = 12.5.sp, lineHeight = 19.sp, textAlign = TextAlign.Center, modifier = Modifier.widthIn(max = 260.dp),
                )
                Spacer(Modifier.height(20.dp))
                if (!ClientConfig.uiHideAddNode) {
                    UiPrimaryButton(L.t("手动添加节点", "Add manually"), modifier = Modifier.width(230.dp), height = 46.dp, icon = Icons.Outlined.Add, onClick = add)
                }
                if (!ClientConfig.uiHideSubscriptions) {
                    Spacer(Modifier.height(10.dp))
                    UiGhostButton(L.t("去订阅页导入", "Import from subscription"), modifier = Modifier.width(230.dp), height = 46.dp, onClick = openSubscription)
                }
            }
        } else {
            UiSourceFilterBar(
                selected = source, counts = sourceCounts,
                onSelect = { next ->
                    sourceKey = next.name
                    if (sourceNodes.isNotEmpty()) scope.launch { listState.scrollToItem(0) }
                },
            )
            Spacer(Modifier.height(10.dp))
            if (sourceNodes.isEmpty()) {
                when (source) {
                    NodeSource.SUBSCRIPTION -> UiSourceEmptyState(
                        Icons.Outlined.Link,
                        L.t("还没有导入订阅", "No subscription imported yet"),
                        L.t("在「订阅」页粘贴订阅链接，导入成功后节点会自动出现在这里。", "Paste a subscription link on the Subscription page. Imported nodes will show up here."),
                        L.t("去订阅页", "Go to Subscription"), openSubscription,
                        footnote = L.t("订阅地址仅保存在此设备", "Your subscription URL stays on this device."),
                    )
                    NodeSource.PLATFORM -> UiSourceEmptyState(
                        Icons.Outlined.Dns,
                        L.t("暂时没有可用的平台节点", "No platform nodes available"),
                        L.t("平台免费节点未下发或获取失败，请检查网络后重试。", "Platform nodes haven't been delivered or couldn't be loaded. Check your connection and try again."),
                        L.t("重新加载", "Reload"), reloadFreeNodes,
                    )
                    else -> {
                        // 手动=0 时药丸隐藏；若正在手动分类被删空则 LaunchedEffect 切回全部
                    }
                }
            } else {
                UiSearchField(value = query, onValueChange = { query = it }, placeholder = L.t("搜索节点名称或地址", "Search name or address"))
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    UiFilterChip(L.t("全部", "All"), activeProto == null) { protoFilter = null }
                    protos.forEach { p -> UiFilterChip(p, activeProto == p) { protoFilter = p } }
                }
                Spacer(Modifier.height(12.dp))
                val visibleSelected = filtered.count { it.id == Store.selectedId }
                Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        buildAnnotatedString {
                            withStyle(SpanStyle(color = Color(0xFF7E948A))) { append(L.t("显示 ", "Showing ")) }
                            withStyle(SpanStyle(color = Color(0xFFB7C9C0), fontWeight = FontWeight.SemiBold)) { append("${filtered.size}") }
                            withStyle(SpanStyle(color = Color(0xFF7E948A))) { append(" / ${sourceNodes.size}") }
                            withStyle(SpanStyle(color = Color(0xFF7E948A))) { append(L.t(" 个节点", " nodes")) }
                        },
                        style = TextStyle(fontFeatureSettings = "tnum", fontSize = 11.5.sp),
                    )
                    Spacer(Modifier.weight(1f))
                    Text(L.t("已选 $visibleSelected 个", "$visibleSelected selected"), color = Color(0xFF7E948A), fontSize = 11.5.sp)
                }
                if (speedRunning) {
                    Text(
                        L.t("测速中 $speedCompleted/$speedTotal", "Testing $speedCompleted/$speedTotal"),
                        color = UAccent, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 7.dp, start = 2.dp),
                    )
                } else if (NodeSpeedTest.results.isNotEmpty()) {
                    val counts = NodeSpeedTest.results.values.groupingBy { it.status }.eachCount()
                    val ok = counts[SpeedStatus.OK] ?: 0
                    val timeout = counts[SpeedStatus.TIMEOUT] ?: 0
                    val failed = counts[SpeedStatus.FAILED] ?: 0
                    val unsupported = counts[SpeedStatus.UNSUPPORTED] ?: 0
                    val untested = counts[SpeedStatus.UNTESTED] ?: 0
                    Text(
                        L.t("测速完成：$ok 成功 · $timeout 超时 · $failed 失败 · $unsupported 不支持 · $untested 未测", "Done: $ok OK · $timeout timeout · $failed failed · $unsupported unsupported · $untested untested") +
                            if (speedSortActive) L.t(" · 已按延迟排序", " · sorted by latency") else "",
                        color = UDim, fontSize = 11.5.sp, modifier = Modifier.padding(top = 7.dp, start = 2.dp),
                    )
                }
                if (speedError != null) {
                    Text(L.t("测速失败：$speedError", "Speed test failed: $speedError"), color = Color(0xFFFF8A80), fontSize = 11.5.sp, modifier = Modifier.padding(top = 5.dp, start = 2.dp))
                }
                Spacer(Modifier.height(9.dp))
                if (filtered.isEmpty()) {
                    Column(Modifier.fillMaxSize().padding(bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        Box(
                            Modifier.size(64.dp).clip(CircleShape).background(Color(0x0DFFFFFF)).border(1.dp, ULine, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) { Icon(Icons.Outlined.Search, contentDescription = null, tint = UDim, modifier = Modifier.size(25.dp)) }
                        Spacer(Modifier.height(14.dp))
                        Text(L.t("没有匹配的节点", "No matching nodes"), color = Color(0xFFD6E6DF), fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.height(6.dp))
                        Text(L.t("换个关键词，或清空筛选重试", "Try another keyword, or clear the filters"), color = Color(0xFF8FA39B), fontSize = 12.sp)
                        Spacer(Modifier.height(16.dp))
                        UiGhostButton(L.t("清空筛选", "Clear filters"), height = 40.dp, onClick = { query = ""; protoFilter = null })
                    }
                } else {
                    LazyColumn(
                        Modifier.fillMaxSize(),
                        state = listState,
                        contentPadding = PaddingValues(top = 2.dp, bottom = 22.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(sortedVisible, key = { it.id }) { node ->
                            val selected = Store.selectedId == node.id
                            UiNodeCard(
                                node = node, selected = selected,
                                onSelect = { onSelectNode(node) },
                                onDelete = if (node.free) null else ({ Store.delete(node); refresh() }),
                                onLongPress = { menuNodeId = node.id },
                                speed = NodeSpeedTest.results[node.id],
                                speedTestRunning = speedRunning,
                                onSpeedTest = if (ClientConfig.speedTestEnabled) ({
                                    if (NodeSpeedTest.running.value) message(L.t("测速进行中", "Speed test in progress"))
                                    else NodeSpeedTest.start(context, listOf(node), SpeedTestMode.FULL, sortAfter = false)
                                }) else null,
                            )
                        }
                    }
                }
            }
        }
    }
    if (menuNode != null) {
        UiNodeActionMenu(
            node = menuNode,
            onDismiss = { menuNodeId = null },
            onPing = {
                menuNodeId = null
                if (NodeSpeedTest.running.value) message(L.t("测速进行中", "Speed test in progress"))
                else NodeSpeedTest.start(context, listOf(menuNode), SpeedTestMode.LATENCY_ONLY, sortAfter = false)
            },
            onThroughput = {
                menuNodeId = null
                if (NodeSpeedTest.running.value) message(L.t("测速进行中", "Speed test in progress"))
                else NodeSpeedTest.start(context, listOf(menuNode), SpeedTestMode.THROUGHPUT_ONLY, sortAfter = false)
            },
            onUse = { menuNodeId = null; onSelectNode(menuNode) },
            onCopy = {
                val link = menuNode.shareLink?.takeIf { it.isNotBlank() } ?: NodeShareLinks.build(menuNode)
                runCatching {
                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("shareLink", link))
                }
                menuNodeId = null
                message(if (link.isBlank()) L.t("该节点没有可复制的分享链接", "No share link available") else L.t("已复制分享链接", "Share link copied"))
            },
            onEdit = if (nodeSourceOf(menuNode) != NodeSource.PLATFORM) ({ menuNodeId = null; editNodeId = menuNode.id }) else null,
            onDelete = if (nodeSourceOf(menuNode) != NodeSource.PLATFORM) ({ menuNodeId = null; Store.delete(menuNode); refresh() }) else null,
        )
    }
    if (editNode != null) {
        UiEditNodeDialog(
            node = editNode,
            onDismiss = { editNodeId = null },
            onSave = { updated ->
                val idx = Store.nodes.indexOfFirst { it.id == updated.id }
                if (idx >= 0) { Store.nodes[idx] = updated; Store.save() }
                editNodeId = null
                MyVpnService.refreshNodeNameIfRunning()
                refresh()
            },
        )
    }
}
/** 节点页「+ 添加」：Accent Soft 胶囊（高 40 / r999 / accent 字与图标、玻璃渐变底、外光）——替换旧的紫色实心胶囊。 */
@Composable
private fun UiAddButton(onClick: () -> Unit) {
    val shape = RoundedCornerShape(999.dp)
    val interaction = remember { MutableInteractionSource() }
    Row(
        Modifier.height(40.dp)
            .shadow(8.dp, shape, clip = false, ambientColor = Color(0x333BE3A4), spotColor = Color(0x333BE3A4))
            .clip(shape)
            .background(Brush.verticalGradient(listOf(Color(0x293BE3A4), Color(0x133BE3A4))))
            .border(1.dp, Color(0x4D3BE3A4), shape)
            .pressScale(interaction, 0.97f)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick)
            .padding(start = 11.dp, end = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Add, contentDescription = null, tint = UAccent, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(5.dp))
        Text(L.t("添加", "Add"), color = UAccentSoftText, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun UiNodeCard(
    node: Node, selected: Boolean, onSelect: () -> Unit, onDelete: (() -> Unit)?, onLongPress: () -> Unit = {},
    speed: SpeedTestResult? = null, speedTestRunning: Boolean = false, onSpeedTest: (() -> Unit)? = null,
) {
    val shape = RoundedCornerShape(20.dp)
    val interaction = remember { MutableInteractionSource() }
    val tileShape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth()
            .shadow(
                18.dp, shape, clip = false,
                ambientColor = if (selected) Color(0x2E3BE3A4) else Color(0x2E000000),
                spotColor = if (selected) Color(0x2E3BE3A4) else Color(0x57000000),
            )
            .clip(shape)
            .background(if (selected) USelCardBrush else UGlassBrush)
            .border(
                1.dp,
                Brush.linearGradient(
                    listOf(
                        if (selected) Color(0x6B3BE3A4) else Color(0x24B0E0D0),
                        if (selected) Color(0x473BE3A4) else Color(0x14B0E0D0),
                        if (selected) Color(0x333BE3A4) else Color(0x0DB0E0D0),
                    )
                ),
                shape,
            )
            .pressScale(interaction, 0.985f)
            .combinedClickable(
                interactionSource = interaction, indication = null, role = Role.RadioButton,
                onClickLabel = L.t("选择该节点", "Select this node"), onLongClickLabel = L.t("节点操作菜单", "Node actions"),
                onClick = onSelect, onLongClick = onLongPress,
            )
            .padding(start = 14.dp, end = if (onDelete != null) 2.dp else 12.dp, top = 14.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(44.dp).clip(tileShape)
                .background(if (selected) Brush.linearGradient(listOf(Color(0x3D3BE3A4), Color(0x173BE3A4))) else SolidColor(Color(0x1A3BE3A4)))
                .border(1.dp, if (selected) Color(0x553BE3A4) else Color(0x2B3BE3A4), tileShape),
            contentAlignment = Alignment.Center,
        ) { Text(node.proto.label.take(2), color = if (selected) Color(0xFF7EF2C4) else UAccent, fontSize = 11.5.sp, fontWeight = FontWeight.ExtraBold) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(node.name, color = UTextStrong, fontSize = 15.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(2.dp))
            Text(
                node.endpoint, color = Color(0xFF8FA39B), fontSize = 12.sp, fontWeight = FontWeight.Medium,
                maxLines = 1, overflow = TextOverflow.Ellipsis, style = TextStyle(fontFeatureSettings = "tnum"),
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                UiTag(node.proto.label, accent = true)
                UiSourceTag(node)
                if (onSpeedTest != null) {
                    val testInteraction = remember { MutableInteractionSource() }
                    Row(
                        Modifier.clip(RoundedCornerShape(999.dp)).background(Color(0x143BE3A4)).border(1.dp, Color(0x333BE3A4), RoundedCornerShape(999.dp))
                            .clickable(interactionSource = testInteraction, indication = null, role = Role.Button, onClick = onSpeedTest)
                            .padding(horizontal = 8.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) { Text(L.t("单测", "Test"), color = UAccentSoftText, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold) }
                }
            }
            if (speed != null) {
                Spacer(Modifier.height(6.dp))
                val latencyText = when (speed.status) {
                    SpeedStatus.TESTING -> L.t("测速中…", "Testing…")
                    SpeedStatus.OK -> if (speed.delayMs != null) L.t("延迟 ${speed.delayMs} ms", "Latency ${speed.delayMs} ms") else L.t("吞吐量测试", "Throughput test")
                    SpeedStatus.TIMEOUT -> L.t("超时", "Timeout")
                    SpeedStatus.FAILED -> L.t("连接失败", "Connection failed") + (speed.detail?.takeIf { it.startsWith("HTTP ") }?.let { " · $it" } ?: "")
                    SpeedStatus.UNSUPPORTED -> L.t("不支持", "Unsupported")
                    SpeedStatus.UNTESTED -> L.t("未测", "Not tested")
                }
                val latencyColor = when (speed.status) {
                    SpeedStatus.OK -> UAccent
                    SpeedStatus.TIMEOUT -> Color(0xFFFFB86B)
                    SpeedStatus.FAILED -> Color(0xFFFF8A80)
                    else -> UDim
                }
                Text(latencyText, color = latencyColor, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                if (speed.status != SpeedStatus.TESTING) {
                    Spacer(Modifier.height(2.dp))
                    val down = speed.downMbps?.let { String.format(java.util.Locale.US, "%.1f", it) } ?: "—"
                    val up = speed.upMbps?.let { String.format(java.util.Locale.US, "%.1f", it) } ?: "—"
                    val downLabel = if (speed.downDetail != null) "$down（${speed.downDetail}）" else down
                    val upLabel = if (speed.upDetail != null) "$up（${speed.upDetail}）" else up
                    Text(
                        L.t("下行 $downLabel Mbps · 上行 $upLabel Mbps", "↓ $downLabel Mbps · ↑ $upLabel Mbps"),
                        color = Color(0xFFB7C9C0), fontSize = 11.sp, fontWeight = FontWeight.Medium,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
            }
        }
        if (selected) {
            // 选中：24dp 实心渐变圆 ✓（ink 勾）+ 下方「已选」；不再作为标签行第三枚徽章
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(horizontal = 4.dp)) {
                Box(
                    Modifier.size(24.dp).shadow(8.dp, CircleShape, clip = false, ambientColor = Color(0x663BE3A4), spotColor = Color(0x663BE3A4))
                        .clip(CircleShape).background(Brush.linearGradient(listOf(UAccent2, UAccent))),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Rounded.Check, contentDescription = L.t("已选", "Selected"), tint = UInk, modifier = Modifier.size(14.dp)) }
                Spacer(Modifier.height(3.dp))
                Text(L.t("已选", "Selected"), color = UAccent, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
            }
        }
        if (onDelete != null) {
            val deleteInteraction = remember { MutableInteractionSource() }
            Box(
                Modifier.size(44.dp).clip(CircleShape)
                    .clickable(interactionSource = deleteInteraction, indication = null, role = Role.Button, onClick = onDelete),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.DeleteOutline, contentDescription = L.t("删除节点", "Delete node"), tint = UNavIdle, modifier = Modifier.size(19.dp)) }
        }
    }
}

// ───────────── 订阅 ─────────────

@Composable
private fun UiSubscriptionScreen(revision: Int, refresh: () -> Unit, message: (String) -> Unit) {
    var url by remember(revision) { mutableStateOf(Store.subscriptionURL) }
    var busy by remember { mutableStateOf(false) }
    var urlFocused by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let { value ->
            if (value.startsWith("http://") || value.startsWith("https://")) {
                url = value; Store.subscriptionURL = value; Store.save(); refresh()
                message(L.t("已识别订阅链接", "Subscription link detected"))
            } else message(L.t("二维码不是订阅链接", "QR code is not a subscription link"))
        }
    }
    fun load() {
        if (url.isBlank()) { message(L.t("请先填写订阅地址", "Enter a subscription URL first")); return }
        if (busy) return
        busy = true
        scope.launch {
                val result = withContext(Dispatchers.IO) { runCatching { Net.fetchSubscriptionReport(url.trim()) } }
                result.onSuccess { report ->
                    val list = report.nodes
                    Store.subscriptionURL = url.trim(); Store.replaceSubscription(list); MyVpnService.refreshNodeNameIfRunning(); refresh()
                    message(L.t("成功导入 ${report.imported} 个，跳过 ${report.skipped} 条不支持的协议/策略组", "Imported ${report.imported}; skipped ${report.skipped} unsupported protocols/groups"))
                }.onFailure { message(L.t("订阅更新失败：", "Subscription update failed: ") + (it.message ?: L.t("未知错误", "unknown error"))) }
            busy = false
        }
    }
    val count = Store.nodes.count { it.sourceName == "订阅" }
    val configured = Store.subscriptionURL.isNotBlank()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(L.t("订阅", "Subscription"), color = UText, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp, modifier = Modifier.weight(1f))
            if (!ClientConfig.uiHideScanQr) {
                val scanInteraction = remember { MutableInteractionSource() }
                Box(
                    Modifier.size(40.dp).clip(CircleShape)
                        .background(Brush.verticalGradient(listOf(Color(0x14FFFFFF), Color(0x0AFFFFFF))))
                        .border(1.dp, Color(0x1CB0E0D0), CircleShape)
                        .pressScale(scanInteraction, 0.96f)
                        .clickable(interactionSource = scanInteraction, indication = null, role = Role.Button) {
                            val options = ScanOptions().setPrompt(L.t("扫描订阅二维码", "Scan subscription QR")).setBeepEnabled(false)
                            scanner.launch(options)
                        },
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.QrCodeScanner, contentDescription = L.t("扫描订阅二维码", "Scan subscription QR"), tint = UAccent, modifier = Modifier.size(19.dp)) }
            }
        }
        UiGlassCard(padding = PaddingValues(16.dp)) {
            UiCardTitle(Icons.Outlined.Link, L.t("订阅地址", "Subscription URL"))
            Spacer(Modifier.height(12.dp))
            val fieldShape = RoundedCornerShape(16.dp)
            BasicTextField(
                value = url, onValueChange = { url = it }, enabled = !busy,
                modifier = Modifier.fillMaxWidth().height(80.dp)
                    .onFocusChanged { urlFocused = it.isFocused }
                    .clip(fieldShape).background(Color(0x8C040A08))
                    .border(1.dp, if (urlFocused) Color(0x753BE3A4) else Color(0x1AB0E0D0), fieldShape),
                textStyle = TextStyle(color = UText, fontSize = 13.sp, lineHeight = 19.5.sp),
                cursorBrush = SolidColor(UAccent),
                maxLines = 3,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                decorationBox = { inner ->
                    Box(Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 12.dp)) {
                        if (url.isEmpty()) Text("https://…", color = Color(0xFF6F857B), fontSize = 13.sp)
                        inner()
                    }
                },
            )
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Lock, contentDescription = null, tint = Color(0xFF6B9385), modifier = Modifier.size(11.dp))
                Spacer(Modifier.width(5.dp))
                Text(L.t("仅保存在本机", "Stored on this device only"), color = Color(0xFF61786D), fontSize = 10.5.sp)
            }
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                UiSecondaryButton(
                    L.t("保存", "Save"), modifier = Modifier.weight(1f), height = 46.dp, icon = Icons.Outlined.Bookmark, enabled = !busy,
                    onClick = {
                        Store.subscriptionURL = url.trim(); Store.save(); refresh()
                        message(L.t("订阅地址已保存", "Subscription saved"))
                    },
                )
                UiPrimaryButton(
                    if (busy) L.t("刷新中…", "Refreshing…") else L.t("刷新订阅", "Refresh"), modifier = Modifier.weight(1f), height = 46.dp,
                    loading = busy, enabled = !busy, icon = if (busy) null else Icons.Outlined.Refresh, onClick = { load() },
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        UiGlassCard(padding = PaddingValues(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                UiCardTitle(Icons.Outlined.Sync, L.t("订阅状态", "Subscription Status"))
                Spacer(Modifier.weight(1f))
                val pillShape = RoundedCornerShape(999.dp)
                val pillText = when { count > 0 -> L.t("已导入", "Imported"); configured -> L.t("未配置", "Not synced"); else -> L.t("未配置", "Not configured") }
                val pillTint = if (count > 0) UAccent else Color(0xFF9CB0A7)
                Box(
                    Modifier.height(24.dp).clip(pillShape).background(pillTint.copy(alpha = if (count > 0) 0.12f else 0.06f))
                        .border(1.dp, pillTint.copy(alpha = if (count > 0) 0.28f else 0.12f), pillShape).padding(horizontal = 9.dp),
                    contentAlignment = Alignment.Center,
                ) { Text(pillText, color = if (count > 0) Color(0xFF7EF2C4) else pillTint, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1) }
            }
            Spacer(Modifier.height(13.dp))
            val summary = buildAnnotatedString {
                if (L.en) {
                    withStyle(SpanStyle(color = UAccent, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)) { append("$count") }
                    withStyle(SpanStyle(color = Color(0xFF9CB0A7), fontSize = 13.sp, fontWeight = FontWeight.Medium)) { append(L.t("", " imported nodes")) }
                } else {
                    withStyle(SpanStyle(color = Color(0xFF9CB0A7), fontSize = 13.sp, fontWeight = FontWeight.Medium)) { append("已导入 ") }
                    withStyle(SpanStyle(color = UAccent, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)) { append("$count") }
                    withStyle(SpanStyle(color = Color(0xFF9CB0A7), fontSize = 13.sp, fontWeight = FontWeight.Medium)) { append(" 个节点") }
                }
            }
            Text(summary, style = TextStyle(fontFeatureSettings = "tnum"))
            Spacer(Modifier.height(14.dp))
            Box(Modifier.fillMaxWidth().height(1.dp).background(Brush.horizontalGradient(listOf(Color(0x00B0E0D0), Color(0x26B0E0D0), Color(0x00B0E0D0)))))
            Spacer(Modifier.height(12.dp))
            Text(L.t("支持的格式", "SUPPORTED FORMATS"), color = UDim, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.6.sp)
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("VLESS", "VMess", "Trojan", "Shadowsocks", "Hysteria2", "AnyTLS", "sing-box JSON", "Clash YAML").forEach { fmt ->
                    Box(
                        Modifier.height(24.dp).clip(RoundedCornerShape(999.dp)).background(Color(0x0AFFFFFF)).border(1.dp, Color(0x17B0E0D0), RoundedCornerShape(999.dp)).padding(horizontal = 9.dp),
                        contentAlignment = Alignment.Center,
                    ) { Text(fmt, color = UChipText, fontSize = 10.5.sp, fontWeight = FontWeight.Medium, maxLines = 1) }
                }
            }
        }
        Spacer(Modifier.height(18.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Lock, contentDescription = null, tint = Color(0xFF6AA991), modifier = Modifier.size(11.dp))
            Spacer(Modifier.width(5.dp))
            Text(L.t("订阅地址仅保存在此设备", "Your subscription URL stays on this device"), color = Color(0xFF61786D), fontSize = 10.5.sp)
        }
        Spacer(Modifier.height(24.dp))
    }
}

// ───────────── 设置 ─────────────

@Composable
private fun UiSettingsScreen(
    revision: Int, refresh: () -> Unit, running: Boolean, updateRequest: Int = 0,
    onOpenFeedback: () -> Unit = {}, message: (String) -> Unit,
    starting: Boolean = false, onTunnelSettingsChanged: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    val scrollState = rememberScrollState()
    var dohDraft by remember(revision) { mutableStateOf(Store.settings.dohUrl) }
    var localDnsDraft by remember(revision) { mutableStateOf(Store.settings.localDns) }
    var dohFocused by remember { mutableStateOf(false) }
    var dohHadFocus by remember { mutableStateOf(false) }
    var dohSaveSeq by remember { mutableIntStateOf(0) }
    var localDnsFocused by remember { mutableStateOf(false) }
    var localDnsHadFocus by remember { mutableStateOf(false) }
    var localDnsSaveSeq by remember { mutableIntStateOf(0) }
    var showClear by remember { mutableStateOf(false) }
    var updateText by remember { mutableStateOf<String?>(null) }
    var updateNotes by remember { mutableStateOf<String?>(null) }
    var updateError by remember { mutableStateOf(false) }
    var checking by remember { mutableStateOf(false) }
    var availableUpdate by remember { mutableStateOf<Net.AndroidUpdate?>(null) }
    // 全局下载状态 StateFlow：离开设置页/重组后仍保留；更新进度 250ms 级刷新，通知栏 800ms 节拍独立
    val updateDownload by UpdateInstaller.state.collectAsStateWithLifecycle()
    fun commitTunnelSetting(reason: String, mutate: (Settings) -> Unit) {
        val before = TunnelSettingsPolicy.key(Store.settings)
        mutate(Store.settings)
        if (TunnelSettingsPolicy.key(Store.settings) == before) return
        Store.save(); refresh(); onTunnelSettingsChanged(reason)
    }
    fun commitDohDraft() {
        val normalized = TunnelSettingsPolicy.normalizeDohUrl(dohDraft)
        if (normalized == null) {
            dohDraft = Store.settings.dohUrl
            message(L.t("DoH 地址无效，未保存", "Invalid DoH URL · Not saved"))
            return
        }
        if (normalized == Store.settings.dohUrl) { dohDraft = normalized; return }
        val before = TunnelSettingsPolicy.key(Store.settings)
        Store.settings.dohUrl = normalized
        if (TunnelSettingsPolicy.key(Store.settings) == before) { dohDraft = normalized; return }
        dohDraft = normalized
        Store.save(); refresh(); onTunnelSettingsChanged("dohUrl")
    }
    fun commitLocalDnsDraft() {
        val normalized = TunnelSettingsPolicy.normalizeLocalDns(localDnsDraft)
        if (normalized == null) {
            localDnsDraft = Store.settings.localDns
            message(L.t("本地 DNS 地址无效，未保存", "Invalid local DNS address · Not saved"))
            return
        }
        if (normalized == Store.settings.localDns) { localDnsDraft = normalized; return }
        val before = TunnelSettingsPolicy.key(Store.settings)
        Store.settings.localDns = normalized
        if (TunnelSettingsPolicy.key(Store.settings) == before) { localDnsDraft = normalized; return }
        localDnsDraft = normalized
        Store.save(); refresh(); onTunnelSettingsChanged("localDns")
    }
    LaunchedEffect(dohSaveSeq) {
        if (dohSaveSeq > 0) {
            delay(TunnelSettingsPolicy.TEXT_DEBOUNCE_MS)
            if (!dohFocused) commitDohDraft()
        }
    }
    LaunchedEffect(localDnsSaveSeq) {
        if (localDnsSaveSeq > 0) {
            delay(TunnelSettingsPolicy.TEXT_DEBOUNCE_MS)
            if (!localDnsFocused) commitLocalDnsDraft()
        }
    }
    fun checkUpdate() {
        if (checking) return
        checking = true; updateError = false; availableUpdate = null
        updateText = L.t("检查中…", "Checking…"); updateNotes = null
        scope.launch {
            // 后台 /api/app/latest/android 优先（失败时 Net.fetchAndroidUpdate 内部自动回退 GitHub Release）
            val result = withContext(Dispatchers.IO) { runCatching { Net.fetchAndroidUpdate() } }
            result.onSuccess { r ->
                val current = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0" }.getOrDefault("0")
                val newer = Net.compareVersion(r.version, current) > 0
                availableUpdate = if (newer) r else null
                updateText = if (newer) L.t("发现新版本 v${r.version}", "New version v${r.version}") else L.t("当前已是最新版本 v$current", "Up to date v$current")
                updateNotes = null
            }.onFailure {
                updateError = true
                availableUpdate = null
                updateText = L.t("检查更新失败", "Update check failed") + (it.message?.let { m -> "：$m" } ?: "")
                updateNotes = null
            }
            checking = false
        }
    }
    LaunchedEffect(updateRequest) {
        if (updateRequest > 0) {
            checkUpdate()
            delay(150)
            scrollState.animateScrollTo(650)
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(scrollState).padding(horizontal = 20.dp)) {
        Text(L.t("设置", "Settings"), color = UText, fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.5).sp, modifier = Modifier.padding(top = 10.dp, bottom = 14.dp))
        // 1. 问题反馈入口（整卡可点，右侧 28dp accent 玻璃圆 chevron）
        UiGlassCard(padding = PaddingValues(start = 14.dp, end = 12.dp, top = 13.dp, bottom = 13.dp), onClick = onOpenFeedback, onClickLabel = L.t("打开问题反馈", "Open feedback")) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(40.dp).clip(RoundedCornerShape(13.dp))
                        .background(Brush.linearGradient(listOf(Color(0x333BE3A4), Color(0x143BE3A4))))
                        .border(1.dp, Color(0x333BE3A4), RoundedCornerShape(13.dp)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.ChatBubbleOutline, contentDescription = null, tint = UAccent, modifier = Modifier.size(20.dp)) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(L.t("问题反馈", "Feedback"), color = Color(0xFFF0F8F4), fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(2.dp))
                    Text(L.t("遇到问题？发送反馈与诊断信息", "Report an issue with diagnostics"), color = Color(0xFF8FA39B), fontSize = 11.5.sp)
                }
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.size(28.dp).clip(CircleShape).background(Color(0x163BE3A4)).border(1.dp, Color(0x213BE3A4), CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = UAccent, modifier = Modifier.size(16.dp)) }
            }
        }
        Spacer(Modifier.height(12.dp))
        // 2. 分流模式：accent SegmentedControl（替代紫色填充 FilterChip）
        UiGlassCard(padding = PaddingValues(start = 15.dp, end = 15.dp, top = 14.dp, bottom = 15.dp)) {
            UiSectionLabel(Icons.Outlined.Route, L.t("分流模式", "Routing Mode"))
            Spacer(Modifier.height(10.dp))
            UiSegmented(
                options = RoutingMode.entries.map { mode ->
                    mode.name to L.t(mode.label, when (mode) { RoutingMode.RULE -> "Rule"; RoutingMode.GLOBAL -> "Global"; RoutingMode.DIRECT -> "Direct" })
                },
                selectedKey = Store.settings.mode.name,
                onSelect = { key ->
                    val mode = RoutingMode.entries.firstOrNull { it.name == key } ?: return@UiSegmented
                    if (Store.settings.mode == mode) return@UiSegmented
                    commitTunnelSetting("mode") { it.mode = mode }
                },
            )
        }
        Spacer(Modifier.height(12.dp))
        // 2b. 域名解析与网络：DoH / 本地 DNS 文本失焦后 0.8s 防抖提交；IPv6 / 私有网段开关立即生效
        UiGlassCard(padding = PaddingValues(start = 15.dp, end = 15.dp, top = 14.dp, bottom = 15.dp)) {
            UiSectionLabel(Icons.Outlined.Dns, L.t("域名解析与网络", "DNS & Network"))
            Spacer(Modifier.height(10.dp))
            val fieldShape = RoundedCornerShape(14.dp)
            Text(L.t("DoH 地址", "DoH URL"), color = UMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(6.dp))
            BasicTextField(
                value = dohDraft, onValueChange = { dohDraft = it }, singleLine = true,
                modifier = Modifier.fillMaxWidth().height(46.dp)
                    .onFocusChanged { state ->
                        if (state.isFocused) { dohHadFocus = true; dohFocused = true }
                        else {
                            dohFocused = false
                            if (dohHadFocus) { dohHadFocus = false; dohSaveSeq += 1 }
                        }
                    }
                    .clip(fieldShape).background(Color(0x8C040A08))
                    .border(1.dp, if (dohFocused) Color(0x753BE3A4) else Color(0x1AB0E0D0), fieldShape),
                textStyle = TextStyle(color = UText, fontSize = 13.sp),
                cursorBrush = SolidColor(UAccent),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus() }),
                decorationBox = { inner ->
                    Box(Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 12.dp), contentAlignment = Alignment.CenterStart) {
                        if (dohDraft.isEmpty()) Text(TunnelSettingsPolicy.DEFAULT_DOH_URL, color = Color(0xFF6F857B), fontSize = 13.sp)
                        inner()
                    }
                },
            )
            Spacer(Modifier.height(10.dp))
            Text(L.t("国内 DNS", "Local DNS"), color = UMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(6.dp))
            BasicTextField(
                value = localDnsDraft, onValueChange = { localDnsDraft = it }, singleLine = true,
                modifier = Modifier.fillMaxWidth().height(46.dp)
                    .onFocusChanged { state ->
                        if (state.isFocused) { localDnsHadFocus = true; localDnsFocused = true }
                        else {
                            localDnsFocused = false
                            if (localDnsHadFocus) { localDnsHadFocus = false; localDnsSaveSeq += 1 }
                        }
                    }
                    .clip(fieldShape).background(Color(0x8C040A08))
                    .border(1.dp, if (localDnsFocused) Color(0x753BE3A4) else Color(0x1AB0E0D0), fieldShape),
                textStyle = TextStyle(color = UText, fontSize = 13.sp),
                cursorBrush = SolidColor(UAccent),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus() }),
                decorationBox = { inner ->
                    Box(Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 12.dp), contentAlignment = Alignment.CenterStart) {
                        if (localDnsDraft.isEmpty()) Text(TunnelSettingsPolicy.DEFAULT_LOCAL_DNS, color = Color(0xFF6F857B), fontSize = 13.sp)
                        inner()
                    }
                },
            )
            Spacer(Modifier.height(8.dp))
            UiSettingSwitch(
                title = L.t("启用 IPv6", "Enable IPv6"),
                detail = L.t("同时配置 IPv6 隧道地址与 DNS 策略", "Add IPv6 tunnel address and DNS strategy"),
                checked = Store.settings.enableIpv6,
                onCheckedChange = { checked ->
                    if (checked != Store.settings.enableIpv6) commitTunnelSetting("ipv6") { it.enableIpv6 = checked }
                },
            )
            UiSettingSwitch(
                title = L.t("绕过局域网/私有网段直连", "Bypass LAN & private networks"),
                detail = L.t("避免本地设备与私有地址进入代理", "Keep local devices and private addresses direct"),
                checked = Store.settings.bypassPrivate,
                onCheckedChange = { checked ->
                    if (checked != Store.settings.bypassPrivate) commitTunnelSetting("bypassPrivate") { it.bypassPrivate = checked }
                },
            )
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.Top) {
                Icon(Icons.Outlined.Info, contentDescription = null, tint = Color(0xFF6B9385), modifier = Modifier.padding(top = 1.dp).size(11.dp))
                Spacer(Modifier.width(5.dp))
                Text(
                    L.t("DoH / 国内 DNS 输入完成后轻点键盘完成或移开焦点，约 0.8 秒后保存；连接中修改有效设置会自动静默重启 VPN 生效。",
                        "Tap Done or leave the DNS field to save after 0.8s. Valid changes restart the VPN silently while connected."),
                    color = Color(0xFF61786D), fontSize = 10.5.sp, lineHeight = 15.sp,
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        // 3. 语言
        UiGlassCard(padding = PaddingValues(start = 15.dp, end = 15.dp, top = 14.dp, bottom = 15.dp)) {
            UiSectionLabel(Icons.Outlined.Language, L.t("语言", "Language"))
            Spacer(Modifier.height(10.dp))
            UiSegmented(
                options = listOf("system" to L.t("跟随系统", "System"), "zh" to "简体中文", "en" to "English"),
                selectedKey = Store.settings.language,
                onSelect = { value ->
                    Store.settings.language = value; Store.save()
                    L.en = value == "en" || (value == "system" && Locale.getDefault().language == "en")
                    refresh()
                },
            )
        }
        Spacer(Modifier.height(12.dp))
        // 4. 更新与补丁：检查更新 = Accent Soft（带 loading），GitHub Releases = Ghost
        if (!ClientConfig.uiHideUpdateButton) {
            UiGlassCard(padding = PaddingValues(start = 15.dp, end = 15.dp, top = 14.dp, bottom = 15.dp)) {
                UiSectionLabel(Icons.Outlined.Sync, L.t("更新与补丁", "Updates & Patches"))
                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    UiSecondaryButton(
                        if (checking) L.t("检查中…", "Checking…") else L.t("检查更新", "Check"), modifier = Modifier.weight(1f), height = 44.dp, fontSize = 13,
                        enabled = !checking, loading = checking, icon = if (checking) null else Icons.Outlined.Refresh, onClick = { checkUpdate() },
                    )
                    UiGhostButton(
                        "GitHub Releases", modifier = Modifier.weight(1.12f), height = 44.dp, fontSize = 13, icon = Icons.Outlined.OpenInNew,
                        onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/sunshuaibo/myvpn/releases"))) },
                    )
                }
                updateText?.let {
                    Spacer(Modifier.height(10.dp))
                    val color = when {
                        updateError -> UDangerText
                        it.startsWith(L.t("发现新版本", "New version")) -> Color(0xFF7EF2C4)
                        else -> UMuted
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (updateError) {
                            Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = UDanger, modifier = Modifier.size(13.dp))
                            Spacer(Modifier.width(5.dp))
                        }
                        Text(it, color = color, fontSize = 12.sp, lineHeight = 18.sp, fontWeight = if (updateError || color == Color(0xFF7EF2C4)) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
                updateNotes?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.height(4.dp))
                    Text(it, color = UDim, fontSize = 12.sp, lineHeight = 18.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
                availableUpdate?.let { upd ->
                    if (updateDownload.phase == UpdatePhase.IDLE) {
                        Spacer(Modifier.height(10.dp))
                        UiPrimaryButton(
                            text = L.t("立即更新", "Update now"), modifier = Modifier.fillMaxWidth(), height = 44.dp, radius = 13.dp,
                            icon = Icons.Outlined.SystemUpdateAlt,
                            onClick = { UpdateInstaller.start(context, upd.url, upd.version) },
                        )
                    }
                }
                if (updateDownload.phase != UpdatePhase.IDLE) {
                    Spacer(Modifier.height(10.dp))
                    UiUpdateProgressCard(
                        state = updateDownload,
                        onRetry = { UpdateInstaller.retry(context) },
                        onDismiss = { UpdateInstaller.reset() },
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        // 5. 清除本地数据：独立危险玻璃行卡
        val clearInteraction = remember { MutableInteractionSource() }
        val clearShape = RoundedCornerShape(22.dp)
        Row(
            Modifier.fillMaxWidth().clip(clearShape)
                .background(Brush.linearGradient(listOf(Color(0x942E1D1C), Color(0xD10F1412), Color(0xE6080E0C))))
                .border(1.dp, Color(0x2BFF8B8B), clearShape)
                .pressScale(clearInteraction, 0.985f)
                .clickable(interactionSource = clearInteraction, indication = null, role = Role.Button) { showClear = true }
                .padding(start = 13.dp, end = 12.dp, top = 13.dp, bottom = 13.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(38.dp).clip(RoundedCornerShape(12.dp))
                    .background(Brush.linearGradient(listOf(Color(0x2EFF8B8B), Color(0x14FF8B8B))))
                    .border(1.dp, Color(0x38FF8B8B), RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.DeleteOutline, contentDescription = null, tint = UDangerBright, modifier = Modifier.size(18.dp)) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(L.t("清除本地数据", "Clear Local Data"), color = UDangerText, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(2.dp))
                Text(L.t("删除订阅、节点、设置与 VPN 配置", "Delete subscriptions, nodes, settings and VPN configuration"), color = Color(0xFF8A9F95), fontSize = 11.5.sp)
            }
            Spacer(Modifier.width(6.dp))
            Box(
                Modifier.size(28.dp).clip(CircleShape).background(Color(0x14FF8B8B)).border(1.dp, Color(0x2BFF8B8B), CircleShape),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = UDangerBright, modifier = Modifier.size(16.dp)) }
        }
        Spacer(Modifier.height(12.dp))
        // 6. 关于 MyVPN
        UiGlassCard(padding = PaddingValues(start = 15.dp, end = 15.dp, top = 14.dp, bottom = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(40.dp).clip(RoundedCornerShape(13.dp))
                        .background(Brush.linearGradient(listOf(Color(0x333BE3A4), Color(0x143BE3A4))))
                        .border(1.dp, Color(0x333BE3A4), RoundedCornerShape(13.dp)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.Shield, contentDescription = null, tint = UAccent, modifier = Modifier.size(20.dp)) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("MyVPN", color = UTextStrong, fontSize = 15.5.sp, fontWeight = FontWeight.ExtraBold)
                    Spacer(Modifier.height(2.dp))
                    val appVersion = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).let { "${it.versionName} (${it.longVersionCode})" } }.getOrDefault("")
                    Text(L.t("版本 $appVersion", "Version $appVersion"), color = Color(0xFF8FA39B), fontSize = 11.5.sp)
                }
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.clip(RoundedCornerShape(999.dp)).background(Color(0x143BE3A4)).border(1.dp, Color(0x263BE3A4), RoundedCornerShape(999.dp)).padding(horizontal = 9.dp, vertical = 4.dp)
                ) { Text(L.t("私有连接", "Private"), color = Color(0xFF7EF2C4), fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1) }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
    if (showClear) {
        UiConfirmClearDialog(
            onCancel = { showClear = false },
            onConfirm = {
                if (running) MyVpnService.stop(context)
                Store.clear(); FeedbackLocalCache.clear(context); refresh(); showClear = false
                message(L.t("本地数据已清除", "Local data cleared"))
            },
        )
    }
}

@Composable
private fun UiSettingSwitch(
    title: String,
    detail: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange).padding(vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = UTextSoft, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(2.dp))
            Text(detail, color = UDim, fontSize = 11.sp, lineHeight = 15.sp)
        }
        Spacer(Modifier.width(10.dp))
        Box(
            Modifier.width(44.dp).height(26.dp).clip(RoundedCornerShape(999.dp))
                .background(if (checked) Color(0x553BE3A4) else Color(0x1FFFFFFF))
                .border(1.dp, if (checked) Color(0x883BE3A4) else Color(0x22B0E0D0), RoundedCornerShape(999.dp))
                .padding(3.dp),
            contentAlignment = if (checked) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
            Box(Modifier.size(20.dp).clip(CircleShape).background(if (checked) UAccent else Color(0xFF8FA39B)))
        }
    }
}

// ───────────── 自定义深色玻璃弹窗（r26 / dialogBg / rgba(2,6,5,.74) 遮罩） ─────────────

@Composable
private fun UiDialogCard(
    dismissible: Boolean = true, onDismiss: () -> Unit,
    danger: Boolean = false, horizontalPadding: Dp = 20.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(
        onDismissRequest = { if (dismissible) onDismiss() },
        properties = DialogProperties(dismissOnBackPress = dismissible, dismissOnClickOutside = false, usePlatformDefaultWidth = false),
    ) {
        val scrimInteraction = remember { MutableInteractionSource() }
        val panelInteraction = remember { MutableInteractionSource() }
        Box(
            // imePadding：键盘弹起时对话框区域收缩到键盘之上，面板内部 verticalScroll 可滚到最后一个字段与按钮（P2-8）
            Modifier.fillMaxSize().background(Color(0xBD020605)).imePadding()
                .clickable(interactionSource = scrimInteraction, indication = null) { if (dismissible) onDismiss() },
            contentAlignment = Alignment.Center,
        ) {
            val shape = RoundedCornerShape(26.dp)
            Column(
                Modifier.fillMaxWidth().padding(horizontal = horizontalPadding)
                    .shadow(30.dp, shape, clip = false, ambientColor = Color(0x8F000000), spotColor = Color(0xA8000000))
                    .clip(shape)
                    .background(
                        if (danger) Brush.linearGradient(listOf(Color(0xF924322D), Color(0xFB121C18), Color(0xFD080E0C)))
                        else Brush.linearGradient(listOf(Color(0xF91C2C26), Color(0xFB0D1713), Color(0xFD070C0B)))
                    )
                    .then(
                        if (danger) Modifier.border(1.dp, Color(0x36FF8B8B), shape)
                        else Modifier.border(1.dp, Brush.linearGradient(listOf(Color(0x2EB0E0D0), Color(0x1FB0E0D0), Color(0x14B0E0D0))), shape)
                    )
                    .clickable(interactionSource = panelInteraction, indication = null, onClick = {})
                    .verticalScroll(rememberScrollState())
                    .padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 18.dp),
                content = content,
            )
        }
    }
}

@Composable
private fun UiDialogHeader(icon: ImageVector, iconTint: Color, title: String, onClose: (() -> Unit)? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(iconTint.copy(alpha = 0.13f))
                .border(1.dp, iconTint.copy(alpha = 0.24f), RoundedCornerShape(12.dp)),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, contentDescription = null, tint = iconTint, modifier = Modifier.size(19.dp)) }
        Spacer(Modifier.width(12.dp))
        Text(title, color = Color(0xFFF4FAF7), fontSize = 18.5.sp, fontWeight = FontWeight.Bold, lineHeight = 24.sp, modifier = Modifier.weight(1f))
        if (onClose != null) {
            val interaction = remember { MutableInteractionSource() }
            Box(
                Modifier.size(36.dp).clip(CircleShape).background(Color(0x0AFFFFFF))
                    .pressScale(interaction, 0.94f)
                    .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClose),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Close, contentDescription = L.t("关闭", "Close"), tint = Color(0xFFA9BCB3), modifier = Modifier.size(17.dp)) }
        }
    }
}

@Composable
private fun UiEditNodeDialog(node: Node, onDismiss: () -> Unit, onSave: (Node) -> Unit) {
    var name by remember(node.id) { mutableStateOf(node.name) }
    var server by remember(node.id) { mutableStateOf(node.server) }
    var port by remember(node.id) { mutableStateOf(node.port.toString()) }
    val usesUuid = node.proto == Proto.VLESS || node.proto == Proto.VMESS
    var credential by remember(node.id) { mutableStateOf((if (usesUuid) node.uuid else node.password).orEmpty()) }
    var method by remember(node.id) { mutableStateOf(node.method.orEmpty()) }
    var sni by remember(node.id) { mutableStateOf(node.sni.orEmpty()) }
    var path by remember(node.id) { mutableStateOf(node.path.orEmpty()) }
    var host by remember(node.id) { mutableStateOf(node.host.orEmpty()) }
    val portNum = port.toIntOrNull()
    val canSave = name.isNotBlank() && server.isNotBlank() && credential.isNotBlank() && portNum != null && portNum in 1..65535 && (node.proto != Proto.SS || method.isNotBlank())
    UiDialogCard(onDismiss = onDismiss) {
        UiDialogHeader(Icons.Outlined.Settings, UAccent, L.t("编辑节点", "Edit Node"), onClose = onDismiss)
        Spacer(Modifier.height(10.dp))
        Text("${node.proto.label} · ${L.t("修改后保存在本机，重新连接生效", "Saved on this device; applies on next connect")}", color = Color(0xFF8FA39B), fontSize = 12.sp, lineHeight = 18.sp)
        Spacer(Modifier.height(14.dp))
        UiFormField(L.t("名称", "Name"), name, { name = it.take(64) }, L.t("给节点起个名字", "Give this node a name"))
        Spacer(Modifier.height(11.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            UiFormField(L.t("服务器地址", "Server"), server, { server = it.take(128) }, L.t("域名或 IP 地址", "Host or IP address"), modifier = Modifier.weight(1f))
            UiFormField(L.t("端口", "Port"), port, { port = it.filter { ch -> ch.isDigit() }.take(5) }, "443", modifier = Modifier.width(92.dp), keyboardType = KeyboardType.Number)
        }
        Spacer(Modifier.height(11.dp))
        UiFormField(if (usesUuid) "UUID" else L.t("密码", "Password"), credential, { credential = it.take(256) }, "", mono = true)
        if (node.proto == Proto.SS) {
            Spacer(Modifier.height(11.dp))
            UiFormField(L.t("加密方式", "Method"), method, { method = it.take(64) }, "aes-128-gcm", mono = true)
        }
        Spacer(Modifier.height(11.dp))
        UiFormField("SNI", sni, { sni = it.take(128) }, L.t("可选", "Optional"), mono = true)
        Spacer(Modifier.height(11.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            UiFormField("Path", path, { path = it.take(256) }, L.t("可选", "Optional"), modifier = Modifier.weight(1f), mono = true)
            UiFormField("Host", host, { host = it.take(128) }, L.t("可选", "Optional"), modifier = Modifier.weight(1f), mono = true)
        }
        Spacer(Modifier.height(18.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            UiGhostButton(L.t("取消", "Cancel"), modifier = Modifier.weight(0.8f), height = 48.dp, radius = 15.dp, fontSize = 14, onClick = onDismiss)
            UiPrimaryButton(
                L.t("保存修改", "Save changes"), modifier = Modifier.weight(1.2f), height = 48.dp, radius = 15.dp, enabled = canSave, icon = Icons.Outlined.CheckCircle, onClick = {
                    if (canSave) {
                        val updated = if (usesUuid) node.copy(name = name.trim(), server = server.trim(), port = portNum ?: node.port, uuid = credential.trim(), sni = sni.ifBlank { null }, path = path.ifBlank { null }, host = host.ifBlank { null })
                        else node.copy(name = name.trim(), server = server.trim(), port = portNum ?: node.port, password = credential.trim(), method = if (node.proto == Proto.SS) method.trim() else node.method, sni = sni.ifBlank { null }, path = path.ifBlank { null }, host = host.ifBlank { null })
                        onSave(updated)
                    }
                },
            )
        }
    }
}

@Composable
private fun UiAddNodeDialog(onClose: () -> Unit, onAdd: (Node) -> Unit) {
    var name by remember { mutableStateOf("") }
    var server by remember { mutableStateOf("") }
    var port by remember { mutableStateOf("443") }
    var uuid by remember { mutableStateOf("") }
    val portNum = port.toIntOrNull()
    val canSave = name.isNotBlank() && server.isNotBlank() && uuid.isNotBlank() && portNum != null && portNum in 1..65535
    UiDialogCard(onDismiss = onClose) {
        UiDialogHeader(Icons.Outlined.Add, UAccent, L.t("添加节点", "Add Node"), onClose = onClose)
        Spacer(Modifier.height(10.dp))
        Text(
            L.t("手动填写节点信息，保存后仅存于本机。", "Fill in the node details manually. Saved on this device only."),
            color = Color(0xFF8FA39B), fontSize = 12.sp, lineHeight = 18.sp,
        )
        Spacer(Modifier.height(14.dp))
        UiFormField(L.t("名称", "Name"), name, { name = it.take(64) }, L.t("给节点起个名字", "Give this node a name"))
        Spacer(Modifier.height(11.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            UiFormField(L.t("服务器地址", "Server"), server, { server = it.take(128) }, L.t("域名或 IP 地址", "Host or IP address"), modifier = Modifier.weight(1f))
            UiFormField(L.t("端口", "Port"), port, { port = it.filter { ch -> ch.isDigit() }.take(5) }, "443", modifier = Modifier.width(92.dp), keyboardType = KeyboardType.Number)
        }
        Spacer(Modifier.height(11.dp))
        UiFormField("UUID", uuid, { uuid = it.take(128) }, L.t("粘贴 VLESS UUID", "Paste the VLESS UUID"), mono = true)
        Spacer(Modifier.height(18.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            UiGhostButton(L.t("取消", "Cancel"), modifier = Modifier.weight(0.8f), height = 48.dp, radius = 15.dp, fontSize = 14, onClick = onClose)
            UiPrimaryButton(
                L.t("保存节点", "Save node"), modifier = Modifier.weight(1.2f), height = 48.dp, radius = 15.dp, enabled = canSave, icon = Icons.Outlined.CheckCircle, onClick = {
                    if (canSave) {
                        onAdd(Node(name = name.trim(), proto = Proto.VLESS, server = server.trim(), port = portNum ?: 443, uuid = uuid.trim(), network = "tcp", tls = true))
                    }
                },
            )
        }
    }
}

@Composable
private fun UiConfirmClearDialog(onCancel: () -> Unit, onConfirm: () -> Unit) {
    var working by remember { mutableStateOf(false) }
    UiDialogCard(onDismiss = onCancel, danger = true, horizontalPadding = 28.dp) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                val interaction = remember { MutableInteractionSource() }
                Box(
                    Modifier.size(34.dp).clip(CircleShape).background(Color(0x0AFFFFFF))
                        .pressScale(interaction, 0.94f)
                        .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onCancel),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.Close, contentDescription = L.t("关闭", "Close"), tint = Color(0xFFA9BCB3), modifier = Modifier.size(16.dp)) }
            }
            Box(
                Modifier.offset(y = (-4).dp).size(52.dp).clip(RoundedCornerShape(17.dp))
                    .background(Brush.linearGradient(listOf(Color(0x33FF8B8B), Color(0x14FF8B8B))))
                    .border(1.dp, Color(0x3DFF8B8B), RoundedCornerShape(17.dp)),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.DeleteOutline, contentDescription = null, tint = UDangerBright, modifier = Modifier.size(24.dp)) }
            Spacer(Modifier.height(9.dp))
            Text(L.t("清除本地数据？", "Clear local data?"), color = Color(0xFFF4FAF7), fontSize = 19.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Spacer(Modifier.height(12.dp))
            Text(
                buildAnnotatedString {
                    append(L.t("将删除订阅、节点、设置和 VPN 配置，\n", "This deletes subscriptions, nodes, settings and VPN configuration.\n"))
                    withStyle(SpanStyle(color = UDangerBright, fontWeight = FontWeight.SemiBold)) {
                        append(L.t("此操作无法恢复。", "This cannot be undone."))
                    }
                },
                color = USoftBody, fontSize = 13.sp, lineHeight = 21.sp, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(14.dp))
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(13.dp)).background(Color(0x13FF8B8B)).border(1.dp, Color(0x29FF8B8B), RoundedCornerShape(13.dp))
                    .padding(horizontal = 11.dp, vertical = 9.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = UDangerBright, modifier = Modifier.padding(top = 1.dp).size(15.dp))
                Spacer(Modifier.width(7.dp))
                Text(
                    L.t("若正在连接，会同时断开 VPN。建议先确认已保存订阅地址。", "If connected, the VPN will be disconnected too. Make sure your subscription URL is saved first."),
                    color = UDangerText, fontSize = 11.5.sp, lineHeight = 16.sp,
                )
            }
            Spacer(Modifier.height(18.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                UiGhostButton(L.t("取消", "Cancel"), modifier = Modifier.weight(1f), height = 48.dp, radius = 15.dp, fontSize = 14, onClick = onCancel)
                UiDangerButton(L.t("清除数据", "Clear data"), modifier = Modifier.weight(1.15f), height = 48.dp, radius = 15.dp, onClick = {
                    if (!working) { working = true; onConfirm() }
                })
            }
        }
    }
}

@Composable
private fun UiForceUpdateDialog(currentVersion: String, update: Net.AndroidUpdate, onDownload: () -> Unit) {
    val context = LocalContext.current
    // 强制更新弹窗同样读取全局下载状态：点立即更新后原地切换为实时进度卡片（离开再返回仍显示当前阶段）
    val updateDownload by UpdateInstaller.state.collectAsStateWithLifecycle()
    UiDialogCard(dismissible = false, onDismiss = {}) {
        UiDialogHeader(Icons.Outlined.SystemUpdateAlt, UAccent, L.t("需要更新", "Update Required"))
        Spacer(Modifier.height(12.dp))
        Text(
            buildAnnotatedString {
                append(L.t("当前版本 ", "Current version "))
                withStyle(SpanStyle(color = UChipText, fontWeight = FontWeight.SemiBold)) { append(currentVersion) }
                append(L.t("，最新版本 ", ". Latest version "))
                withStyle(SpanStyle(color = UAccent, fontWeight = FontWeight.SemiBold)) { append(update.version) }
                append(L.t("。更新后才能继续连接节点。", ". Update before connecting."))
            },
            color = USoftBody, fontSize = 13.sp, lineHeight = 21.sp,
        )
        Spacer(Modifier.height(16.dp))
        if (updateDownload.phase == UpdatePhase.IDLE) {
            UiPrimaryButton(
                text = L.t("立即更新", "Update now"),
                modifier = Modifier.fillMaxWidth(), height = 48.dp, radius = 15.dp,
                onClick = { onDownload() },
            )
        } else {
            UiUpdateProgressCard(
                state = updateDownload,
                onRetry = { UpdateInstaller.retry(context) },
                onDismiss = null,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

private fun formatBytesUi(bytes: Long): String {
    if (bytes <= 0L) return "0 B"
    val units = arrayOf("B", "KB", "MB", "GB")
    var value = bytes.toDouble(); var index = 0
    while (value >= 1024 && index < units.lastIndex) { value /= 1024; index++ }
    return if (index == 0) "${value.toLong()} ${units[index]}" else String.format(Locale.US, "%.1f %s", value, units[index])
}

/**
 * 应用内更新实时进度卡片（设置页与强制更新弹窗共用）：
 * 进度条 + 百分比 + 已下载/总大小 + 实时速度；完成显示「下载完成，正在安装…」；失败显示可读错误 + 重试。
 */
@Composable
private fun UiUpdateProgressCard(
    state: UpdateDownloadState,
    onRetry: () -> Unit,
    onDismiss: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(16.dp)
    val failed = state.phase == UpdatePhase.FAILED
    val borderColor = if (failed) Color(0x3DFF8B8B) else Color(0x333BE3A4)
    Column(
        modifier.fillMaxWidth().clip(shape).background(Color(0x14103A2D)).border(1.dp, borderColor, shape).padding(13.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            when (state.phase) {
                UpdatePhase.FAILED -> Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = UDanger, modifier = Modifier.size(18.dp))
                UpdatePhase.INSTALLING -> Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = UAccent, modifier = Modifier.size(18.dp))
                else -> CircularProgressIndicator(color = UAccent, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
            }
            Spacer(Modifier.width(8.dp))
            val title = when (state.phase) {
                UpdatePhase.PREPARING -> L.t("准备更新…", "Preparing update…")
                UpdatePhase.DOWNLOADING -> L.t("正在下载更新", "Downloading update")
                UpdatePhase.VERIFYING -> L.t("正在校验更新包…", "Verifying update package…")
                UpdatePhase.INSTALLING -> L.t("下载完成，正在安装…", "Download complete. Installing…")
                UpdatePhase.FAILED -> L.t("下载失败", "Download failed")
                UpdatePhase.IDLE -> ""
            }
            Text(title, color = if (failed) UDangerText else UTextStrong, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            if (state.phase == UpdatePhase.DOWNLOADING || state.phase == UpdatePhase.VERIFYING || state.phase == UpdatePhase.INSTALLING) {
                Text(if (state.progress >= 0) "${state.progress}%" else "…", color = if (failed) UDangerText else UAccent, fontSize = 15.sp, fontWeight = FontWeight.ExtraBold)
            }
            if (onDismiss != null && (state.phase == UpdatePhase.FAILED || state.phase == UpdatePhase.INSTALLING)) {
                Box(Modifier.padding(start = 6.dp).size(28.dp).clip(CircleShape).clickable(onClick = onDismiss), contentAlignment = Alignment.Center) {
                    Icon(Icons.Outlined.Close, contentDescription = L.t("关闭", "Close"), tint = UMuted, modifier = Modifier.size(14.dp))
                }
            }
        }
        when (state.phase) {
            UpdatePhase.PREPARING -> {
                Spacer(Modifier.height(7.dp))
                Text(
                    L.t("准备下载更新包…如跳转到「安装未知应用」授权页，请允许后返回，会自动继续下载。", "Preparing the update package… If you're asked to allow app installs, grant permission and come back — the download continues automatically."),
                    color = UMuted, fontSize = 11.5.sp, lineHeight = 17.sp,
                )
                Spacer(Modifier.height(9.dp))
                UiGhostButton(L.t("继续下载", "Continue"), height = 38.dp, radius = 12.dp, fontSize = 12, icon = Icons.Outlined.Refresh, onClick = onRetry)
            }
            UpdatePhase.DOWNLOADING -> {
                Spacer(Modifier.height(11.dp))
                val barModifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(999.dp))
                if (state.progress >= 0) {
                    LinearProgressIndicator(progress = { (state.progress.coerceIn(0, 100)) / 100f }, modifier = barModifier, color = UAccent, trackColor = Color(0x24FFFFFF))
                } else {
                    LinearProgressIndicator(modifier = barModifier, color = UAccent, trackColor = Color(0x24FFFFFF))
                }
                Spacer(Modifier.height(9.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        formatBytesUi(state.downloadedBytes) + " / " + if (state.totalBytes > 0) formatBytesUi(state.totalBytes) else "…",
                        color = UMuted, fontSize = 11.5.sp, style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                    Spacer(Modifier.weight(1f))
                    Text(L.t("速度 ", "Speed ") + formatRateUi(state.speedBytesPerSec), color = UAccent2, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, style = TextStyle(fontFeatureSettings = "tnum"))
                }
            }
            UpdatePhase.VERIFYING -> {
                Spacer(Modifier.height(11.dp))
                LinearProgressIndicator(progress = { 1f }, modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(999.dp)), color = UAccent, trackColor = Color(0x24FFFFFF))
                Spacer(Modifier.height(8.dp))
                Text(
                    formatBytesUi(state.downloadedBytes) + " / " + formatBytesUi(state.totalBytes) + " · " + L.t("正在校验更新包…", "Verifying update package…"),
                    color = UMuted, fontSize = 11.5.sp,
                )
            }
            UpdatePhase.INSTALLING -> {
                Spacer(Modifier.height(8.dp))
                Text(
                    L.t("下载完成，正在安装…", "Download complete. Installing…") + " · " + formatBytesUi(state.downloadedBytes),
                    color = UAccent2, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 18.sp,
                )
                Spacer(Modifier.height(4.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(L.t("如系统安装器未弹出，请稍候或重新检查更新。", "If the system installer didn't appear, wait a moment or check again."), color = UMuted, fontSize = 11.5.sp, lineHeight = 17.sp, modifier = Modifier.weight(1f))
                    if (onDismiss != null) {
                        Spacer(Modifier.width(8.dp))
                        UiGhostButton(L.t("关闭", "Close"), height = 36.dp, radius = 11.dp, fontSize = 12, onClick = onDismiss)
                    }
                }
            }
            UpdatePhase.FAILED -> {
                Spacer(Modifier.height(8.dp))
                Text(state.error ?: L.t("下载失败，请重试", "Download failed. Please try again."), color = UDangerText, fontSize = 12.5.sp, lineHeight = 18.sp)
                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    UiPrimaryButton(
                        text = L.t("重试", "Retry"), modifier = Modifier.weight(1f), height = 40.dp, radius = 12.dp,
                        icon = Icons.Outlined.Refresh, onClick = onRetry,
                    )
                    if (onDismiss != null) {
                        UiGhostButton(L.t("关闭", "Close"), height = 40.dp, radius = 12.dp, fontSize = 12, onClick = onDismiss)
                    }
                }
            }
            UpdatePhase.IDLE -> {}
        }
    }
}

private fun formatRateUi(bytesPerSecond: Long): String {
    if (bytesPerSecond <= 0) return "0 B/s"
    val units = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
    var value = bytesPerSecond.toDouble()
    var index = 0
    while (value >= 1024 && index < units.lastIndex) {
        value /= 1024; index++
    }
    return if (index == 0) "${value.toLong()} ${units[index]}" else String.format(Locale.US, "%.1f %s", value, units[index])
}
