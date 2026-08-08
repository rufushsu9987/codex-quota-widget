// Codex Quota Monitor — Scriptable Widget
// Codex-inspired interface only; no official OpenAI brand assets are embedded.
// READ_TOKEN 保存於 iOS Keychain；絕對不要貼入 ~/.codex/auth.json 或 ChatGPT OAuth token。

const CONFIG = {
  apiUrl: "https://codex-quota-monitor.rufushsu9987.workers.dev/api/quota",
  refreshMinutes: 15,
  staleAfterMinutes: 45,

  // "system"、"light" 或 "dark"
  appearance: "system",

  // Scriptable App 內手動執行時的預覽尺寸
  // "small" 或 "medium"
  previewFamily: "small",

  // 要重新輸入 READ_TOKEN 時改成 true，
  // 執行一次後再改回 false
  resetReadToken: false,
};

// ─────────────────────────────────────────────
// Codex-inspired visual system
// ─────────────────────────────────────────────

const THEME = {
  canvasTop: {
    light: "F8F8F4",
    dark: "0D0E0C",
  },
  canvasBottom: {
    light: "EEEFEA",
    dark: "151714",
  },

  surface: {
    light: "FFFFFC",
    dark: "1A1C19",
  },
  surfaceMuted: {
    light: "F1F3EF",
    dark: "20231F",
  },
  codeSurface: {
    light: "EAF1F4",
    dark: "18242A",
  },

  ink: {
    light: "10110F",
    dark: "F4F4EF",
  },
  muted: {
    light: "686C65",
    dark: "A9ADA4",
  },
  faint: {
    light: "969A92",
    dark: "777C74",
  },

  border: {
    light: "D9DCD4",
    dark: "30342F",
  },
  track: {
    light: "E3E6DF",
    dark: "2A2E29",
  },

  terminalBackground: {
    light: "10110F",
    dark: "F1F2EC",
  },
  terminalInk: {
    light: "F7F7F2",
    dark: "11120F",
  },

  accent: {
    light: "0A8064",
    dark: "52D4AB",
  },
  accentSoft: {
    light: "E1F2EB",
    dark: "17372E",
  },

  warning: {
    light: "B56812",
    dark: "F0A04B",
  },
  warningSoft: {
    light: "F7E9D6",
    dark: "3B2917",
  },

  danger: {
    light: "C64150",
    dark: "FF7A88",
  },
  dangerSoft: {
    light: "F8E0E4",
    dark: "3B1E23",
  },
};

// ─────────────────────────────────────────────
// Storage
// ─────────────────────────────────────────────

const KEYCHAIN_KEY =
  "codex-quota-monitor.read-token.v1";

const CACHE_FILE =
  "codex-quota-monitor-cache.json";

const fm = FileManager.local();

const cachePath = fm.joinPath(
  fm.documentsDirectory(),
  CACHE_FILE
);

// ─────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────

const result = await loadQuota();

const family = config.runsInWidget
  ? config.widgetFamily
  : CONFIG.previewFamily;

const widget = buildWidget(
  result.data,
  result.fromCache,
  result.error,
  family
);

widget.refreshAfterDate = new Date(
  Date.now() +
    CONFIG.refreshMinutes * 60 * 1000
);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (family === "small") {
  await widget.presentSmall();
} else {
  await widget.presentMedium();
}

Script.complete();

// ─────────────────────────────────────────────
// API
// ─────────────────────────────────────────────

async function loadQuota() {
  try {
    validateConfig();

    const readToken =
      await getReadToken();

    if (!readToken) {
      throw new Error(
        "請先在 Scriptable App 中手動執行一次，將 READ_TOKEN 存入 Keychain"
      );
    }

    const request =
      new Request(CONFIG.apiUrl);

    request.method = "GET";

    request.headers = {
      Authorization:
        `Bearer ${readToken}`,
      Accept: "application/json",
    };

    request.timeoutInterval = 10;

    const data =
      await request.loadJSON();

    const statusCode =
      request.response?.statusCode ?? 0;

    if (
      statusCode < 200 ||
      statusCode >= 300
    ) {
      throw new Error(
        `HTTP ${statusCode}`
      );
    }

    fm.writeString(
      cachePath,
      JSON.stringify(data)
    );

    return {
      data,
      fromCache: false,
      error: null,
    };
  } catch (error) {
    if (fm.fileExists(cachePath)) {
      try {
        return {
          data: JSON.parse(
            fm.readString(cachePath)
          ),
          fromCache: true,
          error: String(error),
        };
      } catch {}
    }

    return {
      data: null,
      fromCache: false,
      error: String(error),
    };
  }
}

function validateConfig() {
  if (
    CONFIG.apiUrl.includes(
      "YOUR_SUBDOMAIN"
    )
  ) {
    throw new Error(
      "請先設定 apiUrl"
    );
  }

  if (
    ![
      "system",
      "light",
      "dark",
    ].includes(CONFIG.appearance)
  ) {
    throw new Error(
      "appearance 僅支援 system、light 或 dark"
    );
  }
}

// ─────────────────────────────────────────────
// Token
// ─────────────────────────────────────────────

async function getReadToken() {
  if (
    CONFIG.resetReadToken &&
    config.runsInApp &&
    Keychain.contains(
      KEYCHAIN_KEY
    )
  ) {
    Keychain.remove(
      KEYCHAIN_KEY
    );
  }

  if (
    Keychain.contains(
      KEYCHAIN_KEY
    )
  ) {
    return Keychain.get(
      KEYCHAIN_KEY
    );
  }

  if (!config.runsInApp) {
    return null;
  }

  const alert =
    new Alert();

  alert.title =
    "設定 Codex Quota Widget";

  alert.message =
    "輸入 Cloudflare Worker 的 READ_TOKEN。Token 會加密保存於 iOS Keychain，不會寫入 Script 原始碼。";

  alert.addSecureTextField(
    "READ_TOKEN",
    ""
  );

  alert.addAction("儲存");
  alert.addCancelAction("取消");

  const choice =
    await alert.presentAlert();

  if (choice < 0) {
    return null;
  }

  const token =
    alert
      .textFieldValue(0)
      .trim();

  if (!token) {
    throw new Error(
      "READ_TOKEN 不可為空"
    );
  }

  Keychain.set(
    KEYCHAIN_KEY,
    token
  );

  return token;
}

// ─────────────────────────────────────────────
// Widget
// ─────────────────────────────────────────────

function buildWidget(
  data,
  fromCache,
  error,
  family
) {
  const isSmall =
    family === "small";

  const widget =
    new ListWidget();

  widget.setPadding(
    11,
    isSmall ? 11 : 13,
    10,
    isSmall ? 11 : 13
  );

  applyWidgetBackground(
    widget
  );

  if (!data) {
    renderError(
      widget,
      error,
      isSmall
    );

    return widget;
  }

  const windows =
    flattenWindows(data);

  const ageSeconds = Number(
    data.ageSeconds ??
      secondsSince(
        data.collectedAt
      )
  );

  const stale =
    fromCache ||
    !Number.isFinite(
      ageSeconds
    ) ||
    ageSeconds >
      CONFIG
        .staleAfterMinutes *
        60;

  const regularWindows =
    windows.filter(
      isRegularWindow
    );

  const remaining =
    minRemaining(
      regularWindows.length > 0
        ? regularWindows
        : windows
    );

  if (
    windows.length === 0
  ) {
    renderEmpty(
      widget,
      isSmall
    );

    return widget;
  }

  if (isSmall) {
    renderSmall(
      widget,
      windows[0],
      stale
    );

    return widget;
  }

  renderMedium(
    widget,
    data,
    windows,
    remaining,
    stale
  );

  return widget;
}

// ─────────────────────────────────────────────
// Small Widget
// ─────────────────────────────────────────────

function renderSmall(
  widget,
  window,
  stale
) {
  const percent =
    clampPercent(
      window.remainingPercent
    );

  addBrandHeader(
    widget,
    percent,
    stale,
    true
  );

  widget.addSpacer(8);

  // > quota.5h

  const command =
    widget.addStack();

  command.layoutHorizontally();
  command.centerAlignContent();

  const prompt =
    command.addText(
      "> quota."
    );

  prompt.font =
    monoFont(7, true);

  prompt.textColor =
    themeColor("accent");

  const key =
    command.addText(
      windowSlug(window)
    );

  key.font =
    monoFont(7, true);

  key.textColor =
    themeColor("muted");

  command.addSpacer();

  const remainingLabel =
    command.addText(
      "REMAINING"
    );

  remainingLabel.font =
    monoFont(6, true);

  remainingLabel.textColor =
    themeColor("faint");

  widget.addSpacer(1);

  // Percent

  const metric =
    widget.addStack();

  metric.layoutHorizontally();
  metric.bottomAlignContent();

  const value =
    metric.addText(
      `${Math.round(
        percent
      )}%`
    );

  value.font =
    Font.boldSystemFont(34);

  value.textColor =
    metricColor(
      percent,
      stale
    );

  value.minimumScaleFactor =
    0.75;

  value.lineLimit = 1;

  metric.addSpacer();

  // Window meta

  const windowMeta =
    metric.addStack();

  windowMeta.layoutVertically();

  const label =
    windowMeta.addText(
      windowLabel(window)
    );

  label.font =
    monoFont(7, true);

  label.textColor =
    themeColor("ink");

  label.lineLimit = 1;

  label.minimumScaleFactor =
    0.7;

  windowMeta.addSpacer(2);

  const source =
    windowMeta.addText(
      "CODEX LIMIT"
    );

  source.font =
    monoFont(5.5, true);

  source.textColor =
    themeColor("faint");

  widget.addSpacer(5);

  addProgressBar(
    widget,
    percent,
    111,
    stale,
    6
  );

  widget.addSpacer(7);

  addSmallResetFooter(
    widget,
    window.resetsAt,
    stale
  );
}

// ─────────────────────────────────────────────
// Medium Widget
// ─────────────────────────────────────────────

function renderMedium(
  widget,
  data,
  windows,
  remaining,
  stale
) {
  addBrandHeader(
    widget,
    remaining,
    stale,
    false
  );

  widget.addSpacer(7);

  const visibleWindows =
    windows.slice(0, 2);

  const cardWidth =
    visibleWindows.length === 1
      ? 294
      : 142;

  const cards =
    widget.addStack();

  cards.layoutHorizontally();

  visibleWindows.forEach(
    (window, index) => {
      if (index > 0) {
        cards.addSpacer(9);
      }

      const card =
        cards.addStack();

      card.layoutVertically();

      card.backgroundColor =
        themeColor(
          "surface",
          0.96
        );

      card.borderColor =
        themeColor(
          "border",
          0.9
        );

      card.borderWidth = 1;
      card.cornerRadius = 12;

      card.setPadding(
        8,
        9,
        7,
        9
      );

      card.size =
        new Size(
          cardWidth,
          78
        );

      renderWindowCard(
        card,
        window,
        stale,
        cardWidth - 20
      );
    }
  );

  widget.addSpacer(6);

  addMediumFooter(
    widget,
    data,
    windows.length,
    stale
  );
}

// ─────────────────────────────────────────────
// Header
// ─────────────────────────────────────────────

function addBrandHeader(
  parent,
  percent,
  stale,
  compact
) {
  const row =
    parent.addStack();

  row.layoutHorizontally();
  row.centerAlignContent();

  addTerminalMark(
    row,
    compact
  );

  row.addSpacer(
    compact ? 6 : 7
  );

  const identity =
    row.addStack();

  identity.layoutVertically();

  const title =
    identity.addText(
      "Codex"
    );

  title.font =
    Font.semiboldSystemFont(
      compact ? 10 : 11
    );

  title.textColor =
    themeColor("ink");

  title.lineLimit = 1;

  identity.addSpacer(
    compact ? 1 : 2
  );

  const subtitle =
    identity.addText(
      "QUOTA MONITOR"
    );

  subtitle.font =
    monoFont(
      compact ? 5.5 : 6,
      true
    );

  subtitle.textColor =
    themeColor("faint");

  row.addSpacer();

  addStatusBadge(
    row,
    percent,
    stale,
    compact
  );
}

// ─────────────────────────────────────────────
// Quota Card
// ─────────────────────────────────────────────

function renderWindowCard(
  card,
  window,
  stale,
  progressWidth
) {
  const percent =
    clampPercent(
      window.remainingPercent
    );

  const top =
    card.addStack();

  top.layoutHorizontally();
  top.centerAlignContent();

  // code badge

  const command =
    top.addStack();

  command.layoutHorizontally();
  command.centerAlignContent();

  command.backgroundColor =
    themeColor(
      "codeSurface"
    );

  command.cornerRadius = 5;

  command.setPadding(
    2,
    5,
    2,
    5
  );

  const prompt =
    command.addText(">");

  prompt.font =
    monoFont(6, true);

  prompt.textColor =
    themeColor("accent");

  command.addSpacer(2);

  const code =
    command.addText(
      windowSlug(window)
        .toUpperCase()
    );

  code.font =
    monoFont(6.5, true);

  code.textColor =
    themeColor("ink");

  top.addSpacer();

  const percentText =
    top.addText(
      `${Math.round(
        percent
      )}%`
    );

  percentText.font =
    Font.boldSystemFont(22);

  percentText.textColor =
    metricColor(
      percent,
      stale
    );

  percentText.lineLimit = 1;

  percentText.minimumScaleFactor =
    0.72;

  card.addSpacer(5);

  addProgressBar(
    card,
    percent,
    progressWidth,
    stale,
    5
  );

  card.addSpacer(6);

  // reset footer

  const footer =
    card.addStack();

  footer.layoutHorizontally();
  footer.centerAlignContent();

  const clock =
    footer.addImage(
      SFSymbol.named(
        "clock"
      ).image
    );

  clock.imageSize =
    new Size(7, 7);

  clock.tintColor =
    stale
      ? themeColor(
          "warning"
        )
      : themeColor(
          "faint"
        );

  footer.addSpacer(4);

  const countdown =
    footer.addText(
      formatResetCountdown(
        window.resetsAt,
        true
      )
    );

  countdown.font =
    monoFont(6.5, true);

  countdown.textColor =
    stale
      ? themeColor(
          "warning"
        )
      : themeColor(
          "muted"
        );

  countdown.lineLimit = 1;

  countdown.minimumScaleFactor =
    0.7;

  footer.addSpacer();

  const date =
    footer.addText(
      formatResetDate(
        window.resetsAt,
        true
      )
    );

  date.font =
    monoFont(6, true);

  date.textColor =
    themeColor("faint");

  date.lineLimit = 1;

  date.minimumScaleFactor =
    0.7;
}

// ─────────────────────────────────────────────
// Small Footer
// ─────────────────────────────────────────────

function addSmallResetFooter(
  parent,
  unixSeconds,
  stale
) {
  const row =
    parent.addStack();

  row.layoutHorizontally();
  row.centerAlignContent();

  const iconBox =
    row.addStack();

  iconBox.layoutHorizontally();
  iconBox.centerAlignContent();

  iconBox.backgroundColor =
    stale
      ? themeColor(
          "warningSoft"
        )
      : themeColor(
          "surfaceMuted"
        );

  iconBox.cornerRadius = 5;

  iconBox.setPadding(
    3,
    4,
    3,
    4
  );

  const clock =
    iconBox.addImage(
      SFSymbol.named(
        "clock"
      ).image
    );

  clock.imageSize =
    new Size(7, 7);

  clock.tintColor =
    stale
      ? themeColor(
          "warning"
        )
      : themeColor(
          "accent"
        );

  iconBox.addSpacer(3);

  const countdown =
    iconBox.addText(
      formatResetCountdown(
        unixSeconds,
        true
      )
    );

  countdown.font =
    monoFont(6.5, true);

  countdown.textColor =
    stale
      ? themeColor(
          "warning"
        )
      : themeColor(
          "ink"
        );

  countdown.lineLimit = 1;

  row.addSpacer();

  const resetDate =
    row.addText(
      formatResetDate(
        unixSeconds,
        true
      )
    );

  resetDate.font =
    monoFont(6.5, true);

  resetDate.textColor =
    themeColor("muted");

  resetDate.lineLimit = 1;

  resetDate.minimumScaleFactor =
    0.7;
}

// ─────────────────────────────────────────────
// Medium Footer
// ─────────────────────────────────────────────

function addMediumFooter(
  parent,
  data,
  windowCount,
  stale
) {
  const footer =
    parent.addStack();

  footer.layoutHorizontally();
  footer.centerAlignContent();

  const plan =
    footer.addText(
      planLabel(
        data.account?.planType
      )
    );

  plan.font =
    monoFont(6.5, true);

  plan.textColor =
    themeColor("muted");

  footer.addSpacer(4);

  const separator =
    footer.addText("·");

  separator.font =
    monoFont(6.5, true);

  separator.textColor =
    themeColor("faint");

  footer.addSpacer(4);

  const count =
    footer.addText(
      `${windowCount} WINDOW${
        windowCount === 1
          ? ""
          : "S"
      }`
    );

  count.font =
    monoFont(6.5, true);

  count.textColor =
    themeColor("faint");

  footer.addSpacer();

  const dot =
    footer.addText("●");

  dot.font =
    Font.systemFont(5);

  dot.textColor =
    stale
      ? themeColor(
          "warning"
        )
      : themeColor(
          "accent"
        );

  footer.addSpacer(4);

  const updated =
    footer.addText(
      `${
        stale
          ? "CACHE · "
          : ""
      }${formatUpdated(
        data.collectedAt
      )}`
    );

  updated.font =
    monoFont(6.5, true);

  updated.textColor =
    stale
      ? themeColor(
          "warning"
        )
      : themeColor(
          "muted"
        );
}

// ─────────────────────────────────────────────
// Progress
// ─────────────────────────────────────────────

function addProgressBar(
  parent,
  percent,
  width,
  stale = false,
  height = 6
) {
  const normalized =
    clampPercent(percent);

  const track =
    parent.addStack();

  track.layoutHorizontally();

  track.size =
    new Size(
      width,
      height
    );

  track.cornerRadius =
    height / 2;

  track.backgroundColor =
    themeColor("track");

  if (normalized > 0) {
    const fill =
      track.addStack();

    fill.size =
      new Size(
        Math.max(
          height,
          width *
            normalized /
            100
        ),
        height
      );

    fill.cornerRadius =
      height / 2;

    fill.backgroundColor =
      stale
        ? themeColor(
            "warning"
          )
        : statusColor(
            normalized
          );
  }

  track.addSpacer();
}

// ─────────────────────────────────────────────
// Terminal Icon
// ─────────────────────────────────────────────

function addTerminalMark(parent, compact = false) {
  // Small Widget 使用 25，Medium Widget 使用 27
  const size = compact ? 25 : 27;

  const mark = parent.addStack();
  mark.layoutHorizontally();
  mark.centerAlignContent();

  mark.size = new Size(size, size);
  mark.backgroundColor = themeColor("terminalBackground");
  mark.cornerRadius = compact ? 8 : 9;
  mark.setPadding(0, 0, 0, 0);

  mark.addSpacer();

  const glyph = mark.addText(">_");

  // 改用 iOS 原生等寬粗體，避免 Menlo 字型尺寸異常
  glyph.font = Font.boldMonospacedSystemFont(
    compact ? 11 : 12
  );

  glyph.textColor = themeColor("terminalInk");
  glyph.lineLimit = 1;

  // 不允許 Scriptable 再把字縮小
  glyph.minimumScaleFactor = 1;

  mark.addSpacer();
}

// ─────────────────────────────────────────────
// Status Badge
// ─────────────────────────────────────────────

function addStatusBadge(
  parent,
  percent,
  stale,
  compact = false
) {
  const normalized =
    clampPercent(percent);

  const badge =
    parent.addStack();

  badge.layoutHorizontally();
  badge.centerAlignContent();

  badge.backgroundColor =
    stale
      ? themeColor(
          "warningSoft"
        )
      : statusSoftColor(
          normalized
        );

  badge.cornerRadius =
    compact ? 6 : 7;

  badge.setPadding(
    compact ? 3 : 4,
    compact ? 6 : 7,
    compact ? 3 : 4,
    compact ? 6 : 7
  );

  const dot =
    badge.addText("●");

  dot.font =
    Font.systemFont(
      compact ? 5 : 5.5
    );

  dot.textColor =
    stale
      ? themeColor(
          "warning"
        )
      : statusColor(
          normalized
        );

  badge.addSpacer(
    compact ? 3 : 4
  );

  const text =
    badge.addText(
      stale
        ? "STALE"
        : statusCode(
            normalized
          )
    );

  text.font =
    monoFont(
      compact ? 6 : 6.5,
      true
    );

  text.textColor =
    stale
      ? themeColor(
          "warning"
        )
      : statusColor(
          normalized
        );
}

// ─────────────────────────────────────────────
// Empty
// ─────────────────────────────────────────────

function renderEmpty(
  widget,
  isSmall
) {
  addTerminalMark(
    widget,
    isSmall
  );

  widget.addSpacer(
    isSmall ? 10 : 12
  );

  const command =
    widget.addText(
      "> quota.list"
    );

  command.font =
    monoFont(
      isSmall ? 8 : 9,
      true
    );

  command.textColor =
    themeColor("accent");

  widget.addSpacer(6);

  const title =
    widget.addText(
      "No quota windows"
    );

  title.font =
    Font.semiboldSystemFont(
      isSmall ? 14 : 16
    );

  title.textColor =
    themeColor("ink");

  widget.addSpacer(4);

  const detail =
    widget.addText(
      "目前沒有可顯示的 Codex 額度資料。\n請稍後重新整理。"
    );

  detail.font =
    Font.systemFont(
      isSmall ? 9 : 10
    );

  detail.textColor =
    themeColor("muted");

  detail.lineLimit = 3;
}

// ─────────────────────────────────────────────
// Error
// ─────────────────────────────────────────────

function renderError(
  widget,
  error,
  isSmall
) {
  const top =
    widget.addStack();

  top.layoutHorizontally();
  top.centerAlignContent();

  addTerminalMark(
    top,
    isSmall
  );

  top.addSpacer(7);

  const label =
    top.addText(
      "Codex / quota"
    );

  label.font =
    monoFont(
      isSmall ? 7 : 8,
      true
    );

  label.textColor =
    themeColor("muted");

  widget.addSpacer(
    isSmall ? 10 : 12
  );

  const status =
    widget.addStack();

  status.layoutHorizontally();
  status.centerAlignContent();

  const warning =
    status.addImage(
      SFSymbol.named(
        "exclamationmark.triangle.fill"
      ).image
    );

  warning.imageSize =
    new Size(
      isSmall ? 14 : 16,
      isSmall ? 14 : 16
    );

  warning.tintColor =
    themeColor("warning");

  status.addSpacer(6);

  const title =
    status.addText(
      "Quota fetch failed"
    );

  title.font =
    Font.semiboldSystemFont(
      isSmall ? 13 : 15
    );

  title.textColor =
    themeColor("ink");

  title.lineLimit = 1;

  title.minimumScaleFactor =
    0.7;

  widget.addSpacer(7);

  const detail =
    widget.addText(
      cleanErrorMessage(
        error
      )
    );

  detail.font =
    monoFont(
      isSmall ? 6.5 : 7.5
    );

  detail.textColor =
    themeColor("muted");

  detail.lineLimit =
    isSmall ? 3 : 2;

  detail.minimumScaleFactor =
    0.7;

  widget.addSpacer();

  const hint =
    widget.addText(
      "Run once in Scriptable to verify READ_TOKEN"
    );

  hint.font =
    monoFont(
      isSmall ? 5.5 : 6.5,
      true
    );

  hint.textColor =
    themeColor("faint");

  hint.lineLimit = 1;

  hint.minimumScaleFactor =
    0.65;
}

// ─────────────────────────────────────────────
// Quota helpers
// ─────────────────────────────────────────────

function flattenWindows(
  data
) {
  const windows = [];

  for (
    const limit of
    data.limits ?? []
  ) {
    for (
      const window of
      limit.windows ?? []
    ) {
      windows.push({
        ...window,
        limitName:
          limit.limitName,
        limitId:
          limit.limitId,
      });
    }
  }

  return windows.sort(
    (a, b) => {
      const priority =
        windowPriority(a) -
        windowPriority(b);

      if (priority !== 0) {
        return priority;
      }

      const duration =
        Number(
          a.windowDurationMins ??
            Infinity
        ) -
        Number(
          b.windowDurationMins ??
            Infinity
        );

      if (duration !== 0) {
        return duration;
      }

      return (
        clampPercent(
          a.remainingPercent
        ) -
        clampPercent(
          b.remainingPercent
        )
      );
    }
  );
}

function windowPriority(
  window
) {
  if (
    isRegularWindow(window)
  ) {
    return 0;
  }

  if (!window.limitName) {
    return 1;
  }

  return 2;
}

function isRegularWindow(
  window
) {
  return (
    String(
      window.limitId ?? ""
    ).toLowerCase() ===
    "codex"
  );
}

function minRemaining(
  windows
) {
  const values =
    windows
      .map(
        (item) =>
          Number(
            item.remainingPercent
          )
      )
      .filter(
        Number.isFinite
      )
      .map(
        clampPercent
      );

  return values.length
    ? Math.min(...values)
    : 0;
}

// 這裡會正確分辨
// 5 小時 / 每週

function windowLabel(
  window
) {
  const mins =
    Number(
      window.windowDurationMins
    );

  if (mins === 300) {
    return "5 小時視窗";
  }

  if (
    mins === 10_080
  ) {
    return "每週視窗";
  }

  if (
    Number.isFinite(mins) &&
    mins < 60
  ) {
    return `${mins} 分鐘視窗`;
  }

  if (
    Number.isFinite(mins) &&
    mins % 1_440 === 0
  ) {
    return `${
      mins / 1_440
    } 天視窗`;
  }

  if (
    Number.isFinite(mins) &&
    mins % 60 === 0
  ) {
    return `${
      mins / 60
    } 小時視窗`;
  }

  if (window.limitName) {
    return String(
      window.limitName
    );
  }

  return (
    window.kind ===
    "secondary"
      ? "次要視窗"
      : "主要視窗"
  );
}

function windowSlug(
  window
) {
  const mins =
    Number(
      window.windowDurationMins
    );

  if (mins === 300) {
    return "5h";
  }

  if (
    mins === 10_080
  ) {
    return "weekly";
  }

  if (
    Number.isFinite(mins) &&
    mins < 60
  ) {
    return `${mins}m`;
  }

  if (
    Number.isFinite(mins) &&
    mins % 1_440 === 0
  ) {
    return `${
      mins / 1_440
    }d`;
  }

  if (
    Number.isFinite(mins) &&
    mins % 60 === 0
  ) {
    return `${
      mins / 60
    }h`;
  }

  if (window.kind) {
    return String(
      window.kind
    ).toLowerCase();
  }

  return "limit";
}

// ─────────────────────────────────────────────
// Theme
// ─────────────────────────────────────────────

function applyWidgetBackground(
  widget
) {
  const gradient =
    new LinearGradient();

  gradient.colors = [
    themeColor("canvasTop"),
    themeColor(
      "canvasBottom"
    ),
  ];

  gradient.locations = [
    0,
    1,
  ];

  gradient.startPoint =
    new Point(0, 0);

  gradient.endPoint =
    new Point(1, 1);

  widget.backgroundGradient =
    gradient;
}

function themeColor(
  name,
  alpha = 1
) {
  const token =
    THEME[name];

  if (!token) {
    throw new Error(
      `Unknown theme color: ${name}`
    );
  }

  const light =
    new Color(
      token.light,
      alpha
    );

  const dark =
    new Color(
      token.dark,
      alpha
    );

  if (
    CONFIG.appearance ===
    "light"
  ) {
    return light;
  }

  if (
    CONFIG.appearance ===
    "dark"
  ) {
    return dark;
  }

  return Color.dynamic(
    light,
    dark
  );
}

// ─────────────────────────────────────────────
// Fonts
// ─────────────────────────────────────────────

function monoFont(
  size,
  bold = false
) {
  return new Font(
    bold
      ? "Menlo-Bold"
      : "Menlo",
    size
  );
}

// ─────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────

function clampPercent(
  value
) {
  const number =
    Number(value);

  if (
    !Number.isFinite(number)
  ) {
    return 0;
  }

  return Math.max(
    0,
    Math.min(
      100,
      number
    )
  );
}

function metricColor(
  percent,
  stale
) {
  if (stale) {
    return themeColor(
      "ink"
    );
  }

  if (percent <= 30) {
    return statusColor(
      percent
    );
  }

  return themeColor(
    "ink"
  );
}

function formatResetDate(
  unixSeconds,
  compact
) {
  const timestamp =
    Number(unixSeconds);

  if (
    !Number.isFinite(
      timestamp
    )
  ) {
    return "TIME N/A";
  }

  const date =
    new Date(
      timestamp * 1000
    );

  if (
    !Number.isFinite(
      date.getTime()
    )
  ) {
    return "TIME N/A";
  }

  const formatter =
    new DateFormatter();

  formatter.locale =
    "zh_TW";

  const includeYear =
    date.getFullYear() !==
    new Date().getFullYear();

  formatter.dateFormat =
    includeYear
      ? compact
        ? "yyyy/MM/dd HH:mm"
        : "yyyy/MM/dd EEE HH:mm"
      : compact
        ? "MM/dd HH:mm"
        : "MM/dd EEE HH:mm";

  return formatter.string(
    date
  );
}

function formatResetCountdown(
  unixSeconds,
  compact = false
) {
  const timestamp =
    Number(unixSeconds);

  if (
    !Number.isFinite(
      timestamp
    )
  ) {
    return "TIME N/A";
  }

  const totalMinutes =
    Math.ceil(
      (
        timestamp * 1000 -
        Date.now()
      ) /
        60_000
    );

  if (
    totalMinutes <= 0
  ) {
    return compact
      ? "reset now"
      : "即將重置";
  }

  const days =
    Math.floor(
      totalMinutes /
        1_440
    );

  const hours =
    Math.floor(
      (
        totalMinutes %
        1_440
      ) / 60
    );

  const minutes =
    totalMinutes % 60;

  if (compact) {
    if (days > 0) {
      return hours > 0
        ? `${days}d ${hours}h`
        : `${days}d`;
    }

    if (hours > 0) {
      return minutes > 0
        ? `${hours}h ${minutes}m`
        : `${hours}h`;
    }

    return `${Math.max(
      1,
      minutes
    )}m`;
  }

  if (days > 0) {
    return hours > 0
      ? `${days} 天 ${hours} 小時後`
      : `${days} 天後`;
  }

  if (hours > 0) {
    return minutes > 0
      ? `${hours} 小時 ${minutes} 分後`
      : `${hours} 小時後`;
  }

  return `${Math.max(
    1,
    minutes
  )} 分鐘後`;
}

function formatUpdated(
  iso
) {
  const date =
    new Date(iso);

  if (
    !Number.isFinite(
      date.getTime()
    )
  ) {
    return "UPDATE N/A";
  }

  const formatter =
    new DateFormatter();

  formatter.locale =
    "zh_TW";

  formatter.dateFormat =
    "HH:mm";

  return `${
    formatter.string(date)
  } UPDATED`;
}

function secondsSince(
  iso
) {
  const timestamp =
    Date.parse(iso);

  return Number.isFinite(
    timestamp
  )
    ? Math.max(
        0,
        Math.floor(
          (
            Date.now() -
            timestamp
          ) / 1000
        )
      )
    : Infinity;
}

function planLabel(
  planType
) {
  const plan =
    String(
      planType ??
        "ChatGPT"
    ).trim();

  return plan
    ? plan.toUpperCase()
    : "CHATGPT";
}

function cleanErrorMessage(
  error
) {
  return String(
    error ??
      "Unknown error"
  )
    .replace(
      /^Error:\s*/i,
      ""
    )
    .replace(
      /\s+/g,
      " "
    )
    .slice(
      0,
      140
    );
}

// ─────────────────────────────────────────────
// Status
// ─────────────────────────────────────────────

function statusCode(
  percent
) {
  if (percent <= 10) {
    return "LOW";
  }

  if (percent <= 30) {
    return "WATCH";
  }

  return "READY";
}

function statusColor(
  percent
) {
  if (percent <= 10) {
    return themeColor(
      "danger"
    );
  }

  if (percent <= 30) {
    return themeColor(
      "warning"
    );
  }

  return themeColor(
    "accent"
  );
}

function statusSoftColor(
  percent
) {
  if (percent <= 10) {
    return themeColor(
      "dangerSoft"
    );
  }

  if (percent <= 30) {
    return themeColor(
      "warningSoft"
    );
  }

  return themeColor(
    "accentSoft"
  );
}