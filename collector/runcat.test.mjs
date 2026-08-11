import test from "node:test";
import assert from "node:assert/strict";
import { toRunCatUsage } from "./runcat.mjs";

test("renders regular Codex quota before other buckets", () => {
  const usage = toRunCatUsage(
    {
      limits: [
        {
          limitId: "codex_bengalfox",
          limitName: "GPT-5.3-Codex-Spark",
          windows: [
            {
              kind: "primary",
              remainingPercent: 97,
              windowDurationMins: 10_080,
              resetsAt: 1_800_086_400,
            },
          ],
        },
        {
          limitId: "codex",
          windows: [
            {
              kind: "primary",
              remainingPercent: 63,
              windowDurationMins: 10_080,
              resetsAt: 1_800_000_000,
            },
          ],
        },
      ],
    },
    new Date("2026-08-11T00:00:00.000Z"),
  );

  assert.deepEqual(
    usage.metrics.map((metric) => metric.title),
    [
      "Codex 7d Remaining",
      "Codex 7d Reset",
      "GPT-5.3-Codex-Spark 7d Remaining",
      "GPT-5.3-Codex-Spark 7d Reset",
    ],
  );
  assert.equal(usage.metrics[0].formattedValue, "63%");
  assert.equal(usage.metrics[0].normalizedValue, 0.63);
  assert.equal(usage.lastUpdatedDate, "2026-08-11T00:00:00.000Z");
});
