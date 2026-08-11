# Codex Quota Monitor

以 **Codex 官方本機 App Server RPC + Cloudflare Workers KV + iOS Scriptable Widget** 顯示 Codex 額度。

> 安全原則：`~/.codex/auth.json`、ChatGPT OAuth token 與 refresh token 永遠留在本機。Cloudflare 只收到剩餘百分比、重置時間、方案名稱與更新時間。

## 架構

```mermaid
flowchart LR
  A[Codex CLI 本機登入] --> B[collector.mjs\naccount/rateLimits/read]
  B -->|sanitized snapshot + INGEST_TOKEN| C[Cloudflare Worker]
  C --> D[(Workers KV)]
  E[iOS Scriptable Widget] -->|READ_TOKEN| C
```

- **Collector**：啟動 `codex app-server`，完成 JSON-RPC initialize，再呼叫 `account/rateLimits/read`。
- **Worker**：驗證獨立的 ingest/read bearer tokens，重新白名單化 payload，保存最新快照。
- **KV**：適合這種低頻寫入、高頻讀取資料；跨區可能短暫讀到舊值，因此 Widget 會顯示資料新鮮度。
- **Scriptable**：15 分鐘後允許 iOS 更新，但實際刷新時間仍由 iOS 決定；請以 `更新時間` 判斷新鮮度。

## 需求

- Node.js 20+
- 已安裝並登入的 Codex CLI：`codex login status`
- Cloudflare 帳號
- iPhone/iPad 安裝 Scriptable

## 1. 建立 Cloudflare Worker

```bash
cd worker
npm install
npx wrangler login

# 建立 KV，複製輸出的 id 到 wrangler.jsonc
npx wrangler kv namespace create QUOTA_KV
```

修改 `worker/wrangler.jsonc`：

```jsonc
"id": "剛才輸出的 KV namespace id"
```

生成兩組權限分離的 token：

```bash
node ../scripts/generate-tokens.mjs
```

記下輸出的 `INGEST_TOKEN` 與 `READ_TOKEN`，建立不進版控的部署 secret 檔：

```bash
cat > .env.production <<'EOF_SECRETS'
INGEST_TOKEN=<剛才產生的 INGEST_TOKEN>
READ_TOKEN=<剛才產生的 READ_TOKEN>
EOF_SECRETS
chmod 600 .env.production

npm run check
npx wrangler deploy --dry-run --secrets-file .env.production
npx wrangler deploy --secrets-file .env.production
```

首次部署同時設定兩個 required secrets，可避免逐一 `secret put` 時另一個 required secret 尚未存在。部署完成後可刪除 `.env.production`，並將兩組 token 保存到密碼管理器。

部署後會得到：

```text
https://codex-quota-monitor.<你的 workers.dev 子網域>.workers.dev
```

健康檢查：

```bash
curl https://codex-quota-monitor.<你的子網域>.workers.dev/healthz
```

## 2. 測試本機 Collector

```bash
cd collector
cp .env.example .env.local
```

Node 不會自動載入 `.env.local`，先以 shell export：

```bash
set -a
source .env.local
set +a

# 先確認只讀取得成功，不上傳
QUOTA_DRY_RUN=1 node collector.mjs

# 正式上傳
node collector.mjs
```

Collector 只負責 Cloudflare 同步，不會改寫 RunCat 的本機資料。若要讓 RunCat Neo 使用同一套 App Server 額度讀取邏輯，另外安裝獨立的本機排程：

```bash
./deploy/macos/install-runcat.sh
```

它只會寫入 `~/.codex/runcat-usage.json`，每 15 分鐘更新一次，常規 `Codex` 額度會排在其他 bucket 前面。

驗證 Worker：

```bash
curl \
  -H "Authorization: Bearer <READ_TOKEN>" \
  https://codex-quota-monitor.<你的子網域>.workers.dev/api/quota
```

## 3. macOS 每 15 分鐘自動同步

建立只有自己可讀的設定檔：

```bash
mkdir -p ~/.config/codex-quota-monitor
cat > ~/.config/codex-quota-monitor/env <<'EOF_ENV'
QUOTA_WORKER_URL=https://codex-quota-monitor.<你的子網域>.workers.dev/api/ingest
QUOTA_INGEST_TOKEN=<INGEST_TOKEN>
EOF_ENV
chmod 600 ~/.config/codex-quota-monitor/env
```

安裝 LaunchAgent：

```bash
./deploy/macos/install.sh
```

檢查：

```bash
launchctl print gui/$(id -u)/dev.rufus.codex-quota-monitor
tail -f ~/Library/Logs/codex-quota-monitor.log
```

若 Mac 睡眠，排程不會持續執行；喚醒後下一次排程會更新。Widget 會將超過 45 分鐘的快照標示為舊資料。

## 4. 安裝 Scriptable Widget

1. 在 Scriptable 建立新 Script。
2. 貼上 `scriptable/CodexQuota.js`。
3. 修改最上方的 Worker URL：

```javascript
apiUrl: "https://codex-quota-monitor.<你的子網域>.workers.dev/api/quota",
```

4. 在 Scriptable App 內**手動執行一次**，輸入 `READ_TOKEN`。程式會將它加密保存到 iOS Keychain，不會寫進 Script 原始碼。
5. 在 iOS 主畫面加入 Scriptable Widget，選擇此 Script。
   - **Small**：單格小視窗，顯示最短額度視窗的剩餘百分比、狀態、進度與重置時間。
   - **Medium**：顯示最多兩個額度視窗與整體更新時間。

Widget 視覺採用獨立的 Codex-inspired system：依 `appearance` 設定支援系統、淺色與深色模式，使用冷色表面、深色文字、淡色邊框與藍色元件；左上使用黑底白色 `>_` 的 terminal mark，參考 terminal icon 幾何但不直接使用官方 Logo 或 UI 素材。

Small 的重置倒數採短格式並放在重置日期時間的下一行，避免在單格寬度中被截斷；常規 Codex 額度視窗會標示為 `每週視窗`，並優先顯示。

`READ_TOKEN` 只能讀取額度快照；它仍應視為 secret，但即使外洩，也不等同於 ChatGPT/Codex 登入憑證。輪替時先執行 `wrangler secret put READ_TOKEN`，再把 Script 頂端 `resetReadToken` 暫時改為 `true`、手動執行輸入新 token，完成後改回 `false`。

## Linux / WSL 排程

範例位於 `deploy/linux/`。複製到 `~/.config/systemd/user/`，修正 `ExecStart`、`CODEX_BIN` 後：

```bash
systemctl --user daemon-reload
systemctl --user enable --now codex-quota-monitor.timer
systemctl --user list-timers | grep codex-quota
```

WSL 必須啟用 systemd，且 Windows/WSL 未執行時不會同步。若你主要在 Mac 使用 Codex，建議只裝 macOS LaunchAgent，避免兩台機器同時覆寫同一快照。

## API

### `POST /api/ingest`

- Header：`Authorization: Bearer <INGEST_TOKEN>`
- Body：Collector 產生的 schema v1 JSON
- 限制：32 KiB；Worker 會再次白名單化欄位

### `GET /api/quota`

- Header：`Authorization: Bearer <READ_TOKEN>`
- 回傳：最新快照與 `ageSeconds`
- Header：`Cache-Control: private, no-store`

### `GET /healthz`

公開健康檢查，不包含使用量資料。

## 安全檢查

- 不要把 `~/.codex/auth.json` 複製到 Scriptable、GitHub、Cloudflare secret 或任何第三方服務。
- 不要讓 Cloudflare Worker 直接呼叫未公開的 ChatGPT backend endpoint。
- `INGEST_TOKEN` 與 `READ_TOKEN` 必須不同，並至少使用 32-byte random token。
- `.dev.vars`、`.env*`、logs 不要 commit。
- 若手機遺失，立即輪替 `READ_TOKEN`；Script 本身不含 token，但 Keychain 仍屬該裝置的敏感資料。
- Cloudflare KV 為 eventual consistency；對 15 分鐘刷新頻率而言通常足夠，但不適合拿來做即時強一致計費阻擋。

## 常見錯誤

### `Codex RPC account/rateLimits/read 失敗`

先確認：

```bash
codex --version
codex login status
```

Codex App Server schema 會隨 CLI 版本更新；建議先更新 Codex CLI，再重試。

### LaunchAgent 找不到 `codex`

重新執行 `deploy/macos/install.sh`。安裝器會記錄當下 `node` 與 `codex` 的絕對路徑，避免 launchd 的 PATH 與互動式 shell 不同。

### Widget 沒有準時每 15 分鐘更新

`refreshAfterDate` 只代表「最早可更新時間」，不是保證。iOS 會依電量、使用頻率等條件決定真正刷新時機；因此 Widget 以 Collector 的 `collectedAt` 顯示資料是否過舊。
