import { getLocale, t } from "../i18n";
import { formatDuration } from "../i18n/format";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/number";
import { isolate } from "../live/bidi";
import { OUTAGE_MS, SLOW_TIMES, wholeShare, type OutageMeasure } from "./outagePlan";
import { NAMES, shareShort } from "./outageWords";
import { helpDone, type HelpView } from "./helpRuns";
import {
  CLEAR_POINTS,
  helpDifference,
  pairsOf,
  type HelpChange,
  type HelpKind,
  type HelpLeft,
  type HelpPair,
  type HelpSkip,
  type HelpTried,
  type HelpTrouble,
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
function gives({ kind, limitOnly, repeats }: HelpChange, trouble: HelpTrouble = "down"): string {
  const down = trouble === "down";
  switch (kind) {
    case "timeout":
      return down ? t("whatHelps.timeoutGives") : t("whatHelps.timeoutGivesUp");
    case "retry":
      return limitOnly
        ? t("whatHelps.retryLimitGives")
        : repeats
          ? t("whatHelps.repeatGives")
          : t("whatHelps.retryGives");
    case "breaker":
      return down ? t("whatHelps.breakerGives") : t("whatHelps.breakerGivesAfter");
    case "fallback":
      return t("whatHelps.fallbackGives");
    case "replicas":
      return down ? t("whatHelps.replicasGives") : t("whatHelps.replicasGivesSlow");
    case "queue":
      return down ? t("whatHelps.queueGives") : t("whatHelps.queueGivesSlow");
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
    { key: "gives", text: gives(asked, view.trouble) },
  ];
  if (pairs === null) return { result: t("whatHelps.tooBigOne"), spoken: t("whatHelps.tooBigOne"), details: notes };
  const d = helpDifference(pairs);
  if (d.unsure) return { result: t("whatHelps.unsure"), spoken: t("whatHelps.unsure"), details: notes };
  const [{ before, after }] = pairs;
  const words = { before: share(before), after: share(after) };
  const [was, is] = (["before", "after"] as const).map((of) =>
    back(
      pairs.map((pair) => pair[of]),
      view.watchedMs,
    ),
  );
  // "No clear difference" above something that did change reads as a contradiction: where the share stayed what it was in
  // every run, both numbers say so.
  const onlyElse =
    (!!d.recovery || d.met.length + d.broken.length > 0) &&
    pairs.every((pair) => Math.abs((pair.after.share ?? Infinity) - (pair.before.share ?? 0)) < CLEAR_POINTS);
  const same =
    d.share === null
      ? t("whatHelps.noShare")
      : d.mixed
        ? t("whatHelps.mixed")
        : d.arrives
          ? d.arrives === "less"
            ? t("whatHelps.lessArrives")
            : t("whatHelps.moreArrives")
          : onlyElse
            ? change(words.before, words.after)
            : t("whatHelps.noDifference");
  const slow = view.trouble === "slow";
  const moved = () =>
    d.share! < 0
      ? slow
        ? t("whatHelps.lessSlow", words)
        : t("whatHelps.less", words)
      : slow
        ? t("whatHelps.moreSlow", words)
        : t("whatHelps.more", words);
  return {
    result: d.share ? change(words.before, words.after) : same,
    spoken: d.share ? moved() : d.share === 0 && !d.moves && onlyElse ? t("whatHelps.sameShare", words) : same,
    details: [
      ...(d.standIns
        ? [{ key: "stand-ins", text: t("whatHelps.standIns", { count: d.standIns, before: d.standInsBefore }) }]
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
      // Without a clear difference the runs are what shows why, when they have different numbers to show. Where only the
      // places say that less or more arrives, a percentage of them together says nothing of it.
      ...((d.moves && !d.share) || d.doubtful ? [] : between(pairs)),
      ...notes,
    ],
  };
}

/** The lowest and highest share of all runs, unless they are all about what the line says already. */
function between(pairs: readonly HelpPair[]): HelpLine["details"] {
  if (pairs.length < 2) return [];
  const [was, is] = (["before", "after"] as const).map((of) => pairs.map((pair) => pair[of].share));
  const all = (shares: readonly (number | null)[]): shares is number[] => !shares.includes(null);
  if (!all(was) || !all(is)) return [];
  const ends = (shares: readonly number[]) => [Math.min(...shares), Math.max(...shares)] as const;
  const [[low, high], [lowAfter, highAfter]] = [ends(was), ends(is)];
  const wide = high - low >= CLEAR_POINTS || highAfter - lowAfter >= CLEAR_POINTS;
  // With no clear difference, one run that shows one is worth a line too.
  const moved = !helpDifference(pairs).share && pairs.some((_, i) => Math.abs(is[i] - was[i]) >= CLEAR_POINTS);
  if (!wide && !moved) return [];
  const say = (percent: number) => shareShort(wholeShare(percent));
  return [
    {
      key: "runs",
      text: t("whatHelps.runsBetween", {
        runs: pairs.length,
        low: say(low),
        high: say(high),
        lowAfter: say(lowAfter),
        highAfter: say(highAfter),
      }),
    },
  ];
}

/** What a slowdown does with nothing changed, as its first run has it: no row of the ranking says so. */
export function slowdownDid({ trouble, before: [first], watchedMs }: HelpTried): string | undefined {
  if (trouble !== "slow" || !first || first.share === null) return;
  return t("whatHelps.slowDid", {
    times: SLOW_TIMES,
    seconds: OUTAGE_MS / 1000,
    share: share(first),
    back: back([first], watchedMs),
  });
}

/** What a screen reader hears as it goes, and what is left when it ends early. */
export function helpStatus({ running, tried, early }: HelpView, trouble: HelpTrouble = "down"): string {
  const total = tried?.choice.changes.length ?? 0;
  const done = helpDone(tried).length;
  if (running)
    return tried && done
      ? t("whatHelps.running", { done, total })
      : trouble === "slow"
        ? t("whatBreaks.starting")
        : t("whatHelps.starting");
  switch (early) {
    case undefined:
      if (!total) return t("whatHelps.nothing");
      return t("whatHelps.doneAlone", { count: total });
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
