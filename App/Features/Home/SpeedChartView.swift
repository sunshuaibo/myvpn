import SwiftUI

/// 实时速率曲线（下行 / 上行双线），只负责展示传入采样。
struct SpeedChartView: View {
    let samples: [TunnelManager.SpeedSample]

    private var maxValue: Double {
        let peak = samples.map { max($0.down, $0.up) }.max() ?? 0
        return max(peak, 8 * 1024)
    }

    var body: some View {
        ZStack {
            Canvas { context, size in
                drawGrid(context: &context, size: size)
                guard samples.count >= 2 else { return }
                drawLine(
                    context: &context,
                    size: size,
                    values: samples.map(\.down),
                    color: Theme.download
                )
                drawLine(
                    context: &context,
                    size: size,
                    values: samples.map(\.up),
                    color: Theme.upload
                )
            }

            if samples.count < 2 {
                Text("连接后显示实时速率")
                    .font(Theme.Typography.footnote)
                    .foregroundStyle(Theme.textTertiary)
                    .padding(.horizontal, Theme.Spacing.sm)
                    .padding(.vertical, Theme.Spacing.xs)
                    .background(Capsule().fill(Theme.surface.opacity(0.90)))
            }
        }
        .frame(height: 104)
        .accessibilityLabel("实时上下行速率曲线")
    }

    private func drawGrid(context: inout GraphicsContext, size: CGSize) {
        guard size.width > 0, size.height > 0 else { return }
        var grid = Path()
        for index in 0...2 {
            let y = size.height * CGFloat(index) / 2
            grid.move(to: CGPoint(x: 0, y: y))
            grid.addLine(to: CGPoint(x: size.width, y: y))
        }
        context.stroke(
            grid,
            with: .color(Theme.divider),
            style: StrokeStyle(lineWidth: 0.5, dash: [3, 5])
        )
    }

    private func drawLine(
        context: inout GraphicsContext,
        size: CGSize,
        values: [Double],
        color: Color
    ) {
        guard values.count >= 2, size.width > 0, size.height > 6 else { return }
        let stepX = size.width / CGFloat(max(values.count - 1, 1))
        let peak = maxValue

        var line = Path()
        for (index, value) in values.enumerated() {
            let x = CGFloat(index) * stepX
            let ratio = CGFloat(min(max(value, 0) / peak, 1.0))
            let y = size.height - ratio * (size.height - 6) - 3
            if index == 0 {
                line.move(to: CGPoint(x: x, y: y))
            } else {
                line.addLine(to: CGPoint(x: x, y: y))
            }
        }

        var fill = line
        fill.addLine(to: CGPoint(x: size.width, y: size.height))
        fill.addLine(to: CGPoint(x: 0, y: size.height))
        fill.closeSubpath()
        context.fill(fill, with: .color(color.opacity(0.055)))
        context.stroke(
            line,
            with: .color(color),
            style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round)
        )
    }
}
