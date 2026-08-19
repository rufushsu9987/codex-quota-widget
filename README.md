# AI Quota Monitor

以 **Codex 官方本機 App Server RPC + Cloudflare Workers KV + iOS Scriptable Widget** 顯示 Codex 額度，並可額外加入 **SuperGrok** quota snapshot。

> 安全原則：`~/.codex/auth.json`、ChatGPT OAuth token、xAI/Grok session cookie 與 refresh token 永遠留在本機。Cloudflare 只收到剩餘百分比、重置時間、方案名稱與更新時間。

## 架構

```mermaid
flowchart LR
  A[Codex CLI 本機登入] --> B[collector.mjs\naccount/rateLimits/read]
  G[SuperGrok 使用量] --> H[supergrok.mjs\nmanual/external snapshot]
  B -->|sanitized snapshot + INGEST_TOKEN| C[Cloudflare Worker]
  H -->|sanitized snapshot + INGEST_TOKEN| C
  C --> D[(Workers KV\nCodex + SuperGrok)]
  E[iOS Scriptable Widget] -->|READ_TOKEN| C
```

- **Codex Collector**：啟動 `codex app-server`，完成 JSON-RPC initialize，再呼叫 `account/rateLimits/read`。
- **SuperGrok Collector**：接受剩餘百分比／已用百分比與可選重置時間，轉成相同 quota schema 後上傳。
- **Worker**：驗證獨立的 ingest/read bearer tokens，重新白名單化 payload，並依 provider 分開保存最新快照。
- **KV**：使用 `quota:codex:latest`、`quota:supergrok:latest`；舊版 `codex:quota:latest` 仍可讀取。
- **Scriptable**：`AIQuota.js` 可在 Medium widget 並排顯示 Codex + SuperGrok；Small widget 可選單一 provider 或自動顯示剩餘量較低者。

## 為什麼 SuperGrok 不是直接登入抓額度？

目前這個專案**不會保存或上傳 Grok/xAI 的登入 cookie、session token 或 OAuth credential**，也不依賴未公開的網站內部 endpoint。這樣可以避免 session 外洩，以及 xAI 網站更新後 collector 突然失效。

因此 SuperGrok 先採 provider adapter：你可以手動輸入官方介面顯示的剩餘量，或日後把可信任的本機資料來源接到 `createSuperGrokSnapshot()`。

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
npx wrangler kv namespace create QUOTA_KV
```

將 KV id 填入 `worker/wrangler.jsonc`，再生成權限分離的 token：

```bash
node ../scripts/generate-tokens.mjs
```

建立部署 secrets：

```bash
cat > .env.production <<'EOF_SECRETS'
INGEST_TOKEN=<INGEST_TOKEN>
READ_TOKEN=<READ_TOKEN>
EOF_SECRETS
chmod 600 .env.production

npm run check
npx wrangler deploy --dry-run --secrets-file .env.production
npx wrangler deploy --secrets-file .env.production
```

健康檢查：

```bash
curl https://codex-quota-monitor.<你的子網域>.workers.dev/healthz
```

新版會回報 `codex` 與 `supergrok` provider。

## 2. Codex Collector

```bash
cd collector
cp .env.example .env.local
set -a
source .env.local
set +a

QUOTA_DRY_RUN=1 node collector.mjs
node collector.mjs
```

Codex snapshot 仍使用官方 App Server `account/rateLimits/read`，既有排程不需要改。

## 3. SuperGrok Collector

最簡單的方式是使用官方介面可見的剩餘百分比：

```bash
cd collector

export QUOTA_WORKER_URL="https://codex-quota-monitor.<你的子網域>.workers.dev/api/ingest"
export QUOTA_INGEST_TOKEN="<INGEST_TOKEN>"
export SUPERGROK_REMAINING_PERCENT="72"
export SUPERGROK_PLAN="SuperGrok"

node supergrok.mjs
```

也可以使用已用百分比：

```bash
export SUPERGROK_USED_PERCENT="28"
node supergrok.mjs
```

可選欄位：

```bash
export SUPERGROK_RESETS_AT="2026-08-20T12:00:00+08:00"
export SUPERGROK_WINDOW_MINS="10080"
export SUPERGROK_LIMIT_NAME="Weekly pool"
```

先 dry-run：

```bash
QUOTA_DRY_RUN=1 node supergrok.mjs
```

> `SUPERGROK_RESETS_AT` 必須是 ISO 8601 日期時間；若官方介面沒有顯示 reset time，就不要填，Widget 會顯示「重置時間未知」。

## 4. 驗證 API

取得全部 provider：

```bash
curl \
  -H "Authorization: Bearer <READ_TOKEN>" \
  https://codex-quota-monitor.<你的子網域>.workers.dev/api/quota
```

只讀 Codex：

```bash
curl \
  -H "Authorization: Bearer <READ_TOKEN>" \
  "https://codex-quota-monitor.<你的子網域>.workers.dev/api/quota?provider=codex"
```

只讀 SuperGrok：

```bash
curl \
  -H "Authorization: Bearer <READ_TOKEN>" \
  "https://codex-quota-monitor.<你的子網域>.workers.dev/api/quota?provider=supergrok"
```

## 5. iOS Scriptable

### 原本 Codex-only Widget

`scriptable/CodexQuota.js` 保留，不影響既有使用者。

### 新版 Codex + SuperGrok Widget

1. 在 Scriptable 建立新 Script。
2. 貼上 `scriptable/AIQuota.js`。
3. 修改：

```javascript
apiUrl: "https://codex-quota-monitor.<你的子網域>.workers.dev/api/quota",
```

4. 手動執行一次，輸入 `READ_TOKEN`。
5. 加入 iOS Widget。

Medium：

```text
┌─────────────────────────────────┐
│ AI QUOTA       CODEX · SUPERGROK│
│ ┌─────────────┐ ┌─────────────┐ │
│ │ Codex   61% │ │SuperGrok 72%│ │
│ │ ███████░░░  │ │ ████████░░  │ │
│ └─────────────┘ └─────────────┘ │
└─────────────────────────────────┘
```

Small 預設 `smallProvider: "auto"`，會顯示剩餘百分比較低的 provider；也可固定：

```javascript
smallProvider: "codex"
```

或：

```javascript
smallProvider: "supergrok"
```

## macOS 每 15 分鐘同步 Codex

既有流程不變：

```bash
./deploy/macos/install.sh
```

SuperGrok 因目前採 manual/external snapshot，不建議無資料來源時每 15 分鐘重複上傳同一數字；只有取得新的官方 usage 時才更新。

## API

### `POST /api/ingest`

- Header：`Authorization: Bearer <INGEST_TOKEN>`
- Body：schema v1 JSON
- 支援 `provider: codex | supergrok`
- 支援來源：`codex-app-server`、`supergrok-manual`
- 限制：32 KiB

### `GET /api/quota`

- Header：`Authorization: Bearer <READ_TOKEN>`
- 無 query：回傳所有目前存在的 providers
- `?provider=codex`：只回 Codex
- `?provider=supergrok`：只回 SuperGrok
- Header：`Cache-Control: private, no-store`

### `GET /healthz`

公開健康檢查，不包含使用量資料。

## 安全檢查

- 不要把 `~/.codex/auth.json` 複製到 Scriptable、GitHub 或 Cloudflare。
- 不要把 Grok/xAI session cookie、OAuth token、refresh token 放進 Worker KV 或 Scriptable 原始碼。
- 不要讓 Cloudflare Worker 直接呼叫未公開的 ChatGPT 或 Grok website backend endpoint。
- `INGEST_TOKEN` 與 `READ_TOKEN` 必須不同，並至少使用 32-byte random token。
- `.dev.vars`、`.env*`、logs 不要 commit。
- 若手機遺失，立即輪替 `READ_TOKEN`。
- Cloudflare KV 為 eventual consistency，適合 quota dashboard，不適合強一致計費阻擋。

## 測試

```bash
cd collector
npm test

cd ../worker
npm run check
```

新增的 `supergrok.test.mjs` 會驗證 remaining/used percent、reset time 與 schema normalization。
