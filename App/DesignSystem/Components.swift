import SwiftUI
import UIKit

/// 收起当前键盘。
func dismissKeyboard() {
    UIApplication.shared.sendAction(
        #selector(UIResponder.resignFirstResponder),
        to: nil,
        from: nil,
        for: nil
    )
}

extension View {
    /// 表单页统一支持：下拉收起键盘 + 键盘上方「完成」按钮。
    /// 数字键盘/URL 键盘没有回车键，必须显式提供收起入口。
    func keyboardDismissable() -> some View {
        scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("完成") {
                        dismissKeyboard()
                    }
                    .fontWeight(.semibold)
                }
            }
    }
}

// MARK: - 卡片与图标

struct ThemedCard<Content: View>: View {
    private let padding: CGFloat
    private let content: Content

    init(padding: CGFloat = Theme.Spacing.md, @ViewBuilder content: () -> Content) {
        self.padding = padding
        self.content = content()
    }

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle()
    }
}

struct IconTile: View {
    let systemName: String
    var tint: Color = Theme.accent
    var size: CGFloat = 42

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.30, style: .continuous)
            .fill(tint.opacity(0.11))
            .frame(width: size, height: size)
            .overlay(
                RoundedRectangle(cornerRadius: size * 0.30, style: .continuous)
                    .strokeBorder(tint.opacity(0.16), lineWidth: 0.75)
            )
            .overlay(
                Image(systemName: systemName)
                    .font(.system(size: size * 0.40, weight: .semibold))
                    .foregroundStyle(tint)
            )
            .accessibilityHidden(true)
    }
}

// MARK: - 状态与标签

struct StatusPill: View {
    let title: String
    let color: Color
    var systemImage: String?

    init(title: String, color: Color, systemImage: String? = nil) {
        self.title = title
        self.color = color
        self.systemImage = systemImage
    }

    var body: some View {
        HStack(spacing: 6) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 10, weight: .semibold))
            } else {
                Circle()
                    .fill(color)
                    .frame(width: 7, height: 7)
            }
            Text(LocalizedStringKey(title))
                .font(.system(size: 12, weight: .semibold))
                .lineLimit(1)
        }
        .foregroundStyle(color)
        .padding(.horizontal, 11)
        .padding(.vertical, 7)
        .background(Capsule().fill(color.opacity(0.10)))
        .overlay(Capsule().strokeBorder(color.opacity(0.20), lineWidth: 0.75))
    }
}

struct TagBadge: View {
    let title: String
    var color: Color = Theme.textSecondary
    var systemImage: String?

    init(_ title: String, color: Color = Theme.textSecondary, systemImage: String? = nil) {
        self.title = title
        self.color = color
        self.systemImage = systemImage
    }

    var body: some View {
        HStack(spacing: 4) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 9, weight: .semibold))
            }
            Text(LocalizedStringKey(title))
                .font(.system(size: 11, weight: .medium))
                .lineLimit(1)
        }
        .foregroundStyle(color)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Capsule().fill(color.opacity(0.09)))
    }
}

struct FilterChip: View {
    let title: String
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(LocalizedStringKey(title))
                .font(.system(size: 13, weight: isSelected ? .semibold : .medium))
                .foregroundStyle(isSelected ? Theme.accent : Theme.textSecondary)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(
                    Capsule().fill(isSelected ? Theme.accent.opacity(0.12) : Theme.surface)
                )
                .overlay(
                    Capsule().strokeBorder(
                        isSelected ? Theme.accent.opacity(0.32) : Theme.cardBorder,
                        lineWidth: 0.75
                    )
                )
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

// MARK: - 按钮

struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.Typography.bodyStrong)
            .foregroundStyle(Theme.onAccent)
            .frame(maxWidth: .infinity, minHeight: 50)
            .glassButtonBackground(
                RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous),
                tint: isEnabled ? Theme.accent.opacity(0.42) : nil,
                fallback: Theme.accent.opacity(isEnabled ? 0.94 : 0.30)
            )
            .opacity(configuration.isPressed ? 0.82 : 1)
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    var expands = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Theme.Typography.captionStrong)
            .foregroundStyle(Theme.textPrimary)
            .padding(.horizontal, 14)
            .frame(maxWidth: expands ? .infinity : nil, minHeight: 40)
            .glassButtonBackground(
                RoundedRectangle(cornerRadius: Theme.Radius.small, style: .continuous),
                fallback: Theme.surfaceRaised.opacity(isEnabled ? 1 : 0.45)
            )
            .opacity(configuration.isPressed ? 0.72 : 1)
    }
}

// MARK: - 搜索、空态与反馈

struct AppSearchField: View {
    @Binding var text: String
    var placeholder: LocalizedStringKey = "搜索节点名称或地址"

    var body: some View {
        HStack(spacing: Theme.Spacing.xs) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.textTertiary)

            TextField(placeholder, text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .font(Theme.Typography.body)
                .foregroundStyle(Theme.textPrimary)

            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textTertiary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("清空搜索")
            }
        }
        .appInputStyle()
    }
}

struct EmptyStateView<Actions: View>: View {
    private let systemName: String
    private let title: String
    private let message: String
    private let actions: Actions

    init(
        systemName: String,
        title: String,
        message: String,
        @ViewBuilder actions: () -> Actions
    ) {
        self.systemName = systemName
        self.title = title
        self.message = message
        self.actions = actions()
    }

    var body: some View {
        VStack(spacing: Theme.Spacing.md) {
            IconTile(systemName: systemName, tint: Theme.textSecondary, size: 62)

            VStack(spacing: Theme.Spacing.xs) {
                Text(LocalizedStringKey(title))
                    .font(Theme.Typography.title)
                    .foregroundStyle(Theme.textPrimary)
                Text(LocalizedStringKey(message))
                    .font(Theme.Typography.caption)
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }

            actions
        }
        .padding(Theme.Spacing.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

extension EmptyStateView where Actions == EmptyView {
    init(systemName: String, title: String, message: String) {
        self.init(systemName: systemName, title: title, message: message) {
            EmptyView()
        }
    }
}

struct InlineNotice: View {
    let text: String
    let icon: String
    let tint: Color
    var onClose: (() -> Void)?

    init(text: String, icon: String, tint: Color, onClose: (() -> Void)? = nil) {
        self.text = text
        self.icon = icon
        self.tint = tint
        self.onClose = onClose
    }

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Spacing.sm) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(tint)
                .padding(.top, 1)

            Text(LocalizedStringKey(text))
                .font(Theme.Typography.footnote)
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)

            Spacer(minLength: 0)

            if let onClose {
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Theme.textTertiary)
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("关闭提示")
            }
        }
        .padding(Theme.Spacing.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous)
                .fill(tint.opacity(0.08))
        )
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.medium, style: .continuous)
                .strokeBorder(tint.opacity(0.16), lineWidth: 0.75)
        )
    }
}

struct AppToast: View {
    let text: String

    var body: some View {
        Text(LocalizedStringKey(text))
            .font(Theme.Typography.captionStrong)
            .foregroundStyle(Theme.textPrimary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Theme.Spacing.md)
            .padding(.vertical, 10)
            .background(Capsule().fill(Theme.surfaceRaised))
            .overlay(Capsule().strokeBorder(Theme.cardBorder, lineWidth: 0.75))
            .shadow(color: Color.black.opacity(0.24), radius: 12, x: 0, y: 6)
            .padding(.horizontal, Theme.Spacing.lg)
    }
}

struct KeyValueRow: View {
    let title: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Theme.Spacing.md) {
            Text(LocalizedStringKey(title))
                .font(Theme.Typography.caption)
                .foregroundStyle(Theme.textSecondary)
            Spacer(minLength: Theme.Spacing.sm)
            Text(value)
                .font(Theme.Typography.captionStrong)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.trailing)
        }
    }
}
