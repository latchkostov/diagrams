import { hasRtl, plain, safeLink, type Block, type Inline, type ListItem, type ReportDocument } from "./document";

// The report as GitHub-flavoured Markdown, which Notion, Confluence and pull requests read too. Everything from the
// diagram is escaped here and nowhere else.

const ZERO_WIDTH = "\u200b";

/** Keeps the isolates around names only where the text needs them: in left-to-right text they are invisible litter. */
const isolates = (text: string) => (hasRtl(text) ? text : text.replace(/[\u2066-\u2069]/g, ""));

/** Text that reads as itself: nothing in it becomes formatting, a table cell, HTML, math, a mention or an issue. */
export function escapeMarkdown(text: string): string {
  return (
    isolates(plain(text))
      .replace(/\s*\n\s*/g, " ")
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
  const code = plain(text).replace(/\s*\n\s*/g, " ");
  if (!code.trim()) return "";
  const fence = "`".repeat(longestRun(code) + 1);
  const pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
  // A table splits its cells before it reads code, so a pipe is escaped even here.
  return fence + pad + (cell ? code.replace(/\|/g, "\\|") : code) + pad + fence;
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
      if ("code" in part) return codeSpan(part.code, cell);
      if ("link" in part) {
        const href = safeLink(part.link);
        const text = inlines(part.text, cell);
        return href ? `[${text}](${linkTarget(href)})` : text;
      }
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

function list(items: readonly ListItem[], ordered: boolean, indent: string): string {
  return items
    .map((item, i) => {
      const mark = ordered ? `${i + 1}. ` : "- ";
      const inner = indent + " ".repeat(mark.length);
      const text = lines(item.text).replace(/\n/g, `\n${inner}`);
      return indent + mark + text + (item.items?.length ? `\n${list(item.items, false, inner)}` : "");
    })
    .join("\n");
}

function fenced(code: string, language = ""): string {
  const text = code.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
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
      return list(b.items, !!b.ordered, "");
    case "table": {
      const row = (cells: string[]) => `| ${cells.map((c) => c.trim() || " ").join(" | ")} |`;
      return [
        row(b.columns.map((c) => escapeMarkdown(c.title))),
        `| ${b.columns.map((c) => (c.number ? "---:" : "---")).join(" | ")} |`,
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
      return doc.mermaid ? fenced(doc.mermaid, "mermaid") : lines([doc.noMermaid]);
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
