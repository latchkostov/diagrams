import type { DiagramFile } from "../model/types";

// Where text from a diagram enters the report, and the only place that changes it. What's worked out from the cleaned
// diagram (findings, headlines, Mermaid) is clean too; the app's own isolates around names and rates come afterwards.

/**
 * Text without control characters, and without the marks that reorder what follows them: an override or an isolate in a
 * name would make the rest of its line read differently from what it says ("Trojan source"). Letters keep their own
 * direction, so Arabic and Hebrew read as they should.
 */
export const cleanText = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex -- control characters are what this takes out
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");

/** `diagram` with every text in it cleaned; the same object when nothing needed it. */
export function cleanDiagram(diagram: DiagramFile): DiagramFile {
  // Two ids may differ only by such a mark. They stay two.
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id } of [
    ...diagram.nodes,
    ...diagram.edges,
    ...(diagram.groups ?? []),
    ...(diagram.annotations ?? []),
    ...(diagram.simulations ?? []),
  ])
    if (cleanText(id) === id) taken.add(id);
    else ids.set(id, "");
  for (const id of ids.keys()) {
    const base = cleanText(id) || "unnamed";
    let next = base;
    for (let n = 2; taken.has(next); n++) next = `${base}-${n}`;
    taken.add(next);
    ids.set(id, next);
  }
  const text = (s: string) => ids.get(s) ?? cleanText(s);
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) {
      const next = value.map(walk);
      return next.some((v, i) => v !== value[i]) ? next : value;
    }
    if (!value || typeof value !== "object") return value;
    const before = Object.entries(value);
    const after = before.map(([key, v]) => [text(key), walk(v)] as const);
    return after.some(([key, v], i) => key !== before[i][0] || v !== before[i][1]) ? Object.fromEntries(after) : value;
  };
  return walk(diagram) as DiagramFile;
}
