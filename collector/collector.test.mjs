import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRateLimits } from "./collector.mjs";

test("normalizes primary and secondary windows", () => {
  const snapshot = normalizeRateLimits(
    {
      rateLimits: {
        limitId: "codex",
        planType: "pro",
        primary: { usedPercent: 25.4, windowDurationMins: 300, resetsAt: 1_800_000_000 },
        secondary: { usedPercent: 80, windowDurationMins: 10_080, resetsAt: 1_800_086_400 },
      },
      rateLimitResetCredits: { availableCount: 2 },
    },
    new Date("2026-08-08T04:00:00.000Z"),
  );

  assert.equal(snapshot.account.planType, "pro");
  assert.equal(snapshot.summary.remainingPercent, 20);
  assert.equal(snapshot.resetCredits.availableCount, 2);
  assert.equal(snapshot.limits[0].windows[0].remainingPercent, 75);
});

test("supports multi-bucket response", () => {
  const snapshot = normalizeRateLimits({
    rateLimitsByLimitId: {
      codex: {
        limitName: "Codex",
        primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1_800_000_000 },
      },
      other: {
        primary: { usedPercent: 50, windowDurationMins: 60, resetsAt: 1_800_000_100 },
      },
    },
  });

  assert.equal(snapshot.limits.length, 2);
  assert.equal(snapshot.summary.remainingPercent, 50);
});
