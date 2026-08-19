#!/usr/bin/env node
import { pathToFileURL } from "node:url";

const UPLOAD_TIMEOUT_MS = Number(process.env.QUOTA_UPLOAD_TIMEOUT_MS ?? 15_000);

function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function integerOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
}

export function createSuperGrokSnapshot({
  remainingPercent,
  usedPercent,
  resetsAt = null,
  windowDurationMins = null,
  planType = "SuperGrok",
  limitName = "SuperGrok",
  collectedAt = new Date(),
} = {}) {
  const normalizedRemaining = clampPercent(
    remainingPercent ?? (usedPercent === undefined ? null : 100 - Number(usedPercent)),
  );

  if (normalizedRemaining === null) {
    throw new Error("請設定 SUPERGROK_REMAINING_PERCENT 或 SUPERGROK_USED_PERCENT（0-100）");
  }

  const normalizedReset = integerOrNull(resetsAt);
  const normalizedWindow = integerOrNull(windowDurationMins);

  return {
    schemaVersion: 1,
    provider: "supergrok",
    source: "supergrok-manual",
    collectedAt: collectedAt.toISOString(),
    account: { planType },
    summary: {
      remainingPercent: normalizedRemaining,
      reached: normalizedRemaining <= 0,
    },
    resetCredits: { availableCount: null },
    limits: [
      {
        limitId: "supergrok",
        limitName,
        planType,
        rateLimitReachedType: normalizedRemaining <= 0 ? "quota_exhausted" : null,
        spendControlReached: null,
        windows: [
          {
            kind: "primary",
            usedPercent: 100 - normalizedRemaining,
            remainingPercent: normalizedRemaining,
            windowDurationMins: normalizedWindow,
            resetsAt: normalizedReset,
          },
        ],
        credits: null,
        individualLimit: null,
      },
    ],
  };
}

export function snapshotFromEnv(env = process.env) {
  const resetsAt = env.SUPERGROK_RESETS_AT
    ? Math.floor(new Date(env.SUPERGROK_RESETS_AT).getTime() / 1000)
    : null;

  if (env.SUPERGROK_RESETS_AT && !Number.isFinite(resetsAt)) {
    throw new Error("SUPERGROK_RESETS_AT 必須是有效 ISO 8601 日期時間");
  }

  return createSuperGrokSnapshot({
    remainingPercent: env.SUPERGROK_REMAINING_PERCENT,
    usedPercent: env.SUPERGROK_USED_PERCENT,
    resetsAt,
    windowDurationMins: env.SUPERGROK_WINDOW_MINS,
    planType: env.SUPERGROK_PLAN || "SuperGrok",
    limitName: env.SUPERGROK_LIMIT_NAME || "SuperGrok",
  });
}

async function uploadSnapshot(snapshot) {
  const endpoint = process.env.QUOTA_WORKER_URL;
  const token = process.env.QUOTA_INGEST_TOKEN;

  if (!endpoint) throw new Error("缺少 QUOTA_WORKER_URL");
  if (!token) throw new Error("缺少 QUOTA_INGEST_TOKEN");

  const url = new URL(endpoint);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("QUOTA_WORKER_URL 必須使用 HTTPS（本機測試除外）");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(snapshot),
      signal: controller.signal,
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`Worker 回傳 HTTP ${response.status}: ${body.slice(0, 500)}`);
    }
    return body ? JSON.parse(body) : { ok: true };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const snapshot = snapshotFromEnv();

  if (process.env.QUOTA_DRY_RUN === "1") {
    console.log(JSON.stringify(snapshot, null, 2));
    return;
  }

  const result = await uploadSnapshot(snapshot);
  console.log(JSON.stringify({
    ok: true,
    provider: "supergrok",
    collectedAt: snapshot.collectedAt,
    remainingPercent: snapshot.summary.remainingPercent,
    worker: result,
  }));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((error) => {
    console.error(`[supergrok-quota-monitor] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
