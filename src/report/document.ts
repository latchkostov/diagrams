// A document as data: the review report (./sections.ts) or a drill sheet (./drillSheet.ts). It's built once from what the
// panels know, and the two writers (./markdown.ts, ./html.ts) turn it into text. Strings here are plain: a name with "<script>" in it is only a name,
// and each writer escapes everything for its own format.

export type Inline =
  | string
  /** A name from the diagram, kept apart so right-to-left text doesn't disturb its sentence. */
  | { name: string }
  | { bold: Inline[] }
  | { italic: Inline[] }
  | { struck: Inline[] }
  | { code: string }
  | { link: string; text: Inline[] }
  /** To a section of the report itself, where the format can. */
  | { jump: SectionId; text: Inline[] }
  /** A line to fill in by hand; what a screen reader says for it. */
  | { blank: string }
  | { br: true };

export interface List {
  items: ListItem[];
  ordered?: boolean;
  /** Each has a box to tick. */
  tasks?: boolean;
  /** The first number of an ordered list, when it isn't 1. */
  start?: number;
}
export interface ListItem {
  text: Inline[];
  /** Lists under it. */
  under?: List[];
}

export type Block =
  /** lead: a section's answer in one line. note: an aside, or something the reader should be careful with. */
  | { kind: "p"; text: Inline[]; tone?: "lead" | "note" }
  | { kind: "heading"; text: Inline[] }
  | ({ kind: "list" } & List)
  /** label: for screen readers; "" for a table someone wrote in a description, which has no name. */
  | { kind: "table"; label: string; columns: Column[]; rows: Inline[][][] }
  | { kind: "code"; code: string }
  /** Someone's own words from the diagram, in the direction they read in. `plain`: not set apart as a quotation. */
  | { kind: "quote"; blocks: Block[]; plain?: true }
  /** The diagram: an image in HTML, a Mermaid block in Markdown. */
  | { kind: "picture" };

export interface Column {
  title: string | Inline[];
  /** Lined up at the end, as numbers are read. */
  number?: boolean;
  center?: boolean;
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

/** The parts of a drill sheet. */
export type DrillSectionId = "before" | "steps" | "expected" | "watch" | "stop" | "happened" | "basis";

export interface ReportSection {
  id: SectionId | DrillSectionId;
  title: string;
  blocks: Block[];
}

export interface ReportPicture {
  /** A data: URL, so the file needs nothing else. */
  url: string;
  width: number;
  height: number;
  /** The size of the smallest text in it, in the same pixels, where that's known. */
  text?: number;
}

export interface ReportDocument {
  locale: string;
  rtl: boolean;
  /** Made to be filled in on paper, on as few pages as it takes: printed smaller, without rules between the parts. */
  sheet?: boolean;
  title: string;
  /** Under the title: what this is, when it was made, the diagram's description, and the results at a glance. */
  intro: Block[];
  sections: ReportSection[];
  picture?: ReportPicture;
  /** Under the picture, and only there: Mermaid draws every component. */
  pictureNote?: string;
  mermaid?: string;
  /** In place of a picture that couldn't be taken, or a Mermaid block that would be too large to draw. */
  noPicture?: string;
  noMermaid?: string;
}

/** Right-to-left letters: Hebrew, Arabic, Syriac, Thaana, N'Ko and their presentation forms. */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
export const hasRtl = (text: string) => RTL.test(text);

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
