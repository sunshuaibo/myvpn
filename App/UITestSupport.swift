import Foundation

/// 仅 Debug / CI 的 UI 冒烟测试使用；Release 包编译为空逻辑，不能被启动参数绕过。
func isUITestingBypass() -> Bool {
#if DEBUG
    ProcessInfo.processInfo.arguments.contains("-uiTesting")
#else
    false
#endif
}
