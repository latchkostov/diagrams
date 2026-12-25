import {
  parseMarkdown,
  type BlockToken,
  type InlineToken,
  type ListBlock,
} from "../components/markdown/markdownParser";
import { t } from "../i18n";
import type { Block, Inline, ListItem } from "./document";

// A description or note from the diagram as report blocks. They are Markdown in the app, so paragraphs, lists, bold and
// code stay; headings become bold lines (the report's own headings are its outline), and pictures become their text
// (a remote one would load from the file each time it's opened).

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

const items = (list: ListBlock): ListItem[] =>
  list.items.map((item) => {
    const under = [...(item.subLists ?? (item.subList ? [item.subList] : []))].flatMap(items);
    const text = inlines(item.tokens);
    return {
      text: item.checked === undefined ? text : [item.checked ? "☑ " : "☐ ", ...text],
      ...(under.length ? { items: under } : {}),
    };
  });

const blocks = (tokens: readonly BlockToken[]): Block[] =>
  tokens.flatMap((token): Block[] => {
    switch (token.type) {
      case "heading":
        return [{ kind: "p", text: [{ bold: inlines(token.tokens) }] }];
      case "paragraph":
        return [{ kind: "p", text: inlines(token.tokens) }];
      case "code":
        return [{ kind: "code", code: token.code }];
      case "list":
        return [{ kind: "list", ordered: token.ordered, items: items(token) }];
      case "table":
        return [
          {
            kind: "table",
            label: "",
            columns: token.headers.map((h) => ({ title: h.text })),
            rows: token.rows.map((row) => row.map((cell) => inlines(cell.tokens))),
          },
        ];
      case "blockquote":
        return blocks(token.children);
      case "hr":
        return [];
    }
  });

/** Someone's text, at most `max` characters of it, saying so when it's cut. */
export function textBlocks(source: string, max: number): Block[] {
  const text = source.trim();
  if (!text) return [];
  // Not in the middle of a character pair.
  const cut = text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, "") : text;
  const out = blocks(parseMarkdown(cut));
  if (cut !== text) out.push({ kind: "p", tone: "note", text: [t("report.shortened")] });
  return out;
}
