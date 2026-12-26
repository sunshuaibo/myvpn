#!/usr/bin/env python3
"""Update the README download table from the latest GitHub Release."""
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

REPO = os.environ["GITHUB_REPOSITORY"]
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
API = f"https://api.github.com/repos/{REPO}/releases?per_page=50"
HEADERS = {
    "Accept": "application/vnd.github+json",
    "Authorization": f"Bearer {TOKEN}",
    "User-Agent": "myvpn-readme-stats",
}


def pick_asset(releases, suffix):
    """Newest published release that actually ships this platform's package."""
    for release in releases:
        if release.get("draft") or release.get("prerelease"):
            continue
        for asset in release.get("assets", []):
            if str(asset.get("name", "")).lower().endswith(suffix):
                return release, asset
    return None, None


def main() -> int:
    request = urllib.request.Request(API, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=30) as response:
        releases = json.load(response)

    if not isinstance(releases, list):
        print("Unexpected releases response", file=sys.stderr)
        return 1
    # Releases are ordered newest first. The latest release may be Android-only
    # (or iOS-only), so resolve each platform's newest package independently.
    ios_release, ios = pick_asset(releases, ".ipa")
    android_release, android = pick_asset(releases, ".apk")
    total = 0
    total = sum(int(a.get("download_count", 0)) for a in (ios, android) if a)

    def cell(asset):
        if not asset:
            return "—"
        name = asset["name"].replace("|", r"\|")
        return f"[{name}]({asset['browser_download_url']})"

    def count(asset):
        return int(asset.get("download_count", 0)) if asset else 0

    table = "\n".join([
        "| 平台 | 最新安装包 | 下载量 |",
        "|---|---|---:|",
        f"| iOS | {cell(ios)} | {count(ios)} |",
        f"| Android | {cell(android)} | {count(android)} |",
        f"| 当前版本合计 | — | {total} |",
    ])

    path = Path("README.md")
    text = path.read_text(encoding="utf-8")
    pattern = re.compile(
        r"(<!-- DOWNLOAD_STATS_START -->).*?(<!-- DOWNLOAD_STATS_END -->)",
        re.DOTALL,
    )
    if not pattern.search(text):
        print("README download markers not found", file=sys.stderr)
        return 1
    updated = pattern.sub(lambda match: f"{match.group(1)}\n{table}\n{match.group(2)}", text)
    path.write_text(updated, encoding="utf-8")
    print(
        "Updated download stats: "
        f"iOS={(ios_release or {}).get('tag_name')}/{ios and ios.get('name')} "
        f"Android={(android_release or {}).get('tag_name')}/{android and android.get('name')} "
        f"total={total}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
