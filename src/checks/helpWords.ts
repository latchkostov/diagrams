import { t } from "../i18n";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/number";
import { isolate } from "../live/bidi";
import { AFTER_MS, SMALL_SHARE, shownShare, type OutageOutcome } from "./outagePlan";
import { NAMES, percent, seconds } from "./outageWords";
import { helpDone, type HelpView } from "./helpRuns";
import { helpDifference, pairsOf, runsDiffer, type HelpChange, type HelpKind, type HelpSkip } from "./helpPlan";

// What would help?, in words. It says what was measured and what each change gives up, never which one to take.

/** A change in a few words, with its value: "Timeout of 1 s". */
export function helpTitle({ kind, value = 0, limitOnly }: HelpChange): string {
  switch (kind) {
    case "timeout":
      return t("whatHelps.timeout", { seconds: seconds(value) });
    case "retry":
      return limitOnly ? t("whatHelps.retryLimit") : t("whatHelps.retry");
    case "breaker":
      return t("resilience.breaker");
    case "fallback":
      return t("whatHelps.fallback");
    case "replicas":
      return t("whatHelps.replicas", { count: isolate(formatNumber(value)) });
    case "queue":
      return t("whatHelps.queue", { seconds: seconds(value) });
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

const share = (o: OutageOutcome) =>
  o.missing === null
    ? t("whatBreaks.shareNone")
    : o.missing === 0 || shownShare(o)
      ? percent(o.missing)
      : t("whatBreaks.shareSmall", { percent: percent(SMALL_SHARE) });
const back = ({ recoveredMs }: OutageOutcome) =>
  recoveredMs === null
    ? t("whatHelps.backNot", { seconds: seconds(AFTER_MS) })
    : recoveredMs === 0
      ? t("whatHelps.backAtOnce")
      : t("whatHelps.backAfter", { seconds: seconds(recoveredMs) });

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
export function helpLine(
  view: NonNullable<HelpView["tried"]>,
  asked: HelpChange,
  caller: (edge: string) => string,
): HelpLine | undefined {
  const pairs = pairsOf(view, asked.kind);
  if (pairs === undefined) return;
  const callers = [...new Set(asked.edits.map((e) => caller(e.id)))];
  const notes = [
    // All of them is the rule, and the row above names the callers.
    ...(asked.some
      ? [
          {
            key: "on",
            text: t("whatHelps.callsFrom", {
              names: formatList([
                ...callers.slice(0, NAMES).map(isolate),
                ...(callers.length > NAMES ? [t("whatBreaks.callersRest", { count: callers.length - NAMES })] : []),
              ]),
            }),
          },
        ]
      : []),
    { key: "gives", text: gives(asked) },
  ];
  if (pairs === null) return { result: t("whatHelps.tooBigOne"), spoken: t("whatHelps.tooBigOne"), details: notes };
  const d = helpDifference(pairs);
  const [{ before, after }, second] = pairs;
  const words = { before: share(before), after: share(after) };
  const other = d.recovery || d.met.length || d.broken.length;
  const same = other ? t("whatHelps.sameShare") : t("whatHelps.noDifference");
  return {
    result: d.share ? change(words.before, words.after) : same,
    spoken: d.share ? (d.share < 0 ? t("whatHelps.less", words) : t("whatHelps.more", words)) : same,
    details: [
      ...(d.standIns
        ? [{ key: "stand-ins", text: t("whatHelps.standIns", { count: d.standIns, before: standInsBefore(before) }) }]
        : []),
      ...(d.recovery ? [{ key: "back", text: t("whatHelps.back", { before: back(before), after: back(after) }) }] : []),
      ...d.met.map((label, i) => ({ key: `met-${i}`, text: t("whatHelps.met", { label: isolate(label) }) })),
      ...d.broken.map((label, i) => ({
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
const standInsBefore = (o: OutageOutcome) => o.fallback.reduce((sum, f) => sum + f.requests, 0);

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
const reason = (why: HelpSkip) =>
  ({
    set: t("whatHelps.skipSet"),
    simulation: t("whatHelps.skipSimulation"),
    model: t("whatHelps.skipModel"),
    unsafe: t("whatHelps.skipUnsafe"),
    scales: t("whatHelps.skipScales"),
  })[why];
/** "Timeout: set already". */
export const helpSkipped = ({ kind, why }: { kind: HelpKind; why: HelpSkip }) =>
  t("whatHelps.skip", { setting: settingName(kind), reason: reason(why) });
