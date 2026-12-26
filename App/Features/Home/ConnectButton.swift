import SwiftUI

/// 首页大圆按钮：未连接灰色 / 连接中黄色旋转 / 已连接绿色。
@MainActor
struct ConnectButton: View {
    let phase: TunnelManager.Phase
    /// 无节点点连接/首启后台自动拉取免费节点时的 loading 态。
    let isPreparing: Bool
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isSpinning = false
    @State private var breath = false

    init(phase: TunnelManager.Phase, isPreparing: Bool = false, action: @escaping () -> Void) {
        self.phase = phase
        self.isPreparing = isPreparing
        self.action = action
    }

    private var ringColor: Color {
        if isPreparing { return Theme.accent }
        switch phase {
        case .connected:
            return Theme.accent
        case .connecting, .reconnecting:
            return Theme.warning
        case .disconnecting, .disconnected, .notConfigured:
            return Theme.idle
        }
    }

    private var iconName: String {
        if isPreparing { return "arrow.down.circle" }
        switch phase {
        case .connected:
            return "checkmark.shield.fill"
        case .connecting, .reconnecting, .disconnecting:
            return "shield.lefthalf.filled"
        case .disconnected, .notConfigured:
            return "power"
        }
    }

    private var label: String {
        if isPreparing { return "正在获取免费节点…" }
        switch phase {
        case .connected: return "点击断开"
        case .connecting: return "正在建立连接"
        case .reconnecting: return "正在重新连接"
        case .disconnecting: return "正在断开"
        case .notConfigured: return "点击连接"
        case .disconnected: return "点击连接"
        }
    }

    private var isWorking: Bool {
        isPreparing || phase == .connecting || phase == .reconnecting
    }

    var body: some View {
        Button(action: action) {
            ZStack {
                Circle()
                    .fill(ringColor.opacity(0.045))
                    .frame(width: 244, height: 244)
                    .overlay(
                        Circle()
                            .strokeBorder(ringColor.opacity(0.08), lineWidth: 1)
                            .frame(width: 224, height: 224)
                    )
                    .scaleEffect(breath ? 1.025 : 1)

                if isWorking {
                    Circle()
                        .trim(from: 0, to: 0.23)
                        .stroke(
                            isPreparing ? Theme.accent : Theme.warning,
                            style: StrokeStyle(lineWidth: 4, lineCap: .round)
                        )
                        .frame(width: 218, height: 218)
                        .rotationEffect(.degrees(isSpinning ? 360 : 0))
                }

                if #available(iOS 26.0, *) {
                    Circle()
                        .fill(ringColor.opacity(0.03))
                        .frame(width: 176, height: 176)
                        .glassEffect(
                            .regular.tint(ringColor.opacity(0.12)).interactive(),
                            in: Circle()
                        )
                        .shadow(color: ringColor.opacity(0.16), radius: 22, x: 0, y: 9)
                } else {
                    Circle()
                        .fill(.ultraThinMaterial)
                        .frame(width: 176, height: 176)
                        .overlay(Circle().fill(ringColor.opacity(0.085)))
                        .overlay(
                            Circle().fill(
                                LinearGradient(
                                    colors: [
                                        Color.white.opacity(0.18),
                                        Color.clear,
                                        ringColor.opacity(0.06),
                                    ],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                        )
                        .overlay(
                            Circle().strokeBorder(
                                LinearGradient(
                                    colors: [
                                        Color.white.opacity(0.42),
                                        ringColor.opacity(0.30),
                                        ringColor.opacity(0.10),
                                    ],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                ),
                                lineWidth: 1.25
                            )
                        )
                        .shadow(color: ringColor.opacity(0.14), radius: 22, x: 0, y: 9)
                }

                VStack(spacing: Theme.Spacing.sm) {
                    Image(systemName: iconName)
                        .font(.system(size: 38, weight: .medium))
                        .foregroundStyle(ringColor)
                    Text(label)
                        .font(Theme.Typography.captionStrong)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
            .frame(width: 248, height: 248)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(phase.isBusy || isPreparing)
        .opacity(phase.isBusy && !isWorking ? 0.76 : 1)
        .accessibilityLabel(isPreparing ? "正在获取免费节点" : phase.title)
        .accessibilityHint(label)
        .onAppear(perform: updateMotion)
        .onDisappear(perform: stopMotion)
        .onChange(of: phase) { _ in updateMotion() }
        .onChange(of: isPreparing) { _ in updateMotion() }
        .onChange(of: reduceMotion) { _ in updateMotion() }
    }

    private func updateMotion() {
        stopMotion()
        guard !reduceMotion else { return }
        if isWorking {
            withAnimation(.linear(duration: 1.05).repeatForever(autoreverses: false)) {
                isSpinning = true
            }
        } else if phase == .connected {
            withAnimation(.easeInOut(duration: 2.6).repeatForever(autoreverses: true)) {
                breath = true
            }
        }
    }

    private func stopMotion() {
        var transaction = Transaction()
        transaction.animation = nil
        withTransaction(transaction) {
            isSpinning = false
            breath = false
        }
    }
}
