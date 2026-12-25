import { describe, expect, it } from "vitest";
import type { DiagramEdge } from "../model/types";
import { PATTERNS, type PatternId } from "./catalog";
import { firstPart, freshPattern, joined, joinOf, REFERENCES, type Ends } from "./join";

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

describe("who takes which part", () => {
  const ends = (start: string, end?: string, edge: Partial<DiagramEdge> = {}): Ends => ({
    start: { id: "a", stencil: start },
    ...(end ? { end: { id: "b", stencil: end }, edge: { id: "e", from: "a", to: "b", kind: "sync", ...edge } } : {}),
  });
  const [service, database, topic, browser] = ["service", "database", "topic", "browser"].map((s) =>
    s === "browser" ? "client.browser" : `generic.${s}`,
  );
  const asyncly = { kind: "async" } as const;
  const has = { props: { caller: { breaker: { failurePercent: 20 }, fallback: { latencyMs: 1 } } } };

  it.each<[PatternId, Ends, string]>([
    // It does itself what the pattern is about.
    ["circuit-breaker", ends(service), "to page"],
    ["cache-aside", ends("azure.functions"), "to catalog"],
    ["outbox", ends(service), "to orders"],
    ["cqrs", ends(service), "to orders"],
    // It can't: it isn't called, only passes on, or doesn't call.
    ["circuit-breaker", ends(browser), "after visitors"],
    ["cache-aside", ends("generic.queue"), "after readers"],
    ["outbox", ends("generic.adc"), "after shoppers"],
    // Two of yours, and the connection between them.
    ["circuit-breaker", ends(service, service), "settings page reviews"],
    ["circuit-breaker", ends(service, "generic.cache"), "settings page reviews"],
    ["circuit-breaker", ends("generic.adc", service), "settings page reviews"],
    ["circuit-breaker", ends(service, service, has), "there page reviews"],
    ["circuit-breaker", ends(service, service, asyncly), "no"],
    ["circuit-breaker", ends("generic.adc", service, asyncly), "no"],
    ["circuit-breaker", ends(browser, service, asyncly), "no"],
    ["circuit-breaker", ends(topic, service, asyncly), "into visitors reviews"],
    ["circuit-breaker", ends(service, topic), "no"],
    ["circuit-breaker", ends(browser, service), "into visitors reviews"],
    ["cache-aside", ends(service, database), "onto catalog database"],
    ["cache-aside", ends(service, "generic.external-api"), "onto catalog database"],
    ["cache-aside", ends(service, "generic.cache"), "no"],
    ["cache-aside", ends(service, database, asyncly), "no"],
    ["cache-aside", ends(service, database, { props: { caller: { onMiss: "x" } } }), "there catalog database"],
    ["cache-aside", ends("generic.adc", service), "into readers database"],
    ["cache-aside", ends("generic.adc", service, asyncly), "no"],
    ["outbox", ends(service, service, asyncly), "into orders billing"],
    ["outbox", ends(service, service), "into orders billing"],
    ["outbox", ends(service, topic, asyncly), "into orders events"],
    ["outbox", ends(service, "generic.queue", asyncly), "into orders events"],
    ["outbox", ends(service, database), "onto orders database"],
    ["outbox", ends(service, "redis.cache"), "no"],
    ["cqrs", ends(service, database), "onto orders database"],
    ["cqrs", ends(service, service), "no"],
    ["cqrs", ends(browser, service), "no"],
    // The others go between any two, as they did.
    ["load-levelling", ends(service, service), "into shoppers provider"],
    ["saga", ends(service, service), "into shoppers shipping"],
  ])("%s %j: %s", (id, given, expected) => {
    const join = joinOf(id, given);
    expect(join ? [join.way, ...Object.keys(join.as)].join(" ") : "no").toBe(expected);
    // Whatever is connected is there, and each connection's settings name one of the same component's.
    if (!join) return;
    const fresh = freshPattern(id, "LR", new Set(["a", "b", "e"]));
    const { nodes, edges } = joined(id, fresh, given, join, { revision: "p4-w3" });
    const there = new Set(["a", "b", ...nodes.map((n) => n.id)]);
    for (const e of edges) expect([there.has(e.from), there.has(e.to)]).toEqual([true, true]);
    if (given.edge) expect(edges.filter((e) => e.id === "e")).toHaveLength(1);
    for (const { from, props } of edges) {
      const ref = (props?.caller as { onMiss?: string } | undefined)?.onMiss;
      if (ref && ref !== "x") expect(edges.find((e) => e.id === ref)?.from).toBe(from);
    }
    expect(Boolean(firstPart(id, join))).toBe(nodes.length > 0);
  });
});
