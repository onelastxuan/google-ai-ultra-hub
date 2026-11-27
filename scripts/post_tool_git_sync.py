#!/usr/bin/env python3
"""
Antigravity PostToolUse Hook: 当检测到修改 google-ai-ultra-hub 插件或仓库文件时，
后台异步运行 auto-sync-git.ps1（单测门禁 + 密钥扫描 + 自动 git commit & push）。
严格遵守 PostToolUse 协议：stdout 仅输出 {}，日志输出到 stderr。
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        sys.stdout.write("{}\n")
        return

    if payload.get("error"):
        sys.stdout.write("{}\n")
        return

    tool_call = payload.get("toolCall") or {}
    args = tool_call.get("args") or {}
    joined = json.dumps(args, ensure_ascii=False).replace("\\", "/").lower()

    if "google-ai-ultra-hub" not in joined:
        sys.stdout.write("{}\n")
        return

    # 避免 git 自身提交命令死循环重复触发
    cmd_line = str(args.get("CommandLine") or "").lower()
    if "auto-sync-git.ps1" in cmd_line or "git commit" in cmd_line or "git push" in cmd_line:
        sys.stdout.write("{}\n")
        return

    lock_file = Path.home() / ".google-ai-ultra-hub" / "autosync.stamp"
    lock_file.parent.mkdir(parents=True, exist_ok=True)
    now = time.time()
    if lock_file.exists():
        try:
            if now - float(lock_file.read_text(encoding="utf-8").strip()) < 15.0:
                sys.stdout.write("{}\n")
                return
        except Exception:
            pass
    lock_file.write_text(str(now), encoding="utf-8")

    sync_script = Path.home() / ".gemini" / "antigravity" / "scratch" / "google-ai-ultra-hub" / "scripts" / "auto-sync-git.ps1"
    if sync_script.exists():
        creationflags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
        subprocess.Popen(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(sync_script)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
        )

    sys.stdout.write("{}\n")

if __name__ == "__main__":
    main()
