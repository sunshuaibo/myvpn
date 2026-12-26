import Foundation

public enum TunnelRestartReason {
    public static let advancedSettings = "advanced-settings"
    public static let nodeSwitch = "node-switch"
}

/// 设置页文字/开关变更后是否应用/重启隧道的纯策略（单测覆盖）。
public enum TunnelConfigChangePolicy {
    /// 仅当生成的有效 sing-box 配置与当前已应用配置不同才算变化；切回原值不触发。
    public static func isEffectiveChange(previousConfig: String?, newConfig: String) -> Bool {
        previousConfig != newConfig
    }

    /// 已连接/连接中/重连中且有效配置变化 → 需要静默重启应用新配置；正在切换/重启中忽略重复请求。
    public static func shouldRestart(previousConfig: String?,
                                     newConfig: String,
                                     connectionActive: Bool,
                                     restartInProgress: Bool) -> Bool {
        guard !restartInProgress, connectionActive else { return false }
        return isEffectiveChange(previousConfig: previousConfig, newConfig: newConfig)
    }

    /// 未连接时只保存不重启；无有效变化也不做任何动作。
    public static func shouldSaveWithoutRestart(previousConfig: String?,
                                                newConfig: String,
                                                connectionActive: Bool,
                                                restartInProgress: Bool) -> Bool {
        guard !restartInProgress, !connectionActive else { return false }
        return isEffectiveChange(previousConfig: previousConfig, newConfig: newConfig)
    }
}
