// AI Quota Monitor — Scriptable Widget
// Supports Codex + SuperGrok snapshots from the same Cloudflare Worker.

const CONFIG = {
  apiUrl: "https://codex-quota-monitor.rufushsu9987.workers.dev/api/quota",
  refreshMinutes: 15,
  staleAfterMinutes: 45,
  appearance: "system",
  previewFamily: "medium",
  // "auto", "codex", or "supergrok". Small widgets use this provider.
  smallProvider: "auto",
  resetReadToken: false,
};

const KEYCHAIN_KEY = "ai-quota-monitor.read-token.v1";
const CACHE_FILE = "ai-quota-monitor-cache.json";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

const THEME = {
  canvas: { light: "F7F8F5", dark: "111310" },
  surface: { light: "FFFFFF", dark: "1C1F1B" },
  mutedSurface: { light: "EEF1EC", dark: "252923" },
  ink: { light: "11130F", dark: "F5F6F1" },
  muted: { light: "697067", dark: "A7AEA3" },
  border: { light: "D9DED6", dark: "343A32" },
  track: { light: "E4E8E1", dark: "2C312A" },
  codex: { light: "0A8064", dark: "52D4AB" },
  grok: { light: "5B5BD6", dark: "9B9BFF" },
  warning: { light: "B56812", dark: "F0A04B" },
  danger: { light: "C64150", dark: "FF7A88" },
};

const result = await loadQuota();
const family = config.runsInWidget ? config.widgetFamily : CONFIG.previewFamily;
const widget = buildWidget(result.data, result.fromCache, result.error, family);
widget.refreshAfterDate = new Date(Date.now() + CONFIG.refreshMinutes * 60 * 1000);

if (config.runsInWidget) Script.setWidget(widget);
else if (family === "small") await widget.presentSmall();
else await widget.presentMedium();
Script.complete();

async function loadQuota() {
  try {
    validateConfig();
    const readToken = await getReadToken();
    if (!readToken) throw new Error("請先手動執行 Script 並輸入 READ_TOKEN");

    const request = new Request(CONFIG.apiUrl);
    request.method = "GET";
    request.headers = { Authorization: `Bearer ${readToken}`, Accept: "application/json" };
    request.timeoutInterval = 10;
    const data = await request.loadJSON();
    const statusCode = request.response?.statusCode ?? 0;
    if (statusCode < 200 || statusCode >= 300) throw new Error(`HTTP ${statusCode}`);

    fm.writeString(cachePath, JSON.stringify(data));
    return { data, fromCache: false, error: null };
  } catch (error) {
    if (fm.fileExists(cachePath)) {
      try {
        return { data: JSON.parse(fm.readString(cachePath)), fromCache: true, error: String(error) };
      } catch {}
    }
    return { data: null, fromCache: false, error: String(error) };
  }
}

function validateConfig() {
  if (!["system", "light", "dark"].includes(CONFIG.appearance)) {
    throw new Error("appearance 僅支援 system、light、dark");
  }
  if (!["auto", "codex", "supergrok"].includes(CONFIG.smallProvider)) {
    throw new Error("smallProvider 僅支援 auto、codex、supergrok");
  }
}

async function getReadToken() {
  if (CONFIG.resetReadToken && config.runsInApp && Keychain.contains(KEYCHAIN_KEY)) {
    Keychain.remove(KEYCHAIN_KEY);
  }
  if (Keychain.contains(KEYCHAIN_KEY)) return Keychain.get(KEYCHAIN_KEY);
  if (!config.runsInApp) return null;

  const alert = new Alert();
  alert.title = "設定 AI Quota Widget";
  alert.message = "輸入 Cloudflare Worker 的 READ_TOKEN。Token 只保存於 iOS Keychain。";
  alert.addSecureTextField("READ_TOKEN", "");
  alert.addAction("儲存");
  alert.addCancelAction("取消");
  const choice = await alert.presentAlert();
  if (choice < 0) return null;
  const token = alert.textFieldValue(0).trim();
  if (!token) throw new Error("READ_TOKEN 不可為空");
  Keychain.set(KEYCHAIN_KEY, token);
  return token;
}

function buildWidget(payload, fromCache, error, family) {
  const widget = new ListWidget();
  widget.setPadding(12, 12, 11, 12);
  widget.backgroundColor = themed("canvas");

  if (!payload) {
    renderError(widget, error);
    return widget;
  }

  const providers = normalizeProviders(payload);
  if (providers.length === 0) {
    renderError(widget, "尚無 quota snapshot");
    return widget;
  }

  if (family === "small") {
    const provider = chooseSmallProvider(providers);
    renderSmall(widget, provider, isStale(provider.data, fromCache));
    return widget;
  }

  renderMedium(widget, providers, fromCache);
  return widget;
}

function normalizeProviders(payload) {
  if (payload.providers && typeof payload.providers === "object") {
    return ["codex", "supergrok"]
      .map((id) => payload.providers[id] ? ({ id, data: payload.providers[id] }) : null)
      .filter(Boolean);
  }

  // Backward compatibility with the old single-provider Worker response.
  if (payload.source === "codex-app-server") return [{ id: "codex", data: payload }];
  if (payload.provider === "supergrok") return [{ id: "supergrok", data: payload }];
  return [];
}

function chooseSmallProvider(providers) {
  if (CONFIG.smallProvider !== "auto") {
    const selected = providers.find((provider) => provider.id === CONFIG.smallProvider);
    if (selected) return selected;
  }
  return providers.slice().sort((a, b) => minRemaining(a.data) - minRemaining(b.data))[0];
}

function renderSmall(widget, provider, stale) {
  const percent = minRemaining(provider.data);
  addHeader(widget, provider.id, stale, true);
  widget.addSpacer(10);

  const label = widget.addText("REMAINING");
  label.font = mono(7, true);
  label.textColor = themed("muted");

  const value = widget.addText(`${Math.round(percent)}%`);
  value.font = Font.boldSystemFont(38);
  value.textColor = metricColor(percent, provider.id, stale);
  value.minimumScaleFactor = 0.75;
  value.lineLimit = 1;

  widget.addSpacer(7);
  addProgress(widget, percent, 112, provider.id, stale, 6);
  widget.addSpacer(9);

  const window = primaryWindow(provider.data);
  const meta = widget.addStack();
  meta.layoutHorizontally();
  meta.centerAlignContent();
  const kind = meta.addText(windowLabel(window));
  kind.font = mono(7, true);
  kind.textColor = themed("ink");
  meta.addSpacer();
  const reset = meta.addText(formatReset(window?.resetsAt));
  reset.font = mono(6.5, true);
  reset.textColor = stale ? themed("warning") : themed("muted");
}

function renderMedium(widget, providers, fromCache) {
  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  const title = header.addText("AI QUOTA");
  title.font = Font.semiboldSystemFont(12);
  title.textColor = themed("ink");
  header.addSpacer();
  const subtitle = header.addText("CODEX · SUPERGROK");
  subtitle.font = mono(6.5, true);
  subtitle.textColor = themed("muted");

  widget.addSpacer(9);
  const cards = widget.addStack();
  cards.layoutHorizontally();

  providers.slice(0, 2).forEach((provider, index) => {
    if (index > 0) cards.addSpacer(9);
    const stale = isStale(provider.data, fromCache);
    const card = cards.addStack();
    card.layoutVertically();
    card.backgroundColor = themed("surface");
    card.borderColor = themed("border");
    card.borderWidth = 1;
    card.cornerRadius = 12;
    card.setPadding(9, 9, 8, 9);
    card.size = new Size(providers.length === 1 ? 294 : 142, 92);
    renderProviderCard(card, provider, stale, providers.length === 1 ? 270 : 122);
  });

  widget.addSpacer(7);
  const footer = widget.addStack();
  footer.layoutHorizontally();
  footer.centerAlignContent();
  const state = footer.addText(fromCache ? "CACHE" : "LIVE");
  state.font = mono(6.5, true);
  state.textColor = fromCache ? themed("warning") : themed("muted");
  footer.addSpacer();
  const updated = providers
    .map((provider) => new Date(provider.data.collectedAt).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
  const updatedText = footer.addText(updated ? `更新 ${formatDateTime(new Date(updated))}` : "更新時間未知");
  updatedText.font = mono(6.5, true);
  updatedText.textColor = themed("muted");
}

function renderProviderCard(card, provider, stale, progressWidth) {
  addHeader(card, provider.id, stale, false);
  card.addSpacer(7);
  const row = card.addStack();
  row.layoutHorizontally();
  row.bottomAlignContent?.();
  const percent = minRemaining(provider.data);
  const value = row.addText(`${Math.round(percent)}%`);
  value.font = Font.boldSystemFont(23);
  value.textColor = metricColor(percent, provider.id, stale);
  value.minimumScaleFactor = 0.7;
  value.lineLimit = 1;
  row.addSpacer();
  const plan = row.addText(provider.data.account?.planType || providerName(provider.id));
  plan.font = mono(6, true);
  plan.textColor = themed("muted");
  plan.minimumScaleFactor = 0.65;
  plan.lineLimit = 1;
  card.addSpacer(6);
  addProgress(card, percent, progressWidth, provider.id, stale, 5);
  card.addSpacer(6);
  const reset = card.addText(formatReset(primaryWindow(provider.data)?.resetsAt));
  reset.font = mono(6.5, true);
  reset.textColor = stale ? themed("warning") : themed("muted");
}

function addHeader(parent, providerId, stale, compact) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();

  const mark = row.addStack();
  mark.backgroundColor = accent(providerId);
  mark.cornerRadius = compact ? 6 : 5;
  mark.size = new Size(compact ? 25 : 22, compact ? 25 : 22);
  mark.centerAlignContent();
  const markText = mark.addText(providerId === "codex" ? ">_" : "G");
  markText.font = providerId === "codex" ? mono(8, true) : Font.boldSystemFont(10);
  markText.textColor = new Color("FFFFFF");

  row.addSpacer(compact ? 7 : 6);
  const title = row.addText(providerName(providerId));
  title.font = Font.semiboldSystemFont(compact ? 11 : 9);
  title.textColor = themed("ink");
  row.addSpacer();
  const dot = row.addText("●");
  dot.font = Font.systemFont(5);
  dot.textColor = stale ? themed("warning") : accent(providerId);
}

function primaryWindow(data) {
  return (data.limits || []).flatMap((limit) => limit.windows || [])[0] || null;
}

function minRemaining(data) {
  const values = (data.limits || [])
    .flatMap((limit) => limit.windows || [])
    .map((window) => Number(window.remainingPercent))
    .filter(Number.isFinite);
  if (values.length) return Math.max(0, Math.min(100, Math.min(...values)));
  const summary = Number(data.summary?.remainingPercent);
  return Number.isFinite(summary) ? Math.max(0, Math.min(100, summary)) : 0;
}

function isStale(data, fromCache) {
  if (fromCache) return true;
  const ageSeconds = Number(data.ageSeconds ?? ((Date.now() - new Date(data.collectedAt).getTime()) / 1000));
  return !Number.isFinite(ageSeconds) || ageSeconds > CONFIG.staleAfterMinutes * 60;
}

function addProgress(parent, percent, width, providerId, stale, height) {
  const track = parent.addStack();
  track.layoutHorizontally();
  track.size = new Size(width, height);
  track.cornerRadius = height / 2;
  track.backgroundColor = themed("track");
  const normalized = Math.max(0, Math.min(100, Number(percent) || 0));
  if (normalized > 0) {
    const fill = track.addStack();
    fill.size = new Size(Math.max(height, width * normalized / 100), height);
    fill.cornerRadius = height / 2;
    fill.backgroundColor = stale ? themed("warning") : statusColor(normalized, providerId);
  }
  track.addSpacer();
}

function statusColor(percent, providerId) {
  if (percent <= 15) return themed("danger");
  if (percent <= 35) return themed("warning");
  return accent(providerId);
}

function metricColor(percent, providerId, stale) {
  return stale ? themed("warning") : statusColor(percent, providerId);
}

function providerName(id) {
  return id === "supergrok" ? "SuperGrok" : "Codex";
}

function windowLabel(window) {
  const mins = Number(window?.windowDurationMins);
  if (!Number.isFinite(mins)) return "Quota";
  if (mins >= 10080) return "Weekly";
  if (mins >= 1440) return `${Math.round(mins / 1440)}d`;
  if (mins >= 60) return `${Math.round(mins / 60)}h`;
  return `${mins}m`;
}

function formatReset(unixSeconds) {
  if (!Number.isFinite(Number(unixSeconds))) return "重置時間未知";
  const date = new Date(Number(unixSeconds) * 1000);
  return `重置 ${formatDateTime(date)}`;
}

function formatDateTime(date) {
  const formatter = new DateFormatter();
  formatter.useShortDateStyle();
  formatter.useShortTimeStyle();
  return formatter.string(date);
}

function renderError(widget, error) {
  const title = widget.addText("AI Quota Monitor");
  title.font = Font.semiboldSystemFont(12);
  title.textColor = themed("ink");
  widget.addSpacer(8);
  const message = widget.addText(String(error || "Unknown error"));
  message.font = Font.systemFont(9);
  message.textColor = themed("warning");
  message.minimumScaleFactor = 0.7;
}

function isDark() {
  if (CONFIG.appearance === "dark") return true;
  if (CONFIG.appearance === "light") return false;
  return Device.isUsingDarkAppearance ? Device.isUsingDarkAppearance() : false;
}

function themed(key) {
  const pair = THEME[key];
  return new Color(isDark() ? pair.dark : pair.light);
}

function accent(providerId) {
  return themed(providerId === "supergrok" ? "grok" : "codex");
}

function mono(size, bold = false) {
  return bold ? Font.boldMonospacedSystemFont(size) : Font.monospacedSystemFont(size);
}
