import SwiftUI

/// 全局深色视觉规范：低亮度中性色承载层级，状态色只用于语义反馈。
enum Theme {
    // MARK: - 背景与表面

    static let background = Color(red: 0.035, green: 0.047, blue: 0.063)
    static let backgroundElevated = Color(red: 0.055, green: 0.071, blue: 0.090)
    static let surface = Color(red: 0.075, green: 0.094, blue: 0.118)
    static let surfaceRaised = Color(red: 0.098, green: 0.122, blue: 0.149)
    static let card = surface
    static let cardBorder = Color.white.opacity(0.085)
    static let divider = Color.white.opacity(0.075)

    // MARK: - 语义色

    static let accent = Color(red: 0.298, green: 0.820, blue: 0.627)
    static let accentDim = Color(red: 0.125, green: 0.420, blue: 0.310)
    static let onAccent = Color(red: 0.018, green: 0.055, blue: 0.042)
    static let warning = Color(red: 0.949, green: 0.729, blue: 0.318)
    static let danger = Color(red: 0.965, green: 0.408, blue: 0.408)
    static let idle = Color(red: 0.475, green: 0.518, blue: 0.565)

    static let textPrimary = Color.white.opacity(0.96)
    static let textSecondary = Color.white.opacity(0.70)
    static let textTertiary = Color.white.opacity(0.52)

    static let download = Color(red: 0.396, green: 0.682, blue: 0.965)
    static let upload = Color(red: 0.949, green: 0.620, blue: 0.416)

    // MARK: - 尺寸

    enum Spacing {
        static let xxs: CGFloat = 4
        static let xs: CGFloat = 8
        static let sm: CGFloat = 12
        static let md: CGFloat = 16
        static let lg: CGFloat = 20
        static let xl: CGFloat = 24
        static let xxl: CGFloat = 32
    }

    enum Radius {
        static let small: CGFloat = 10
        static let medium: CGFloat = 14
        static let large: CGFloat = 18
        static let extraLarge: CGFloat = 24
    }

    enum Typography {
        static let brand = Font.system(size: 21, weight: .bold, design: .rounded)
        static let title = Font.title3.weight(.semibold)
        static let headline = Font.headline.weight(.semibold)
        static let body = Font.system(size: 15, weight: .regular)
        static let bodyStrong = Font.system(size: 15, weight: .semibold)
        static let caption = Font.system(size: 13, weight: .regular)
        static let captionStrong = Font.system(size: 13, weight: .semibold)
        static let footnote = Font.system(size: 12, weight: .regular)
        static let metric = Font.system(size: 18, weight: .semibold, design: .rounded)
        static let mono = Font.system(size: 11, design: .monospaced)
    }
}

// MARK: - 通用视图修饰

private struct CardStyle: ViewModifier {
    let cornerRadius: CGFloat
    let elevated: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content
                .glassEffect(
                    .regular,
                    in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                )
                .shadow(color: Color.black.opacity(elevated ? 0.24 : 0.18),
                        radius: elevated ? 20 : 14, x: 0, y: 8)
        } else {
            content
                .background(
                    ZStack {
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .fill(.ultraThinMaterial)
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .fill(elevated ? Theme.surfaceRaised.opacity(0.46) : Theme.surface.opacity(0.60))
                        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                            .fill(
                                LinearGradient(
                                    colors: [
                                        Color.white.opacity(0.075),
                                        Color.clear,
                                        Theme.accent.opacity(0.025),
                                    ],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                    }
                )
                .overlay(
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .strokeBorder(
                            LinearGradient(
                                colors: [
                                    Color.white.opacity(0.22),
                                    Color.white.opacity(0.05),
                                    Theme.accent.opacity(0.10),
                                ],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: 0.8
                        )
                )
                .shadow(color: Color.black.opacity(elevated ? 0.30 : 0.22),
                        radius: elevated ? 20 : 14, x: 0, y: 8)
        }
    }
}

extension View {
    /// 统一卡片材质、细边框与柔和阴影。
    func cardStyle(
        cornerRadius: CGFloat = Theme.Radius.large,
        elevated: Bool = false
    ) -> some View {
        modifier(CardStyle(cornerRadius: cornerRadius, elevated: elevated))
    }

    /// 页面底色延伸到安全区，内容本身仍保留系统安全区布局。
    func appScreenBackground() -> some View {
        background(Theme.background.ignoresSafeArea())
    }

    /// iOS 26 原生 Liquid Glass；旧系统使用同形状的深色/材质背景。
    @ViewBuilder
    func glassButtonBackground<S: Shape>(
        _ shape: S,
        tint: Color? = nil,
        fallback: Color,
        interactive: Bool = true
    ) -> some View {
        if #available(iOS 26.0, *) {
            if let tint {
                if interactive {
                    self.glassEffect(.regular.tint(tint).interactive(), in: shape)
                } else {
                    self.glassEffect(.regular.tint(tint), in: shape)
                }
            } else if interactive {
                self.glassEffect(.regular.interactive(), in: shape)
            } else {
                self.glassEffect(.regular, in: shape)
            }
        } else {
            self
                .background(shape.fill(fallback))
                .overlay(shape.stroke(Theme.cardBorder, lineWidth: 0.75))
        }
    }

    /// 深色输入框样式，适用于 TextField 等可直接布局的视图。
    func appInputStyle() -> some View {
        padding(.horizontal, Theme.Spacing.sm)
        .padding(.vertical, 11)
        .background(
            RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous)
                .fill(Theme.backgroundElevated)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous)
                .strokeBorder(Theme.cardBorder, lineWidth: 0.75)
        )
    }
}
