import { t } from "../i18n";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/number";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import { resolveNodeProps } from "../sim/defaults";
import { stencilRole } from "../stencils/roles";
import { OUTAGE_MS, shownShare, SMALL_SHARE, type OutageOutcome, type OutagePlan } from "./outagePlan";
import type { NoResult, OutageView } from "./outageRuns";

// What breaks first, in words: the Checks card and the review report say the same about the same outage.

/** Names in one sentence or list before "and 4 more". */
export const NAMES = 6;

const percent = (whole: number) => isolate(formatNumber(whole / 100, { style: "percent" }));
const seconds = (ms: number) => isolate(formatNumber(ms / 1000, { maximumFractionDigits: 1 }));

/** The percentage as a sentence, or why there isn't one. */
export const outageShare = (o: OutageOutcome) =>
  o.missing === null
    ? t("whatBreaks.noShare")
    : o.missing === 0 || shownShare(o)
      ? t("whatBreaks.missing", { percent: percent(o.missing) })
      : t("whatBreaks.missingSmall", { percent: percent(SMALL_SHARE) });

/** The same in a column of percentages. */
export const outageShareShort = (o: OutageOutcome) =>
  o.missing === null
    ? t("whatBreaks.shareNone")
    : o.missing === 0 || shownShare(o)
      ? percent(o.missing)
      : t("whatBreaks.shareSmall", { percent: percent(SMALL_SHARE) });

/** The outcome's sentences, most important first. */
export function outageWords(o: OutageOutcome, name: (id: string) => string): { key: string; text: string }[] {
  const callers = o.callers.slice(0, NAMES).map((id) => isolate(name(id)));
  if (o.callers.length > NAMES) callers.push(t("whatBreaks.callersRest", { count: o.callers.length - NAMES }));
  // So few that it's back to normal: they are only on their way.
  const waiting = o.recoveredMs === null ? o.waiting : 0;
  return [
    ...(o.missing !== 0 || o.lost || waiting || o.deadLettered || o.refused
      ? [{ key: "missing", text: outageShare(o) }]
      : []),
    { key: "lost", text: t("whatBreaks.lost", { count: o.lost }) },
    ...(o.deadLettered ? [{ key: "dead", text: t("whatBreaks.deadLettered", { count: o.deadLettered }) }] : []),
    ...(o.refused ? [{ key: "refused", text: t("whatBreaks.refused", { count: o.refused }) }] : []),
    ...(waiting ? [{ key: "waiting", text: t("whatBreaks.waiting", { count: waiting }) }] : []),
    {
      key: "callers",
      text: callers.length ? t("whatBreaks.callers", { names: formatList(callers) }) : t("whatBreaks.noCallers"),
    },
    ...(o.fallback.length
      ? [
          {
            key: "fallback",
            text: t("whatBreaks.fallback", {
              names: o.fallback
                .slice(0, NAMES)
                .map((f) => t("whatBreaks.fallbackCaller", { name: isolate(name(f.node)), count: f.requests }))
                .join("; "),
            }),
          },
        ]
      : []),
    ...o.failed.map((label, i) => ({
      key: `failed-${i}`,
      text: t("whatBreaks.failedExpectation", { label: isolate(label) }),
    })),
  ];
}

export function outageRecovery(o: OutageOutcome, plan: Pick<OutagePlan, "simulation" | "startMs">): string {
  if (o.recoveredMs === null)
    return t("whatBreaks.notRecovered", {
      seconds: seconds((plan.simulation.durationMs ?? 0) - plan.startMs - OUTAGE_MS),
    });
  return o.recoveredMs === 0
    ? t("whatBreaks.recoveredAtOnce")
    : t("whatBreaks.recovered", { seconds: seconds(o.recoveredMs) });
}

/** Why there's nothing to rank. `saved`: the traffic was a saved simulation's. */
export const noOutages = (why: NoResult, saved: boolean) =>
  why === "traffic"
    ? saved
      ? t("whatBreaks.noTrafficHere")
      : t("whatBreaks.noTraffic")
    : why === "tooBig"
      ? t("whatBreaks.tooBig")
      : why === "unsupported"
        ? t("whatBreaks.unsupported")
        : t("whatBreaks.failed");

/** A sweep that ended before every component was tried. */
export function endedEarly(view: Extract<OutageView, { status: "done" }>): string {
  const tried = { done: view.outcomes.length, total: view.plan.candidates.length };
  if (view.early === "time") return t("whatBreaks.outOfTime", tried);
  if (view.early === "tooBig") return t("whatBreaks.tooBigEarly", tried);
  return t("whatBreaks.stopped", tried);
}

/** Which traffic was playing, and when the outage came. `title`: the saved simulation's, when it was one. */
export const outageAssumption = (plan: OutagePlan, title: string | null) =>
  title === null
    ? t("whatBreaks.assumeOwn", { seconds: OUTAGE_MS / 1000 })
    : t("whatBreaks.assumeSaved", {
        seconds: OUTAGE_MS / 1000,
        start: seconds(plan.startMs),
        simulation: isolate(title),
      });

/** Whether a source on the diagram sends anything by itself: then its own rates are the traffic to start from. */
export const sendsTraffic = (diagram: DiagramFile) =>
  diagram.nodes.some(
    (n) => stencilRole(n.stencil) === "source" && (resolveNodeProps(diagram, n, {}).ratePerSec ?? 0) > 0,
  );
