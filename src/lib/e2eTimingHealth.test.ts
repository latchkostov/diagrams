import { expect, it } from "vitest";
import { timingHealth } from "../../scripts/e2e-timing-health.mjs";

it("makes measurement dates, drift, missing weights and retained old costs visible", () => {
  const report = timingHealth(
    [
      { file: "a.spec.ts", seconds: 30 },
      { file: "a.spec.ts", seconds: 30 },
      { file: "old.spec.ts", seconds: 15 },
      { file: "new.spec.ts", seconds: 12 },
    ],
    {
      measurement: { firstRun: "2026-12-11", lastRun: "2026-12-12", files: ["a.spec.ts"] },
      seconds: { "a.spec.ts": 10, "old.spec.ts": 5 },
    },
    3,
  );
  expect(report).toContain("2026-12-11 to 2026-12-12");
  expect(report).toContain("| a.spec.ts | 10.0 | 20.0 | 2.00× | refreshed |");
  expect(report).toContain("| old.spec.ts | 5.0 | 5.0 | 1.00× | RETAINED / age unknown |");
  expect(report).toContain("| new.spec.ts | — | 4.0 | — | MISSING |");
  expect(report).toContain("--update <directory>");
  expect(timingHealth([], {})).toContain("unknown to unknown");
});
