#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
RUNCAT="$ROOT_DIR/collector/runcat.mjs"
RUNNER="$HOME/.local/bin/codex-runcat-usage-run"
PLIST="$HOME/Library/LaunchAgents/dev.rufus.codex-runcat-usage.plist"
NODE_BIN="$(command -v node || true)"
CODEX_BIN="$(command -v codex || true)"

if [[ -z "$NODE_BIN" ]]; then
  echo "找不到 node；請先安裝 Node.js 20+。" >&2
  exit 1
fi
if [[ -z "$CODEX_BIN" ]]; then
  echo "找不到 codex；請先安裝並登入 Codex CLI。" >&2
  exit 1
fi

mkdir -p "$(dirname "$RUNNER")" "$(dirname "$PLIST")" "$HOME/Library/Logs"

cat > "$RUNNER" <<RUNNER
#!/bin/zsh
set -euo pipefail
export CODEX_BIN="$CODEX_BIN"
exec "$NODE_BIN" "$RUNCAT"
RUNNER
chmod 700 "$RUNNER"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.rufus.codex-runcat-usage</string>
  <key>ProgramArguments</key>
  <array>
    <string>$RUNNER</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>900</integer>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/codex-runcat-usage.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/codex-runcat-usage.error.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/dev.rufus.codex-runcat-usage"

echo "已安裝 RunCat 本機額度同步，每 15 分鐘更新 ~/.codex/runcat-usage.json。"
echo "狀態：launchctl print gui/$(id -u)/dev.rufus.codex-runcat-usage"
