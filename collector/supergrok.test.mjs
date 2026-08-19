import test from "node:test";
import assert from "node:assert/strict";
import { createSuperGrokSnapshot, snapshotFromEnv } from "./supergrok.mjs";

test("creates SuperGrok snapshot from remaining percent", () => {
  const snapshot = createSuperGrokSnapshot({
    remainingPercent: 73,
    resetsAt: 1_800_000_000,
    windowDurationMins: 10_080,
    collectedAt: new Date("2026-08-19T07:00:00.000Z"),
  });

  assert.equal(snapshot.provider, "supergrok");
  assert.equal(snapshot.source, "supergrok-manual");
  assert.equal(snapshot.summary.remainingPercent, 73);
  assert.equal(snapshot.limits[0].windows[0].usedPercent, 27);
  assert.equal(snapshot.limits[0].windows[0].resetsAt, 1_800_000_000);
});

test("creates SuperGrok snapshot from used percent", () => {
  const snapshot = createSuperGrokSnapshot({ usedPercent: 18 });
  assert.equal(snapshot.summary.remainingPercent, 82);
});

test("reads optional reset timestamp from env", () => {
  const snapshot = snapshotFromEnv({
    SUPERGROK_REMAINING_PERCENT: "55",
    SUPERGROK_RESETS_AT: "2026-08-20T12:00:00+08:00",
    SUPERGROK_WINDOW_MINS: "1440",
    SUPERGROK_PLAN: "SuperGrok",
  });

  assert.equal(snapshot.summary.remainingPercent, 55);
  assert.equal(snapshot.limits[0].windows[0].windowDurationMins, 1440);
  assert.equal(snapshot.limits[0].windows[0].resetsAt, 1787198400);
});

test("requires a percent value", () => {
  assert.throws(() => createSuperGrokSnapshot(), /SUPERGROK_REMAINING_PERCENT/);
});
