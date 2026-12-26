import type { ImportComponent, ImportGraph, ImportLink } from "../interop/infra/graph";
import { stencilOf } from "../interop/traces/graph";
import { fullName, idOf, SCHEDULE, tracedOf, UNTRACED, USERS } from "../interop/traces/traced";
import { relationOf } from "../model/relations";
import type { DiagramEdge, DiagramFile, DiagramNode, SimRole } from "../model/types";
import { getStencil } from "../stencils/registry";
import { baseStencilId } from "../stencils/vendorParents";
import { domainName, goesWith, kindOfRole, looseName, namesOf, plainName, saysMore, wordsOf, type Kind } from "./names";

// Which component of the open diagram each name in a trace file is (docs/research/traces-update.md Â§ Matching). A
// component is taken only when exactly one fits. What a person chose goes first and is never overruled.

/** One name in the file. */
export interface Part {
  key: string;
  label: string;
  /** Callers the import made up, because the traces don't name them. */
  madeUp?: "users" | "untraced" | "schedule";
  kind: Kind | undefined;
  stencil: string;
  c: ImportComponent;
}

/** What a person decided about a part: a component's id, or that it's new, or that it's left alone. */
export type Choice = { node: string } | "new" | "out";

export type Match =
  /** It's this component: by the note of an import, by name, by its connections, or because a person said so. */
  | { is: "matched"; node: string; by: "import" | "name" | "connections" | "you" }
  /** The diagram doesn't have it. */
  | { is: "new"; by?: "you" }
  /** Several could be it, or it could be several: left alone until a person says which. */
  | { is: "unsure"; nodes: string[] }
  /** Callers from outside the file: the diagram has something that calls what they call. */
  | { is: "covered" }
  /** Left alone, because a person said so. */
  | { is: "out" };

export interface Matching {
  parts: Part[];
  of: ReadonlyMap<string, Match>;
  /** Component id â†’ the part it is. */
  parted: ReadonlyMap<string, string>;
  /** What could be the same, but isn't certain enough. */
  hints: { key: string; node: string }[];
}

export const ALIKE = {
  /** The sentence an import writes in the description: its numbers, and its ids, come from traces. */
  sentence:
    /(?:Drawn|Updated) from [\d,]+ traces? \([^)]*\) covering [\d,]+ (?:seconds?|minutes?)\. (?:Too few requests|Rates) [^.]*\./,
};

export const roleOf = (n: Pick<DiagramNode, "stencil">): SimRole => getStencil(n.stencil).simRole;
const isFlow = (e: DiagramEdge) => relationOf(e) === "flow";

/** The diagram's flows, by component. */
export class Flows {
  readonly out = new Map<string, DiagramEdge[]>();
  readonly into = new Map<string, DiagramEdge[]>();
  readonly nodes: ReadonlyMap<string, DiagramNode>;
  constructor(d: DiagramFile) {
    this.nodes = new Map(d.nodes.map((n) => [n.id, n]));
    const add = (to: Map<string, DiagramEdge[]>, id: string, e: DiagramEdge) => {
      const list = to.get(id);
      if (list) list.push(e);
      else to.set(id, [e]);
    };
    for (const e of d.edges)
      if (isFlow(e)) {
        add(this.out, e.from, e);
        add(this.into, e.to, e);
      }
  }

  /**
   * What a component's calls reach, and by which way: directly, or through what traces don't show, such as a load
   * balancer (`through` says which component may be passed).
   */
  reach(from: string, through: (n: DiagramNode) => boolean): Map<string, DiagramEdge[]> {
    const ways = new Map<string, DiagramEdge[]>();
    const queue: { id: string; way: DiagramEdge[] }[] = [{ id: from, way: [] }];
    for (const { id, way } of queue)
      for (const e of this.out.get(id) ?? []) {
        if (e.to === from || ways.has(e.to)) continue;
        const next = [...way, e];
        ways.set(e.to, next);
        const n = this.nodes.get(e.to);
        if (n && next.length < 5 && through(n)) queue.push({ id: e.to, way: next });
      }
    return ways;
  }
}

/** Two sides of the file's calls, by part. */
function neighbours(links: readonly ImportLink[]) {
  const out = new Map<string, { key: string; way: "to" | "from" }[]>();
  const add = (key: string, other: string, way: "to" | "from") => {
    const list = out.get(key);
    if (list) list.push({ key: other, way });
    else out.set(key, [{ key: other, way }]);
  };
  for (const l of links)
    if (l.relation === "flow") {
      add(l.from, l.to, "to");
      add(l.to, l.from, "from");
    }
  return out;
}

export function partsOf(graph: ImportGraph): Part[] {
  return graph.components.map((c): Part => {
    const stencil = stencilOf(c);
    const madeUp =
      c.key === USERS ? "users" : c.key === UNTRACED ? "untraced" : c.key.startsWith(SCHEDULE) ? "schedule" : undefined;
    return {
      key: c.key,
      label: c.label,
      ...(madeUp ? { madeUp } : {}),
      kind: kindOfRole(getStencil(stencil).simRole),
      stencil,
      c,
    };
  });
}

/** It says only what kind of thing it is: "Redis cache", "PostgreSQL", "Database". */
function saysOnlyKind(label: string, stencil: string, kind: Kind): boolean {
  const product = new Set(wordsOf(getStencil(stencil).label));
  return wordsOf(looseName(label, kind) && label).every((w) => product.has(w) || !looseName(w, kind));
}

export function matchParts(
  now: DiagramFile,
  graph: ImportGraph,
  choices: ReadonlyMap<string, Choice> = new Map(),
): Matching {
  const parts = partsOf(graph);
  const byKey = new Map(parts.map((p) => [p.key, p]));
  const flows = new Flows(now);
  const near = neighbours(graph.links);
  const of = new Map<string, Match>();
  const parted = new Map<string, string>();
  const boundary = new Map((now.groups ?? []).map((g) => [g.id, plainName(g.label)]));

  const claim = (key: string, node: string, by: Extract<Match, { is: "matched" }>["by"]) => {
    of.set(key, { is: "matched", node, by });
    parted.set(node, key);
  };
  for (const p of parts) {
    const choice = choices.get(p.key);
    if (choice === "new") of.set(p.key, { is: "new", by: "you" });
    else if (choice === "out") of.set(p.key, { is: "out" });
    else if (choice && flows.nodes.has(choice.node) && !parted.has(choice.node)) claim(p.key, choice.node, "you");
  }

  /** The components a part could be, by the strongest reason there is. */
  const could = new Map<string, { nodes: string[]; by: "import" | "name" | "connections" }>();
  const matchedAt = (key: string) => {
    const m = of.get(key);
    return m?.is === "matched" ? m.node : undefined;
  };
  /** How many of a part's matched neighbours are neighbours of this component too. */
  const shared = (key: string, node: string) =>
    (near.get(key) ?? []).filter(({ key: other, way }) => {
      const at = matchedAt(other);
      return (
        at !== undefined &&
        (way === "to"
          ? flows.out.get(node)?.some((e) => e.to === at)
          : flows.into.get(node)?.some((e) => e.from === at))
      );
    }).length;
  const best = <T>(items: readonly T[], score: (item: T) => number): T | undefined => {
    const scores = items.map(score);
    const top = Math.max(0, ...scores);
    return top > 0 && scores.filter((s) => s === top).length === 1 ? items[scores.indexOf(top)] : undefined;
  };
  /** Takes every pair that nothing speaks against. One match can decide the next. */
  const settle = () => {
    for (let changed = true; changed;) {
      changed = false;
      const wanted = new Map<string, string[]>();
      for (const [key, c] of could) {
        c.nodes = c.nodes.filter((id) => !parted.has(id));
        if (of.has(key) || !c.nodes.length) could.delete(key);
        else for (const id of c.nodes) wanted.set(id, [...(wanted.get(id) ?? []), key]);
      }
      for (const [key, { nodes, by }] of could) {
        const inNamespace = (k: string, id: string) => {
          const space = byKey.get(k)!.c.namespace;
          const group = flows.nodes.get(id)?.group;
          return space !== undefined && group !== undefined && boundary.get(group) === plainName(space) ? 1 : 0;
        };
        const sameProduct = (k: string, id: string) =>
          baseStencilId(byKey.get(k)!.stencil) === baseStencilId(flows.nodes.get(id)!.stencil) ? 1 : 0;
        const alone = nodes.length === 1 && wanted.get(nodes[0])!.length === 1 ? nodes[0] : undefined;
        const decided = (score: (k: string, id: string) => number) => {
          const node = nodes.length === 1 ? nodes[0] : best(nodes, (id) => score(key, id));
          if (node === undefined) return undefined;
          const rivals = wanted.get(node)!;
          return rivals.length === 1 || best(rivals, (k) => score(k, node)) === key ? node : undefined;
        };
        const node = alone ?? decided(inNamespace) ?? decided(sameProduct) ?? decided(shared);
        if (node === undefined) continue;
        claim(key, node, by);
        could.delete(key);
        changed = true;
        break;
      }
    }
  };
  /** One more reason two things could be the same. A part that has a stronger one keeps to that. */
  const tier = (
    by: "import" | "name" | "connections",
    partNames: (p: Part) => (string | undefined)[],
    nodeNames: (n: DiagramNode, kind: Kind | undefined) => (string | undefined)[],
    fits: (p: Part, n: DiagramNode, kind: Kind | undefined) => boolean,
  ) => {
    const spoken = new Set([...could.values()].flatMap((c) => c.nodes));
    const index = new Map<string, { n: DiagramNode; kind: Kind | undefined }[]>();
    for (const n of now.nodes) {
      if (parted.has(n.id) || spoken.has(n.id)) continue;
      const kind = kindOfRole(roleOf(n));
      for (const name of new Set(nodeNames(n, kind)))
        if (name) index.set(name, [...(index.get(name) ?? []), { n, kind }]);
    }
    for (const p of parts) {
      if (of.has(p.key) || could.has(p.key)) continue;
      const nodes = new Set<string>();
      for (const name of partNames(p))
        if (name)
          for (const { n, kind } of index.get(name) ?? []) {
            // A previous file may have contained just one of two services with the same local name.
            const as = tracedOf(n.props)?.as;
            if (p.c.namespace && as?.endsWith(`/${p.label}`) && as !== fullName(p.c)) continue;
            if (fits(p, n, kind)) nodes.add(n.id);
          }
      if (nodes.size) could.set(p.key, { nodes: [...nodes], by });
    }
    settle();
  };

  // 1. What an import or an update wrote: the traces' own name, else the id made from it. A copy of a component has
  // another id, so without `as` it claims nothing.
  const imported = ALIKE.sentence.test(now.description ?? "");
  // Renamed or not, its kind may have been changed by hand: a store never turned into a service, though.
  const byNote = (p: Part, n: DiagramNode, kind: Kind | undefined) => {
    const traced = tracedOf(n.props);
    // Bare ids and legacy notes cannot decide between namespaces. Let the boundary break the tie.
    if (p.c.namespace && traced?.as !== fullName(p.c)) return false;
    return p.madeUp ? kind === "source" : goesWith(p.kind, kind) || (!!traced && kind === undefined);
  };
  tier(
    "import",
    (p) => namesOf(p.c),
    (n) => [tracedOf(n.props)?.as],
    byNote,
  );
  tier(
    "import",
    (p) => [idOf(p.label)],
    (n) => {
      const traced = tracedOf(n.props);
      return !traced?.as && (traced || imported) ? [n.id] : [];
    },
    byNote,
  );
  // 2. The name as it is, then without what says only its kind or version.
  const byName = (p: Part, _n: DiagramNode, kind: Kind | undefined) => !p.madeUp && goesWith(p.kind, kind);
  const titles = (n: DiagramNode, kind: Kind | undefined) =>
    (kind === "store" || kind === "broker") && n.sublabel ? [n.label, n.sublabel] : [n.label];
  tier(
    "name",
    (p) => [plainName(p.label)],
    (n, kind) => titles(n, kind).map(plainName),
    byName,
  );
  tier(
    "name",
    (p) => [p.kind && looseName(p.label, p.kind), p.kind === "outside" ? domainName(p.label) : undefined],
    (n, kind) => (kind ? titles(n, kind).map((s) => looseName(s, kind)) : []),
    byName,
  );
  // 3. What has no name in the traces, by what it's joined to. Matches found here can lead to others.
  const passable = (n: DiagramNode) => !parted.has(n.id) && roleOf(n) === "gateway";
  const joined = new Map<string, Set<string>>();
  for (const p of parts) {
    if (of.has(p.key) || could.has(p.key)) continue;
    const found = new Set<string>();
    if (p.madeUp === "users" || p.madeUp === "schedule") {
      const targets = new Set((near.get(p.key) ?? []).map((l) => matchedAt(l.key)));
      for (const n of now.nodes) {
        const timer = baseStencilId(n.stencil) === "generic.scheduler";
        if (roleOf(n) !== "source" || parted.has(n.id) || timer !== (p.madeUp === "schedule")) continue;
        if ([...flows.reach(n.id, passable).keys()].some((id) => targets.has(id))) found.add(n.id);
      }
    } else if (p.kind === "store") {
      const product = baseStencilId(p.stencil);
      for (const { key, way } of near.get(p.key) ?? []) {
        const caller = way === "from" ? matchedAt(key) : undefined;
        for (const e of caller === undefined ? [] : (flows.out.get(caller) ?? [])) {
          const n = flows.nodes.get(e.to);
          if (!n || parted.has(n.id) || baseStencilId(n.stencil) !== product) continue;
          if (saysOnlyKind(n.label, n.stencil, "store") || saysOnlyKind(p.label, p.stencil, "store")) found.add(n.id);
        }
      }
    }
    if (found.size) joined.set(p.key, found);
  }
  tier(
    "connections",
    (p) => (joined.has(p.key) ? ["joined"] : []),
    () => ["joined"],
    (p, n) => joined.get(p.key)!.has(n.id),
  );

  // ------------------------------------------------ what's left
  for (const [key, { nodes }] of could) of.set(key, { is: "unsure", nodes });
  for (const p of parts) {
    if (of.has(p.key)) continue;
    const called = (near.get(p.key) ?? []).flatMap((l) => matchedAt(l.key) ?? []);
    // Whoever calls it in the diagram is who these callers stand for.
    const known = called.some((id) => flows.into.has(id) || roleOf(flows.nodes.get(id)!) === "source");
    of.set(p.key, p.madeUp && known ? { is: "covered" } : { is: "new" });
  }
  return { parts, of, parted, hints: hintsFor(parts, of, parted, choices, flows, shared, near) };
}

/** Pairs worth asking about: a new name beside a component the file doesn't mention. */
function hintsFor(
  parts: readonly Part[],
  of: ReadonlyMap<string, Match>,
  parted: ReadonlyMap<string, string>,
  choices: ReadonlyMap<string, Choice>,
  flows: Flows,
  shared: (key: string, node: string) => number,
  near: ReturnType<typeof neighbours>,
): Matching["hints"] {
  const unsure = new Set([...of.values()].flatMap((m) => (m.is === "unsure" ? m.nodes : [])));
  const free = [...flows.nodes.values()].filter(
    (n) =>
      !parted.has(n.id) && !unsure.has(n.id) && roleOf(n) !== "source" && (flows.out.has(n.id) || flows.into.has(n.id)),
  );
  const around = (id: string) => {
    const others = new Set<string>();
    for (const e of flows.out.get(id) ?? []) if (parted.has(e.to)) others.add(`>${e.to}`);
    for (const e of flows.into.get(id) ?? []) if (parted.has(e.from)) others.add(`<${e.from}`);
    return others.size;
  };
  const sizes = new Map(free.map((n) => [n.id, around(n.id)]));
  const found: { key: string; node: string; score: number }[] = [];
  for (const p of parts) {
    if (p.madeUp || of.get(p.key)?.is !== "new" || choices.has(p.key)) continue;
    const mine = new Set(
      (near.get(p.key) ?? []).filter((l) => of.get(l.key)?.is === "matched").map((l) => l.way + l.key),
    ).size;
    const scored = free
      .filter((n) => goesWith(p.kind, kindOfRole(roleOf(n))))
      .map((n) => {
        const same = mine > 0 && shared(p.key, n.id) === mine && sizes.get(n.id) === mine;
        return { key: p.key, node: n.id, score: (saysMore(p.label, n.label) ? 2 : 0) + (same ? 1 : 0) };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored.length && scored[0].score !== scored[1]?.score) found.push(scored[0]);
  }
  // One component is suggested once: for the name that fits it best.
  const used = new Set<string>();
  return found
    .sort((a, b) => b.score - a.score)
    .flatMap(({ key, node }) => (used.has(node) ? [] : (used.add(node), [{ key, node }])));
}

/** How much of the file is in the diagram: whether it's worth asking which of the two a person wants. */
export function overlap(now: DiagramFile, graph: ImportGraph): { matched: number; services: number; likely: boolean } {
  const { parts, of } = matchParts(now, graph);
  const services = parts.filter((p) => p.key.startsWith("s:"));
  const matched = services.filter((p) => of.get(p.key)?.is === "matched").length;
  // One "api" among six services says nothing.
  return { matched, services: services.length, likely: matched >= 2 || (matched === 1 && services.length <= 2) };
}
