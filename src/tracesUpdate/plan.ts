import type { ImportComponent, ImportGraph, ImportLink } from "../interop/infra/graph";
import { PICK_OVER } from "../interop/infra/pick";
import { fullName, idOf, readPath, saysName, tracedOf, type Traced, type TracedPath } from "../interop/traces/traced";
import { LIMITS, simulationVolume } from "../interop/native";
import { diagramDiff } from "../model/diagramDiff";
import { idClaimer } from "../model/ids";
import { relationOf } from "../model/relations";
import { SIM_LIMITS } from "../model/simLimits";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation, TrafficShape } from "../model/types";
import { getStencil } from "../stencils/registry";
import { compareVersions, type Comparison, type Entry } from "../compare/compare";
import { edgeDifferences, nodeDifferences, type Difference, type Weight } from "./differences";
import { ALIKE, Flows, roleOf, type Matching } from "./match";
import { placed, stillFree } from "./place";
import { Removals, tidied, type Routed } from "./removal";

// What a newer trace file would change in the open diagram, a row each, and the diagram with the chosen rows in it
// (docs/research/traces-update.md § Taking over). Rows name things by id, so they apply to the diagram as it is by then.

export type Group = "new" | "measured" | "hand" | "unseen" | "close";
export const GROUPS: readonly Group[] = ["new", "measured", "hand", "unseen", "close"];

type Change =
  | { do: "add-node"; node: DiagramNode }
  | { do: "add-edge"; edge: DiagramEdge }
  | {
      do: "set";
      of: "nodes" | "edges";
      id: string;
      values: { path: TracedPath; value: number }[];
      label?: string;
      calls: number;
      as?: string;
    }
  | { do: "remove"; of: "nodes" | "edges"; id: string }
  /** What the traces call it, because a person said which one it is. */
  | { do: "name"; id: string; as: string }
  /** The import's own simulation follows the rates; anybody else's is scaled by them. */
  | { do: "follow"; id: string; rates: Record<string, number>; times?: number }
  | { do: "scale"; id: string; by: Record<string, number> };

export interface Row {
  /** One action on one thing: "unseen:nodes:stock" takes it away, "measured:nodes:stock" sets what was measured. */
  key: string;
  /** What in the file it's about. After a change of the matches the same setting can come from another service. */
  part?: string;
  group: Group;
  /** Ticked at first. */
  on: boolean;
  /** Rows that have to be ticked too. */
  needs: readonly string[];
  entry: Entry;
  /** Requests or calls it rests on, and those the value before it did. */
  calls?: number;
  before?: number;
  /** The file may hold only a part of the traffic. */
  partial?: true;
  /** Simulations that use what would be removed. */
  simulations?: number;
  /** Route tables it's taken out of too. */
  routed?: Routed;
  change: Change;
}

export interface Plan {
  rows: Row[];
  removals: Removals;
  /** Everything offered, drawn together. */
  comparison: Comparison;
  /** New components the diagram has no room for. */
  tooMany: number;
}

type Draft = Omit<Row, "entry" | "key"> & { kind: Entry["kind"]; id: string };
type Named = Draft & Pick<Row, "key">;

/** A tick belongs to one action on one thing for one service of the file, and to nothing else. */
const keyOf = (d: Pick<Draft, "group" | "kind" | "id" | "change">) =>
  `${d.change.do === "name" ? "name" : d.group}:${d.kind}:${d.id}`;

export function planUpdate(now: DiagramFile, graph: ImportGraph, matching: Matching): Plan {
  const flows = new Flows(now);
  const { of, parted } = matching;
  const drafts: Named[] = [];
  const draft = (...some: Draft[]) => drafts.push(...some.map((d) => ({ ...d, key: keyOf(d) })));
  const taken = new Set([
    ...now.nodes.map((n) => n.id),
    ...now.edges.map((e) => e.id),
    ...(now.groups ?? []).map((g) => g.id),
    ...(now.annotations ?? []).map((a) => a.id),
  ]);
  const claimId = idClaimer(taken);

  // ------------------------------------------------ components: new ones, and what was measured of the others
  const at = new Map<string, string>();
  const parts = new Map(matching.parts.map((p) => [p.key, p]));
  const fresh = matching.parts.filter((p) => of.get(p.key)!.is === "new");
  const tooMany = fresh.length > PICK_OVER ? fresh.length : 0;
  const names = new Map<string, number>();
  for (const p of matching.parts) names.set(p.label, (names.get(p.label) ?? 0) + 1);
  // More than the diagram holds: most of it is another system's, or a whole company's.
  const newOn = fresh.length <= Math.max(10, now.nodes.length);
  const newNodes: DiagramNode[] = [];
  for (const p of tooMany ? [] : fresh) {
    const id = claimId(idOf(p.label));
    at.set(p.key, id);
    newNodes.push({
      id,
      stencil: p.stencil,
      label: p.label,
      ...(p.c.sublabel ? { sublabel: p.c.sublabel } : {}),
      x: 0,
      y: 0,
      props: noted(p.c, id, names.get(p.label)! > 1),
    });
  }
  const rates = new Map<string, NewRate>();
  for (const p of matching.parts) {
    const m = of.get(p.key)!;
    if (m.is !== "matched") continue;
    at.set(p.key, m.node);
    const n = flows.nodes.get(m.node)!;
    const differences = nodeDifferences(n, p.c, graph);
    const named = tracedOf(n.props)?.as;
    const name = fullName(p.c);
    const unsaid = named !== name && (named || p.c.namespace || names.get(p.label)! > 1 || !saysName(n.id, p.label));
    // A person's word is kept whatever was measured. Any other match is found again the way it was found now.
    if (named !== name && m.by === "you")
      draft({
        kind: "nodes",
        id: n.id,
        part: p.key,
        group: "new",
        on: true,
        needs: [],
        change: { do: "name", id: n.id, as: name },
      });
    for (const row of rowsOf("nodes", n.id, p.key, differences, p.c.sample?.calls ?? 0, tracedOf(n.props)?.calls)) {
      if (row.change.do === "set" && unsaid && m.by !== "you") row.change.as = name;
      draft(row);
      const rate = differences.find((d) => d.path === "ratePerSec");
      if (rate)
        rates.set(n.id, {
          before: rate.before,
          after: rate.after,
          row: keyOf(row),
          group: row.group,
          on: row.on,
          part: p.key,
        });
    }
  }

  // ------------------------------------------------ connections
  const seenEdges = new Set<string>();
  /** Components the file's calls go through without naming them: load balancers, and queues between two services. */
  const passed = new Set<string>();
  const newEdges: { edge: DiagramEdge; part: string; calls?: number }[] = [];
  for (const l of graph.links) {
    const [from, to] = [at.get(l.from), at.get(l.to)];
    if (from === undefined || to === undefined || from === to) continue;
    const part = JSON.stringify([l.from, l.to, l.kind, l.props?.group]);
    const found = edgeFor(l, flows.out.get(from) ?? [], now, from, to, seenEdges);
    if (found) {
      const again = seenEdges.has(found.id);
      seenEdges.add(found.id);
      if (again || relationOf(found) !== "flow") continue;
      const { differences, label, weight } = edgeDifferences(found, l, flows.nodes.get(found.from));
      draft(
        ...rowsOf("edges", found.id, part, differences, l.sample?.requests ?? 0, tracedOf(found.props)?.calls, {
          label,
          weight,
        }),
      );
      continue;
    }
    const between = (n: DiagramNode) =>
      !parted.has(n.id) &&
      (roleOf(n) === "gateway" || (l.kind === "async" && ["queue", "topic", "stream"].includes(roleOf(n))));
    const way = l.relation === "flow" && flows.nodes.has(from) ? flows.reach(from, between).get(to) : undefined;
    if (way) {
      for (const e of way) {
        seenEdges.add(e.id);
        for (const id of [e.from, e.to]) if (!parted.has(id)) passed.add(id);
      }
      continue;
    }
    newEdges.push({ edge: edgeOf(l, from, to, claimId(`${from}-${to}`.slice(0, 80))), part, calls: l.sample?.calls });
  }
  const ready = placed(
    now,
    newNodes,
    newEdges.map((e) => e.edge),
  );
  const isNew = new Map(ready.map((n) => [n.id, `new:nodes:${n.id}`]));
  const partOf = new Map([...at].map(([key, id]) => [id, key]));
  for (const node of ready)
    draft({
      kind: "nodes",
      id: node.id,
      part: partOf.get(node.id),
      group: "new",
      on: newOn,
      needs: [],
      calls: parts.get(partOf.get(node.id)!)?.c.sample?.calls || undefined,
      change: { do: "add-node", node },
    });
  for (const { edge, part, calls } of newEdges)
    draft({
      kind: "edges",
      id: edge.id,
      part,
      group: "new",
      on: newOn || !(isNew.has(edge.from) || isNew.has(edge.to)),
      needs: [edge.from, edge.to].flatMap((id) => isNew.get(id) ?? []),
      calls: calls || undefined,
      change: { do: "add-edge", edge },
    });

  // ------------------------------------------------ simulations that send at the old rate
  if (rates.size) draft(...simulationRows(now, graph, rates));

  // ------------------------------------------------ what the file doesn't mention
  const unsure = new Set([...of.values()].flatMap((m) => (m.is === "unsure" ? m.nodes : [])));
  const known = (id: string) => parted.has(id);
  for (const n of now.nodes) {
    // Traces don't name who's outside, and nobody expects a part that nothing flows through.
    const flowing = flows.out.has(n.id) || flows.into.has(n.id);
    if (known(n.id) || unsure.has(n.id) || passed.has(n.id) || !flowing) continue;
    if (roleOf(n) === "none" || (roleOf(n) === "source" && !tracedOf(n.props))) continue;
    draft(unseen("nodes", n.id, now));
  }
  for (const e of now.edges)
    if (relationOf(e) === "flow" && !seenEdges.has(e.id) && known(e.from) && known(e.to) && !e.props?.dlq)
      draft(unseen("edges", e.id, now));

  // ------------------------------------------------ in words, by the comparison's own
  const entries = new Map<string, Entry>();
  for (const { key, change } of drafts)
    if (change.do === "name") {
      const n = flows.nodes.get(change.id)!;
      const type = getStencil(n.stencil).label;
      entries.set(key, { key, kind: "nodes", id: n.id, status: "changed", name: n.label || type, type, lines: [] });
    }
  const describe = (groups: readonly Group[]) => {
    const some = drafts.filter((d) => groups.includes(d.group) && !entries.has(d.key));
    if (!some.length) return;
    const found = compareVersions(now, changed(now, some), false).entries;
    const byThing = new Map(found.map((e) => [`${e.kind}:${e.id}`, e]));
    for (const d of some) {
      const entry = byThing.get(`${d.kind}:${d.id}`);
      if (entry) entries.set(d.key, entry);
    }
  };
  // A component may have a row in each of these.
  describe(["new", "measured"]);
  describe(["hand"]);
  describe(["close"]);
  describe(["unseen"]);
  const order = new Map([...entries.keys()].map((key, i) => [key, i]));
  const rows = drafts
    .flatMap(({ kind: _kind, id: _id, ...d }): Row[] => {
      const entry = entries.get(d.key);
      // Nothing anyone can see differs.
      if (!entry) return [];
      return [
        {
          ...d,
          entry: { ...entry, key: d.key, ...(d.group === "unseen" ? { status: "unseen", lines: [] } : {}) },
        },
      ];
    })
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || order.get(a.key)! - order.get(b.key)!);
  for (const r of rows) r.needs = r.needs.filter((need) => entries.has(need));
  const offered = drafts.filter((d) => d.group !== "unseen");
  return {
    rows,
    removals: new Removals(now, rows, (some) => withRows(now, some)),
    comparison: compareVersions(now, changed(now, offered), false),
    tooMany,
  };
}

/** A new component's settings, with the note of where they come from. */
function noted(c: ImportComponent, id: string, shared: boolean): Record<string, unknown> {
  const traced = c.props?.traced as Traced | undefined;
  if (!traced || (!c.namespace && !shared && saysName(id, c.label))) return { ...c.props };
  return { ...c.props, traced: { as: fullName(c), ...traced } };
}

const edgeOf = (l: ImportLink, from: string, to: string, id: string): DiagramEdge => ({
  id,
  from,
  to,
  ...(l.relation === "flow" ? { kind: l.kind ?? "async" } : { relation: l.relation }),
  ...(l.inferred ? { kind: l.kind, relationOrigin: "inferred" as const } : {}),
  ...(l.label ? { label: l.label } : {}),
  ...(l.props && Object.keys(l.props).length ? { props: { ...l.props } } : {}),
});

/** The connection a call is drawn as: of the same consumer group and kind if there are several. */
function edgeFor(
  l: ImportLink,
  flows: readonly DiagramEdge[],
  now: DiagramFile,
  from: string,
  to: string,
  seen: ReadonlySet<string>,
): DiagramEdge | undefined {
  const same = l.relation === "flow" ? flows.filter((e) => e.to === to) : [];
  // Drawn as a dependency, or the other way round: either way it's there.
  const all = same.length ? same : now.edges.filter((e) => e.from === from && e.to === to);
  const free = all.filter((e) => !seen.has(e.id));
  const score = (e: DiagramEdge) =>
    (e.props?.group !== undefined && e.props.group === l.props?.group ? 2 : 0) +
    ((e.kind ?? "async") === l.kind ? 1 : 0);
  return [...free].sort((a, b) => score(b) - score(a))[0] ?? all[0];
}

/** One thing's differences as up to three rows, one for each weight. */
function rowsOf(
  kind: "nodes" | "edges",
  id: string,
  part: string,
  differences: readonly Difference[],
  calls: number,
  before: number | undefined,
  text: { label?: string; weight?: Weight } = {},
): Draft[] {
  return (["measured", "hand", "close"] as const).flatMap((group): Draft[] => {
    const mine = differences.filter((d) => d.weight === group);
    const label = text.weight === group ? text.label : undefined;
    if (!mine.length && label === undefined) return [];
    const partial = mine.some((d) => d.partial);
    return [
      {
        kind,
        id,
        part,
        group,
        on: group === "measured" && !partial,
        needs: [],
        calls,
        ...(before && group !== "hand" ? { before } : {}),
        ...(partial ? { partial } : {}),
        change: {
          do: "set",
          of: kind,
          id,
          values: mine.map((d) => ({ path: d.path, value: d.after })),
          calls,
          ...(label === undefined ? {} : { label }),
        },
      },
    ];
  });
}

function unseen(of: "nodes" | "edges", id: string, now: DiagramFile): Draft {
  const simulations = (now.simulations ?? []).filter((s) => mentions(s, id)).length;
  return {
    kind: of,
    id,
    group: "unseen",
    on: false,
    needs: [],
    ...(simulations ? { simulations } : {}),
    change: { do: "remove", of, id },
  };
}

/** Whether a simulation sends from, breaks, sets or measures it. */
function mentions(s: Simulation, id: string): boolean {
  const inside = (v: unknown): boolean =>
    v === id ||
    (Array.isArray(v)
      ? v.some(inside)
      : typeof v === "object" && v !== null && Object.entries(v).some(([key, x]) => key === id || inside(x)));
  return (
    s.traffic.some((p) => p.node === id) ||
    inside(s.setup) ||
    (s.timeline ?? []).some((step) => inside(step.action)) ||
    (s.expectations ?? []).some((e) => "node" in e.metric && e.metric.node === id)
  );
}

// ---------------------------------------------------------------- simulations

const IMPORTED = "imported-traffic";

interface NewRate {
  before?: number;
  after: number;
  /** The row that changes it. */
  row: string;
  on: boolean;
  group: Group;
  part: string;
}

function simulationRows(now: DiagramFile, graph: ImportGraph, rates: ReadonlyMap<string, NewRate>): Draft[] {
  const out: Draft[] = [];
  const rateNow = (id: string) => readPath(now.nodes.find((n) => n.id === id)?.props, "ratePerSec");
  for (const s of now.simulations ?? []) {
    const moved = [...new Set(s.traffic.map((p) => p.node))].filter((id) => rates.get(id)?.before);
    if (!moved.length) continue;
    const base = {
      kind: "simulations" as const,
      id: s.id,
      needs: moved.map((id) => rates.get(id)!.row),
      part: JSON.stringify(moved.map((id) => rates.get(id)!.part)),
    };
    // Selecting all measurements must never bring in a hand-edited or uncertain rate as a dependency.
    const sources = moved.map((id) => rates.get(id)!);
    const hand = sources.some((rate) => rate.group === "hand");
    const close = !hand && sources.some((rate) => rate.group === "close");
    const untouched =
      s.id === IMPORTED &&
      s.traffic.every((p) => p.shape.kind === "constant" && p.shape.ratePerSec === rateNow(p.node));
    // The saved multiplier may be the author's. Ask before replacing it, even if the base rates still match.
    const changesMultiplier = (s.multipliers?.traffic ?? 1) !== (graph.trafficTimes ?? 1);
    if (untouched)
      out.push({
        ...base,
        group: hand ? "hand" : close ? "close" : "measured",
        on: sources.every((rate) => rate.on) && !changesMultiplier,
        change: {
          do: "follow",
          id: s.id,
          rates: Object.fromEntries(moved.map((id) => [id, rates.get(id)!.after])),
          ...(graph.trafficTimes ? { times: graph.trafficTimes } : {}),
        },
      });
    else
      out.push({
        ...base,
        group: close ? "close" : "hand",
        on: false,
        change: {
          do: "scale",
          id: s.id,
          by: Object.fromEntries(moved.map((id) => [id, rates.get(id)!.after / rates.get(id)!.before!])),
        },
      });
  }
  return out;
}

const within = (least: number, n: number, most: number) => Math.min(most, Math.max(least, n));
const scaledRate = (rate: number, by: number) =>
  rate > 0 ? Math.min(SIM_LIMITS.ratePerSec, Number((rate * by).toPrecision(3))) : rate;

function scaled(shape: TrafficShape, by: number): TrafficShape {
  switch (shape.kind) {
    case "burst":
      return { ...shape, count: shape.count > 0 ? within(1, Math.round(shape.count * by), LIMITS.maxMessageCount) : 0 };
    case "constant":
      return { ...shape, ratePerSec: scaledRate(shape.ratePerSec, by) };
    case "ramp":
      return {
        ...shape,
        ...(shape.startRate === undefined ? {} : { startRate: scaledRate(shape.startRate, by) }),
        stages: shape.stages.map((s) => ({ ...s, targetRate: scaledRate(s.targetRate, by) })),
      };
    case "spike":
      return { ...shape, baseRate: scaledRate(shape.baseRate, by), peakRate: scaledRate(shape.peakRate, by) };
  }
}

function followed(s: Simulation, { rates, times }: Extract<Change, { do: "follow" }>): Simulation {
  const { multipliers, ...rest } = s;
  const { traffic: _was, ...others } = multipliers ?? {};
  const next = { ...others, ...(times ? { traffic: times } : {}) };
  return {
    ...rest,
    ...(Object.keys(next).length ? { multipliers: next } : {}),
    traffic: s.traffic.map((p) =>
      Object.hasOwn(rates, p.node) && p.shape.kind === "constant"
        ? { ...p, shape: { ...p.shape, ratePerSec: rates[p.node] } }
        : p,
    ),
  };
}

/**
 * A file holds only so many dots, over all its simulations. Those that grew past it get more messages to a dot, in the
 * steps Live picks itself: 1, 2, 5, 10, 20, 50…
 */
function withinVolume(before: readonly Simulation[], after: Simulation[]): Simulation[] {
  const volume = (list: readonly Simulation[]) => list.reduce((sum, s) => sum + simulationVolume(s), 0);
  if (volume(after) <= LIMITS.maxTrafficVolume) return after;
  const grew = new Set(after.filter((s, i) => simulationVolume(s) > simulationVolume(before[i])));
  const room = LIMITS.maxTrafficVolume - volume(after.filter((s) => !grew.has(s)));
  if (room <= 0) return after;
  const times = volume([...grew]) / room;
  return after.map((s) => {
    if (!grew.has(s)) return s;
    const least = Math.max(1, s.scale ?? 1) * times;
    const power = 10 ** Math.floor(Math.log10(least));
    return { ...s, scale: power * [1, 2, 5, 10, 20].find((n) => n * power >= least)! };
  });
}

// ---------------------------------------------------------------- applying

type SetChange = Extract<Change, { do: "set" }>;

function withValues<T extends DiagramNode | DiagramEdge>(item: T, c: SetChange): T {
  const props: Record<string, unknown> = { ...item.props };
  const traced = tracedOf(props) ?? {};
  const set = { ...traced.set };
  for (const { path, value } of c.values) {
    set[path] = value;
    const [first, second] = path.split(".");
    if (second === undefined) props[first] = value;
    else {
      const outer = props[first];
      props[first] = { ...(typeof outer === "object" && outer !== null ? outer : {}), [second]: value };
    }
  }
  const as = c.as ?? traced.as;
  // What wasn't taken over still rests on the requests before. One number is kept for all, so the more careful one.
  const older = Object.keys(traced.set ?? {}).some((path) => !c.values.some((v) => v.path === path));
  const calls = older && traced.calls ? Math.min(traced.calls, c.calls) : c.calls;
  props.traced = { ...(as ? { as } : {}), calls, ...(Object.keys(set).length ? { set } : {}) };
  const { label: _label, ...rest } = item;
  if (c.label === undefined) return { ...item, props };
  return { ...rest, ...(c.label ? { label: c.label } : {}), props } as T;
}

/** The diagram with some rows' changes in it, and what that takes away gone from everywhere the canvas takes it from. */
const changed = (d: DiagramFile, rows: readonly { change: Change }[]): DiagramFile => {
  const next = withRows(d, rows);
  return rows.some((r) => r.change.do === "remove") ? tidied(next) : next;
};

/** The rows' changes alone. A row whose thing is gone by now does nothing. */
function withRows(d: DiagramFile, rows: readonly { change: Change }[]): DiagramFile {
  const changes = rows.map((r) => r.change);
  const pick = <K extends Change["do"]>(what: K) =>
    changes.filter((c): c is Extract<Change, { do: K }> => c.do === what);
  const removed = { nodes: new Set<string>(), edges: new Set<string>() };
  for (const c of pick("remove")) removed[c.of].add(c.id);
  // All that's set of one thing at once: its note says what all of it rests on.
  const sets = { nodes: new Map<string, SetChange>(), edges: new Map<string, SetChange>() };
  for (const c of pick("set")) {
    const was = sets[c.of].get(c.id);
    sets[c.of].set(c.id, was ? { ...was, ...c, values: [...was.values, ...c.values] } : c);
  }
  const names = new Map(pick("name").map((c) => [c.id, c.as]));
  const update = <T extends DiagramNode | DiagramEdge>(item: T, of: "nodes" | "edges"): T => {
    const c = sets[of].get(item.id);
    const next = c ? withValues(item, c) : item;
    const as = of === "nodes" ? names.get(item.id) : undefined;
    if (as === undefined) return next;
    const { as: _was, ...noted } = tracedOf(next.props) ?? {};
    return { ...next, props: { ...next.props, traced: { as, ...noted } } };
  };

  const here = new Set([...d.nodes, ...d.edges, ...(d.groups ?? []), ...(d.annotations ?? [])].map((x) => x.id));
  const kept = d.nodes.filter((n) => !removed.nodes.has(n.id));
  const newEdges = pick("add-edge").flatMap(({ edge }) => (here.has(edge.id) ? [] : [edge]));
  const wanted = pick("add-node").flatMap(({ node }) => (here.has(node.id) ? [] : [node]));
  const added = stillFree(d, wanted) ? wanted : placed(d, wanted, newEdges);
  const nodes = [...kept.map((n) => update(n, "nodes")), ...added];
  const ends = new Set([...nodes, ...(d.annotations ?? [])].map((x) => x.id));
  const edges = [
    ...d.edges
      .filter((e) => !removed.edges.has(e.id) && !removed.nodes.has(e.from) && !removed.nodes.has(e.to))
      .map((e) => update(e, "edges")),
    ...newEdges.filter((e) => ends.has(e.from) && ends.has(e.to)),
  ];

  const follow = new Map(pick("follow").map((c) => [c.id, c]));
  const scale = new Map(pick("scale").map((c) => [c.id, c]));
  const simulations = d.simulations?.map((s) => {
    const by = scale.get(s.id)?.by;
    const f = follow.get(s.id);
    if (f) return followed(s, f);
    if (!by) return s;
    return {
      ...s,
      traffic: s.traffic.map((p) => (Object.hasOwn(by, p.node) ? { ...p, shape: scaled(p.shape, by[p.node]) } : p)),
    };
  });
  return { ...d, nodes, edges, ...(simulations ? { simulations: withinVolume(d.simulations!, simulations) } : {}) };
}

/** Where the numbers come from, in the import's own words. What a person wrote around that sentence stays. */
export function describedBy(was: string | undefined, graph: ImportGraph, standsIn: boolean): string | undefined {
  const sentence = graph.description
    ?.replace(/^Drawn from/, "Updated from")
    .replace(/ rates: they are stand-ins\.$/, standsIn ? "$&" : " rates.");
  if (!sentence) return was;
  const before = was?.trim();
  if (!before) return sentence;
  return ALIKE.sentence.test(before) ? before.replace(ALIKE.sentence, () => sentence) : `${before}\n\n${sentence}`;
}

/** A concurrent edit can claim a proposed id or change the very measurement on screen. */
export function applyComparison(original: DiagramFile, current: DiagramFile, graph: ImportGraph, rows: readonly Row[]) {
  return diagramDiff(original, current).hasChanges ? undefined : applyRows(current, graph, rows);
}

/** The diagram with the ticked rows taken over, as it's saved. */
export function applyRows(d: DiagramFile, graph: ImportGraph, rows: readonly Row[]): DiagramFile {
  const next = changed(d, rows);
  if (!rows.some((r) => r.change.do !== "remove" && r.change.do !== "name")) return next;
  const standsIn =
    graph.coverage?.rates === "none" &&
    rows.some((r) => r.change.do === "add-node" && r.change.node.props?.ratePerSec !== undefined);
  return { ...next, description: describedBy(d.description, graph, standsIn) };
}

/** Ticks or unticks rows, and with them what they need, or what needs them. */
export function tick(
  rows: readonly Row[],
  picked: ReadonlySet<string>,
  keys: readonly string[],
  on: boolean,
): ReadonlySet<string> {
  const next = new Set(picked);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const key of keys) {
    if (on) next.add(key);
    else next.delete(key);
    if (on) for (const need of byKey.get(key)?.needs ?? []) next.add(need);
  }
  if (!on) for (const r of rows) if (r.needs.some((need) => !next.has(need))) next.delete(r.key);
  return next;
}

/** What a person's tick is remembered by: the action, and the service in the file it was about. */
export const tickOf = (r: Pick<Row, "key" | "part">) => JSON.stringify([r.key, r.part]);

/** What a person ticked and unticked so far, by `tickOf`. It outlives a change of the matches; its rows may not. */
export type Touched = ReadonlyMap<string, boolean>;

/** What is ticked now. A removal is only ever ticked by a person, and only while the canvas would allow it. */
export const pickedOf = ({ rows, removals }: Plan, touched: Touched) => removals.settle(picksOf(rows, touched));

/** After a person ticked or unticked some rows. Only what that changed is theirs: the rest keeps following the matches. */
export function touch(plan: Plan, touched: Touched, keys: readonly string[], on: boolean): Touched {
  const { rows, removals } = plan;
  const picked = pickedOf(plan, touched);
  const next = removals.settle(tick(rows, picked, keys, on));
  const changed = rows.filter(({ key }) => next.has(key) !== picked.has(key));
  return new Map([...touched, ...changed.map((r): [string, boolean] => [tickOf(r), next.has(r.key)])]);
}

/** What is ticked: what a person ticked or unticked, else what is by itself. Never without what it needs. */
export function picksOf(rows: readonly Row[], touched: ReadonlyMap<string, boolean> = new Map()): ReadonlySet<string> {
  const picked = new Set(rows.filter((r) => touched.get(tickOf(r)) ?? r.on).map((r) => r.key));
  for (const r of rows) if (r.needs.some((need) => !picked.has(need))) picked.delete(r.key);
  return picked;
}
