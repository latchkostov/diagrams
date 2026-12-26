import { preserveUnknown } from "../interop/native";
import { fromFlow, toFlow } from "../canvas/convert";
import { withoutCollapsed } from "../model/collapsed";
import { withoutComments } from "../model/comments";
import { remapScaler, scalerGroupRemap } from "../model/kedaBindings";
import { relationOf } from "../model/relations";
import { baseStencilId } from "../stencils/vendorParents";
import type { RouteTable } from "../model/requestRouting";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation, TimelineAction } from "../model/types";

// Which things in two versions are the same thing. Ids decide; what's left is paired only when one candidate stands
// out, and the pair is remembered as a guess. The older version then takes the newer one's ids, so `diagramDiff`
// (the one comparison engine) and every reference inside the file agree.

/**
 * The diagram as the canvas would save it: defaults filled, pixels rounded, empty texts and settings left out. Which
 * boundaries it opens collapsed is how someone looks at it: everything is compared and drawn expanded. Review comments
 * are about the diagram and not in it, and a list of changes may be copied to anywhere: they're left out. So is the
 * note of what traces measured: the settings themselves say what differs.
 */
export function comparable(file: DiagramFile): DiagramFile {
  const d = withoutComments(withoutCollapsed(file));
  const f = toFlow(d);
  const out = preserveUnknown(fromFlow(f.meta, f.nodes, f.edges), d);
  const tidy = <T extends object>(item: T): T =>
    Object.fromEntries(
      Object.entries(item).filter(
        ([key, v]) =>
          v !== undefined &&
          v !== "" &&
          // Who may share this copy, not what it holds.
          key !== "private" &&
          !(key === "props" && !Object.values(v ?? {}).some((x) => x !== undefined)),
      ),
    ) as T;
  const noted = <T extends { props?: Record<string, unknown> }>(item: T): T => {
    if (item.props?.traced === undefined) return item;
    const { traced: _traced, ...props } = item.props;
    return { ...item, props };
  };
  return {
    ...tidy(out),
    title: out.title,
    nodes: out.nodes.map((n) => ({ ...tidy(noted(n)), label: n.label })),
    edges: out.edges.map((e) => tidy(noted(e))),
    ...(out.groups ? { groups: out.groups.map((g) => ({ ...tidy(g), label: g.label })) } : {}),
    ...(out.annotations ? { annotations: out.annotations.map((a) => ({ ...tidy(a), text: a.text })) } : {}),
  };
}

const BEFORE = " (before)";
/** An id as its file has it, for one nothing in the diagram goes by. */
export const ownId = (id: string) => id.replaceAll(BEFORE, "");

export interface Matched {
  /** The older version with the newer one's ids. */
  before: DiagramFile;
  /** What was paired by a guess, not by id: "nodes:orders", by the newer version's ids. */
  guessed: ReadonlySet<string>;
}

const words = (s: string | undefined) => (s ?? "").toLocaleLowerCase().replace(/\s+/g, " ").trim();
const kindOf = (n: DiagramNode) => baseStencilId(n.stencil);

/** Pairs what has the same key on both sides, when exactly one thing has it on each. */
function pairUnique<T extends { id: string }>(
  old: readonly T[],
  next: readonly T[],
  key: (item: T, side: "old" | "next") => string | undefined,
  pairs: Map<string, string>,
) {
  const taken = new Set(pairs.values());
  const index = (items: readonly T[], side: "old" | "next") => {
    const out = new Map<string, T | null>();
    for (const item of items) {
      if (side === "old" ? pairs.has(item.id) : taken.has(item.id)) continue;
      const k = key(item, side);
      if (k) out.set(k, out.has(k) ? null : item);
    }
    return out;
  };
  const news = index(next, "next");
  let found = false;
  for (const [k, o] of index(old, "old")) {
    const n = news.get(k);
    if (!o || !n) continue;
    pairs.set(o.id, n.id);
    found = true;
  }
  return found;
}

/** Older id → newer id for everything that has the same id on both sides. */
const sameIds = <T extends { id: string }>(
  old: readonly T[],
  next: readonly T[],
  distrust?: (o: T, n: T) => boolean,
) => {
  const byId = new Map(next.map((n) => [n.id, n]));
  const pairs = new Map<string, string>();
  for (const o of old) {
    const n = byId.get(o.id);
    if (n && !distrust?.(o, n)) pairs.set(o.id, o.id);
  }
  return pairs;
};

function matchNodes(before: DiagramFile, after: DiagramFile): Map<string, string> {
  const key = (n: DiagramNode) => (words(n.label) ? `${kindOf(n)}\n${words(n.label)}` : undefined);
  const count = (nodes: readonly DiagramNode[]) => {
    const out = new Map<string, number>();
    for (const n of nodes) out.set(key(n) ?? "", (out.get(key(n) ?? "") ?? 0) + 1);
    return out;
  };
  const olds = count(before.nodes);
  const news = count(after.nodes);
  // Two imports both number their nodes n1, n2…: an id whose name and kind both differ isn't trusted when what it
  // stood for is plainly somewhere else in the other version.
  const pairs = sameIds(before.nodes, after.nodes, (o, n) => {
    if (kindOf(o) === kindOf(n) || words(o.label) === words(n.label)) return false;
    return news.get(key(o) ?? "-") === 1 || olds.get(key(n) ?? "-") === 1;
  });
  const boundary = (d: DiagramFile) => {
    const labels = new Map((d.groups ?? []).map((g) => [g.id, words(g.label)]));
    return (n: DiagramNode) => labels.get(n.group ?? "") ?? "";
  };
  const oldBoundary = boundary(before);
  const newBoundary = boundary(after);
  const run = (k: (n: DiagramNode, side: "old" | "next") => string | undefined) =>
    pairUnique(before.nodes, after.nodes, k, pairs);
  run(key);
  run((n, side) => {
    const k = key(n);
    return k && `${k}\n${side === "old" ? oldBoundary(n) : newBoundary(n)}`;
  });
  run((n) => words(n.label) || undefined);
  // Renamed: the same kind joined to the same neighbours. Each pass can settle the next one's neighbours.
  const neighbours = (d: DiagramFile, name: (id: string) => string | undefined) => {
    const out = new Map<string, string[]>();
    const add = (id: string, other: string, way: string) => {
      const known = name(other);
      out.set(id, [...(out.get(id) ?? []), known === undefined ? "?" : `${way}${known}`]);
    };
    for (const e of d.edges) {
      add(e.from, e.to, ">");
      add(e.to, e.from, "<");
    }
    return (n: DiagramNode) => {
      const list = out.get(n.id);
      return list?.some((x) => x !== "?") ? `${kindOf(n)}\n${[...list].sort().join("\n")}` : undefined;
    };
  };
  for (let i = 0; i < 5; i++) {
    const settled = new Set(pairs.values());
    const oldKey = neighbours(before, (id) => pairs.get(id));
    const newKey = neighbours(after, (id) => (settled.has(id) ? id : undefined));
    if (!run((n, side) => (side === "old" ? oldKey(n) : newKey(n)))) break;
  }
  return pairs;
}

/** Before the id of something the newer version doesn't have: no id starts like it. */
const GONE = "\u0000";

function matchEdges(
  before: DiagramFile,
  after: DiagramFile,
  ends: ReadonlyMap<string, string>,
  guess: boolean,
): Map<string, string> {
  const moved = (e: DiagramEdge, side: "old" | "next") =>
    side === "old" ? [ends.get(e.from) ?? `${GONE}${e.from}`, ends.get(e.to) ?? `${GONE}${e.to}`] : [e.from, e.to];
  const at = (e: DiagramEdge, side: "old" | "next") => moved(e, side).join("\n");
  const places = (edges: readonly DiagramEdge[], side: "old" | "next") => new Set(edges.map((e) => at(e, side)));
  const oldAt = places(before.edges, "old");
  const newAt = places(after.edges, "next");
  // As for nodes: e1 joining other things, when what either of them joins is still joined in the other version.
  const pairs = guess
    ? sameIds(before.edges, after.edges, (o, n) => {
        const [from, to] = moved(o, "old");
        return from !== n.from && to !== n.to && (newAt.has(at(o, "old")) || oldAt.has(at(n, "next")));
      })
    : sameIds(before.edges, after.edges);
  if (!guess) return pairs;
  const run = (key: (e: DiagramEdge, side: "old" | "next") => string) =>
    pairUnique(before.edges, after.edges, key, pairs);
  run((e, side) => [at(e, side), relationOf(e), e.kind, words(e.label)].join("\n"));
  run((e, side) => [at(e, side), relationOf(e)].join("\n"));
  run(at);
  return pairs;
}

/** Pairs two versions and gives the older one the newer one's ids. `guess` off: only equal ids are the same thing. */
export function matchVersions(before: DiagramFile, after: DiagramFile, guess = true): Matched {
  const nodes = guess ? matchNodes(before, after) : sameIds(before.nodes, after.nodes);
  const paired = <T extends { id: string }>(
    old: readonly T[] = [],
    next: readonly T[] = [],
    key: (item: T) => string,
  ) => {
    const pairs = sameIds(old, next);
    if (guess) pairUnique(old, next, (item) => key(item) || undefined, pairs);
    return pairs;
  };
  const groups = paired(before.groups, after.groups, (g) => words(g.label));
  const annotations = paired(
    before.annotations,
    after.annotations,
    (a) => words(a.text) && `${a.kind}\n${words(a.text)}`,
  );
  const simulations = paired(before.simulations, after.simulations, (s) => words(s.title));
  const edges = matchEdges(before, after, new Map([...nodes, ...annotations]), guess);

  const guessed = new Set<string>();
  const idsOf = (d: DiagramFile) =>
    new Set(
      [d.nodes, d.edges, d.groups ?? [], d.annotations ?? [], d.simulations ?? []].flatMap((list) =>
        list.map((item) => item.id),
      ),
    );
  const known = idsOf(before);
  const taken = idsOf(after);
  /** An id for what the newer version doesn't have. */
  const aside = (id: string) => {
    let free = id;
    while (taken.has(free)) free += BEFORE;
    taken.add(free);
    return free;
  };
  /** Every older id's new id. One that isn't matched but means something else in the newer version steps aside. */
  const ids = (kind: string, items: readonly { id: string }[] = [], pairs: ReadonlyMap<string, string>) => {
    const out = new Map<string, string>();
    for (const { id } of items) {
      const to = pairs.get(id);
      if (to !== undefined) {
        out.set(id, to);
        if (to !== id) guessed.add(`${kind}:${to}`);
      } else out.set(id, aside(id));
    }
    // A reference to something the older version lost isn't one to what goes by that id now.
    for (const [id, to] of pairs) if (to !== id && !known.has(to)) out.set(to, aside(to));
    return out;
  };
  const maps: IdMaps = {
    nodes: new Map([...ids("nodes", before.nodes, nodes), ...ids("annotations", before.annotations, annotations)]),
    edges: ids("edges", before.edges, edges),
    groups: ids("groups", before.groups, groups),
    simulations: ids("simulations", before.simulations, simulations),
  };
  const changed = Object.values(maps).some((map) => [...map].some(([from, to]) => from !== to));
  return { before: changed ? withIds(before, maps) : before, guessed };
}

interface IdMaps {
  /** Nodes and annotations share one namespace. */
  nodes: ReadonlyMap<string, string>;
  edges: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
  simulations: ReadonlyMap<string, string>;
}

/** The same diagram under other ids, references included. */
function withIds(d: DiagramFile, { nodes, edges, groups, simulations }: IdMaps): DiagramFile {
  const node = (id: string) => nodes.get(id) ?? id;
  const edge = (id: string) => edges.get(id) ?? id;
  const any = (id: string) => nodes.get(id) ?? edges.get(id) ?? groups.get(id) ?? id;
  const keys = <T>(record: Record<string, T>, to: (id: string) => string, value: (v: T) => T = (v) => v) =>
    Object.fromEntries(Object.entries(record).map(([id, v]) => [to(id), value(v)]));
  const parent = <T extends { id: string; group?: string }>(item: T, id: string): T => ({
    ...item,
    id,
    ...(item.group ? { group: groups.get(item.group) ?? item.group } : {}),
  });
  const caller = <T extends { onMiss?: string | null } | undefined>(c: T): T =>
    typeof c?.onMiss === "string" ? { ...c, onMiss: edge(c.onMiss) } : c;
  const readers = scalerGroupRemap(d.edges, nodes, edges);
  /** What an expectation measures: a component, and one of its consumer groups (some are named after an id). */
  const measured = <T extends { node: string; group?: string }>(m: T): T => ({
    ...m,
    node: node(m.node),
    ...(m.group === undefined ? {} : { group: readers.get(m.node)?.get(m.group) ?? m.group }),
  });
  const settings = (props: Record<string, unknown>): Record<string, unknown> => {
    const out = structuredClone(props);
    remapScaler(out, nodes, readers);
    const table = out.routeTable as RouteTable | undefined;
    for (const action of [...(table?.rules ?? []), ...(table?.default ? [table.default] : [])])
      for (const target of action.targets ?? []) target.edgeId = edge(target.edgeId);
    return out;
  };
  const action = (a: TimelineAction): TimelineAction => {
    switch (a.do) {
      case "note":
        return a.focus ? { ...a, focus: a.focus.map(node) } : a;
      case "props":
        return { ...a, node: node(a.node), props: settings(a.props) };
      case "fault": {
        const f = a.fault;
        return {
          ...a,
          fault:
            f.kind === "boundary"
              ? { ...f, boundary: groups.get(f.boundary) ?? f.boundary }
              : f.kind === "link"
                ? { ...f, edge: edge(f.edge) }
                : { ...f, node: node(f.node) },
        };
      }
      default:
        return { ...a, node: node(a.node) };
    }
  };
  const simulation = (s: Simulation): Simulation => ({
    ...s,
    id: simulations.get(s.id) ?? s.id,
    ...(s.setup
      ? {
          setup: {
            ...s.setup,
            ...(s.setup.edges ? { edges: keys(s.setup.edges, edge, (v) => ({ ...v, caller: caller(v.caller) })) } : {}),
            ...(s.setup.status ? { status: keys(s.setup.status, node) } : {}),
            ...(s.setup.props ? { props: keys(s.setup.props, node, settings) } : {}),
          },
        }
      : {}),
    traffic: s.traffic.map((p) => ({ ...p, node: node(p.node) })),
    ...(s.timeline ? { timeline: s.timeline.map((step) => ({ ...step, action: action(step.action) })) } : {}),
    ...(s.expectations
      ? {
          expectations: s.expectations.map((e) => ("node" in e.metric ? { ...e, metric: measured(e.metric) } : e)),
        }
      : {}),
  });
  return {
    ...d,
    nodes: d.nodes.map((n) => ({ ...parent(n, node(n.id)), ...(n.props ? { props: settings(n.props) } : {}) })),
    edges: d.edges.map((e) => ({
      ...e,
      id: edge(e.id),
      from: node(e.from),
      to: node(e.to),
      ...(e.props
        ? {
            props: {
              ...e.props,
              ...(e.props.caller ? { caller: caller(e.props.caller as { onMiss?: string }) } : {}),
              // An inferred reader group is named after the component it leads to.
              ...(e.props.groupOrigin === "inferred" ? { group: node(String(e.props.group)) } : {}),
            },
          }
        : {}),
    })),
    ...(d.groups ? { groups: d.groups.map((g) => parent(g, groups.get(g.id) ?? g.id)) } : {}),
    ...(d.annotations ? { annotations: d.annotations.map((a) => parent(a, node(a.id))) } : {}),
    ...(d.simulations ? { simulations: d.simulations.map(simulation) } : {}),
    ...(d.layerOrder ? { layerOrder: d.layerOrder.map(node) } : {}),
    ...(d.checks?.ignore
      ? { checks: { ...d.checks, ignore: d.checks.ignore.map((i) => ({ ...i, target: any(i.target) })) } }
      : {}),
  };
}
