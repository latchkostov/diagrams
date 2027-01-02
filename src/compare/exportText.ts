import { t } from "../i18n";
import { formatList } from "../i18n/format";
import { fromTo, needsMarks } from "./fromTo";
import { KINDS, countEntries, type Counts, type Entry, type Kind, type Line, type Status } from "./compare";

// The list of changes as words: on screen, as plain text, and as Markdown for a pull request.

export const statusWord = (status: Status): string =>
  ({
    added: () => t("compare.statusAdded"),
    removed: () => t("compare.statusRemoved"),
    changed: () => t("compare.statusChanged"),
    moved: () => t("compare.statusMoved"),
    unseen: () => t("tracesUpdate.statusUnseen"),
  })[status]();

export const kindHeading = (kind: Kind): string =>
  ({
    diagram: () => t("compare.kindDiagram"),
    nodes: () => t("compare.kindNodes"),
    edges: () => t("compare.kindEdges"),
    groups: () => t("compare.kindGroups"),
    annotations: () => t("compare.kindAnnotations"),
    simulations: () => t("compare.kindSimulations"),
  })[kind]();

/** "3 → 5", "added", or the value alone where there was nothing to compare it with. */
export function changeWords(line: Line, entry: Status): string {
  if (line.item) return line.item === "added" ? t("compare.itemAdded") : t("compare.itemRemoved");
  if (line.before !== undefined && line.after !== undefined) return fromTo(line.before, line.after);
  const only = line.after ?? line.before ?? "";
  if (line.part || line.once || entry === "added" || entry === "removed") return only;
  return line.after === undefined ? fromTo(only, t("compare.notSet")) : fromTo(t("compare.notSet"), only);
}

/** "2 added", "1 removed"…, those that aren't zero. */
export function countWords(counts: Counts): { status: Status; text: string }[] {
  const all: { status: Status; text: string }[] = [
    { status: "added", text: t("compare.countAdded", { count: counts.added }) },
    { status: "removed", text: t("compare.countRemoved", { count: counts.removed }) },
    { status: "changed", text: t("compare.countChanged", { count: counts.changed }) },
    { status: "moved", text: t("compare.countMoved", { count: counts.moved }) },
    { status: "unseen", text: t("tracesUpdate.countUnseen", { count: counts.unseen ?? 0 }) },
  ];
  return all.filter(({ status }) => (counts[status] ?? 0) > 0);
}

/** A part of the list, under its own heading. */
export interface EntryGroup {
  heading: string;
  entries: readonly Entry[];
}
export const groupByKind = (entries: readonly Entry[]): (EntryGroup & { key: Kind })[] =>
  KINDS.map((key) => ({ key, heading: kindHeading(key), entries: entries.filter((e) => e.kind === key) })).filter(
    (g) => g.entries.length,
  );

/**
 * One line. The direction marks the screen needs would be stray characters in a file, but where text reads from right
 * to left "3 → 5" is wrong without them.
 */
export const flat = (s: string) => (needsMarks(s) ? s : s.replace(/[\u2066-\u2069]/g, "")).replace(/\s+/g, " ").trim();
/** What a diagram's names could start in Markdown or HTML, taken literally. */
export const literal = (s: string) => flat(s).replace(/[\\`*_[\]<>|~#@]/g, "\\$&");

function write(
  names: { older: string; newer: string },
  groups: readonly EntryGroup[],
  o: {
    text(s: string): string;
    title(s: string): string;
    heading(s: string): string;
    strong(s: string): string;
  },
): string {
  const out = [
    o.title(t("compare.summaryTitle", { older: o.text(names.older), newer: o.text(names.newer) })),
    "",
    flat(
      formatList(countWords(countEntries(groups.flatMap((g) => g.entries))).map((c) => c.text)) || t("compare.same"),
    ),
  ];
  for (const group of groups) {
    out.push("", o.heading(group.heading), "");
    for (const e of group.entries) {
      const name = o.strong(o.text(e.name));
      const typed = e.type ? t("compare.typed", { name, type: o.text(e.type) }) : name;
      const guess = e.guessed ? ` (${t("compare.guessed")})` : "";
      out.push(`- ${flat(t("compare.line", { setting: statusWord(e.status), change: typed }))}${guess}`);
      for (const line of e.lines)
        out.push(
          `  - ${flat(t("compare.line", { setting: o.text(line.setting), change: o.text(changeWords(line, e.status)) }))}`,
        );
      for (const note of e.notes ?? []) out.push(`  - ${flat(o.text(note))}`);
    }
  }
  return `${out.join("\n")}\n`;
}

type Names = { older: string; newer: string };
export const asText = (names: Names, entries: readonly Entry[], groups: readonly EntryGroup[] = groupByKind(entries)) =>
  write(names, groups, { text: flat, title: flat, heading: (s) => s, strong: (s) => s });

export const asMarkdown = (
  names: Names,
  entries: readonly Entry[],
  groups: readonly EntryGroup[] = groupByKind(entries),
) =>
  write(names, groups, {
    text: literal,
    title: (s) => `### ${flat(s)}`,
    heading: (s) => `**${s}**`,
    strong: (s) => `**${s}**`,
  });
