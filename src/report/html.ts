import { plain, safeLink, type Block, type Inline, type ListItem, type ReportDocument } from "./document";
import styles from "./report-page.css?raw";

// The report as one HTML file: no scripts, nothing loaded from anywhere, the styles and the picture inside. It is
// always light, as paper is, and has page rules for printing on A4 and Letter.

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => plain(text).replace(/[&<>"']/g, (c) => ENTITIES[c]);

function inlines(parts: readonly Inline[]): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return escapeHtml(part);
      if ("name" in part) return `<bdi>${escapeHtml(part.name)}</bdi>`;
      if ("bold" in part) return `<strong>${inlines(part.bold)}</strong>`;
      if ("italic" in part) return `<em>${inlines(part.italic)}</em>`;
      if ("code" in part) return `<code>${escapeHtml(part.code)}</code>`;
      if ("link" in part) {
        const href = safeLink(part.link);
        const text = inlines(part.text);
        return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${text}</a>` : text;
      }
      return "<br>";
    })
    .join("");
}

const list = (items: readonly ListItem[], ordered?: boolean): string => {
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${items
    .map((item) => `<li>${inlines(item.text)}${item.items?.length ? list(item.items) : ""}</li>`)
    .join("")}</${tag}>`;
};

/** Wider than this and flatter than a page: it gets a landscape page of its own, or its text would be too small. */
const WIDE = { width: 1100, ratio: 1.3 };

function picture(doc: ReportDocument): string {
  const p = doc.picture;
  if (!p) return `<p class="note">${escapeHtml(doc.noPicture)}</p>`;
  const wide = p.width >= WIDE.width && p.width / p.height >= WIDE.ratio;
  return `<figure class="picture${wide ? " wide" : ""}"><img src="${escapeHtml(p.url)}" alt="${escapeHtml(doc.title)}" width="${Math.round(p.width)}" height="${Math.round(p.height)}"></figure>`;
}

/** Only a cell with a word longer than this may break it, so "Message" stays whole beside a long topic name. */
const LONG_WORD = 24;
const textOf = (parts: readonly Inline[]): string =>
  parts
    .map((part) => {
      if (typeof part === "string") return part;
      if ("name" in part) return part.name;
      if ("code" in part) return part.code;
      if ("br" in part) return " ";
      return textOf("bold" in part ? part.bold : "italic" in part ? part.italic : part.text);
    })
    .join("");
const longestWord = (parts: readonly Inline[]) =>
  Math.max(
    ...textOf(parts)
      .split(/[\s\-\u200b]+/)
      .map((word) => word.length),
  );

function block(b: Block, doc: ReportDocument): string {
  switch (b.kind) {
    case "p":
      return `<p${b.tone ? ` class="${b.tone}"` : ""}>${inlines(b.text)}</p>`;
    case "heading":
      return `<h3>${inlines(b.text)}</h3>`;
    case "list":
      return list(b.items, b.ordered);
    case "table": {
      const end = (i: number, cell: readonly Inline[] = []) => {
        const classes = [b.columns[i]?.number && "number", longestWord(cell) > LONG_WORD && "long"].filter(Boolean);
        return classes.length ? ` class="${classes.join(" ")}"` : "";
      };
      return `<div class="table"><table aria-label="${escapeHtml(b.label)}"><thead><tr>${b.columns
        .map((c, i) => `<th scope="col"${end(i)}>${escapeHtml(c.title)}</th>`)
        .join("")}</tr></thead><tbody>${b.rows
        .map((row) => `<tr>${row.map((cell, i) => `<td${end(i, cell)}>${inlines(cell)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table></div>`;
    }
    case "code":
      return `<pre><code>${escapeHtml(b.code)}</code></pre>`;
    case "quote":
      return b.plain
        ? `<div dir="auto">${blocks(b.blocks, doc)}</div>`
        : `<blockquote dir="auto">${blocks(b.blocks, doc)}</blockquote>`;
    case "picture":
      return picture(doc);
  }
}

const blocks = (all: readonly Block[], doc: ReportDocument) => all.map((b) => block(b, doc)).join("\n");

export function toHtml(doc: ReportDocument): string {
  const title = escapeHtml(doc.title);
  return `<!doctype html>
<html lang="${escapeHtml(doc.locale)}" dir="${doc.rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>${styles}</style>
</head>
<body>
<main>
<header>
<h1 dir="auto">${title}</h1>
${blocks(doc.intro, doc)}
</header>
${doc.sections
  .map(
    (s) =>
      `<section id="${s.id}" class="section-${s.id}" aria-labelledby="${s.id}-title">\n<h2 id="${s.id}-title">${escapeHtml(s.title)}</h2>\n${blocks(s.blocks, doc)}\n</section>`,
  )
  .join("\n")}
</main>
</body>
</html>
`;
}
