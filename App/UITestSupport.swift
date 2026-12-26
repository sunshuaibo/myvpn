import Foundation

/// 仅 Debug / CI 的 UI 冒烟测试使用；Release 包编译为空逻辑，不能被启动参数绕过。
func isUITestingBypass() -> Bool {
    // 统一由 Shared.RuntimeEnvironment 判定（Debug 下 -uiTesting / -disableProductionNetwork /
    // MYVPN_UITEST_SEED / MYVPN_UITEST_FEEDBACK_DEMO；Release 恒为 false）。
    RuntimeEnvironment.isUITesting
}
