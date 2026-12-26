import Foundation

/// 运行环境判定。
///
/// UI 测试 / 演示模式（仅 Debug：启动参数 `-uiTesting`，或显式 `-disableProductionNetwork`，
/// 或注入了 `MYVPN_UITEST_SEED` / `MYVPN_UITEST_FEEDBACK_DEMO`）下，客户端**不得向生产环境发出任何请求**：
/// 心跳、公告/通知轮询、反馈轮询、免费节点、订阅、更新检查、域名统计上报等全部短路，
/// `ServiceEndpoint.backendBase` 也切到本机不可达地址作为最后一道防线。
/// Release 构建里该值恒为 false，对真实用户零影响。
public enum RuntimeEnvironment {
    public static var isUITesting: Bool {
#if DEBUG
        let process = ProcessInfo.processInfo
        if process.arguments.contains("-uiTesting") || process.arguments.contains("-disableProductionNetwork") {
            return true
        }
        let env = process.environment
        if env["MYVPN_UITEST_SEED"] == "1" { return true }
        if let demo = env["MYVPN_UITEST_FEEDBACK_DEMO"], !demo.isEmpty { return true }
        return false
#else
        return false
#endif
    }

    /// 是否禁止一切生产网络调用（与 UI 测试模式同义；独立命名便于调用点表达意图）。
    public static var productionNetworkDisabled: Bool { isUITesting }
}
