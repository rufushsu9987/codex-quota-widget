#!/bin/zsh
set -euo pipefail
PLIST="$HOME/Library/LaunchAgents/dev.rufus.codex-quota-monitor.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST" "$HOME/.local/bin/codex-quota-monitor-run"
echo "已移除 launchd 排程；設定檔與 logs 保留。"
