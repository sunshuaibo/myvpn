# 架构

## 进程模型

```text
┌──────────────────────────────┐
│ Main App                     │
│ SwiftUI / ConfigStore        │
│ TunnelManager                │
│  ├─ NETunnelProviderManager  │
│  └─ NETunnelProviderSession  │
└──────────────┬───────────────┘
               │ providerConfiguration / startVPNTunnel options
┌──────────────▼───────────────┐
│ MyVPNTunnel.appex            │
│ NEPacketTunnelProvider       │
│ PlatformInterface            │
│ Libbox CommandServer         │
│  └─ sing-box (in-process)    │
└──────────────────────────────┘
```

主 App 与扩展通过 App Group 共享：

- `vpn.activeConfig`
- `vpn.tunnelTrace`
- `vpn.lastStopReason`
- 节点、设置、订阅状态、流量统计

扩展优先从 `startVPNTunnel(options:)` 获取配置，其次读取 App Group；系统重启隧道时由 `providerConfiguration` 兜底。

## Libbox 启动顺序

1. `LibboxSetup`
2. `LibboxNewCommandServer`
3. `commandServer.start()`
4. `startOrReloadService(config)`
5. `PlatformInterface.openTun`
6. `setTunnelNetworkSettings`
7. sing-box TUN 开始转发

`openTun` 从 `NEPacketTunnelFlow` 取得文件描述符，交给 Libbox。DNS、路由、MTU 由生成的 sing-box 配置决定。

## 配置生成

`Shared/SingBoxConfigBuilder.swift` 输出 1.14.x 配置：

- VLESS Reality / Hysteria2 / Trojan / Shadowsocks outbound
- TUN：`172.19.0.1/30`，MTU 1400，gvisor
- DNS：DoH + 本地 UDP；UDP DNS 不设置 direct detour
- 规则模式：
  - `geosite-cn` 域名直连
  - `geoip-cn` IP 直连
  - 私网直连
  - `.cn` 与常用域名离线兜底
- 规则集随 IPA 内置，首次启动复制到 App Group

## 热重载

设置变更时：

1. 重新生成配置并写入 App Group
2. 已连接：通过 `NETunnelProviderSession.sendProviderMessage("reload")` 调用 `startOrReloadService`
3. 未连接：更新 `providerConfiguration` 并保存

已连接分支不再调用 `saveToPreferences`，避免 iOS 重启隧道。

## 订阅与二维码

订阅链接由机场提供。订阅页通过 `AVFoundation` 扫描二维码，只接受 `http/https` URL，随后保存并刷新。二维码 token 只保存在本地。

## Liquid Glass

iOS 26+ 使用原生：

```swift
.glassEffect(.regular.interactive(), in: ...)
```

卡片、按钮、连接按钮、扫码按钮全部走原生玻璃效果。iOS 16–18 使用 `ultraThinMaterial`、渐变高光和描边的兼容实现。

`UIDesignRequiresCompatibility = false` 确保系统 TabBar / 导航栏采用新设计。

## 更新与补丁

客户端更新地址由软件开发者固定维护：

- 检查 `latest` 接口
- 安装包仅在新版本时展示
- 配置补丁校验 SHA-256 后应用白名单字段

更新服务端源码不在本仓库。

## 测试

- `MyVPNTests`：配置生成、订阅解析、更新判断、流量统计
- `MyVPUITests`：真实 App 四栏、节点、订阅扫码入口、设置
- CI：Xcode 26.6 / macOS 26 / iPhone 17 Pro 模拟器
