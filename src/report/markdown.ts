import { hasRtl, safeLink, type Block, type Inline, type List, type ReportDocument } from "./document";

// A document as GitHub-flavoured Markdown, which Notion, Confluence and pull requests read too. Everything from the
// diagram is escaped here and nowhere else (./clean.ts has already taken out what no document should carry).

const ZERO_WIDTH = "\u200b";
/** A line to fill in. Between spaces a run of underscores is only itself; alone on a line it would be a rule. */
const BLANK = "_".repeat(20);

/** Keeps the isolates around names only where the text needs them: in left-to-right text they are invisible litter. */
const isolates = (text: string) => (hasRtl(text) ? text : text.replace(/[\u2066-\u2069]/g, ""));

/** Text that reads as itself: nothing in it becomes formatting, a table cell, HTML, math, a mention or an issue. */
export function escapeMarkdown(text: string): string {
  return (
    isolates(text)
      .replace(/\s*[\n\u2028\u2029]\s*/g, " ")
      .replace(/[\\`*[\]<>|~$]/g, "\\$&")
      // Inside a word an underscore is only an underscore: order_created stays readable as text.
      .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
      .replace(/&(?=#?\w+;)/g, "\\&")
      .replace(/@(?=[\p{L}\p{N}])/gu, `@${ZERO_WIDTH}`)
      .replace(/#(?=\d)/g, `#${ZERO_WIDTH}`)
  );
}

const longestRun = (text: string) => Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));

function codeSpan(text: string, cell: boolean): string {
  const code = text.replace(/\s*[\n\u2028\u2029]\s*/g, " ");
  if (!code.trim()) return "";
  // A table splits its cells before it reads code, so a pipe is escaped even here. A backslash before it can't be kept
  // that way: "\\|" is an escaped backslash and the end of the cell. As text in a <code> both survive.
  if (cell && code.includes("\\|")) return `<code>${escapeMarkdown(code)}</code>`;
  const fence = "`".repeat(longestRun(code) + 1);
  const pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
  // Only the pipes: every other backslash in a code span is itself, and would show twice if it were escaped.
  return fence + pad + (cell ? code.split("|").join("\\|") : code) + pad + fence;
}

const linkTarget = (href: string) =>
  href.replace(/[()<>\\|\s`*_[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

function around(mark: string, inner: string): string {
  // Emphasis can't begin or end with a space.
  const [, before, text, after] = /^(\s*)(.*?)(\s*)$/s.exec(inner)!;
  return text ? before + mark + text + mark + after : inner;
}

function inlines(parts: readonly Inline[], cell: boolean): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return escapeMarkdown(part);
      if ("name" in part) return escapeMarkdown(hasRtl(part.name) ? `\u2068${part.name}\u2069` : part.name);
      if ("bold" in part) return around("**", inlines(part.bold, cell));
      if ("italic" in part) return around("*", inlines(part.italic, cell));
      if ("struck" in part) return around("~~", inlines(part.struck, cell));
      if ("code" in part) return codeSpan(part.code, cell);
      // Every host makes its own addresses for headings, so there's none to link to.
      if ("jump" in part) return inlines(part.text, cell);
      if ("link" in part) {
        const href = safeLink(part.link);
        const text = inlines(part.text, cell);
        return href ? `[${text}](${linkTarget(href)})` : text;
      }
      if ("blank" in part) return BLANK;
      return cell ? "<br>" : "\\\n";
    })
    .join("");
}

/** A line whose first characters would open a list, a heading, a quote or a rule. */
const startOfLine = (line: string) =>
  line
    .trimStart()
    .replace(/^([#>+\-=])/, "\\$1")
    .replace(/^(\d{1,9})([.)])/, "$1\\$2");

const lines = (parts: readonly Inline[]) => inlines(parts, false).split("\n").map(startOfLine).join("\n").trim();

function list({ items, ordered, start = 1, tasks }: List, indent: string): string {
  return items
    .map((item, i) => {
      const bullet = ordered ? `${start + i}. ` : "- ";
      const mark = tasks ? `${bullet}[ ] ` : bullet;
      const inner = indent + " ".repeat(bullet.length);
      const text = lines(item.text).replace(/\n/g, `\n${inner}`);
      return [indent + mark + text, ...(item.under ?? []).map((under) => list(under, inner))].join("\n");
    })
    .join("\n");
}

function fenced(code: string, language = ""): string {
  const text = code.replace(/\n+$/, "");
  const fence = "`".repeat(Math.max(3, longestRun(text) + 1));
  return `${fence}${language}\n${text}\n${fence}`;
}

function block(b: Block, doc: ReportDocument): string {
  switch (b.kind) {
    case "p":
      return lines(b.tone === "lead" ? [{ bold: b.text }] : b.text);
    case "heading":
      return `### ${inlines(b.text, true)}`;
    case "list":
      return list(b, "");
    case "table": {
      const row = (cells: string[]) => `| ${cells.map((c) => c.trim() || " ").join(" | ")} |`;
      return [
        row(b.columns.map((c) => inlines(typeof c.title === "string" ? [c.title] : c.title, true))),
        `| ${b.columns.map((c) => (c.number ? "---:" : c.center ? ":---:" : "---")).join(" | ")} |`,
        ...b.rows.map((cells) => row(cells.map((cell) => inlines(cell, true)))),
      ].join("\n");
    }
    case "code":
      return fenced(b.code);
    case "quote":
      if (b.plain) return blocks(b.blocks, doc);
      return blocks(b.blocks, doc)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "picture":
      return doc.mermaid ? fenced(doc.mermaid, "mermaid") : lines([doc.noMermaid ?? ""]);
  }
}

const blocks = (all: readonly Block[], doc: ReportDocument) =>
  all
    .map((b) => block(b, doc))
    .filter(Boolean)
    .join("\n\n");

export function toMarkdown(doc: ReportDocument): string {
  return (
    [
      `# ${escapeMarkdown(doc.title)}`,
      blocks(doc.intro, doc),
      ...doc.sections.flatMap((s) => [`## ${escapeMarkdown(s.title)}`, blocks(s.blocks, doc)]),
    ]
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}
