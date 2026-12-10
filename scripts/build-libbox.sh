#!/usr/bin/env bash
# 在 macOS 上构建 Libbox.xcframework（sing-box 官方 gomobile 产物）。
# 官方 release 只提供 SFA/SFI/SFM 等成品，不提供 Libbox.xcframework，必须自行构建。
#
# 用法：
#   ./scripts/build-libbox.sh                # 默认版本 v1.14.8
#   SINGBOX_VERSION=v1.14.8 ./scripts/build-libbox.sh
#
# 依赖：Xcode 命令行工具、Go 1.23+
set -euo pipefail

VERSION="${SINGBOX_VERSION:-v1.14.8}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/Frameworks"
WORK_DIR="$(mktemp -d)"

echo "==> sing-box: $VERSION"
echo "==> 工作目录: $WORK_DIR"

cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

git clone --depth 1 --branch "$VERSION" https://github.com/SagerNet/sing-box.git "$WORK_DIR/sing-box"
cd "$WORK_DIR/sing-box"

echo "==> go version: $(go version)"

# sing-box 的 build_libbox 里 FindMobile() 检查的是 $GOPATH/bin/gobind，
# 并且用 $GOPATH/bin/gomobile 调用，所以必须装到 GOPATH/bin（不能设置 GOBIN）。
# 不带 @version，在模块内安装 => 使用 go.mod 锁定的版本，避免
# "binary is out of date" 的版本不匹配。
unset GOBIN
GO_BIN="$(go env GOPATH)/bin"
export PATH="$GO_BIN:$PATH"

echo "==> 安装 gomobile + gobind 到 $GO_BIN"
go install github.com/sagernet/gomobile/cmd/gomobile \
           github.com/sagernet/gomobile/cmd/gobind

ls -l "$GO_BIN" || true
command -v gomobile || { echo "!! gomobile 未安装" >&2; exit 1; }
command -v gobind   || { echo "!! gobind 未安装（build_libbox 会报 missing gomobile installation）" >&2; exit 1; }

echo "==> 开始编译 Libbox（只编 iOS 真机，约 8-12 分钟）"
# 不加 -platform 时 build_libbox 默认编
# ios,iossimulator,tvos,tvossimulator,macos 五个平台，耗时 5 倍以上。
# ipa 只需要真机 arm64，这里显式限定。
go run ./cmd/internal/build_libbox -target apple -platform ios

FRAMEWORK_PATH="$(find "$WORK_DIR/sing-box" -maxdepth 3 -type d -name 'Libbox.xcframework' | head -n 1)"
if [ -z "$FRAMEWORK_PATH" ]; then
  echo "!! 没有找到 Libbox.xcframework，请检查构建输出" >&2
  exit 1
fi

echo "==> 产物: $FRAMEWORK_PATH"
mkdir -p "$OUT_DIR"
rm -rf "$OUT_DIR/Libbox.xcframework"
cp -R "$FRAMEWORK_PATH" "$OUT_DIR/Libbox.xcframework"

echo "==> 已复制到 $OUT_DIR/Libbox.xcframework"
lipo -info "$OUT_DIR/Libbox.xcframework/ios-arm64/Libbox.framework/Libbox" 2>/dev/null || true
echo "完成。现在可以运行: xcodegen generate"
