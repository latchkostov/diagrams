// The review report as data. src/report/sections.ts builds it once from what the panels know, and the two writers
// (./markdown.ts, ./html.ts) turn it into text. Strings here are plain: a name with "<script>" in it is only a name,
// and each writer escapes everything for its own format.

export type Inline =
  | string
  /** A name from the diagram, kept apart so right-to-left text doesn't disturb its sentence. */
  | { name: string }
  | { bold: Inline[] }
  | { italic: Inline[] }
  | { code: string }
  | { link: string; text: Inline[] }
  | { br: true };

export interface ListItem {
  text: Inline[];
  items?: ListItem[];
}

export type Block =
  /** lead: a section's answer in one line. note: an aside, or something the reader should be careful with. */
  | { kind: "p"; text: Inline[]; tone?: "lead" | "note" }
  | { kind: "heading"; text: Inline[] }
  | { kind: "list"; items: ListItem[]; ordered?: boolean }
  | { kind: "table"; label: string; columns: Column[]; rows: Inline[][][] }
  | { kind: "code"; code: string }
  /** Someone's own words from the diagram, in the direction they read in. `plain`: not set apart as a quotation. */
  | { kind: "quote"; blocks: Block[]; plain?: true }
  /** The diagram: an image in HTML, a Mermaid block in Markdown. */
  | { kind: "picture" };

export interface Column {
  title: string;
  /** Lined up at the end, as numbers are read. */
  number?: boolean;
}

export const SECTIONS = [
  "picture",
  "components",
  "capacity",
  "simulations",
  "outages",
  "checks",
  "cost",
  "limits",
] as const;
export type SectionId = (typeof SECTIONS)[number];
/** What can be left out. The assumptions always come along: without them the numbers could pass for measurements. */
export type OptionalSection = Exclude<SectionId, "limits">;

export interface ReportSection {
  id: SectionId;
  title: string;
  blocks: Block[];
}

export interface ReportPicture {
  /** A data: URL, so the file needs nothing else. */
  url: string;
  width: number;
  height: number;
}

export interface ReportDocument {
  locale: string;
  rtl: boolean;
  title: string;
  /** Under the title: what this is, when it was made, the diagram's description, and the results at a glance. */
  intro: Block[];
  sections: ReportSection[];
  picture?: ReportPicture;
  mermaid?: string;
  /** In place of a picture that couldn't be taken, or a Mermaid block that would be too large to draw. */
  noPicture: string;
  noMermaid: string;
}

/** Right-to-left letters: Hebrew, Arabic, Syriac, Thaana, N'Ko and their presentation forms. */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
export const hasRtl = (text: string) => RTL.test(text);

/**
 * Text as it may appear in a document: no control characters, and none of the marks that reorder the text after them
 * (a name could otherwise make a line read differently from what it says). The isolates the app puts around names stay.
 */
export const plain = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    // eslint-disable-next-line no-control-regex -- control characters are what this takes out
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\ufeff]/g, "");

/** Only addresses that open a page or a mail: never javascript:, data:, or a path that means nothing in a file. */
export function safeLink(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return undefined;
  }
  return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:" ? url.href : undefined;
}
