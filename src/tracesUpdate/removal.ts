import { onMiss } from "../model/cacheAside";
import { pruneChecks } from "../model/checks";
import type { AutoscalingConfig } from "../model/autoscaling";
import { bindingValidator } from "../model/kedaBindings";
import { createResourceValidator } from "../model/resourceValidation";
import { ROUTING_CONTEXT, validateRouting } from "../model/routingValidation";
import { strippedTables, type LosingTable } from "../model/strippedTables";
import type { DiagramFile, Simulation } from "../model/types";
import type { Row } from "./plan";

// What else changes when a component or a connection is taken away, by the rules of a deletion on the canvas
// (src/editor/transactions.ts): route tables lose their targets, and what something else is bound to can't go.

/** What refers to something removed, repaired as the canvas repairs it. Saved simulations and comments keep theirs. */
export function tidied(d: DiagramFile): DiagramFile {
  const next = { ...d };
  const drawn = new Set([...d.nodes, ...(d.annotations ?? [])].map((x) => x.id));
  if (d.layerOrder) {
    next.layerOrder = d.layerOrder.filter((id) => drawn.has(id));
    if (!next.layerOrder.length) delete next.layerOrder;
  }
  const checks = pruneChecks(d.checks, new Set([...drawn, ...[...d.edges, ...(d.groups ?? [])].map((x) => x.id)]));
  if (checks) next.checks = checks;
  else delete next.checks;
  const stripped = strippedTables(d, ROUTING_CONTEXT);
  if (!stripped) return next;
  const tables = new Map(stripped.losing.flatMap((x) => (x.at ? [] : [[x.router, x.after]])));
  next.nodes = d.nodes.map((n) =>
    tables.has(n.id) ? { ...n, props: { ...n.props, routeTable: tables.get(n.id) } } : n,
  );
  if (stripped.simulations) next.simulations = stripped.simulations;
  return next;
}

/** What a removal takes out of route tables. */
export interface Routed {
  routers: string[];
  /** Rules left with nowhere to send. */
  rules: number;
  /** A Default that becomes Reject 404. */
  emptied: boolean;
}

/** Why something can't go: what still needs it, by name. */
export interface Reason {
  because: "scaling" | "lookup" | "simulation" | "other";
  names: string[];
}

const patches = (s: Simulation) => [
  ...Object.entries(s.setup?.props ?? {}),
  ...(s.timeline ?? []).flatMap(({ action }) =>
    action.do === "props" ? [[action.node, action.props] as [string, Record<string, unknown>]] : [],
  ),
];

/** Everything a removal of which touches one of the settings `read` finds: what they name, and its connections. */
function touching(
  d: DiagramFile,
  read: (props: Record<string, unknown> | undefined) => unknown[],
  also: unknown[] = [],
): ReadonlySet<string> {
  const named = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string") named.add(v);
    else if (typeof v === "object" && v !== null) Object.values(v).forEach(add);
  };
  add(also);
  for (const x of [...d.nodes, ...d.edges]) add(read(x.props));
  for (const [node, props] of (d.simulations ?? []).flatMap(patches)) {
    const found = read(props).filter((v) => v !== undefined);
    if (found.length) add([node, found]);
  }
  const all = new Set(named);
  if (named.size)
    for (const e of d.edges)
      if (named.has(e.id) || named.has(e.from)) for (const id of [e.id, e.from, e.to]) all.add(id);
  return all;
}

/** Why the canvas would refuse the diagram as it is after a removal; undefined when it wouldn't. */
function reasonAgainst(d: DiagramFile): Reason | undefined {
  const refused = (x: DiagramFile) => createResourceValidator()(x) ?? validateRouting(x);
  if (!refused(d)) return undefined;
  const labels = new Map(d.nodes.map((n) => [n.id, n.label || n.id]));
  const bound = bindingValidator(d.nodes, d.edges);
  const scaled = d.nodes.filter((n) => !bound(n.props?.autoscaling as AutoscalingConfig | undefined, n.id));
  if (scaled.length) return { because: "scaling", names: scaled.map((n) => labels.get(n.id)!) };
  const edges = new Set(d.edges.map((e) => e.id));
  const callers = d.edges.flatMap((e) => {
    const lookup = onMiss(e);
    return lookup === undefined || edges.has(lookup) ? [] : [labels.get(e.from) ?? e.from];
  });
  if (callers.length) return { because: "lookup", names: [...new Set(callers)] };
  const simulations = (d.simulations ?? []).filter((s) => refused({ ...d, simulations: [s] }));
  return { because: simulations.length ? "simulation" : "other", names: simulations.map((s) => s.title || s.id) };
}

/** The removals among a plan's rows, and which of them can go together. */
export class Removals {
  readonly #rows: readonly Row[];
  /** Those that something else could need. The others can always go. */
  readonly #needed: ReadonlySet<string>;
  readonly #without: (rows: readonly Row[]) => DiagramFile;

  /** `without`: the diagram without what some rows remove, and nothing repaired yet. */
  constructor(now: DiagramFile, rows: readonly Row[], without: (rows: readonly Row[]) => DiagramFile) {
    this.#rows = rows.filter((r) => r.change.do === "remove");
    this.#without = without;
    const keysIn = (ids: ReadonlySet<string>) =>
      new Set(this.#rows.flatMap((r) => ("id" in r.change && ids.has(r.change.id) ? [r.key] : [])));
    this.#needed = keysIn(
      touching(now, (props) => [props?.autoscaling, props?.cache ? true : undefined], [
        now.edges.map(onMiss),
        now.simulations?.map((s) => s.setup?.edges),
      ]),
    );
    const routed = keysIn(touching(now, (props) => [props?.routeTable]));
    const labels = new Map(now.nodes.map((n) => [n.id, n.label || n.id]));
    for (const r of this.#rows) {
      if (!routed.has(r.key)) continue;
      const left = without([r]);
      const still = new Set(left.nodes.map((n) => n.id));
      const losing = strippedTables(left, ROUTING_CONTEXT)?.losing.filter((x) => still.has(x.router)) ?? [];
      if (losing.length) r.routed = summed(losing, labels);
    }
  }

  #reason(rows: readonly Row[]): Reason | undefined {
    return reasonAgainst(tidied(this.#without(rows)));
  }

  /** What is ticked, without the removals that the canvas would refuse with the others. It never ticks anything. */
  settle(picked: ReadonlySet<string>): ReadonlySet<string> {
    const chosen = this.#rows.filter((r) => picked.has(r.key));
    let left = chosen.filter((r) => this.#needed.has(r.key));
    if (!left.length || !this.#reason(chosen)) return picked;
    const kept = chosen.filter((r) => !this.#needed.has(r.key));
    // One can make room for another: whatever scaled by a queue may be going too.
    for (let before = -1; before !== left.length;) {
      before = left.length;
      left = left.filter((r) => {
        if (this.#reason([...kept, r])) return true;
        kept.push(r);
        return false;
      });
    }
    const refused = new Set(left.map((r) => r.key));
    return new Set([...picked].filter((key) => !refused.has(key)));
  }

  /** The removals that can't be ticked beside what is, and why. */
  refused(picked: ReadonlySet<string>): ReadonlyMap<string, Reason> {
    const chosen = this.#rows.filter((r) => picked.has(r.key));
    return new Map(
      this.#rows.flatMap((r) => {
        const reason = this.#needed.has(r.key) && !picked.has(r.key) ? this.#reason([...chosen, r]) : undefined;
        return reason ? [[r.key, reason] as const] : [];
      }),
    );
  }
}

const summed = (losing: readonly LosingTable[], labels: ReadonlyMap<string, string>): Routed => ({
  routers: [...new Set(losing.map((x) => labels.get(x.router) ?? x.router))],
  rules: losing.reduce((sum, { before, after }) => sum + before.rules.length - after.rules.length, 0),
  emptied: losing.some(({ before, after }) => !!before.default && !after.default),
});
