# 测试

## 环境

- macOS 26
- Xcode 26.6
- XcodeGen
- iPhone 17 Pro 模拟器（CI）

## 单元测试

```bash
xcodegen generate --spec project.yml
xcodebuild test -scheme MyVPNTests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  CODE_SIGNING_ALLOWED=NO
```

覆盖：

- sing-box 配置结构：VLESS Reality、Hysteria2、Trojan、Shadowsocks
- DNS：DoH、无 direct detour、IPv6
- 路由：geosite-cn / geoip-cn、规则集缺失回退
- 分享链接解析
- 更新版本判断、相同版本不提示
- 流量统计

## UI 测试

```bash
xcodebuild test -scheme MyVPUITests \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  CODE_SIGNING_ALLOWED=NO
```

覆盖：

- 首页、节点、订阅、设置四栏
- 订阅地址、刷新按钮、扫码入口
- 注入节点后选择、左滑删除
- 节点编辑器
- 分流设置
- 截图保存到 `.xcresult`

## CI

`.github/workflows/build.yml`：

1. 类型检查 Shared
2. 构建 / 恢复 Libbox
3. 单元测试
4. UI 冒烟测试
5. Release 构建
6. 打包未签名 IPA 并上传 artifact

## 真机验收

1. 用带 Network Extension 和 App Group 的证书签名
2. 安装后首页确认 App Group「可用」
3. 连接后诊断出现 `startTunnel` 六步日志
4. 检查国内站点直连、国外站点代理
5. 连接中切换分流，确认不重连
6. 扫描订阅二维码，确认自动刷新
