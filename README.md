# MyVPN

[![Latest Release](https://img.shields.io/github/v/release/sunshuaibo/myvpn?style=for-the-badge&label=Latest)](https://github.com/sunshuaibo/myvpn/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/sunshuaibo/myvpn/total?style=for-the-badge&label=Downloads)](https://github.com/sunshuaibo/myvpn/releases)
[![Stars](https://img.shields.io/github/stars/sunshuaibo/myvpn?style=for-the-badge&label=Stars)](https://github.com/sunshuaibo/myvpn/stargazers)

SwiftUI 原生 iOS VPN 客户端，基于 sing-box 官方 **Libbox.xcframework**，主 App + NetworkExtension Packet Tunnel 双进程架构。Android arm64 APK 同步发布。

最低系统：**iOS 16**。当前版本：**1.0.15**。

> A native iOS VPN client built with SwiftUI and sing-box, supporting VLESS Reality, Hysteria2, Trojan, Shadowsocks and Clash subscriptions. Android APK is published alongside iOS releases.

## 下载

- [iOS 最新安装包](https://github.com/sunshuaibo/myvpn/releases/latest) — 未签名 IPA，需使用带 NetworkExtension / App Group 的证书重签
- [Android 最新安装包](https://github.com/sunshuaibo/myvpn/releases/latest) — arm64 APK，直接安装
- 只保留最新版本的安装包，旧版本会从 Release 中移除

## 下载量

<!-- DOWNLOAD_STATS_START -->
| 平台 | 最新安装包 | 下载量 |
|---|---|---:|
| iOS | [MyVPN-1.0.15-unsigned.ipa](https://github.com/sunshuaibo/myvpn/releases/download/v1.0.15/MyVPN-1.0.15-unsigned.ipa) | 2 |
| Android | [MyVPN-1.0.20-android-arm64.apk](https://github.com/sunshuaibo/myvpn/releases/download/v1.0.15/MyVPN-1.0.20-android-arm64.apk) | 0 |
| 当前版本合计 | — | 2 |
<!-- DOWNLOAD_STATS_END -->

> 下载量由 GitHub Actions 每 6 小时自动从 Releases 读取并更新。

## 界面预览

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/ios-home.jpg" width="320" alt="首页"><br><b>首页 / 连接状态</b></td>
    <td align="center"><img src="docs/screenshots/ios-nodes.jpg" width="320" alt="节点"><br><b>节点 / 平台免费节点</b></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/ios-subscription.jpg" width="320" alt="订阅"><br><b>订阅 / 二维码导入</b></td>
    <td align="center"><img src="docs/screenshots/ios-settings.jpg" width="320" alt="设置"><br><b>设置 / 分流与 DNS</b></td>
  </tr>
</table>

## 功能

- VLESS + Reality（`xtls-rprx-vision`、uTLS Chrome、SNI、公钥、ShortID）
- Hysteria2、Trojan、Shadowsocks
- 节点增删改、分享链接批量导入、Base64 订阅
- 订阅二维码扫描，自动填入并刷新
- 分流模式：规则 / 全局 / 直连
- 规则模式内置 `geosite-cn` + `geoip-cn`，域名与 IP 双分流
- 连接中切换分流热重载，不断开隧道
- 国内 DNS / DoH、IPv6、私网直连
- 延迟测试、实时速率、累计流量
- Wi-Fi 自动连接、按需恢复
- 更新通道：检查版本、校验 SHA-256、配置补丁
- iOS 26 原生 Liquid Glass（旧系统自动回退材质效果）

## 目录

```text
App/                 主 App（SwiftUI）
  DesignSystem/      主题、玻璃组件、按钮
  Features/          首页、节点、订阅、设置
  Root/              四栏 Tab
  TunnelManager.swift
Tunnel/              NEPacketTunnelProvider + Libbox 桥接
Shared/              App 与扩展共享的模型、配置生成、更新服务
Tests/               单元测试
UITests/             XCUITest 冒烟测试
Config/              entitlements
scripts/             Libbox 构建、证书配置
docs/                架构、测试、签名说明
project.yml          XcodeGen 工程定义
```

## 构建

依赖：

- Xcode 26.6 / iOS 26.5 SDK
- XcodeGen
- Go（仅首次构建 Libbox 时需要）

```bash
# 构建 Libbox.xcframework（或从 CI 缓存获取）
./scripts/build-libbox.sh

# 生成工程
xcodegen generate --spec project.yml

# 打开
open MyVPN.xcodeproj
```

Libbox 是静态 `ar` 库，工程已配置 `-ObjC`、`UIKit.framework`、`libresolv`。

## 签名

完整说明见 [docs/SIGNING.md](docs/SIGNING.md)。

第三方签名工具需要：

```text
com.apple.developer.networking.networkextension = packet-tunnel-provider
com.apple.security.application-groups = group.c11aa6035dd707a8.1
```

主 App 和 `PlugIns/MyVPNTunnel.appex` 必须一起签名。App Group 不可用时，VPN 扩展无法与主 App 共享配置。

## 测试

```bash
xcodebuild test -scheme MyVPNTests
xcodebuild test -scheme MyVPUITests
```

CI 使用 `macos-26` + Xcode 26.6，执行类型检查、单元测试、真实 App UI 测试、Release 构建和未签名 IPA 打包。

详见 [docs/TESTING.md](docs/TESTING.md)。

## 架构

App 负责 UI、节点和订阅持久化，通过 `NETunnelProviderProtocol.providerConfiguration` 与 `startVPNTunnel(options:)` 把配置交给扩展。扩展启动 Libbox CommandServer，由 sing-box 创建 TUN、DNS 和分流规则。

详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 更新服务

客户端包含开发者维护的更新地址，只用于检查版本和下载补丁；订阅地址属于机场运营者，两者独立。后台服务端源码不包含在本仓库。

## License

仅用于个人学习与自有网络环境。使用前请遵守所在地法律法规及服务提供商条款。
