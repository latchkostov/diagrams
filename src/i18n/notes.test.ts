import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import en from "./en";
import { notesOf } from "./notes";

it("gives each message the comment above it", () => {
  const notes = notesOf(
    [
      "// About the file.",
      "",
      "const en = {",
      '  "a.plain": "Plain",',
      "  // {name} is a node's name,",
      "  // as typed.",
      '  "a.named":',
      '    "// not a comment {name}",',
      '  "a.next": "Next",',
      '  "b.other": "Another part of the app",',
      "",
      '  "b.later": "After an empty line",',
      "  // eslint-disable-next-line some-rule",
      '  "b.lint": "Lint",',
      "};",
    ].join("\n"),
  );
  const note = "{name} is a node's name, as typed.";
  expect(notes).toEqual({ "a.named": { note }, "a.next": { noteAbove: note } });
});

it("a comment doesn't reach through a whole part of the file", () => {
  const keys = Array.from({ length: 40 }, (_, i) => `  "a.k${i}": "Text",`);
  const notes = notesOf(["", "const en = {", "  // About a few.", ...keys, "};"].join("\n"));
  expect(Object.keys(notes)).toHaveLength(25);
});

it("reads every comment of the English catalog", () => {
  const source = readFileSync("src/i18n/en.ts", "utf8");
  const notes = notesOf(source);
  expect(Object.keys(notes).filter((key) => !(key in en))).toEqual([]);
  const said = Object.values(notes)
    .map((n) => n.note ?? "")
    .join(" ");
  for (const [, text] of source.slice(source.indexOf("\nconst en = {")).matchAll(/^\s+\/\/ (.*)$/gm))
    expect(said).toContain(text);
});
