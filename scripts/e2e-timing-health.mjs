// Informational drift alongside every shard's durations. Refresh using complete same-target reports;
// neither this report nor a timing refresh changes the test corpus, repeat count or runner deadline.
export function timingHealth(tests, profile, repeatEach = 1) {
  const totals = new Map();
  for (const test of tests) totals.set(test.file, (totals.get(test.file) ?? 0) + test.seconds / repeatEach);
  const measurement = profile.measurement;
  return [
    "### Shard timing freshness",
    "",
    `Measured runs: ${measurement?.firstRun ?? "unknown"} to ${measurement?.lastRun ?? "unknown"}.`,
    "Linux build baseline; observed seconds below are normalized to one repetition. Dev costs can differ.",
    "Refresh: download nightly-results-repeat-* from a recent complete run, then node scripts/e2e-shard.mjs --update <directory>.",
    "",
    "| Spec | Baseline s | Observed s | Observed / baseline | Sample |",
    "| --- | ---: | ---: | ---: | --- |",
    ...[...totals]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, actual]) => {
        const expected = profile.seconds?.[file];
        const known = Number.isFinite(expected) && expected > 0;
        const sample = !known ? "MISSING" : measurement?.files?.includes(file) ? "refreshed" : "RETAINED / age unknown";
        return `| ${file} | ${known ? expected.toFixed(1) : "—"} | ${actual.toFixed(1)} | ${known ? (actual / expected).toFixed(2) + "×" : "—"} | ${sample} |`;
      }),
  ].join("\n");
}
