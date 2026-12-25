import { describe, expect, it, vi } from "vitest";
import { matchPatterns } from "../canvas/PatternSection";
import { flatten, rank } from "../palette/rank";
import { collectCommands, type SourceInput } from "../palette/sources";
import type { EditorApi } from "../editor/types";
import { ActionRegistry, builtinSections } from "../editor/actions";
import { patternAbout } from "./about";
import { catalog } from "../stencils/catalog";
import { PATTERNS } from "./catalog";
import { patternMetadata } from "./metadata";

/** What people type, and the pattern that has to be the first or second answer. */
const asked = {
  "lost messages": ["outbox", "dead-letter-queue"],
  "slow dependency": ["circuit-breaker", "rate-limiter", "load-levelling"],
  dlq: ["dead-letter-queue"],
  "poison message": ["dead-letter-queue"],
  "dual write": ["outbox"],
  fallback: ["circuit-breaker"],
  "slow database": ["cache-aside"],
  throttling: ["rate-limiter"],
  "competing consumers": ["autoscaled-workers"],
  "pub/sub": ["publish-subscribe"],
  compensation: ["saga"],
  monolith: ["strangler"],
  "single point of failure": ["failover"],
  "materialized view": ["cqrs"],
  spike: ["load-levelling"],
} as const;

const addPattern = vi.fn();
const commands = () => {
  const editor = {
    getDiagram: () => ({ nodes: [], edges: [] }),
    getSelection: () => ({ nodeIds: [], edgeIds: [], groupIds: [] }),
  } as unknown as EditorApi;
  return collectCommands({
    ...{ registry: new ActionRegistry(builtinSections), canvas: { editor, mode: "edit", live: false }, live: null },
    ...{ view: "canvas", stencils: catalog, recentStencils: [], diagrams: [], addPattern },
  } as unknown as SourceInput);
};

describe("finding a pattern", () => {
  it.each(Object.entries(asked))("%s, in the drawer and in Ctrl+K", (q, wanted) => {
    expect(matchPatterns(q, "en").slice(0, wanted.length).sort()).toEqual([...wanted].sort());
    const found = flatten(rank(commands(), q)).map((c) => c.id);
    for (const id of wanted) expect(found).toContain(`pattern:${id}`);
  });

  it("doesn't answer every search with patterns", () => {
    for (const q of ["kafka", "postgres", "redis", "lambda", "firewall"]) expect(matchPatterns(q, "en"), q).toEqual([]);
  });

  it("lists them after the stencils with +, and adds the one chosen", () => {
    const all = commands();
    const found = flatten(rank(all, "+outbox")).map((c) => c.id);
    expect(found).toContain("pattern:outbox");
    all.find((c) => c.id === "pattern:outbox")!.run!();
    expect(addPattern).toHaveBeenCalledWith("outbox");
  });

  it("says something about every one, with a source on https", () => {
    const ids = Object.keys(PATTERNS).sort();
    expect(patternMetadata.map((p) => p.id).sort()).toEqual(ids);
    expect(Object.keys(patternAbout).sort()).toEqual(ids);
    for (const about of Object.values(patternAbout)) {
      expect(about.url).toMatch(/^https:\/\//);
      for (const text of [about.what(), about.cost(), about.try()]) expect(text).toMatch(/^[A-Z].+\.$/);
    }
  });
});
