// The notes for translators: the comments of the English catalog (./en.ts), by message. `pnpm i18n todo` puts them
// beside each message. Build-time only, like the parser (./icu.ts).

export interface Note {
  /** What the comment right above the message says. */
  note?: string;
  /** The last comment above, when other messages stand in between: it may be about them all, or only the first. */
  noteAbove?: string;
}

/** A comment with more messages under it than this heads a part of the file; it says nothing about the last of them. */
const REACH = 25;

/** Each message's note, read from the source of en.ts: `//` lines above a key, over an empty line or not. */
export function notesOf(source: string): Record<string, Note> {
  const notes: Record<string, Note> = {};
  let lines: string[] = [];
  let above: { note: string; area: string; after: number } | undefined;
  const body = source.slice(source.indexOf("\nconst en = {"));
  for (const line of body.split(/\r?\n/)) {
    const comment = /^\s*\/\/\s?(.*)$/.exec(line);
    if (comment) {
      if (!comment[1].startsWith("eslint-")) lines.push(comment[1].trim());
      continue;
    }
    const key = /^ {2}"([\w.-]+)":/.exec(line)?.[1];
    if (key === undefined) {
      if (!line.trim()) above = undefined;
      continue;
    }
    const area = key.slice(0, key.indexOf("."));
    if (lines.length) {
      above = { note: lines.join(" "), area, after: 0 };
      notes[key] = { note: above.note };
      lines = [];
    } else if (above?.area === area && ++above.after < REACH) notes[key] = { noteAbove: above.note };
  }
  return notes;
}
