#!/usr/bin/env python3
"""Deploy server/ to an authorized Ubuntu host without changing overseas-catalog.

Required env: DEPLOY_HOST, DEPLOY_USER, DEPLOY_PASS
Optional: PUBLIC_BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, CORS_ORIGINS
Secrets are never printed or stored in the repository.
"""
from __future__ import annotations

import io
import json
import os
import posixpath
import re
import secrets
import shlex
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

import paramiko

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "server"
HOST = os.environ["DEPLOY_HOST"]
USER = os.environ["DEPLOY_USER"]
PASSWORD = os.environ["DEPLOY_PASS"]
PUBLIC_BASE = os.environ.get("PUBLIC_BASE_URL", f"http://{HOST}/vpn").rstrip("/")
CORS_ORIGINS = os.environ.get("CORS_ORIGINS", f"http://{HOST}")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@myvpn.local")
STAMP = time.strftime("%Y%m%d-%H%M%S")
STAGE = f"/opt/myvpn-stage-{STAMP}"
CURRENT = "/opt/myvpn"
PREVIOUS = f"/opt/myvpn-pre-{STAMP}"
ARCHIVE = f"/tmp/myvpn-{STAMP}.tar.gz"
NGINX_BACKUP = f"/opt/backups/myvpn-nginx-{STAMP}.conf"
RESULT_PATH = ROOT / "_verify" / "deploy-result.json"
OSS_ENV_KEYS = ["OSS_ACCESS_KEY_ID", "OSS_ACCESS_KEY_SECRET", "OSS_BUCKET", "OSS_REGION", "OSS_ENDPOINT", "OSS_PREFIX"]


def load_oss_env():
    """Read OSS_* from process env, falling back to local gitignored _verify/oss.env. Never print values."""
    values = {}
    env_file = ROOT.parent / "_verify" / "oss.env"
    if env_file.is_file():
        for raw in env_file.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key in OSS_ENV_KEYS:
                values[key] = value.strip().strip('"').strip("'")
    for key in OSS_ENV_KEYS:
        if os.environ.get(key):
            values[key] = os.environ[key]
    values.setdefault("OSS_PREFIX", "feedback/")
    missing = [key for key in OSS_ENV_KEYS if key != "OSS_PREFIX" and not values.get(key)]
    if missing:
        raise RuntimeError("OSS env missing: " + ", ".join(missing))
    for key in OSS_ENV_KEYS:
        if any(ch in values.get(key, "") for ch in "\r\n\x00"):
            raise RuntimeError(f"invalid OSS env value for {key}")
    return values


def upsert_env_text(text, updates):
    """Replace/append KEY=value lines while preserving other settings; never log the returned text."""
    lines = text.splitlines()
    seen = set()
    output = []
    for line in lines:
        stripped = line.lstrip()
        if "=" in stripped and not stripped.startswith("#"):
            key = stripped.split("=", 1)[0].strip()
            if key in updates:
                if key in seen:
                    continue
                output.append(f"{key}={updates[key]}")
                seen.add(key)
                continue
        output.append(line)
    for key in OSS_ENV_KEYS:
        if key in updates and key not in seen:
            output.append(f"{key}={updates[key]}")
    return "\n".join(output) + ("\n" if output else "")


def run(ssh, command, timeout=180, check=True):
    print(f"\n$ {command}")
    _, stdout, stderr = ssh.exec_command(command, timeout=timeout)
    out = stdout.read().decode("utf-8", "replace")
    err = stderr.read().decode("utf-8", "replace")
    status = stdout.channel.recv_exit_status()
    if out.strip():
        print(out[-8000:])
    if err.strip():
        print(err[-4000:])
    if check and status != 0:
        raise RuntimeError(f"remote command failed ({status}): {command}")
    return status, out, err


def package():
    buffer = io.BytesIO()
    excluded = {"node_modules", "data", "coverage", "test-results", "playwright-report", ".env"}
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for path in sorted(SERVER.rglob("*")):
            relative = path.relative_to(SERVER)
            if any(part in excluded for part in relative.parts):
                continue
            if path.is_file():
                tar.add(path, arcname=relative.as_posix())
    return buffer.getvalue()


def put_env(sftp, path, admin_password, jwt_secret, oss_env):
    oss_lines = "".join(f"{key}={oss_env[key]}\n" for key in OSS_ENV_KEYS if oss_env.get(key))
    content = f"""NODE_ENV=production
HOST=127.0.0.1
PORT=7789
BASE_PATH=/vpn
PUBLIC_BASE_URL={PUBLIC_BASE}
DATABASE_PATH=./data/app.sqlite
JWT_SECRET={jwt_secret}
JWT_EXPIRES_IN=15m
REFRESH_TOKEN_DAYS=30
ADMIN_EMAIL={ADMIN_EMAIL}
ADMIN_PASSWORD={admin_password}
CORS_ORIGINS={CORS_ORIGINS}
RATE_LIMIT_MAX=300
LOGIN_RATE_LIMIT_MAX=5
BODY_LIMIT=1048576
PATCH_STORAGE_DIR=./data/patches
PATCH_MAX_BYTES=31457280
PATCH_MAX_UNCOMPRESSED_BYTES=104857600
LOG_LEVEL=info
{oss_lines}"""
    with sftp.open(path, "w") as handle:
        handle.write(content)


def nginx_config_with_include(original):
    begin = "# BEGIN MYVPN"
    end = "# END MYVPN"
    include = "    # BEGIN MYVPN\n    include /etc/nginx/sites-available/myvpn-locations.conf;\n    # END MYVPN"
    pattern = re.compile(r"\n[ \t]*# BEGIN MYVPN.*?# END MYVPN[^\n]*", re.S)
    if pattern.search(original):
        return pattern.sub("\n" + include, original, count=1)
    marker = "\n    location / {\n"
    if marker not in original:
        raise RuntimeError("Could not locate root location in nginx config; no change made")
    return original.replace(marker, "\n" + include + "\n" + marker, 1)


def main():
    previous_result = {}
    if RESULT_PATH.exists():
        try:
            previous_result = json.loads(RESULT_PATH.read_text(encoding="utf-8"))
        except Exception:
            previous_result = {}
    oss_env = load_oss_env()
    print("OSS env ready (values hidden): " + ", ".join(key for key in OSS_ENV_KEYS if oss_env.get(key)))
    payload = package()
    print(f"Packaged {len(payload) / 1024:.1f} KiB source")
    generated_password = os.environ.get("ADMIN_PASSWORD") or secrets.token_urlsafe(18)
    jwt_secret = secrets.token_urlsafe(48)
    created_env = False
    swapped = False
    nginx_changed = False

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(HOST, 22, USER, PASSWORD, timeout=20, banner_timeout=20, auth_timeout=20)
    try:
        run(ssh, "node --version && nginx -v && systemctl is-active overseas-catalog nginx")
        sftp = ssh.open_sftp()
        with sftp.open(ARCHIVE, "wb") as handle:
            handle.write(payload)
        run(ssh, f"rm -rf {shlex.quote(STAGE)} && mkdir -p {shlex.quote(STAGE)} && tar -xzf {shlex.quote(ARCHIVE)} -C {shlex.quote(STAGE)}")
        run(ssh, f"cd {shlex.quote(STAGE)} && npm ci --omit=dev", timeout=600)
        run(ssh, f"cd {shlex.quote(STAGE)} && npm test", timeout=300)

        _, env_check, _ = run(ssh, f"if [ -f {CURRENT}/.env ]; then echo existing; fi", check=False)
        if "existing" in env_check:
            run(ssh, f"cp -a {CURRENT}/.env {STAGE}/.env && mkdir -p {STAGE}/data && cp -a {CURRENT}/data/. {STAGE}/data/")
            # 既有 .env：保留其它配置，只更新/追加 OSS_* 六项（SFTP 直写，不经命令行/日志）
            with sftp.open(f"{STAGE}/.env", "r") as handle:
                existing_env = handle.read().decode("utf-8", "replace")
            updated_env = upsert_env_text(existing_env, oss_env)
            with sftp.open(f"{STAGE}/.env", "w") as handle:
                handle.write(updated_env)
            print("OSS env injected into existing remote .env: " + ", ".join(key for key in OSS_ENV_KEYS if key in oss_env))
        else:
            put_env(sftp, f"{STAGE}/.env", generated_password, jwt_secret, oss_env)
            run(ssh, f"mkdir -p {STAGE}/data/patches")
            created_env = True

        run(ssh, "id myvpn >/dev/null 2>&1 || useradd --system --home /opt/myvpn --shell /usr/sbin/nologin myvpn")
        run(ssh, f"chown -R root:root {STAGE} && chown -R myvpn:myvpn {STAGE}/data && chown root:myvpn {STAGE}/.env && chmod 0640 {STAGE}/.env")

        run(ssh, f"if [ -d {CURRENT} ]; then mv {CURRENT} {PREVIOUS}; fi; mv {STAGE} {CURRENT}")
        swapped = True
        run(ssh, f"cp {CURRENT}/deploy/myvpn-backend.service /etc/systemd/system/myvpn-backend.service && systemctl daemon-reload && systemctl enable myvpn-backend.service && systemctl restart myvpn-backend.service")

        run(ssh, f"mkdir -p /opt/backups && cp /etc/nginx/sites-available/overseas {NGINX_BACKUP}")
        run(ssh, f"cp {CURRENT}/deploy/nginx-myvpn-locations.conf /etc/nginx/sites-available/myvpn-locations.conf")
        with sftp.open("/etc/nginx/sites-available/overseas", "r") as handle:
            nginx_original = handle.read().decode("utf-8")
        nginx_updated = nginx_config_with_include(nginx_original)
        with sftp.open("/etc/nginx/sites-available/overseas", "w") as handle:
            handle.write(nginx_updated)
        nginx_changed = True
        run(ssh, "nginx -t && systemctl reload nginx")
        run(ssh, "curl --fail --silent --show-error http://127.0.0.1:7789/vpn/api/health")

        request = urllib.request.Request(PUBLIC_BASE + "/api/health", headers={"Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=20) as response:
            health = json.loads(response.read())
        if health.get("status") != "ok":
            raise RuntimeError(f"Unexpected public health response: {health}")

        result = dict(previous_result)
        result.update({
            "baseURL": PUBLIC_BASE,
            "adminURL": PUBLIC_BASE + "/admin/",
            "health": health,
            "newEnvironment": created_env or bool(previous_result.get("newEnvironment")),
            "previousRelease": PREVIOUS if swapped else None,
            "nginxBackup": NGINX_BACKUP if nginx_changed else None,
            "deployedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        })
        if created_env:
            result["adminEmail"] = ADMIN_EMAIL
            result["adminPassword"] = generated_password
        RESULT_PATH.parent.mkdir(exist_ok=True)
        RESULT_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nDEPLOY OK: {PUBLIC_BASE}/admin/")
        print(f"Credentials saved locally to {RESULT_PATH} (ignored by git)")
    except Exception as error:
        print(f"\nDEPLOY FAILED: {error}")
        if nginx_changed:
            try:
                run(ssh, f"cp {NGINX_BACKUP} /etc/nginx/sites-available/overseas && nginx -t && systemctl reload nginx", check=False)
            except Exception as rollback_error:
                print(f"nginx rollback warning: {rollback_error}")
        if swapped:
            try:
                run(ssh, f"systemctl stop myvpn-backend.service 2>/dev/null || true; rm -rf {CURRENT}-failed-{STAMP}; mv {CURRENT} {CURRENT}-failed-{STAMP}; if [ -d {PREVIOUS} ]; then mv {PREVIOUS} {CURRENT}; fi; systemctl restart myvpn-backend.service 2>/dev/null || true", check=False)
            except Exception as rollback_error:
                print(f"release rollback warning: {rollback_error}")
        raise
    finally:
        try:
            run(ssh, f"rm -f {ARCHIVE}", check=False)
        except Exception:
            pass
        ssh.close()


if __name__ == "__main__":
    main()
