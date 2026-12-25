import { withoutCollapsed } from "./collapsed";
import type { DiagramFile } from "./types";

export interface ChangeSet {
  count: number;
  ids: string[];
  nodes: string[];
  edges: string[];
  groups: string[];
  annotations: string[];
  simulations: string[];
}
export interface DiagramDiff {
  added: ChangeSet;
  updated: ChangeSet;
  moved: ChangeSet;
  hasChanges: boolean;
  removed: ChangeSet;
  /** The diagram's own fields, but for its prices. */
  metaChanged: boolean;
  pricesChanged: boolean;
}
/** The lists a diagram's elements live in, in the order changes name them. */
export const FIELDS = ["nodes", "edges", "groups", "annotations", "simulations"] as const;
const empty = () =>
  ({ count: 0, ids: [], ...Object.fromEntries(FIELDS.map((field) => [field, []])) }) as unknown as ChangeSet;
/** Everything about the diagram itself that an edit can change. */
const meta = (d: DiagramFile) => [d.title, d.description, d.direction, d.format, d.planning];

export function diagramDiff(a: DiagramFile, b: DiagramFile): DiagramDiff {
  const before = withoutCollapsed(a);
  const after = withoutCollapsed(b);
  const added = empty(),
    updated = empty(),
    moved = empty(),
    removed = empty();
  for (const field of FIELDS) {
    const old = new Map((before[field] ?? []).map((e) => [e.id, e]));
    const next = new Map((after[field] ?? []).map((e) => [e.id, e]));
    for (const [id, value] of next) {
      if (!old.has(id)) added[field].push(id);
      else if (!sameStructure(old.get(id), value)) {
        if (!sameStructure(content(old.get(id), field), content(value, field))) updated[field].push(id);
        else moved[field].push(id);
      }
    }
    for (const id of old.keys()) if (!next.has(id)) removed[field].push(id);
  }
  for (const changes of [added, updated, removed, moved]) {
    changes.ids = FIELDS.flatMap((field) => changes[field]);
    changes.count = changes.ids.length;
  }
  const metaChanged = !sameStructure(meta(before), meta(after));
  return {
    added,
    updated,
    removed,
    moved,
    metaChanged,
    pricesChanged: !sameStructure(before.prices, after.prices),
    hasChanges: !sameStructure(before, after),
  };
}

/** Whether structuralText is the same for both, without writing either out (src/model/diagramDiff.test.ts). */
export function sameStructure(a: unknown, b: unknown, listed = false): boolean {
  if (a === b) return true;
  if (!nested(a) || !nested(b) || Array.isArray(a) !== Array.isArray(b))
    // What a list holds is never left out: undefined there is saved as null.
    return structuralText(listed ? [a] : a) === structuralText(listed ? [b] : b);
  if (Array.isArray(a) && a.length !== (b as unknown as unknown[]).length) return false;
  for (const key in { ...a, ...b }) if (!sameStructure(own(a, key), own(b, key), Array.isArray(a))) return false;
  return true;
}
const nested = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !("toJSON" in v);
const own = (v: Record<string, unknown>, key: string) => (Object.hasOwn(v, key) ? v[key] : undefined);

/** Compare persisted structure without treating property order as a change. */
export function structuralText(value: unknown): string {
  return JSON.stringify(value, (_key, child: unknown) => {
    if (child && typeof child === "object" && !Array.isArray(child))
      return Object.fromEntries(Object.entries(child).sort(([a], [b]) => (a < b ? -1 : 1)));
    return child;
  });
}
function content(value: unknown, field: string): unknown {
  if (!["nodes", "groups", "annotations"].includes(field)) return value;
  const { x: _x, y: _y, ...rest } = value as Record<string, unknown>;
  if (field === "groups") {
    delete rest.width;
    delete rest.height;
  }
  return rest;
}
