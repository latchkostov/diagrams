import type { DiagramFile } from "../model/types";
import type { ReportDocument } from "./document";
import { isolate } from "../live/bidi";

// Text from a diagram loses what no document should carry, where it's written and nowhere before: the diagram itself
// goes to the engines as it is. Two ids or header names may differ only by a mark, a label can decide what a component
// does, and the report's numbers have to be the panels'. So the finished report is cleaned, whole (cleanReport), and
// whatever is added to it is clean too.

/** Marks that make what follows them read in another order: embeddings, overrides and one-way isolates. */
const REORDERS = "\\u202a-\\u202e\\u2066\\u2067";
/** The app's own around names and rates, which a person can type too. */
const ISOLATES = "\\u2068\\u2069";
const CONTROLS = "\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\ufeff";
const NEVER = new RegExp(`[${CONTROLS}${REORDERS}]`, "g");
const NEVER_TYPED = new RegExp(`[${CONTROLS}${REORDERS}${ISOLATES}]`, "g");

const breaks = (text: string) => text.replace(/\r\n?|[\u2028\u2029]/g, "\n");

/**
 * Someone's own text without control characters, and without the marks that reorder what follows them: an override or an
 * isolate in a name would make the rest of its line read differently from what it says ("Trojan source"). Letters keep
 * their own direction, so Arabic and Hebrew read as they should.
 */
export const cleanText = (text: string): string => breaks(text).replace(NEVER_TYPED, "");

/** Someone's own words inside a sentence, kept from changing its order: marks they typed can't end the isolate early. */
export const theirs = (text: string): string => isolate(cleanText(text));

/** Without the isolates that have no partner: what's left can't reach beyond itself. */
function paired(text: string): string {
  if (!/[\u2068\u2069]/.test(text)) return text;
  const chars = [...text];
  const open: number[] = [];
  chars.forEach((c, i) => {
    if (c === "\u2068") open.push(i);
    else if (c === "\u2069" && open.pop() === undefined) chars[i] = "";
  });
  for (const i of open) chars[i] = "";
  return chars.join("");
}

/** A finished sentence, with people's text already in it: the app's isolates stay around the names. */
export const cleanSentence = (text: string): string => paired(breaks(text).replace(NEVER, ""));

/** Every text of a finished report, but for its picture's address. */
export function cleanReport({ picture, ...text }: ReportDocument): ReportDocument {
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return cleanSentence(value);
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, walk(v)]));
  };
  return { ...(walk(text) as ReportDocument), ...(picture ? { picture } : {}) };
}

/**
 * The diagram with clean labels and everything else as it was, for Mermaid's text: there a line break has to become
 * `<br/>` and an empty label the id, before the text is made.
 */
export const withCleanLabels = (d: DiagramFile): DiagramFile => ({
  ...d,
  title: cleanText(d.title),
  nodes: d.nodes.map((n) => ({
    ...n,
    label: cleanText(n.label) || cleanText(n.id),
    ...(n.sublabel ? { sublabel: cleanText(n.sublabel) } : {}),
  })),
  edges: d.edges.map((e) => (e.label ? { ...e, label: cleanText(e.label) } : e)),
  ...(d.groups ? { groups: d.groups.map((g) => ({ ...g, label: cleanText(g.label) || cleanText(g.id) })) } : {}),
  ...(d.annotations ? { annotations: d.annotations.map((a) => ({ ...a, text: cleanText(a.text) })) } : {}),
});
