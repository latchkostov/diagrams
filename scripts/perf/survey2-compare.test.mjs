import { test } from "node:test";
import { equal, match, throws } from "node:assert/strict";
import { compareSurvey } from "./survey2-compare.mjs";

const live = (factor) =>
  [500, 1500].flatMap((size) =>
    ["idle-live", "pan-live", "pan-paused"].flatMap((action, i) =>
      [3, 1, 2].map((n) => ({
        metric: `${action}-${size}`,
        data: { taskMsPerStep: (i + 1) * n * factor, wall: 1 },
      })),
    ),
  );
test("reports Live gesture task time independently of bulk operations", () => {
  const report = compareSurvey(live(10), live(8));
  match(report, /Pan while running \| 1500 \| 40 \(20–60\) \| 32 \(16–48\) \| -20.0%/);
  equal(report.split("-20.0%").length - 1, 6);
  const combined = [...live(1), ...rows([1, 2, 3])];
  equal(compareSurvey(combined, combined).split("0.0%").length - 1, 10);
  throws(() => compareSurvey(live(1), live(1).slice(1)), /idle-live-500/);
  throws(() => compareSurvey(live(1), rows([1, 2, 3])), /layout-500/);
});

test("compares both edge styles at fitted and natural zoom without requiring bulk actions", () => {
  const styles = (factor) =>
    [500, 1500].flatMap((size) =>
      ["straight", "orthogonal", "natural-straight", "natural-orthogonal"].flatMap((style) =>
        [3, 1, 2].map((n) => ({ metric: `style-${style}-${size}`, data: { wall: n * factor } })),
      ),
    );
  const report = compareSurvey(styles(100), styles(75));
  match(report, /Fitted to straight \| 1500 \| 200 \(100–300\) \| 150 \(75–225\) \| -25.0%/);
  equal(report.split("-25.0%").length - 1, 8);
  throws(() => compareSurvey(styles(100), styles(75).slice(0, -1)), /style-natural-orthogonal-1500/);
  throws(() => compareSurvey(live(1), [...live(1), ...styles(75)]), /style-straight-500/);
});

test("compares the edit survey's connection wall time and requires both sizes", () => {
  const connections = (factor) =>
    [500, 1500].flatMap((size) =>
      [1, 2, 3].map((n) => ({ metric: `connect-${size}`, data: { wall: size * n * factor } })),
    );
  const report = compareSurvey(connections(1), connections(0.9));
  match(report, /Connect \| 1500 \| 3000 \(1500–4500\) \| 2700 \(1350–4050\) \| -10.0%/);
  throws(() => compareSurvey(connections(1), connections(1).slice(0, 3)), /connect-1500/);
});

test("reports both edit drags in main-thread time per step and requires complete samples", () => {
  const drags = (factor) =>
    [500, 1500].flatMap((size) =>
      ["drag", "multi-drag"].flatMap((action, i) =>
        [1, 2, 3].map((n) => ({ metric: `${action}-${size}`, data: { taskMsPerStep: (i + 1) * n * factor, wall: 1 } })),
      ),
    );
  const report = compareSurvey(drags(10), drags(8));
  match(report, /Two cards \| 1500 \| 40 \(20–60\) \| 32 \(16–48\) \| -20.0%/);
  equal(report.split("-20.0%").length - 1, 4);
  throws(() => compareSurvey(drags(1), drags(1).slice(0, -1)), /multi-drag-1500/);
});

const rows = (values) =>
  [500, 1500].flatMap((size) =>
    ["layout", "paste50"].flatMap((metric) =>
      values.map((wall) => ({
        metric: `${metric}-${size}`,
        traced: false,
        data: { wall },
      })),
    ),
  );
test("compares complete groups and excludes diagnostic traces", () => {
  const base = rows([900, 100, 200]);
  const head = [...rows([450, 50, 100]), ...rows([1]).map((row) => ({ ...row, traced: true }))];
  const report = compareSurvey(base, head);
  equal(report.split("-50.0%").length - 1, 4);
  match(report, /200 \(100–900\)/);
  match(report, /100 \(50–450\)/);
  match(report, /3\/3/);
});
test("refuses absent, undersampled and invalid groups", () => {
  throws(() => compareSurvey(rows([1, 2]), rows([1, 2, 3])), /at least three/);
  throws(() => compareSurvey(rows([1, NaN, 3]), rows([1, 2, 3])), /finite positive/);
  throws(() => compareSurvey(rows([1, 2, 3]), []), /at least three/);
});

const groups = ["layout-500", "paste50-500", "layout-1500", "paste50-1500"];
const distinct = (factor = 1) =>
  groups.flatMap((metric, i) =>
    // Unordered and skewed: the median differs from the mean and the input's middle pair.
    [9, 1, 3, 2].map((n) => ({ metric, traced: false, data: { wall: (i + 1) * n * 100 * factor } })),
  );

test("isolates each action and size, including even medians and unrelated metrics", () => {
  const base = distinct();
  const head = distinct().map((row) => ({
    ...row,
    data: { wall: (row.data.wall * (groups.indexOf(row.metric) + 1)) / 2 },
  }));
  const report = compareSurvey(
    [...base, { metric: "unrelated-500", data: { wall: NaN } }],
    [...head, ...distinct(1000).map((row) => ({ ...row, traced: true }))],
  );
  for (const line of [
    "| Auto-layout | 500 | 250 (100–900) | 125 (50–450) | -50.0% | 4/4 |",
    "| Paste 50 | 500 | 500 (200–1800) | 500 (200–1800) | 0.0% | 4/4 |",
    "| Auto-layout | 1500 | 750 (300–2700) | 1125 (450–4050) | 50.0% | 4/4 |",
    "| Paste 50 | 1500 | 1000 (400–3600) | 2000 (800–7200) | 100.0% | 4/4 |",
  ])
    equal(report.includes(line), true, line);
});

for (const metric of groups)
  for (const side of ["base", "head"])
    for (const fault of ["missing", "undersampled", "invalid"])
      test(`refuses only ${side} ${metric} being ${fault}`, () => {
        const good = distinct();
        const broken = good.filter((row) => row.metric !== metric);
        if (fault !== "missing") {
          broken.push(...[1, fault === "invalid" ? 0 : 2].map((wall) => ({ metric, traced: false, data: { wall } })));
          if (fault === "invalid") broken.push({ metric, traced: false, data: { wall: 3 } });
        }
        // Traced observations must not fill holes in an unprofiled group.
        broken.push(...good.filter((row) => row.metric === metric).map((row) => ({ ...row, traced: true })));
        throws(() => compareSurvey(...(side === "base" ? [broken, good] : [good, broken])), new RegExp(metric));
      });
