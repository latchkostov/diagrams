import { FIELDS, type DiagramDiff } from "./diagramDiff";

const NAMES = {
  nodes: ["node", "nodes"],
  edges: ["connection", "connections"],
  groups: ["boundary", "boundaries"],
  annotations: ["note", "notes"],
  simulations: ["simulation", "simulations"],
};
const count = (n: number, field: (typeof FIELDS)[number]) => `${n} ${NAMES[field][n === 1 ? 0 : 1]}`;

/** A change in a line: "+2 nodes, −1 connection, 3 changed". Only the AI surfaces say it, so the canvas doesn't carry it. */
export function diffSummary({ added, removed, updated, moved, metaChanged, pricesChanged }: DiagramDiff): string {
  return (
    [
      ...FIELDS.map((field) => (added[field].length ? `+${count(added[field].length, field)}` : "")),
      ...FIELDS.map((field) => (removed[field].length ? `−${count(removed[field].length, field)}` : "")),
      updated.count ? `${updated.count} changed` : "",
      metaChanged && !added.count && !removed.count && !updated.count ? "title or direction changed" : "",
      pricesChanged ? "prices changed" : "",
    ]
      .filter(Boolean)
      .join(", ") || (moved.count ? "layout changed" : "no changes")
  );
}
