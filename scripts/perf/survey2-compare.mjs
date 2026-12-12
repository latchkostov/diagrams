import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import console from "node:console";

/** Raw same-job survey observations: no calibration or selection of individual fast samples. */
export function compareSurvey(base, head) {
  // Require complete groups on both revisions even when only one side recorded a given metric.
  const has = (pattern) => [base, head].some((rows) => rows.some((row) => !row.traced && pattern.test(row.metric)));
  const live = has(/^(?:idle-live|pan-live|pan-paused)-/);
  const connect = has(/^connect-/);
  const drag = has(/^(?:multi-)?drag-/);
  const style = has(/^style-/);
  const reports = [];
  if ((!live && !connect && !drag && !style) || has(/^(?:layout|paste50)-/))
    reports.push(
      report(
        base,
        head,
        "Bulk geometry",
        "Raw action wall time in ms: median (observed range). Layout includes its one-second quiet observation.",
        "wall",
        [
          ["layout", "Auto-layout"],
          ["paste50", "Paste 50"],
        ],
      ),
    );
  if (style)
    reports.push(
      report(
        base,
        head,
        "Edge style",
        "Wall time in ms to settled paths, median (range). Straight routes first. Orthogonal can reuse cached routes.",
        "wall",
        [
          ["style-straight", "Fitted to straight"],
          ["style-orthogonal", "Fitted to orthogonal"],
          ["style-natural-straight", "100% to straight"],
          ["style-natural-orthogonal", "100% to orthogonal"],
        ],
      ),
    );
  if (drag)
    reports.push(
      report(
        base,
        head,
        "Card dragging",
        "Main-thread time in ms per step, median (observed range). Each drag covers 20 moves.",
        "taskMsPerStep",
        [
          ["drag", "One card"],
          ["multi-drag", "Two cards"],
        ],
      ),
    );
  if (connect)
    reports.push(
      report(
        base,
        head,
        "Connection",
        "Wall time in ms for an eight-move connection through edge creation, median (observed range).",
        "wall",
        [["connect", "Connect"]],
      ),
    );
  if (live)
    reports.push(
      report(
        base,
        head,
        "Live",
        "Main-thread time in ms per step, median (observed range). Each sample covers 20 frames at rest or 20 pan moves.",
        "taskMsPerStep",
        [
          ["idle-live", "Running at rest"],
          ["pan-live", "Pan while running"],
          ["pan-paused", "Pan while paused"],
        ],
      ),
    );
  return reports.join("\n");
}

function report(base, head, title, description, field, actions) {
  const sample = (rows, metric) => {
    const values = rows.filter((row) => !row.traced && row.metric === metric).map((row) => row.data[field]);
    if (values.length < 3 || values.some((value) => !Number.isFinite(value) || value <= 0))
      throw new Error(`${metric}: need at least three finite positive unprofiled observations per revision`);
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return {
      n: values.length,
      median: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2,
      min: values[0],
      max: values.at(-1),
    };
  };
  const fmt = (s) => `${s.median.toFixed(0)} (${s.min.toFixed(0)}–${s.max.toFixed(0)})`;
  const lines = [
    `## ${title} survey comparison`,
    "",
    description,
    "",
    "| Action | Parts | Base | Head | Change | Samples base/head |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const size of [500, 1500])
    for (const [metric, label] of actions) {
      const b = sample(base, `${metric}-${size}`),
        h = sample(head, `${metric}-${size}`);
      const change = (h.median / b.median - 1) * 100;
      lines.push(`| ${label} | ${size} | ${fmt(b)} | ${fmt(h)} | ${change.toFixed(1)}% | ${b.n}/${h.n} |`);
    }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = (path) => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
  console.log(compareSurvey(rows(process.argv[2]), rows(process.argv[3])));
}
