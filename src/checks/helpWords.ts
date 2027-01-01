import { getLocale, t } from "../i18n";
import { formatDuration } from "../i18n/format";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/number";
import { isolate } from "../live/bidi";
import { wholeShare, type OutageMeasure } from "./outagePlan";
import { NAMES, shareShort } from "./outageWords";
import { helpDone, type HelpView } from "./helpRuns";
import {
  helpDifference,
  pairsOf,
  runsDiffer,
  type HelpChange,
  type HelpKind,
  type HelpLeft,
  type HelpSkip,
  type HelpTried,
} from "./helpPlan";

// What would help?, in words. It says what was measured and what each change gives up, never which one to take.

/** "20 ms", "1.5 s": below a second, in milliseconds, as 20 ms isn't 0 s. */
const time = (ms: number) =>
  isolate(
    ms >= 1000 && getLocale() === "en"
      ? `${formatNumber(ms / 1000, { maximumFractionDigits: 1 })} s`
      : formatDuration(ms),
  );

/** A change in a few words, with its value: "Timeout of 1 s". */
export function helpTitle({ kind, value = 0, setTo, limitOnly }: HelpChange): string {
  switch (kind) {
    case "timeout":
      return t("whatHelps.timeout", { time: time(value) });
    case "retry":
      return limitOnly ? t("whatHelps.retryLimit") : t("whatHelps.retry");
    case "breaker":
      return t("resilience.breaker");
    case "fallback":
      return t("whatHelps.fallback");
    case "replicas":
      return setTo === undefined
        ? t("whatHelps.replicas", { count: isolate(formatNumber(value)) })
        : t("whatHelps.replicasSet", { count: isolate(formatNumber(setTo)), running: isolate(formatNumber(value)) });
    case "queue":
      return t("whatHelps.queue", { time: time(value) });
  }
}

/** What the change costs, whatever it did here. */
function gives({ kind, limitOnly, repeats }: HelpChange): string {
  switch (kind) {
    case "timeout":
      return t("whatHelps.timeoutGives");
    case "retry":
      return limitOnly
        ? t("whatHelps.retryLimitGives")
        : repeats
          ? t("whatHelps.repeatGives")
          : t("whatHelps.retryGives");
    case "breaker":
      return t("whatHelps.breakerGives");
    case "fallback":
      return t("whatHelps.fallbackGives");
    case "replicas":
      return t("whatHelps.replicasGives");
    case "queue":
      return t("whatHelps.queueGives");
  }
}

const share = ({ share }: OutageMeasure) => shareShort(share && wholeShare(share));
/** As the first run has it, unless one of them can't tell. */
const back = (runs: readonly OutageMeasure[], watchedMs: number) => {
  const { recoveredMs } = runs.find((run) => run.recoveredMs === "unknown") ?? runs[0];
  return recoveredMs === "unknown"
    ? t("whatHelps.backUnknown")
    : recoveredMs === null
      ? t("whatHelps.backNot", { time: time(watchedMs) })
      : recoveredMs === 0
        ? t("whatHelps.backAtOnce")
        : t("whatHelps.backAfter", { time: time(recoveredMs) });
};
/** "Web, Admin (POST /orders) and 4 more": the calls at these connections, by who makes them. */
function callers(edges: readonly string[], known: HelpTried["callers"]): string {
  const names = edges.slice(0, NAMES).map((id) => {
    const { name, call } = known.get(id) ?? { name: id };
    return call === undefined ? isolate(name) : t("whatHelps.callOf", { name: isolate(name), call: isolate(call) });
  });
  return formatList([
    ...names,
    ...(edges.length > NAMES ? [t("whatBreaks.callersRest", { count: edges.length - NAMES })] : []),
  ]);
}

/** Always left to right: in a right-to-left sentence the two percentages would swap sides, and the arrow wouldn't. */
const change = (before: string, after: string) => isolate(t("whatHelps.change", { before, after }));

export interface HelpLine {
  /** Beside the change's name: "33% → 20%", or that there's no clear difference. */
  result: string;
  /** The same as a sentence, for a screen reader. */
  spoken: string;
  /** What else it did, then what it gives up. */
  details: { key: string; text: string }[];
}

/** One change's line. Undefined: it hasn't been tried. */
export function helpLine(view: HelpTried, asked: HelpChange): HelpLine | undefined {
  const pairs = pairsOf(view, asked.kind);
  if (pairs === undefined) return;
  const notes = [
    // All of them is the rule, and the row above names the callers: only what was left out is said, and why.
    ...(asked.left ?? []).map(({ why, edges }) => ({
      key: `left-${why}`,
      text: t("whatHelps.left", { names: callers(edges, view.callers), reason: reason(why) }),
    })),
    { key: "gives", text: gives(asked) },
  ];
  if (pairs === null) return { result: t("whatHelps.tooBigOne"), spoken: t("whatHelps.tooBigOne"), details: notes };
  const d = helpDifference(pairs);
  const [{ before, after }, second] = pairs;
  const words = { before: share(before), after: share(after) };
  const [was, is] = (["before", "after"] as const).map((of) =>
    back(
      pairs.map((pair) => pair[of]),
      view.watchedMs,
    ),
  );
  const same = d.share === null ? t("whatHelps.noShare") : t("whatHelps.noDifference");
  return {
    result: d.share ? change(words.before, words.after) : same,
    spoken: d.share ? (d.share < 0 ? t("whatHelps.less", words) : t("whatHelps.more", words)) : same,
    details: [
      ...(d.standIns
        ? [{ key: "stand-ins", text: t("whatHelps.standIns", { count: d.standIns, before: before.standIns }) }]
        : []),
      // Where a run can't tell it says so, unless none can: that isn't a difference.
      ...(d.recovery || (d.recovery === null && was !== is)
        ? [{ key: "back", text: t("whatHelps.back", { before: was, after: is }) }]
        : []),
      ...d.met.map(({ label }, i) => ({ key: `met-${i}`, text: t("whatHelps.met", { label: isolate(label) }) })),
      ...d.broken.map(({ label }, i) => ({
        key: `broken-${i}`,
        text: t("whatBreaks.failedExpectation", { label: isolate(label) }),
      })),
      // Without a clear difference the two runs are what shows why, when they have different numbers to show.
      ...(runsDiffer(pairs)
        ? [
            {
              key: "runs",
              text: t("whatHelps.runs", {
                first: change(words.before, words.after),
                second: change(share(second.before), share(second.after)),
              }),
            },
          ]
        : []),
      ...notes,
    ],
  };
}

/** What a screen reader hears as it goes, and what is left when it ends early. */
export function helpStatus({ running, tried, early }: HelpView): string {
  const total = tried?.choice.changes.length ?? 0;
  const done = helpDone(tried).length;
  if (running) return tried && done ? t("whatHelps.running", { done, total }) : t("whatHelps.starting");
  switch (early) {
    case undefined:
      return total ? t("whatHelps.done", { count: total }) : t("whatHelps.nothing");
    case "traffic":
      return t("whatHelps.traffic");
    case "tooBig":
      return t("whatBreaks.tooBig");
    case "failed":
      return t("whatBreaks.failed");
    case "unsupported":
      return t("whatBreaks.unsupported");
    case "edit":
      return t("whatBreaks.edited");
    case "time":
      return t("whatHelps.outOfTime", { done, total });
    default:
      return total ? t("whatHelps.stopped", { done, total }) : t("whatHelps.stoppedEarly");
  }
}

const settingName = (kind: HelpKind) =>
  ({
    timeout: t("threads.timeout"),
    retry: t("whatHelps.nameRetry"),
    breaker: t("resilience.breaker"),
    fallback: t("whatHelps.nameFallback"),
    replicas: t("whatHelps.nameReplicas"),
    queue: t("resilience.queueLimit"),
  })[kind];
const reason = (why: HelpSkip | HelpLeft) =>
  ({
    set: t("whatHelps.skipSet"),
    simulation: t("whatHelps.skipSimulation"),
    model: t("whatHelps.skipModel"),
    unsafe: t("whatHelps.skipUnsafe"),
    scales: t("whatHelps.skipScales"),
    most: t("whatHelps.skipMost"),
    bare: t("whatHelps.skipBare"),
  })[why];
/** "Timeout: set already". */
export const helpSkipped = ({ kind, why }: { kind: HelpKind; why: HelpSkip }) =>
  t("whatHelps.skip", { setting: settingName(kind), reason: reason(why) });
