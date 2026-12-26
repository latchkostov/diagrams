import type { DiagramNode } from "../../model/types";
import type { ImportComponent } from "../infra/graph";

// What an import from traces leaves in the diagram, so that a newer trace file can be compared with it
// (docs/research/traces-update.md § File format): `props.traced` on components and connections.

/** Components the import makes up: callers the traces don't name. */
export const USERS = "\u0001users";
export const UNTRACED = "\u0001untraced";
export const SCHEDULE = "\u0001schedule:";

export interface Traced {
  /** What the traces call it ("orders", "shop/orders"), when its id doesn't say so. */
  as?: string;
  /** The requests its numbers rest on. */
  calls?: number;
  /** Its settings as they were measured, by path. */
  set?: Partial<Record<TracedPath, number>>;
}

/** The settings that come from traces, on a component and on a connection. */
export const TRACED_PATHS = [
  "ratePerSec",
  "latencyMs",
  "jitter",
  "failureRate",
  "replicas",
  "concurrency",
  "api.latencyMs",
  "api.errorRate",
  "share",
] as const;
export type TracedPath = (typeof TRACED_PATHS)[number];

export function readPath(props: Record<string, unknown> | undefined, path: TracedPath): number | undefined {
  const [first, second] = path.split(".");
  const outer = props && Object.hasOwn(props, first) ? props[first] : undefined;
  const v =
    second === undefined
      ? outer
      : typeof outer === "object" && outer !== null && Object.hasOwn(outer, second)
        ? (outer as Record<string, unknown>)[second]
        : undefined;
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** The note for settings just measured from `calls` requests. */
export function writtenBy(props: Record<string, unknown>, calls: number | undefined): Traced {
  const set: Traced["set"] = {};
  for (const path of TRACED_PATHS) {
    const v = readPath(props, path);
    if (v !== undefined) set[path] = v;
  }
  return { ...(calls ? { calls } : {}), ...(Object.keys(set).length ? { set } : {}) };
}

/** A component's or connection's note, whatever a hand-edited file holds. */
export function tracedOf(props: Record<string, unknown> | undefined): Traced | undefined {
  const raw = props && Object.hasOwn(props, "traced") ? props.traced : undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const { as, calls, set } = raw as Record<string, unknown>;
  const known: Traced["set"] = {};
  if (typeof set === "object" && set !== null)
    for (const path of TRACED_PATHS) {
      const v = Object.hasOwn(set, path) ? (set as Record<string, unknown>)[path] : undefined;
      if (typeof v === "number" && Number.isFinite(v)) known[path] = v;
    }
  return {
    ...(typeof as === "string" && as ? { as } : {}),
    ...(typeof calls === "number" && calls > 0 && Number.isFinite(calls) ? { calls } : {}),
    set: known,
  };
}

/** A component's name with its namespace: what tells two services of one name apart. */
export const fullName = (c: Pick<ImportComponent, "label" | "namespace">) =>
  c.namespace ? `${c.namespace}/${c.label}` : c.label;

/** An id made from a name, as every import makes it, says the name. Another one needs it written down. */
export function nameTraced(components: readonly ImportComponent[], nodes: DiagramNode[]): void {
  const times = new Map<string, number>();
  for (const c of components) times.set(c.label, (times.get(c.label) ?? 0) + 1);
  components.forEach((c, i) => {
    const traced = nodes[i].props?.traced as Traced | undefined;
    if (traced && (c.namespace || times.get(c.label)! > 1 || !saysName(nodes[i].id, c.label)))
      nodes[i].props!.traced = { as: fullName(c), ...traced };
  });
}

export const saysName = (id: string, name: string) => id === idOf(name);

/** The id an import gives a component of this name while it's free. */
export const idOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "node";
