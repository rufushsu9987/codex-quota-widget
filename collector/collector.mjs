#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const REQUEST_TIMEOUT_MS = Number(process.env.CODEX_RPC_TIMEOUT_MS ?? 20_000);
const UPLOAD_TIMEOUT_MS = Number(process.env.QUOTA_UPLOAD_TIMEOUT_MS ?? 15_000);
const CODEX_BIN = process.env.CODEX_BIN || "codex";

class CodexRpcClient {
  constructor(command = CODEX_BIN) {
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = "";
    this.closed = false;

    this.child = spawn(command, ["app-server"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    this.child.on("error", (error) => this.failAll(error));
    this.child.on("exit", (code, signal) => {
      this.closed = true;
      if (this.pending.size > 0) {
        const detail = this.stderr.trim().slice(-1_500);
        this.failAll(
          new Error(
            `codex app-server 已結束（code=${code ?? "null"}, signal=${signal ?? "null"}）` +
              (detail ? `\n${detail}` : ""),
          ),
        );
      }
    });

    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => {
      this.stderr = `${this.stderr}${chunk}`.slice(-8_000);
    });

    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => this.handleLine(line));
  }

  handleLine(line) {
    if (!line.trim()) return;

    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }

    if (message.id === undefined || message.id === null) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;

    clearTimeout(pending.timer);
    this.pending.delete(message.id);

    if (message.error) {
      pending.reject(
        new Error(
          `Codex RPC ${pending.method} 失敗：${message.error.message ?? JSON.stringify(message.error)}`,
        ),
      );
      return;
    }

    pending.resolve(message.result);
  }

  request(method, params) {
    if (this.closed) return Promise.reject(new Error("codex app-server 已關閉"));

    const id = this.nextId++;
    const payload = { method, id };
    if (params !== undefined) payload.params = params;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex RPC ${method} 超過 ${REQUEST_TIMEOUT_MS}ms 未回應`));
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer, method });
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  notify(method, params) {
    const payload = { method };
    if (params !== undefined) payload.params = params;
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  failAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  close() {
    if (this.closed) return;
    this.child.stdin.end();
    setTimeout(() => {
      if (!this.closed) this.child.kill("SIGTERM");
    }, 250).unref();
  }
}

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

function stringOrNull(value, maxLength = 120) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

function normalizeWindow(kind, raw) {
  if (!raw || typeof raw !== "object") return null;
  const usedPercent = clampPercent(raw.usedPercent);
  if (usedPercent === null) return null;

  return {
    kind,
    usedPercent,
    remainingPercent: 100 - usedPercent,
    windowDurationMins: integerOrNull(raw.windowDurationMins),
    resetsAt: integerOrNull(raw.resetsAt),
  };
}

function normalizeCredits(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    hasCredits: Boolean(raw.hasCredits),
    unlimited: Boolean(raw.unlimited),
    balance: stringOrNull(raw.balance, 64),
  };
}

function normalizeIndividualLimit(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    limit: stringOrNull(raw.limit, 64),
    used: stringOrNull(raw.used, 64),
    remainingPercent: clampPercent(raw.remainingPercent),
    resetsAt: integerOrNull(raw.resetsAt),
  };
}

function normalizeLimit(raw, fallbackLimitId = null) {
  if (!raw || typeof raw !== "object") return null;

  const windows = [
    normalizeWindow("primary", raw.primary),
    normalizeWindow("secondary", raw.secondary),
  ].filter(Boolean);

  if (windows.length === 0 && !raw.individualLimit && !raw.credits) return null;

  return {
    limitId: stringOrNull(raw.limitId, 100) ?? stringOrNull(fallbackLimitId, 100),
    limitName: stringOrNull(raw.limitName, 120),
    planType: stringOrNull(raw.planType, 40),
    rateLimitReachedType: stringOrNull(raw.rateLimitReachedType, 80),
    spendControlReached:
      typeof raw.spendControlReached === "boolean" ? raw.spendControlReached : null,
    windows,
    credits: normalizeCredits(raw.credits),
    individualLimit: normalizeIndividualLimit(raw.individualLimit),
  };
}

export function normalizeRateLimits(result, collectedAt = new Date()) {
  if (!result || typeof result !== "object") {
    throw new Error("account/rateLimits/read 回傳格式不正確");
  }

  const limits = [];
  const byLimitId = result.rateLimitsByLimitId;

  if (byLimitId && typeof byLimitId === "object" && !Array.isArray(byLimitId)) {
    for (const [limitId, raw] of Object.entries(byLimitId)) {
      const normalized = normalizeLimit(raw, limitId);
      if (normalized) limits.push(normalized);
    }
  }

  if (limits.length === 0) {
    const normalized = normalizeLimit(result.rateLimits, "codex");
    if (normalized) limits.push(normalized);
  }

  if (limits.length === 0) {
    throw new Error("Codex 未回傳可顯示的 rate-limit window");
  }

  const allWindows = limits.flatMap((limit) => limit.windows);
  const remainingValues = allWindows
    .map((window) => window.remainingPercent)
    .filter((value) => Number.isFinite(value));

  const planType =
    limits.find((limit) => limit.planType)?.planType ??
    stringOrNull(result.rateLimits?.planType, 40) ??
    null;
  const availableResetCount = integerOrNull(result.rateLimitResetCredits?.availableCount);

  return {
    schemaVersion: 1,
    source: "codex-app-server",
    collectedAt: collectedAt.toISOString(),
    account: { planType },
    summary: {
      remainingPercent:
        remainingValues.length > 0 ? Math.min(...remainingValues) : null,
      reached: limits.some(
        (limit) => Boolean(limit.rateLimitReachedType) || limit.spendControlReached === true,
      ),
    },
    resetCredits: {
      availableCount: availableResetCount,
    },
    limits,
  };
}

export async function readCodexRateLimits() {
  const client = new CodexRpcClient();
  try {
    await client.request("initialize", {
      clientInfo: {
        name: "codex_quota_monitor",
        title: "Codex Quota Monitor",
        version: "1.0.0",
      },
      capabilities: {
        optOutNotificationMethods: [
          "thread/started",
          "item/started",
          "item/completed",
          "item/agentMessage/delta",
        ],
      },
    });
    client.notify("initialized");
    return await client.request("account/rateLimits/read");
  } finally {
    client.close();
  }
}

async function uploadSnapshot(snapshot) {
  const endpoint = process.env.QUOTA_WORKER_URL;
  const token = process.env.QUOTA_INGEST_TOKEN;

  if (!endpoint) throw new Error("缺少 QUOTA_WORKER_URL");
  if (!token) throw new Error("缺少 QUOTA_INGEST_TOKEN");

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("QUOTA_WORKER_URL 不是有效 URL");
  }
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
  const raw = await readCodexRateLimits();
  const snapshot = normalizeRateLimits(raw);

  if (process.env.QUOTA_DRY_RUN === "1") {
    console.log(JSON.stringify(snapshot, null, 2));
    return;
  }

  const result = await uploadSnapshot(snapshot);
  console.log(
    JSON.stringify({
      ok: true,
      collectedAt: snapshot.collectedAt,
      remainingPercent: snapshot.summary.remainingPercent,
      worker: result,
    }),
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[codex-quota-monitor] ${message}`);
    process.exitCode = 1;
  });
}
