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
API = f"https://api.github.com/repos/{REPO}/releases/latest"
HEADERS = {
    "Accept": "application/vnd.github+json",
    "Authorization": f"Bearer {TOKEN}",
    "User-Agent": "myvpn-readme-stats",
}


def main() -> int:
    request = urllib.request.Request(API, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=30) as response:
        release = json.load(response)

    assets = release.get("assets", [])
    ios = next((a for a in assets if a["name"].lower().endswith(".ipa")), None)
    android = next((a for a in assets if a["name"].lower().endswith(".apk")), None)
    total = sum(int(asset.get("download_count", 0)) for asset in assets)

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
    print(f"Updated download stats from {release.get('tag_name')}: total={total}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
