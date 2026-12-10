import Foundation
import NetworkExtension

enum TunnelError: LocalizedError {
    case config(String)
    case startup(String)

    var errorDescription: String? {
        switch self {
        case .config(let reason): return "配置错误：\(reason)"
        case .startup(let reason): return "启动失败：\(reason)"
        }
    }
}

/// 把 NEProviderStopReason 翻译成用户能看懂的中文提示
enum StopReasonText {
    static func describe(_ reason: NEProviderStopReason) -> String {
        switch reason {
        case .none:
            return "已断开连接"
        case .userInitiated:
            return "已手动断开"
        case .providerFailed:
            return "隧道进程异常退出，请重新连接"
        case .noNetworkAvailable:
            return "当前没有可用网络，连接已中断"
        case .unrecoverableNetworkChange:
            return "网络环境发生变化，连接已中断，请重新连接"
        case .providerDisabled:
            return "VPN 权限被关闭，请在系统设置中重新允许"
        case .authenticationCanceled:
            return "认证被取消"
        case .configurationFailed:
            return "配置加载失败，请检查节点信息"
        case .idleTimeout:
            return "长时间空闲，系统已回收连接"
        case .configurationDisabled:
            return "VPN 配置被停用"
        case .configurationRemoved:
            return "VPN 配置已被移除，请重新保存节点"
        case .superceded:
            return "连接被其他 VPN 配置接管"
        case .userLogout:
            return "系统用户已注销"
        case .userSwitch:
            return "系统用户已切换"
        case .connectionFailed:
            return "无法连接到服务器，请检查网络或节点"
        case .sleep:
            return "设备休眠，连接已暂停"
        case .appUpdate:
            return "应用已更新，请重新连接"
        case .internalError:
            return "系统内部错误，请重新连接"
        @unknown default:
            return "连接已结束（原因代码 \(reason.rawValue)）"
        }
    }
}
