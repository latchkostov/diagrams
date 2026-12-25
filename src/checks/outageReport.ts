import type { DiagramFile, Simulation } from "../model/types";
import { stencilRole } from "../stencils/roles";
import {
  MOST,
  OUTAGE_MS,
  outagesTried,
  rankOutages,
  targetKey,
  targetOf,
  targetsOf,
  type OutageKind,
  type OutageOutcome,
  type OutagePlan,
  type OutageTarget,
} from "./outagePlan";
import type { OutageView } from "./outageRuns";
import { readingRank } from "./readingRank";

// What breaks first, for agents (rank_outages): the Checks card's ranking under the WebMCP tools' 1.5K-character
// budget. The sentences are the card's, always in English (outageReport.test.ts compares them). The same ranking gives
// the same text, whichever worker was first. What doesn't fit is left out from the end and counted.

export const OUTPUT_BUDGET = 1500;
const MAX_NAME = 60;
const MAX_ID = 100;
const MAX_CALLERS = 4;
const MAX_FAILED = 2;
const MAX_IDS = 12;
/** Room kept for the `more` line. */
const MORE_ROOM = 130;

export interface AgentOutage {
  id: string;
  name?: string;
  /** A connection's ends. */
  from?: string;
  to?: string;
  /** Null: no share to give, as in this diagram its messages aren't on the way to where traffic ends. */
  missingPercent: number | null;
  lost?: number;
  deadLettered?: number;
  /** Turned away by a limit, and not answered from a fallback. */
  refused?: number;
  /** Still on their way at the end. */
  heldUp?: number;
  callersHit?: string[];
  moreCallers?: number;
  /** Requests answered from a fallback: they count as arrived. */
  fallbackAnswers?: number;
  /** Seconds after coming back; null: not by the end of the run. */
  recoveredSec: number | null;
  failedExpectations?: string[];
  /** In a boundary that went down: what kept going. */
  keptGoing?: string[];
}

export interface AgentRanking {
  summary: string;
  /** False: something wasn't tried, and `summary` says why. */
  complete: boolean;
  assumption: string;
  note?: string;
  components?: AgentOutage[];
  boundaries?: AgentOutage[];
  connections?: AgentOutage[];
  /** Nothing lost, and caught up by the end. */
  noHarm?: string[];
  /** Cutting these does about the same as an outage of what they lead to. */
  sameAsTarget?: string[];
  notTried?: string[];
  more?: string;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const whole = (n: number) => n.toLocaleString("en");
const some = (n: number, one: string, many: string) => `${whole(n)} ${n === 1 ? one : many}`;
const short = (ids: readonly string[]) => ids.filter((id) => id.length <= MAX_ID);

type Done = Extract<OutageView, { status: "done" }>;
type Early = NonNullable<Done["early"]>;

/** The card's status line. */
export function outageSummary({ plan, outcomes, early }: Done): string {
  const { done, total, more } = outagesTried(plan, outcomes);
  const { worst, same } = rankOutages(outcomes, "component", () => 0);
  const extras = `Every component was tried, and ${whole(more.done)} of ${whole(more.total)} boundaries and connections.`;
  const why = {
    stop: "Stopped",
    edit: "Stopped",
    failed: "Stopped",
    time: "Out of time",
    tooBig: "This traffic got too big to play",
  } satisfies Record<Exclude<Early, "only">, string>;
  if (early && early !== "only")
    return done === total
      ? `${why[early]}. ${extras}`
      : `${why[early]} after ${whole(done)} of ${whole(total)} components: this ranking isn't complete.`;
  const components = outcomes.filter((o) => targetOf(o).kind === "component").length;
  const also = outcomes.length - components;
  return [
    `Took down ${some(components, "component", "components, one at a time")}`,
    worst.length + same.length ? "." : ": nothing was lost, and everything caught up.",
    also ? ` Also tried ${some(also, "boundary or connection", "boundaries and connections")}.` : "",
  ].join("");
}

const assumption = (plan: OutagePlan, traffic: string | null) =>
  `Each one down for ${OUTAGE_MS / 1000} s, ${
    traffic === null
      ? "at the traffic on the diagram"
      : `${Number((plan.startMs / 1000).toFixed(1))} s into “${clip(traffic, MAX_NAME)}”, without that simulation's own outages`
  }. It simulates the diagram, not your real system.`;

function row(o: OutageOutcome, name: ReadonlyMap<string, string>): AgentOutage {
  const callers = short(o.callers);
  const keeps = short(o.boundary?.keeps ?? []);
  // So few that it's back to normal: they are only on their way.
  const heldUp = o.recoveredMs === null ? o.waiting : 0;
  const fallback = o.fallback.reduce((sum, f) => sum + f.requests, 0);
  const label = name.get(o.node);
  return {
    id: o.node,
    ...(label && label !== o.node ? { name: clip(label, MAX_NAME) } : {}),
    ...o.connection,
    missingPercent: o.missing === null ? null : Number(o.missing.toFixed(1)),
    ...(o.lost ? { lost: o.lost } : {}),
    ...(o.deadLettered ? { deadLettered: o.deadLettered } : {}),
    ...(o.refused ? { refused: o.refused } : {}),
    ...(heldUp ? { heldUp } : {}),
    ...(callers.length ? { callersHit: callers.slice(0, MAX_CALLERS) } : {}),
    ...(o.callers.length > MAX_CALLERS ? { moreCallers: o.callers.length - MAX_CALLERS } : {}),
    ...(fallback ? { fallbackAnswers: fallback } : {}),
    recoveredSec: o.recoveredMs === null ? null : o.recoveredMs / 1000,
    ...(o.failed.length
      ? { failedExpectations: o.failed.slice(0, MAX_FAILED).map((label) => clip(label, MAX_NAME)) }
      : {}),
    ...(keeps.length ? { keptGoing: keeps.slice(0, MAX_CALLERS) } : {}),
  };
}

const LISTS = { component: "components", boundary: "boundaries", connection: "connections" } as const;
const KINDS: OutageKind[] = ["component", "boundary", "connection"];

/** `traffic`: the saved simulation's title, or null for the diagram's own rates. */
export function outageReport(diagram: DiagramFile, view: Done, traffic: string | null): AgentRanking {
  const { plan, early, nothing } = view;
  const place = new Map(targetsOf(plan).map((target, i) => [targetKey(target), i]));
  const at = (o: OutageOutcome) => place.get(targetKey(targetOf(o))) ?? place.size;
  const outcomes = [...view.outcomes].sort((a, b) => at(a) - at(b));
  const name = new Map(
    [...diagram.nodes, ...(diagram.groups ?? []), ...diagram.edges].map((el) => [el.id, el.label?.trim() ?? ""]),
  );
  const called = (id: string) => clip(name.get(id) || id, MAX_NAME);
  const ranked = KINDS.map((kind) => rankOutages(outcomes, kind, readingRank(diagram)));
  const rows = ranked.map(({ worst }) => worst.map((o) => row(o, name)));
  const tried = new Set(outcomes.map((o) => targetKey(targetOf(o))));
  const lists = {
    noHarm: ranked.flatMap(({ safe }) => safe.map((o) => o.node)),
    sameAsTarget: ranked.flatMap(({ same }) => same.map((o) => o.node)),
    notTried:
      early === "only" ? [] : targetsOf(plan).flatMap((target) => (tried.has(targetKey(target)) ? [] : [target.id])),
  };
  const beyond = early === "only" ? 0 : plan.beyond.boundaries + plan.beyond.connections;
  const [one] = outcomes;
  const notes = [
    // One or the other, as in the card.
    plan.baselinePilesUp
      ? "With nothing down, messages already come in faster than they're handled, so these percentages are rough."
      : plan.baselineLoses
        ? "This traffic loses messages even with nothing down. The outages below are on top of that."
        : "",
    beyond ? `Not tried: ${whole(beyond)} less busy boundaries or connections, past the ${MOST} busiest of each.` : "",
  ].filter(Boolean);
  const fixed = {
    summary: nothing
      ? `No messages reach “${called(nothing.id)}” in this run, so its outage shows nothing.`
      : early === "only" && one
        ? `Only “${called(one.node)}” was tried.`
        : outageSummary({ ...view, outcomes }),
    complete: !early,
    assumption: assumption(plan, traffic),
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };

  let ids = MAX_IDS;
  const build = (): AgentRanking => {
    const kept = Object.entries(lists).flatMap(([key, all]) => {
      const fit = short(all).slice(0, ids);
      return fit.length ? [[key, fit] as const] : [];
    });
    const rowsLeft = ranked.reduce((sum, { worst }, i) => sum + worst.length - rows[i].length, 0);
    const idsLeft = Object.entries(lists).flatMap(([key, all]) => {
      const left = all.length - (kept.find(([k]) => k === key)?.[1].length ?? 0);
      return left ? [`${whole(left)} in ${key}`] : [];
    });
    const more = [...(rowsLeft ? [some(rowsLeft, "lesser outage", "lesser outages")] : []), ...idsLeft];
    return {
      ...fixed,
      ...Object.fromEntries(KINDS.flatMap((kind, i) => (rows[i].length ? [[LISTS[kind], rows[i]]] : []))),
      ...Object.fromEntries(kept),
      ...(more.length ? { more: `Left out for size: ${more.join(", ")}. Ask for one with target.` } : {}),
    };
  };
  const tooLong = () => JSON.stringify({ ...build(), more: undefined }).length > OUTPUT_BUDGET - MORE_ROOM;
  while (tooLong()) {
    // The least bad of the longest list; the worst of each kind goes last, and components' after the others'.
    const longest = rows.reduce((best, list) => (list.length > best.length ? list : best));
    if (longest.length > 2) longest.pop();
    else if (ids > 3) ids -= 3;
    else if (longest.length > 1) longest.pop();
    else {
      const last = rows.filter((list) => list.length).at(-1);
      if (last) last.pop();
      else if (ids) ids--;
      else break;
    }
  }
  return build();
}

/** What's asked for is never taken down: it sends the traffic. */
export const sendsOnly = (diagram: DiagramFile, target: OutageTarget): boolean =>
  target.kind === "component" &&
  ["source", "none"].includes(stencilRole(diagram.nodes.find((n) => n.id === target.id)?.stencil ?? ""));

/** A saved simulation by its id, else by its title. */
export function findSimulation(diagram: DiagramFile, wanted: string): Simulation {
  const saved = diagram.simulations ?? [];
  const same = (title: string) => title.trim().toLowerCase() === wanted.trim().toLowerCase();
  const found = saved.find((s) => s.id === wanted) ?? saved.find((s) => same(s.title));
  if (found) return found;
  const known = saved.slice(0, 8).map((s) => JSON.stringify(clip(s.id, MAX_NAME)));
  throw new Error(
    `No saved simulation ${JSON.stringify(clip(wanted, MAX_NAME))}. ${known.length ? `Saved: ${known.join(", ")}.` : "The diagram has none: leave simulation out for the diagram's own traffic."}`,
  );
}
