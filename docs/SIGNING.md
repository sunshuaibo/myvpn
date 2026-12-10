# 轻松签签名须知

VPN 能不能连，取决于签名有没有保留两项 entitlement：

- `com.apple.developer.networking.networkextension` = `packet-tunnel-provider`
- `com.apple.security.application-groups` = `group.c11aa6035dd707a8.1`

工程内可直接导入轻松签的文件：[`Config/Signing.entitlements`](../Config/Signing.entitlements)。

## 步骤

1. 把 `MyVPN-1.0.4-unsigned.ipa` 和 `Signing.entitlements` 导入轻松签。
2. 打开 IPA 的签名设置，进入「更多设置 / 自定义签名 Entitlements 文件」。
3. 选择 `Signing.entitlements`。
4. 确认会签署 `PlugIns/MyVPNTunnel.appex`（勾选扩展 / PlugIns）。
5. 使用支持 Network Extension 的证书和描述文件签名并安装。
6. 打开 App，首页诊断应显示：
   - 隧道扩展：已安装
   - App Group：**可用**

如果 App Group 仍显示「不可用」，说明签名工具没有把 entitlements 写进签名，或证书/描述文件不支持 App Group。这种状态下 VPN 扩展无法正常启动，代码层面无法绕过 iOS 的签名校验。

## 证书要求

普通共享签名证书通常不带 Network Extension 权限。需要满足：

- 证书对应的 App ID 已开启 **Network Extensions**（Packet Tunnel Provider）
- App ID 已开启 **App Groups**，组名为 `group.c11aa6035dd707a8.1`
- 主 App 和扩展使用各自匹配的 provisioning profile

最稳定的方式是用付费 Apple Developer 账号，在 Xcode 或 SideStore 中签名。免费个人账号和多数共享证书不包含 Network Extension 权限。

## 验收

安装后：

1. 设置 → 隐私与安全性 → 分析与改进 → 分析数据，搜索 `MyVPNTunnel`，确认没有启动即崩溃。
2. App 首页点连接；
3. 首页「诊断日志」应出现 `startTunnel 进入` 等 6 步日志，App Group 显示可用；
4. 若仍失败，诊断会显示系统错误码（如权限错误、配置错误或扩展被终止）。
