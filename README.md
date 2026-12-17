# MyVPN

[![Latest Release](https://img.shields.io/github/v/release/sunshuaibo/myvpn?style=for-the-badge&label=Latest)](https://github.com/sunshuaibo/myvpn/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/sunshuaibo/myvpn/total?style=for-the-badge&label=Downloads)](https://github.com/sunshuaibo/myvpn/releases)
[![Stars](https://img.shields.io/github/stars/sunshuaibo/myvpn?style=for-the-badge&label=Stars)](https://github.com/sunshuaibo/myvpn/stargazers)

一个用 SwiftUI 写的 iOS VPN 客户端，内核用 sing-box 的 Libbox。iOS 端走 NetworkExtension，Android 端是独立的 Kotlin/Compose 实现，Arm64 APK 会一起放在 Release。

最低 iOS 16，当前 iOS 版本 1.0.15。

## 截图

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/ios-home.jpg" width="320" alt="首页"><br>首页 / 连接状态</td>
    <td align="center"><img src="docs/screenshots/ios-nodes.jpg" width="320" alt="节点"><br>节点 / 平台免费节点</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/ios-subscription.jpg" width="320" alt="订阅"><br>订阅 / 二维码导入</td>
    <td align="center"><img src="docs/screenshots/ios-settings.jpg" width="320" alt="设置"><br>设置 / 分流与 DNS</td>
  </tr>
</table>

## 下载

最新安装包在 [Releases](https://github.com/sunshuaibo/myvpn/releases/latest)。仓库只保留当前版本，旧版本会删掉。

- iOS：未签名 IPA，需要自己重签后安装
- Android：arm64 APK，直接安装

下载量（GitHub Actions 每 6 小时更新）：

<!-- DOWNLOAD_STATS_START -->
| 平台 | 当前版本 | 下载量 |
|---|---|---:|
| iOS | 1.0.15 | 2 |
| Android | 1.0.20 | 0 |
| 合计 | — | 2 |
<!-- DOWNLOAD_STATS_END -->

## 功能

- VLESS Reality（`xtls-rprx-vision`、uTLS Chrome、SNI、公钥、ShortID）
- Hysteria2、Trojan、Shadowsocks
- 节点增删改、分享链接批量导入、Base64 订阅
- 订阅二维码扫描
- 规则 / 全局 / 直连三种分流
- 规则模式用内置 `geosite-cn` + `geoip-cn` 做域名和 IP 分流
- 连接中切换分流会热重载，不断开隧道
- 国内 DNS / DoH、IPv6、私网直连
- 延迟测试、实时速率、累计流量
- Wi-Fi 自动连接、按需恢复
- 更新检查走 GitHub Releases
- iOS 26 使用系统 Liquid Glass，旧系统回退到材质效果

## 安装

iOS 的 IPA 没有签名，不能用轻松签/AltStore 直接装。需要自己准备带下面权限的证书和描述文件：

```text
com.apple.developer.networking.networkextension = packet-tunnel-provider
com.apple.security.application-groups = group.c11aa6035dd707a8.1
```

重签时主 App 和 `PlugIns/MyVPNTunnel.appex` 要一起签。完整步骤在 [docs/SIGNING.md](docs/SIGNING.md)。

Android 直接安装 APK。部分系统或安全软件会提示“未检测到安全信息”，这是未上架应用的提示，不是报毒。

## 本地构建

需要：

- Xcode 26 / iOS 26 SDK
- XcodeGen
- Go（只在第一次构建 Libbox 时需要）

```bash
# 构建 Libbox.xcframework
./scripts/build-libbox.sh

# 生成工程
xcodegen generate --spec project.yml

# 打开
open MyVPN.xcodeproj
```

Libbox 是静态库，工程里已经配了 `-ObjC`、`UIKit.framework`、`libresolv`。

## 测试

```bash
xcodebuild test -scheme MyVPNTests
xcodebuild test -scheme MyVPUITests
```

CI 会跑类型检查、单元测试、UI 测试、Release 构建和未签名 IPA 打包。相关说明在 [docs/TESTING.md](docs/TESTING.md)。

## 代码结构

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

App 负责界面、节点和订阅存储，通过 `NETunnelProviderProtocol` 把配置交给扩展。扩展启动 Libbox CommandServer，由 sing-box 建 TUN、DNS 和分流规则。细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 其他说明

- 节点、订阅和设置只保存在本机 App Group。
- 订阅地址属于机场，更新检查属于开发者，两者互不影响。
- 客户端更新走 GitHub Releases；后台服务端源码不在本仓库。
- 延迟测试会绑定物理网卡直连目标节点，连接 VPN 时也不会走当前隧道。

## License

只用于个人学习和自有网络环境。使用前请遵守所在地法律法规及服务提供商条款。
