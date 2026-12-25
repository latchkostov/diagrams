import type { DiagramFile, DiagramGroup } from "./types";

// Which boundaries a file opens collapsed, each to one card (docs/design-review/2026-12-24-c4-views-plan.md). The only
// module that knows where a file keeps that, apart from its type and schema.

/** The field as a file may hold it: `true`, or nothing. Any other value reads as expanded. */
export const readCollapsed = (value: unknown): Pick<DiagramGroup, "collapsed"> =>
  value === true ? { collapsed: true } : {};

/** The same boundary without the field. */
export function expanded<T extends { collapsed?: unknown }>(group: T): Omit<T, "collapsed"> {
  const { collapsed: _collapsed, ...rest } = group;
  return rest;
}

/** The diagram whatever it opens as: two files that differ only in what's collapsed are the same diagram. */
export const withoutCollapsed = (d: DiagramFile): DiagramFile =>
  d.groups?.some((g) => "collapsed" in g) ? { ...d, groups: d.groups.map(expanded) } : d;

/** The boundaries this file opens collapsed. */
export const collapsedIds = (d: DiagramFile): ReadonlySet<string> =>
  new Set(d.groups?.flatMap((g) => (g.collapsed === true ? [g.id] : [])));

/** The diagram, opening with exactly these boundaries collapsed. Ids it doesn't have are left out. */
export const withCollapsed = (d: DiagramFile, ids: ReadonlySet<string>): DiagramFile =>
  ids.size && d.groups
    ? {
        ...d,
        groups: d.groups.map((g) => (ids.has(g.id) ? { ...expanded(g), collapsed: true as const } : expanded(g))),
      }
    : withoutCollapsed(d);
