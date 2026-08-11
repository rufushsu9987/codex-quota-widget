#!/bin/zsh
set -euo pipefail

PLIST="$HOME/Library/LaunchAgents/dev.rufus.codex-runcat-usage.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST" "$HOME/.local/bin/codex-runcat-usage-run"
echo "已移除 RunCat 本機額度排程；~/.codex/runcat-usage.json 保留。"
