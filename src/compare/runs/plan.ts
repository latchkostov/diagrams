import { DEFAULT_SEED } from "../../live/storm";
import { sameStructure } from "../../model/diagramDiff";
import { faultTimelineProblem } from "../../model/faultRuntime";
import { faultTarget } from "../../model/faults";
import type { TrafficMix } from "../../model/requestRouting";
import type { DiagramFile, DiagramNode, Simulation } from "../../model/types";
import { sourceTraffic } from "../../sim/capacityInputs";
import { resolveNodeProps } from "../../sim/defaults";
import { stencilRole } from "../../stencils/roles";

// Compare how they run (docs/research/compare-runs.md): which traffic is the same in two versions, and what can't be
// compared. Both versions come from the comparison on screen, so the same thing has the same id in both. No engine here:
// the panel reads this on the main thread, and the worker plays what it says.

export type Side = "older" | "newer";
export const SIDES = ["older", "newer"] as const;
export type Versions = Readonly<Record<Side, DiagramFile>>;

/** How long a run lasts at most, simulated; Free play's traffic; how long a run goes on without any; and all runs, for real. */
export const RUN_LIMITS = { simulatedMs: 120_000, freePlayMs: 60_000, drainMs: 30_000, wallMs: 60_000 } as const;
/** How often each version is played, each time with other luck: enough to see how much of a number is chance. */
export const RUNS = 4;
/** The id of Free play's simulation. */
export const FREE_PLAY = "compare-free-play";

/** Why some traffic can't be the same in both versions. */
export type Refusal =
  /** Only one version has it: where the traffic starts, or what the simulation takes down or changes. */
  | { why: "only"; id: string }
  /** This source asks for other things in each version, or comes to while the simulation runs. */
  | { why: "mix"; id: string }
  /** No source that both have sends anything. */
  | { why: "none" }
  /** The simulation can't be played in one of them, in the player's own words. */
  | { why: "invalid"; text: string };

/** Something a person has to know to read the results. */
export type Remark =
  /** Free play: sources that send nothing, in either version. */
  | { kind: "silent"; ids: string[] }
  /** Free play: a source that sends more or less in the newer version, and here as in the older one. */
  | { kind: "rate"; id: string; older: number; newer: number }
  /** The simulation has settings of its own for these, which replace those of both versions. */
  | { kind: "settings"; ids: string[] }
  /** An expectation about something that `in` doesn't have. */
  | { kind: "expectation"; label: string; in: Side }
  /** They are played by different revisions of the simulation model. */
  | { kind: "model" };

export interface Traffic {
  /** Free play has none. */
  saved?: { id: string; title: string; from: Side | "both" };
  simulation: Simulation;
  remarks: Remark[];
}
export interface Refused {
  saved?: Traffic["saved"];
  refusal: Refusal;
}
export const isRefused = (t: Traffic | Refused): t is Refused => "refusal" in t;
export const trafficKey = ({ saved }: Pick<Traffic, "saved">) => (saved ? `${saved.from}:${saved.id}` : "free");

/**
 * What became of a request in the end, after other tries: each is counted once. Answered, or by a fallback (its own or one
 * further down), failed, lost at the source, or neither by the end.
 */
export const OUTCOMES = ["answered", "fallback", "failed", "lost", "waiting"] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** What a component did. One message can be in several: every delivery counts. */
export const COUNTED = ["processed", "failed", "rejected", "blocked", "lost"] as const;
export type Counted = (typeof COUNTED)[number];

const other = (side: Side): Side => (side === "older" ? "newer" : "older");
const nodesOf = (d: DiagramFile) => new Map(d.nodes.map((n) => [n.id, n]));

interface Both {
  versions: Versions;
  nodes: Readonly<Record<Side, ReadonlyMap<string, DiagramNode>>>;
}

/** The side that has it, when the other one doesn't. */
function onlyIn(has: (side: Side) => boolean): Side | undefined {
  return SIDES.find((side) => has(side) && !has(other(side)));
}

/** What a source asks for: its mix, and the requests that it names. */
function asksFor(d: DiagramFile, node: DiagramNode, setup?: Record<string, unknown>) {
  const mix = { ...node.props, ...setup }.trafficMix as TrafficMix | undefined;
  const named = JSON.stringify(mix ?? null);
  return [mix, mix && d.planning?.requestRoutes?.filter((route) => named.includes(JSON.stringify(route.id)))];
}
const sameMix = ({ versions, nodes }: Both, id: string, setup?: Record<string, unknown>) => {
  const [a, b] = SIDES.map((side) => asksFor(versions[side], nodes[side].get(id)!, setup));
  return sameStructure(a, b);
};
const isSource = (node: DiagramNode | undefined) => !!node && stencilRole(node.stencil) === "source";

/**
 * The type of what is sent from a component, when nothing says so: its own, which is its name by default. Told only where
 * the versions differ, so that a renamed source sends the same messages in both.
 */
function typeFrom({ versions, nodes }: Both, from: Side, id: string, setup?: Record<string, unknown>) {
  const typeIn = (side: Side) => resolveNodeProps(versions[side], nodes[side].get(id)!, setup).messageType;
  return typeIn("older") === typeIn("newer") ? {} : { messageType: typeIn(from) };
}

const modelRemark = ({ older, newer }: Versions): Remark[] => {
  const [a, b] = [older, newer].map((d) => d.planning?.revision ?? "");
  return a === b ? [] : [{ kind: "model" }];
};

function freePlay(both: Both): Traffic | Refused {
  const { versions, nodes } = both;
  const rates = Object.fromEntries(SIDES.map((side) => [side, sourceTraffic(versions[side])])) as Record<
    Side,
    Simulation["traffic"]
  >;
  const rateIn = (side: Side, id: string) => {
    const shape = rates[side].find((p) => p.node === id)?.shape;
    return shape?.kind === "constant" ? shape.ratePerSec : 0;
  };
  const remarks: Remark[] = [];
  const silent: string[] = [];
  const traffic: Simulation["traffic"] = [];
  for (const id of new Set(SIDES.flatMap((side) => rates[side].map((p) => p.node)))) {
    const [older, newer] = SIDES.map((side) => rateIn(side, id));
    if (!older && !newer) continue;
    if (onlyIn((side) => isSource(nodes[side].get(id))) || !sameMix(both, id)) silent.push(id);
    else {
      if (older !== newer) remarks.push({ kind: "rate", id, older, newer });
      if (older)
        traffic.push({
          ...rates.older.find((p) => p.node === id)!,
          ...typeFrom(both, "older", id),
          shape: { kind: "constant", ratePerSec: older, durationMs: RUN_LIMITS.freePlayMs },
        });
    }
  }
  if (!traffic.length) return { refusal: { why: "none" } };
  if (silent.length) remarks.push({ kind: "silent", ids: silent });
  return {
    // Without a length of its own, so that what is under way when the traffic stops can finish.
    simulation: { id: FREE_PLAY, title: "", seed: DEFAULT_SEED, traffic },
    remarks: [...remarks, ...modelRemark(versions)],
  };
}

/** What keeps a saved simulation from being the same in both versions. */
function refusalOf(both: Both, sim: Simulation): Refusal | undefined {
  const { versions, nodes } = both;
  const has = (kind: "node" | "boundary" | "link", id: string) => (side: Side) =>
    kind === "node"
      ? nodes[side].has(id)
      : (kind === "link" ? versions[side].edges : (versions[side].groups ?? [])).some((item) => item.id === id);
  const sends = [
    ...sim.traffic.map((p) => p.node),
    ...(sim.timeline ?? []).flatMap(({ action }) => (action.do === "inject" ? [action.node] : [])),
  ];
  for (const id of sends) {
    if (onlyIn(has("node", id))) return { why: "only", id };
    if (!nodes.older.has(id)) continue;
    const setup = sim.setup?.props?.[id];
    const sources = SIDES.every((side) => isSource(nodes[side].get(id)));
    if (sources && !sameMix(both, id, setup)) return { why: "mix", id };
    // What changes what it sends on the timeline has to change it alike, too.
    for (const { action } of sim.timeline ?? []) {
      if (action.do !== "props" || action.node !== id) continue;
      const { props } = action;
      if ("trafficMix" in props && !sameMix(both, id, { ...setup, ...props })) return { why: "mix", id };
      // A type of its own, pinned for the whole run because the names differ, would hide the change.
      if ("messageType" in props && typeFrom(both, "older", id, setup).messageType !== undefined)
        return { why: "mix", id };
    }
  }
  const starts = Object.entries(sim.setup?.status ?? {}).filter(([, status]) => status !== "up");
  const changes: [Parameters<typeof has>[0], string][] = [
    ...starts.map(([id]): ["node", string] => ["node", id]),
    ...(sim.timeline ?? []).flatMap(({ action }): [Parameters<typeof has>[0], string][] => {
      if (action.do === "status" || action.do === "props") return [["node", action.node]];
      if (action.do !== "fault") return [];
      const { kind } = action.fault;
      return [[kind === "boundary" || kind === "link" ? kind : "node", faultTarget(action.fault)]];
    }),
  ];
  for (const [kind, id] of changes) if (onlyIn(has(kind, id))) return { why: "only", id };
  if (!sends.some((id) => nodes.newer.has(id))) return { why: "none" };
  for (const side of SIDES) {
    const text = faultTimelineProblem(versions[side], sim);
    if (text) return { why: "invalid", text };
  }
  return undefined;
}

/** What a simulation does, without what it's called, how it's told and how big its dots are. */
const contentOf = ({ id: _, title: __, description: ___, scale: ____, ...sim }: Simulation) => ({
  ...sim,
  timeline: sim.timeline?.filter(({ action }) => action.do !== "note" && action.do !== "trace"),
});

function saved(both: Both, sim: Simulation, from: Side | "both"): Traffic | Refused {
  const { versions, nodes } = both;
  const named = { id: sim.id, title: sim.title, from };
  const refusal = refusalOf(both, sim);
  if (refusal) return { saved: named, refusal };
  const side = from === "both" ? "older" : from;
  const typed = <T extends { node: string; messageType?: string }>(sent: T): T =>
    sent.messageType !== undefined || !nodes[side].has(sent.node)
      ? sent
      : { ...sent, ...typeFrom(both, side, sent.node, sim.setup?.props?.[sent.node]) };
  const remarks: Remark[] = [];
  const ids = [
    ...Object.entries(sim.setup?.props ?? {}).flatMap(([id, props]) => (Object.keys(props).length ? [id] : [])),
    ...Object.keys(sim.setup?.edges ?? {}),
  ].filter((id) => SIDES.some((s) => nodes[s].has(id) || versions[s].edges.some((e) => e.id === id)));
  if (ids.length) remarks.push({ kind: "settings", ids });
  const expectations = sim.expectations?.filter(({ label, metric }) => {
    const only = "node" in metric ? onlyIn((s) => nodes[s].has(metric.node)) : undefined;
    if (only) remarks.push({ kind: "expectation", label, in: other(only) });
    return !only;
  });
  return {
    saved: named,
    simulation: {
      ...sim,
      traffic: sim.traffic.map(typed),
      // A note mustn't stop the run, or make it longer.
      timeline: sim.timeline?.flatMap(({ atMs, action }) =>
        action.do === "trace" || action.do === "note"
          ? []
          : [{ atMs, action: action.do === "inject" ? typed(action) : action }],
      ),
      expectations,
    },
    remarks: [...remarks, ...modelRemark(versions)],
  };
}

/** Every traffic there is to choose from, Free play first, with what can't be played and why. */
export function trafficsOf(versions: Versions): (Traffic | Refused)[] {
  const both: Both = { versions, nodes: { older: nodesOf(versions.older), newer: nodesOf(versions.newer) } };
  const news = new Map(versions.newer.simulations?.map((s) => [s.id, s]));
  const all: [Simulation, Side | "both"][] = [];
  for (const sim of versions.older.simulations ?? []) {
    const match = news.get(sim.id);
    if (match && sameStructure(contentOf(sim), contentOf(match))) {
      news.delete(sim.id);
      all.push([match, "both"]);
    } else all.push([sim, "older"]);
  }
  for (const sim of versions.newer.simulations ?? []) if (news.has(sim.id)) all.push([sim, "newer"]);
  return [freePlay(both), ...all.map(([sim, from]) => saved(both, sim, from))];
}
