import { expect, it } from "vitest";
import master from "../../tests/fixtures/ledger-master-traces.json";
import divisible from "../../tests/fixtures/ledger-master-divisible-traces.json";
import timing from "../../tests/fixtures/ledger-r2-timing.json";
import { divisibleTimingCases, ledgerTrace, ledgerTraceCases } from "../test/ledgerTrace";
import { createEngine } from "./engine";

// The historical engine sent queued requests while their caller was paused. Keep its recordings intact.
// Pin the corrected full traces independently, by partner delivery and completion times (one per dot).
function pausedTrace(
  { nested, pause, resume, count }: (typeof ledgerTraceCases)[number],
  delivered: number[],
  finished: number[],
) {
  const replies = finished.map((at) => (at > pause && at < resume ? resume : at) + 20);
  const output = replies.map((at) => at + 10);
  const children = nested ? finished.map((at) => at - 100) : [];
  const ticks = new Set([...delivered, ...finished, ...replies, ...output, ...children]);
  return [...ticks]
    .sort((a, b) => a - b)
    .map((time) => {
      const byNow = (times: number[]) => times.filter((at) => at <= time).length;
      const calls = byNow(delivered),
        done = byNow(finished),
        stored = byNow(output),
        sent = byNow(children);
      return [
        time,
        [0, calls, stored, ...(nested ? [sent] : [])],
        [0, byNow(replies), done, stored, ...(nested ? [done] : [])],
        2 * count - done - stored + (nested ? sent - done : 0),
      ];
    });
}

function pausedSingle(s: (typeof ledgerTraceCases)[number]) {
  const next = s.resume + 10;
  switch (s.name) {
    case "scale-1-reply-during-pause":
    case "scale-1-reply-deadline-during-pause":
      // Two calls already out, two sent on resume, then one after another 100 ms of service.
      return pausedTrace(s, [10, 10, next, next, next + 100], [110, 110, next + 100, next + 100, next + 200]);
    case "scale-1-retired-before-pause":
      // The first pair finished and sent the second pair before 150. Only the fifth dispatch waits.
      return pausedTrace(s, [10, 10, 110, 110, next], [110, 110, 210, 210, next + 100]);
    case "scale-1-nested-reply-during-pause":
      // Three requests reached the partner before 150. Its single worker keeps processing them.
      return pausedTrace(s, [10, 10, 130, 1360, 1360], [130, 250, 370, 1470, 1590]);
    case "scale-1-fractional-nested-pause":
      // The first completion coincides with resume. The third request lands a tick later.
      return pausedTrace(
        s,
        [10, 10, 140, 250, 370, 490, 610, 730, 850, 970],
        [130, 250, 370, 490, 610, 730, 850, 970, 1090, 1210],
      );
    default:
      throw new Error(s.name);
  }
}

// Recorded by running these same cases with engine.ts from this exact origin/master commit.
// Deliberately separate from output parity: never re-record these to accommodate a ledger change.
it.each(ledgerTraceCases)("preserves master totals and checks every scale-1 tick: $name", (scenario) => {
  expect(master.master).toBe("1b72a891d57850743420283d4565d9e968b3405f");
  const actual = ledgerTrace(createEngine, scenario);
  const baseline = master.traces[scenario.name as keyof typeof master.traces];
  if (scenario.scale === 1) expect(actual).toEqual(scenario.pause < 0 ? baseline : pausedSingle(scenario));
  // R2 intentionally answers sampled calls before their holds end. Preserve the
  // final delivery/outcome totals and require both traces to reach completion.
  expect(actual.at(-1)!.slice(1)).toEqual(baseline.at(-1)!.slice(1));
  expect(actual.at(-1)![3]).toBe(0);
  expect(baseline.at(-1)![3]).toBe(0);
});

it.each(ledgerTraceCases.filter((s) => s.scale > 1))(
  "sampled calls preserve expected delivery and pause/resume timing: $name",
  (scenario) => {
    const actual = ledgerTrace(createEngine, scenario);
    // Q3: packed fractional pools admit two cohorts at 10 ms; release rounding stays unchanged.
    const checkpoints = timing[scenario.name as keyof typeof timing] as [
      number,
      ReturnType<typeof ledgerTrace>[number],
    ][];
    for (const [at, state] of checkpoints) {
      expect(actual.filter((entry) => entry[0] <= at).at(-1)).toEqual(state);
    }
    // The final recorded state is completion, even for a query after completion.
    expect(actual.at(-1)).toEqual(checkpoints.at(-1)![1]);
  },
);

it.each(divisibleTimingCases)("divisible sampled pools dispatch one cohort at a time: $name", (scenario) => {
  expect(divisible.master).toBe(master.master);
  const baseline = divisible.traces[scenario.name as keyof typeof divisible.traces];
  // Both pool sizes fit exactly one dot. The first finishes at 110, the next arrives after resume at 260.
  const expected =
    scenario.pause < 0 ? baseline : pausedTrace(scenario, [10, 260, 360, 460, 560], [110, 360, 460, 560, 660]);
  expect(ledgerTrace(createEngine, scenario)).toEqual(expected);
  expect(expected.at(-1)!.slice(1)).toEqual(baseline.at(-1)!.slice(1));
});
