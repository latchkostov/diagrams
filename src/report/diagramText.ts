import {
  nestedLists,
  parseMarkdown,
  type BlockToken,
  type InlineToken,
  type ListBlock,
} from "../components/markdown/markdownParser";
import { t } from "../i18n";
import { cleanText } from "./clean";
import type { Block, Inline, List } from "./document";

// A description or note from the diagram as report blocks: what MarkdownView shows of the same tokens. Only headings
// differ (they become bold lines, as the report's own headings are its outline), and pictures become their text (a
// remote one would load from the file each time it's opened).

const inlines = (tokens: readonly InlineToken[]): Inline[] =>
  tokens.flatMap((token): Inline[] => {
    switch (token.type) {
      case "text":
        return [token.text];
      case "bold":
        return [{ bold: inlines(token.children) }];
      case "italic":
        return [{ italic: inlines(token.children) }];
      case "boldItalic":
        return [{ bold: [{ italic: inlines(token.children) }] }];
      case "strike":
        return [{ struck: inlines(token.children) }];
      case "code":
        return [{ code: token.text }];
      case "link":
        return [{ link: token.href, text: inlines(token.children) }];
      case "image":
        return token.alt ? [token.alt] : [];
      case "br":
        return [{ br: true }];
      default:
        return inlines(token.children);
    }
  });

const listOf = (list: ListBlock): List => ({
  ordered: list.ordered,
  ...(list.start !== undefined && list.start !== 1 ? { start: list.start } : {}),
  items: list.items.map((item) => {
    const under = nestedLists(item).map(listOf);
    const text = inlines(item.tokens);
    return {
      text: item.checked === undefined ? text : [item.checked ? "☑ " : "☐ ", ...text],
      ...(under.length ? { under } : {}),
    };
  }),
});

const blocks = (tokens: readonly BlockToken[]): Block[] =>
  tokens.flatMap((token): Block[] => {
    switch (token.type) {
      case "heading":
        return [{ kind: "p", text: [{ bold: inlines(token.tokens) }] }];
      case "paragraph":
        // Its line breaks show there, so they stay here.
        return [
          {
            kind: "p",
            text: inlines(token.tokens).flatMap((part) =>
              typeof part === "string"
                ? part.split("\n").flatMap((line, i): Inline[] => (i ? [{ br: true }, line] : [line]))
                : [part],
            ),
          },
        ];
      case "code":
        return [{ kind: "code", code: token.code }];
      case "list":
        return [{ kind: "list", ...listOf(token) }];
      case "table":
        return [
          {
            kind: "table",
            label: "",
            columns: token.headers.map((h, i) => ({
              title: inlines(h.tokens),
              ...(token.aligns[i] === "right" ? { number: true } : {}),
              ...(token.aligns[i] === "center" ? { center: true } : {}),
            })),
            rows: token.rows.map((row) => row.map((cell) => inlines(cell.tokens))),
          },
        ];
      case "blockquote":
        return [{ kind: "quote", blocks: blocks(token.children) }];
      case "hr":
        return [];
    }
  });

/** Someone's text, at most `max` characters of it, saying so when it's cut. */
export function textBlocks(source: string, max: number): Block[] {
  // Before it's read as Markdown: a mark in the middle of its syntax would change what that is.
  const text = cleanText(source).trim();
  if (!text) return [];
  // Not in the middle of a character pair.
  const cut = text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, "") : text;
  const out = blocks(parseMarkdown(cut));
  if (cut !== text) out.push({ kind: "p", tone: "note", text: [t("report.shortened")] });
  return out;
}
