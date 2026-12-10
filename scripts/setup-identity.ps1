<#
    批量替换工程里的 Bundle ID / Team ID / App Group 占位符（Windows 版）

    用法:
      .\scripts\setup-identity.ps1 -BundleId com.mydomain.myvpn -TeamId ABCDE12345
      .\scripts\setup-identity.ps1 -BundleId com.mydomain.myvpn -TeamId ABCDE12345 -AppGroup group.com.mydomain.myvpn
#>
param(
    [Parameter(Mandatory = $true)][string]$BundleId,
    [Parameter(Mandatory = $true)][string]$TeamId,
    [string]$AppGroup = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($AppGroup)) {
    $AppGroup = "group.$BundleId"
}

$root = Split-Path -Parent $PSScriptRoot
$oldBundle = "com.yourname.myvpn"
$oldGroup = "group.com.yourname.myvpn"

$files = @(
    "project.yml",
    "Config\App.entitlements",
    "Config\Tunnel.entitlements",
    "Shared\AppGroup.swift"
)

foreach ($relative in $files) {
    $path = Join-Path $root $relative
    if (-not (Test-Path $path)) {
        Write-Host "跳过不存在的文件: $relative" -ForegroundColor DarkYellow
        continue
    }
    $content = Get-Content -Path $path -Raw -Encoding UTF8
    # 先替换更长的 App Group，避免被短串截断
    $content = $content.Replace($oldGroup, $AppGroup)
    $content = $content.Replace($oldBundle, $BundleId)
    $content = $content.Replace("YOUR_TEAM_ID", $TeamId)
    # 保持无 BOM 的 UTF-8，避免 Xcode / xcodegen 解析异常
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($path, $content, $utf8)
    Write-Host "已更新: $relative" -ForegroundColor Green
}

Write-Host ""
Write-Host "==> 剩余占位符检查（应无输出）" -ForegroundColor Cyan
$remaining = Select-String -Path (Join-Path $root "project.yml"),
    (Join-Path $root "Config\App.entitlements"),
    (Join-Path $root "Config\Tunnel.entitlements"),
    (Join-Path $root "Shared\AppGroup.swift") `
    -Pattern "com\.yourname\.myvpn|YOUR_TEAM_ID" -ErrorAction SilentlyContinue
if ($remaining) {
    $remaining | ForEach-Object { Write-Host $_.Line -ForegroundColor Red }
} else {
    Write-Host "  OK 已全部替换" -ForegroundColor Green
}

Write-Host ""
Write-Host "下一步:" -ForegroundColor Cyan
Write-Host "  1) ./scripts/build-libbox.sh     (需 macOS)"
Write-Host "  2) xcodegen generate"
Write-Host "  3) 在 Apple Developer 后台为两个 App ID 开启 Network Extensions 与 App Groups"
