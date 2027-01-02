import { GROUP_PREFIX } from "../canvas/types";
import { t } from "../i18n";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/number";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";
import {
  NEARLY_ALL,
  OUTAGE_MS,
  outagesTried,
  shownShare,
  SMALL_SHARE,
  targetOf,
  watchedMs,
  type OutageKind,
  type OutageOutcome,
  type OutagePlan,
  type OutageTarget,
} from "./outagePlan";
import type { NoResult, OutageView } from "./outageRuns";

// What breaks first, in words: the Checks card and the review report say the same about the same outage.

/** Names in one sentence or list before "and 4 more". */
export const NAMES = 6;

export const percent = (whole: number) => isolate(formatNumber(whole / 100, { style: "percent" }));
export const seconds = (ms: number) => isolate(formatNumber(ms / 1000, { maximumFractionDigits: 1 }));

/**
 * The boundary to name with a row of the ranking: where it is, when it can't be seen on the canvas (`cardOf`: the
 * collapsed boundary it's in) or its name alone doesn't say which one it is. A connection is where it starts.
 */
export function outageBoundary(diagram: DiagramFile, cardOf: (id: string) => string | undefined) {
  const names = outageNames(diagram);
  const edges = new Map(diagram.edges.map((e) => [e.id, e]));
  const called = new Map<string, number>();
  for (const id of edges.keys()) called.set(names(id, "connection"), (called.get(names(id, "connection")) ?? 0) + 1);
  const boundaries = new Map(diagram.groups?.map((g) => [g.id, g.label.trim()]));
  const nodes = new Map(diagram.nodes.map((n) => [n.id, { label: n.label.trim() || n.id, group: n.group }]));
  const times = new Map<string, number>();
  for (const { label } of nodes.values()) times.set(label, (times.get(label) ?? 0) + 1);
  const parents = new Map(diagram.groups?.map((g) => [g.id, g.group]));
  const same = (id: string) => [...boundaries.values()].filter((name) => name === boundaries.get(id)).length > 1;
  const where = (id: string, kind: OutageKind) => {
    if (kind === "boundary") return cardOf(GROUP_PREFIX + id) ?? (same(id) ? parents.get(id) : undefined);
    const e = kind === "connection" ? edges.get(id) : undefined;
    if (e) {
      const card = cardOf(e.from);
      if (card !== undefined && card === cardOf(e.to)) return card;
      return called.get(names(id, kind))! > 1 ? nodes.get(e.from)?.group : undefined;
    }
    const node = nodes.get(id);
    return cardOf(id) ?? (node && times.get(node.label)! > 1 ? node.group : undefined);
  };
  return (id: string, kind: OutageKind = "component"): string | undefined => {
    const at = where(id, kind);
    const name = at === undefined ? undefined : boundaries.get(at);
    return name === "" ? t("chrome.untitledBoundary") : name;
  };
}

/** What a target is called: a component or a boundary by its name, a connection by its two ends. */
export function outageNames(diagram: DiagramFile) {
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n.label.trim() || n.id]));
  const boundaries = new Map(diagram.groups?.map((g) => [g.id, g.label.trim() || t("chrome.untitledBoundary")]));
  const edges = new Map(diagram.edges.map((e) => [e.id, e]));
  const between = new Map<string, number>();
  const ends = (e: { from: string; to: string }) => JSON.stringify([e.from, e.to]);
  for (const e of edges.values()) between.set(ends(e), (between.get(ends(e)) ?? 0) + 1);
  return (id: string, kind: OutageKind = "component"): string => {
    if (kind === "boundary") return boundaries.get(id) ?? id;
    const e = kind === "connection" ? edges.get(id) : undefined;
    if (!e) return nodes.get(id) ?? id;
    const [from, to] = [e.from, e.to].map((id) => isolate(nodes.get(id) ?? id));
    const label = between.get(ends(e))! > 1 ? e.label?.trim() : undefined;
    return label
      ? t("whatBreaks.connectionLabelled", { from, to, label: isolate(label) })
      : t("whatBreaks.connection", { from, to });
  };
}

/** "Orders API", or "Orders API, in Payments". */
export const outageHead = (name: string, boundary?: string) =>
  boundary === undefined ? name : t("whatBreaks.inBoundary", { name: isolate(name), boundary: isolate(boundary) });

/** A share in a column of percentages. Nearly all and nearly nothing are never said to be all or nothing. */
export const shareShort = (missing: number | null) =>
  missing === null
    ? t("whatBreaks.shareNone")
    : missing === NEARLY_ALL
      ? t("whatBreaks.shareLarge", { percent: percent(Math.floor(NEARLY_ALL)) })
      : missing === 0 || missing >= SMALL_SHARE
        ? percent(missing)
        : t("whatBreaks.shareSmall", { percent: percent(SMALL_SHARE) });

/** The percentage as a sentence, or why there isn't one. */
export const outageShare = (o: OutageOutcome) =>
  o.missing === null
    ? t("whatBreaks.noShare")
    : o.missing === NEARLY_ALL
      ? t("whatBreaks.missingLarge", { percent: percent(Math.floor(NEARLY_ALL)) })
      : o.missing === 0 || shownShare(o)
        ? t("whatBreaks.missing", { percent: percent(o.missing) })
        : t("whatBreaks.missingSmall", { percent: percent(SMALL_SHARE) });

/** The same in a column of percentages. */
export const outageShareShort = (o: OutageOutcome) => shareShort(o.missing);

/** The names of several components, for a list. */
export function someNames(ids: readonly string[], name: (id: string) => string): string[] {
  // The same part in each of several zones has the same name: said once, with how many there are.
  const times = new Map<string, number>();
  for (const id of ids) times.set(name(id), (times.get(name(id)) ?? 0) + 1);
  const names = [...times].slice(0, NAMES);
  const rest = ids.length - names.reduce((sum, [, count]) => sum + count, 0);
  return [
    ...names.map(([name, count]) =>
      count > 1 ? t("whatBreaks.severalNamed", { name: isolate(name), count }) : isolate(name),
    ),
    ...(rest ? [t("whatBreaks.callersRest", { count: rest })] : []),
  ];
}

/** Those that answered from a fallback, each with how many requests. */
export const fallbackNames = (o: OutageOutcome, name: (id: string) => string, most = NAMES) =>
  o.fallback
    .slice(0, most)
    .map((f) => t("whatBreaks.fallbackCaller", { name: isolate(name(f.node)), count: f.requests }))
    .join("; ");

/** The outcome's sentences, most important first. */
export function outageWords(o: OutageOutcome, name: (id: string) => string): { key: string; text: string }[] {
  const some = (ids: readonly string[]) => someNames(ids, name);
  const callers = some(o.callers);
  // So few that it's back to normal: they are only on their way.
  const waiting = typeof o.recoveredMs === "number" ? 0 : o.waiting;
  return [
    ...(o.missing !== 0 || o.lost || o.attempts || waiting || o.deadLettered || o.refused
      ? [{ key: "missing", text: outageShare(o) }]
      : []),
    {
      key: "lost",
      text: o.attempts
        ? t("whatBreaks.attemptsFailed", { count: o.attempts })
        : t("whatBreaks.lost", { count: o.lost }),
    },
    ...(o.deadLettered ? [{ key: "dead", text: t("whatBreaks.deadLettered", { count: o.deadLettered }) }] : []),
    ...(o.refused ? [{ key: "refused", text: t("whatBreaks.refused", { count: o.refused }) }] : []),
    ...(waiting ? [{ key: "waiting", text: t("whatBreaks.waiting", { count: waiting }) }] : []),
    {
      key: "callers",
      text: callers.length ? t("whatBreaks.callers", { names: formatList(callers) }) : t("whatBreaks.noCallers"),
    },
    ...(o.fallback.length
      ? [{ key: "fallback", text: t("whatBreaks.fallback", { names: fallbackNames(o, name) }) }]
      : []),
    ...(o.boundary?.keeps.length
      ? [{ key: "keeps", text: t("whatBreaks.keeps", { names: formatList(some(o.boundary.keeps)) }) }]
      : []),
    ...o.failed.map((label, i) => ({
      key: `failed-${i}`,
      text: t("whatBreaks.failedExpectation", { label: isolate(label) }),
    })),
  ];
}

export function outageRecovery(o: OutageOutcome, plan: Pick<OutagePlan, "simulation" | "startMs">): string {
  if (o.recoveredMs === "unknown") return t("whatBreaks.recoveryUnknown");
  if (o.recoveredMs === null)
    return t("whatBreaks.notRecovered", {
      seconds: seconds(watchedMs(plan)),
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

/** A sweep that ended before everything was tried. `name`: what the one target it was asked for is called. */
export function endedEarly(
  view: Extract<OutageView, { status: "done" }>,
  name: (target: OutageTarget) => string = ({ id }) => id,
): string {
  if (view.nothing) return t("whatBreaks.onlyNothing", { name: isolate(name(view.nothing)) });
  const { more, ...tried } = outagesTried(view.plan, view.outcomes);
  if (view.early === "only") {
    const [one] = view.outcomes;
    const extra = view.outcomes.length - tried.done - more.done;
    return view.outcomes.length === 1
      ? t("whatBreaks.only", { name: isolate(name(targetOf(one))) })
      : t("whatBreaks.someTried", { done: view.outcomes.length, total: tried.total + more.total + extra });
  }
  if (tried.done === tried.total) {
    if (view.early === "time") return t("whatBreaks.moreOutOfTime", more);
    if (view.early === "tooBig") return t("whatBreaks.moreTooBig", more);
    return t("whatBreaks.moreStopped", more);
  }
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
