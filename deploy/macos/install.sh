#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
COLLECTOR="$ROOT_DIR/collector/collector.mjs"
ENV_FILE="$HOME/.config/codex-quota-monitor/env"
RUNNER="$HOME/.local/bin/codex-quota-monitor-run"
PLIST="$HOME/Library/LaunchAgents/dev.rufus.codex-quota-monitor.plist"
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
if [[ ! -f "$ENV_FILE" ]]; then
  mkdir -p "$(dirname "$ENV_FILE")"
  cat > "$ENV_FILE" <<'ENV'
QUOTA_WORKER_URL=https://codex-quota-monitor.YOUR_SUBDOMAIN.workers.dev/api/ingest
QUOTA_INGEST_TOKEN=REPLACE_WITH_INGEST_TOKEN
ENV
  chmod 600 "$ENV_FILE"
  echo "已建立 $ENV_FILE；請填入 Worker URL 與 INGEST_TOKEN 後重跑。" >&2
  exit 1
fi

mkdir -p "$(dirname "$RUNNER")" "$(dirname "$PLIST")" "$HOME/Library/Logs"
cat > "$RUNNER" <<RUNNER
#!/bin/zsh
set -euo pipefail
set -a
source "$ENV_FILE"
set +a
export CODEX_BIN="$CODEX_BIN"
exec "$NODE_BIN" "$COLLECTOR"
RUNNER
chmod 700 "$RUNNER"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.rufus.codex-quota-monitor</string>
  <key>ProgramArguments</key>
  <array>
    <string>$RUNNER</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>900</integer>
  <key>StandardOutPath</key>
  <string>$HOME/Library/Logs/codex-quota-monitor.log</string>
  <key>StandardErrorPath</key>
  <string>$HOME/Library/Logs/codex-quota-monitor.error.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/dev.rufus.codex-quota-monitor"

echo "已安裝，每 15 分鐘同步一次。"
echo "狀態：launchctl print gui/$(id -u)/dev.rufus.codex-quota-monitor"
echo "Log：$HOME/Library/Logs/codex-quota-monitor.log"
