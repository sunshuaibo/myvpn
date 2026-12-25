# MyVPN Android

与 iOS 版共用同一套节点、订阅和免费节点后台的 Android 客户端。

## 已实现

- Jetpack Compose 深色界面，四栏：首页 / 节点 / 订阅 / 设置
- `VpnService` + sing-box `libbox.aar`，无需 root
- VLESS Reality（含 `xtls-rprx-vision`、uTLS chrome、pbk/sid/sni）
- VMess、Trojan、Shadowsocks、Hysteria2
- Base64 分享链接订阅、VMess Base64 JSON、Clash YAML `proxies`
- 平台免费节点：启动节点页自动拉取，显示「平台免费」，不可编辑/删除
- 规则 / 全局 / 直连
- 二维码扫描导入订阅
- 中英双语，跟随系统或手动切换
- GitHub Releases 更新检查
- Android 8.0+（minSdk 26），arm64-v8a / x86_64

## 构建

### 1. 环境

- JDK 17
- Android SDK Platform 35、Build-Tools 35.0.0
- NDK 27.2.12479018
- Gradle 8.10.2
- Go 1.27（只用于编译 Libbox）

### 2. 编译 Libbox

```bash
git clone --depth 1 --branch v1.14.8 https://github.com/SagerNet/sing-box.git
cd sing-box
export ANDROID_HOME=/path/to/Android/Sdk
export ANDROID_NDK_HOME=$ANDROID_HOME/ndk/27.2.12479018
export CGO_LDFLAGS="-lc++_shared"
go run ./cmd/internal/build_libbox -target android -platform android/arm64,android/amd64
```

把生成的 `libbox.aar` 放到 `android/app/libs/`，并把 NDK 的
`libc++_shared.so` 放到 `android/app/src/main/jniLibs/<abi>/`。

### 3. 签名与打包

`android/keystore.properties`（不要提交）：

```properties
storeFile=keystore/myvpn-release.jks
storePassword=...
keyAlias=myvpn
keyPassword=...
```

```bash
cd android
./gradlew :app:assembleRelease
```

产物：`app/build/outputs/apk/release/app-release.apk`

## 当前限制

- 流量统计已接入 Libbox command client；核心未启动时显示 0 B/s
- 手动添加节点目前只提供 VLESS 表单；完整协议请用订阅导入
- 分流切换后需要重连生效，尚未做 iOS 那种热重载
- 自动连接 Wi‑Fi 尚未接入

## 发布

- GitHub Release: https://github.com/sunshuaibo/myvpn/releases/tag/v1.0.14
- APK: `MyVPN-1.0.14-android.apk`
- APK SHA-256: `9cec6e2c247fc7d0e24392bab7ea62e9e8d245f9ea2346ff3d1739ddf61d1aa5`
