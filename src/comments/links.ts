/** A piece of a comment: plain text, or a web address to link. */
export type Piece = string | { href: string };

// Never a control for text direction or an invisible character: they can make an address read as another.
const ADDRESS = /https?:\/\/[^\s<>"'`\\\p{Cf}]+/giu;

/**
 * A comment's text with its web addresses found. Only http and https, shown exactly as typed, so a link always says
 * where it goes; an address with a name before an "@" (https://bank.example@evil.example) stays text.
 */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(ADDRESS)) {
    // The sentence's own punctuation after an address isn't part of it, nor a bracket it didn't open.
    let href = match[0].replace(/[.,;:!?…]+$/, "");
    while (/[)\]]$/.test(href) && href.split(/[([]/).length < href.split(/[)\]]/).length)
      href = href.slice(0, -1).replace(/[.,;:!?…]+$/, "");
    try {
      const url = new URL(href);
      if (url.username || url.password) continue;
    } catch {
      continue;
    }
    if (match.index > from) out.push(text.slice(from, match.index));
    out.push({ href });
    from = match.index + href.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}
