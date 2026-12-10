#!/usr/bin/env bash
# 批量替换工程里的 Bundle ID / Team ID / App Group 占位符
#
# 用法:
#   ./scripts/setup-identity.sh <bundleId> <teamId> [appGroup]
# 示例:
#   ./scripts/setup-identity.sh com.mydomain.myvpn ABCDE12345
#   ./scripts/setup-identity.sh com.mydomain.myvpn ABCDE12345 group.com.mydomain.myvpn
set -euo pipefail

NEW_BUNDLE="${1:-}"
TEAM="${2:-}"
if [ -z "$NEW_BUNDLE" ] || [ -z "$TEAM" ]; then
  echo "用法: $0 <bundleId> <teamId> [appGroup]" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

NEW_GROUP="${3:-group.$NEW_BUNDLE}"
OLD_BUNDLE="com.yourname.myvpn"
OLD_GROUP="group.com.yourname.myvpn"

FILES=(
  "project.yml"
  "Config/App.entitlements"
  "Config/Tunnel.entitlements"
  "Shared/AppGroup.swift"
)

for file in "${FILES[@]}"; do
  if [ ! -f "$file" ]; then
    echo "跳过不存在的文件: $file"
    continue
  fi
  # 先替换更长的 App Group，避免被短串截断
  sed -i.bak \
    -e "s|${OLD_GROUP}|${NEW_GROUP}|g" \
    -e "s|${OLD_BUNDLE}|${NEW_BUNDLE}|g" \
    -e "s|YOUR_TEAM_ID|${TEAM}|g" \
    "$file"
  rm -f "${file}.bak"
  echo "已更新: $file"
done

echo
echo "==> 替换结果"
grep -rn "${NEW_BUNDLE}\|${NEW_GROUP}\|${TEAM}" \
  project.yml Config/*.entitlements Shared/AppGroup.swift || true

echo
echo "剩余占位符检查（应为空）："
grep -rn "com.yourname.myvpn\|YOUR_TEAM_ID" \
  project.yml Config/*.entitlements Shared/AppGroup.swift || echo "  ✔ 已全部替换"

echo
echo "下一步："
echo "  1) ./scripts/build-libbox.sh"
echo "  2) xcodegen generate"
echo "  3) 在 Apple Developer 后台为两个 App ID 开启 Network Extensions 与 App Groups"
