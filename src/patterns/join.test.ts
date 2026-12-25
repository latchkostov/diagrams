import { expect, it } from "vitest";
import { PATTERNS, type PatternId } from "./catalog";
import { freshPattern, REFERENCES } from "./join";

const ids = Object.keys(PATTERNS) as PatternId[];

it.each(ids)("%s: a copy has ids of its own, in its settings too", (id) => {
  const first = freshPattern(id, "LR", new Set());
  const taken = new Set([...first.nodes, ...first.edges].map((x) => x.id));
  const second = freshPattern(id, "LR", taken);
  const own = new Set([...second.nodes, ...second.edges].map((x) => x.id));
  expect([...own].filter((x) => taken.has(x))).toEqual([]);
  expect(own.size).toBe(second.nodes.length + second.edges.length);

  // Every setting that names a connection is renamed with it, and there's no kind of name we don't know of.
  const links = new Set([...Object.keys(PATTERNS[id].links), ...first.edges.map((e) => e.id)]);
  const named: string[] = [];
  for (const { props } of [...second.nodes, ...second.edges])
    JSON.stringify(props ?? {}, (key, value: unknown) => {
      if (REFERENCES.includes(key)) named.push(value as string);
      else if (typeof value === "string") expect(links.has(value), `${key}: ${value}`).toBe(false);
      return value;
    });
  for (const name of named) expect(second.edges.map((e) => e.id)).toContain(name);
});
