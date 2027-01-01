import { t } from "../i18n";
import { safeLink, type Block, type Inline, type List, type ReportDocument, type ReportPicture } from "./document";
import styles from "./report-page.css?raw";

// A document as one HTML file: no scripts, nothing loaded from anywhere, the styles and the picture inside. It is
// always light, as paper is, and has page rules for printing on A4 and Letter.

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]);

function inlines(parts: readonly Inline[]): string {
  return parts
    .map((part) => {
      if (typeof part === "string") return escapeHtml(part);
      if ("name" in part) return `<bdi>${escapeHtml(part.name)}</bdi>`;
      if ("bold" in part) return `<strong>${inlines(part.bold)}</strong>`;
      if ("italic" in part) return `<em>${inlines(part.italic)}</em>`;
      if ("struck" in part) return `<s>${inlines(part.struck)}</s>`;
      if ("jump" in part) return `<a href="#${part.jump}">${inlines(part.text)}</a>`;
      if ("code" in part) return `<code>${escapeHtml(part.code)}</code>`;
      if ("link" in part) {
        const href = safeLink(part.link);
        const text = inlines(part.text);
        return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${text}</a>` : text;
      }
      if ("blank" in part) return `<span class="blank" role="img" aria-label="${escapeHtml(part.blank)}"></span>`;
      return "<br>";
    })
    .join("");
}

const list = ({ items, ordered, start, tasks }: List): string => {
  const tag = ordered ? "ol" : "ul";
  return `<${tag}${tasks ? ' class="tasks" role="list"' : ""}${ordered && start !== undefined ? ` start="${start}"` : ""}>${items
    .map((item) => `<li>${inlines(item.text)}${(item.under ?? []).map(list).join("")}</li>`)
    .join("")}</${tag}>`;
};

/** Below this many points, text on paper is too small to read. */
const READABLE = 6;
/** The smallest text on the canvas, for a picture that doesn't say. */
const SMALL_TEXT = 11;
/**
 * The room for the picture in points, on A4 and Letter both: after the summary, on a landscape page of its own, or on a
 * portrait one. After the summary it takes less than half a page, so that a longer summary can't push it to the next
 * page and leave the first one mostly empty. A page of its own also has room for the heading and three lines about
 * collapsed boundaries, on the shorter of the two papers. ./report-page.css has the same heights in mm.
 */
const ROOM = { first: [510, 312], landscape: [723, 425], portrait: [510, 595] } as const;

/** Where the picture is printed: with the summary while its text can be read there, or on a page of its own. */
export function placeOnPaper(p: ReportPicture): keyof typeof ROOM {
  const size = ([width, height]: readonly [number, number]) =>
    (p.text ?? SMALL_TEXT) * Math.min(0.75, width / p.width, height / p.height);
  if (size(ROOM.first) >= READABLE) return "first";
  return size(ROOM.landscape) >= size(ROOM.portrait) ? "landscape" : "portrait";
}

function picture(doc: ReportDocument): string {
  const p = doc.picture;
  if (!p) return `<p class="note">${escapeHtml(doc.noPicture ?? "")}</p>`;
  return `<figure class="picture"><img src="${escapeHtml(p.url)}" alt="${escapeHtml(doc.title)}" width="${Math.round(p.width)}" height="${Math.round(p.height)}"></figure>${doc.pictureNote ? `<p class="note">${escapeHtml(doc.pictureNote)}</p>` : ""}`;
}

/** Only a cell with a word longer than this may break it, so "Message" stays whole beside a long topic name. */
const LONG_WORD = 24;
const textOf = (parts: readonly Inline[]): string =>
  parts
    .map((part) => {
      if (typeof part === "string") return part;
      if ("name" in part) return part.name;
      if ("code" in part) return part.code;
      if ("br" in part || "blank" in part) return " ";
      if ("bold" in part) return textOf(part.bold);
      if ("italic" in part) return textOf(part.italic);
      return textOf("struck" in part ? part.struck : part.text);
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
      return list(b);
    case "table": {
      const end = (i: number, cell: readonly Inline[] = []) => {
        const { number, center } = b.columns[i] ?? {};
        const classes = [number && "number", center && "center", longestWord(cell) > LONG_WORD && "long"].filter(
          Boolean,
        );
        return classes.length ? ` class="${classes.join(" ")}"` : "";
      };
      const head = b.columns
        .map((c, i) => `<th scope="col"${end(i)}>${inlines(typeof c.title === "string" ? [c.title] : c.title)}</th>`)
        .join("");
      const rows = b.rows
        .map((row) => `<tr>${row.map((cell, i) => `<td${end(i, cell)}>${inlines(cell)}</td>`).join("")}</tr>`)
        .join("");
      const label = b.label && ` aria-label="${escapeHtml(b.label)}"`;
      return `<div class="table"><table${label}><thead><tr>${head}</tr></thead>${rows && `<tbody>${rows}</tbody>`}</table></div>`;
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
  // On a page of its own the picture is printed last, so the text goes on right after the summary. On the screen it's
  // where it always is: the styles put it first there.
  const place = doc.picture && doc.sections.some((s) => s.id === "picture") ? placeOnPaper(doc.picture) : "first";
  const own = place !== "first";
  const sections = own
    ? [...doc.sections.filter((s) => s.id !== "picture"), ...doc.sections.filter((s) => s.id === "picture")]
    : doc.sections;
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
<main${own ? ` class="picture-last ${place}"` : doc.sheet ? ' class="sheet"' : ""}>
<header>
<h1 dir="auto">${title}</h1>
${blocks(doc.intro, doc)}
${own ? `<p class="note on-paper">${escapeHtml(t("report.pictureLast"))}</p>\n` : ""}</header>
${sections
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
