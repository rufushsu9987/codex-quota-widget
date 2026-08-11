#!/usr/bin/env node

import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeRateLimits, readCodexRateLimits } from "./collector.mjs";

const OUTPUT_FILE =
  process.env.RUNCAT_OUT_FILE?.trim() || join(homedir(), ".codex", "runcat-usage.json");

function compactNumber(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function windowTitle(windowDurationMins) {
  const minutes = Number(windowDurationMins);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes % 1_440 === 0) return `${compactNumber(minutes / 1_440)}d`;
  if (minutes % 60 === 0) return `${compactNumber(minutes / 60)}h`;
  return `${compactNumber(minutes)}m`;
}

function resetDateLabel(unixSeconds) {
  const date = new Date(Number(unixSeconds) * 1_000);
  if (!Number.isFinite(date.getTime())) return null;

  const month = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ][date.getMonth()];
  const hour24 = date.getHours();
  const hour12 = hour24 % 12 || 12;
  const meridiem = hour24 >= 12 ? "PM" : "AM";

  return `${month} ${String(date.getDate()).padStart(2, "0")}, ${date.getFullYear()} ${String(
    hour12,
  ).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")} ${meridiem}`;
}

function limitLabel(limit) {
  if (limit?.limitId === "codex") return "Codex";
  return limit?.limitName || limit?.limitId || "Codex";
}

function limitPriority(limit) {
  return limit?.limitId === "codex" ? 0 : 1;
}

export function toRunCatUsage(snapshot, updatedAt = new Date()) {
  const limits = [...(snapshot?.limits ?? [])].sort((left, right) => {
    const priorityDifference = limitPriority(left) - limitPriority(right);
    if (priorityDifference !== 0) return priorityDifference;
    return limitLabel(left).localeCompare(limitLabel(right));
  });
  const metrics = [];

  for (const limit of limits) {
    const label = limitLabel(limit);
    const windows = [...(limit.windows ?? [])].sort((left, right) => {
      const leftPriority = left.kind === "primary" ? 0 : 1;
      const rightPriority = right.kind === "primary" ? 0 : 1;
      return leftPriority - rightPriority;
    });

    for (const window of windows) {
      const remainingPercent = Number(window.remainingPercent);
      const duration = windowTitle(window.windowDurationMins);
      if (!Number.isFinite(remainingPercent) || !duration) continue;

      const clampedPercent = Math.max(0, Math.min(100, Math.round(remainingPercent)));
      metrics.push({
        title: `${label} ${duration} Remaining`,
        formattedValue: `${clampedPercent}%`,
        normalizedValue: Number((clampedPercent / 100).toFixed(4)),
      });

      const reset = resetDateLabel(window.resetsAt);
      if (reset) {
        metrics.push({
          title: `${label} ${duration} Reset`,
          formattedValue: reset,
        });
      }
    }
  }

  return {
    title: "Codex Usage",
    symbol: "camera.aperture",
    metrics,
    lastUpdatedDate: updatedAt.toISOString(),
  };
}

async function writeJsonAtomically(outputFile, value) {
  const target = resolve(outputFile);
  const directory = dirname(target);
  const temporary = join(directory, `.${basename(target)}.${process.pid}.tmp`);

  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, target);
    return target;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function writeRunCatUsage(snapshot, outputFile = OUTPUT_FILE) {
  return writeJsonAtomically(outputFile, toRunCatUsage(snapshot));
}

async function main() {
  const raw = await readCodexRateLimits();
  const snapshot = normalizeRateLimits(raw);
  const output = await writeRunCatUsage(snapshot);

  console.log(
    JSON.stringify({
      ok: true,
      output,
      collectedAt: snapshot.collectedAt,
      remainingPercent: snapshot.summary.remainingPercent,
    }),
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[codex-runcat] ${message}`);
    process.exitCode = 1;
  });
}
