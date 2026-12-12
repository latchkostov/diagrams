import { expect, it } from "vitest";
import { selectedCacheInput, SelectedCacheInputs } from "./selectedCacheInput";
import { cacheFixture, largeCacheFixture } from "../lab/cacheFixture";
import { toFlow } from "../canvas/convert";
import type { CacheTable } from "../model/caching";

it("treats nested cache metadata as opaque and tolerates invalid node cache tables", () => {
  const d = cacheFixture();
  d.nodes[2].props!.metadata = { cache: { rules: [null, { label: "Opaque" }] } };
  const key = selectedCacheInput(d);
  (d.nodes[2].props!.metadata as { cache: { rules: unknown[] } }).cache.rules[1] = { label: "Changed" };
  expect(selectedCacheInput(d)).not.toBe(key);
  d.nodes[2].props!.cache = { rules: [null] };
  expect(() => selectedCacheInput(d)).not.toThrow();
});

it("never re-reads or serializes unchanged graph records while a cache rule is named", () => {
  const d = largeCacheFixture();
  d.nodes[1].props!.cache = { rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000 } }] };
  const source = toFlow(d),
    inputs = new SelectedCacheInputs();
  const before = inputs.key(source);
  // A second graph traversal/serialization would read this unchanged node's data and fail.
  for (const node of source.nodes.slice(2))
    Object.defineProperty(node, "data", {
      get() {
        throw new Error("Re-read graph record");
      },
    });
  const cache = source.nodes[1];
  if (cache.type !== "diagram") throw new Error("Expected cache node");
  for (const label of ["a", "ab", "abc", "abcd", "abcde", "abcdef", "abcdefg", "abcdefgh", "abcdefghi", "abcdefghij"]) {
    const table = cache.data.props!.cache as CacheTable;
    source.nodes[1] = {
      ...cache,
      data: {
        ...cache.data,
        props: { ...cache.data.props, cache: { ...table, rules: table.rules.map((rule) => ({ ...rule, label })) } },
      },
    };
    expect(inputs.key(source)).toBe(before);
  }
});

it("uses the engine input projection for rendered and saved diagrams, excluding only cache-rule display names", () => {
  const d = largeCacheFixture();
  d.nodes[1].props!.cache = {
    rules: [{ id: "pages", label: "Pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000, keys: 20 } }],
  };
  const key = selectedCacheInput(d);
  expect(selectedCacheInput(toFlow(d))).toBe(key);
  const table = d.nodes[1].props!.cache as CacheTable;
  table.rules[0].label = "Renamed";
  expect(selectedCacheInput(d)).toBe(key);
  // New policy/match/property inputs participate automatically, without adding field names to an allowlist.
  Object.assign(table.rules[0].policy, { futurePolicyInput: true });
  expect(selectedCacheInput(d)).not.toBe(key);
});

it.each(["policy", "match", "identity", "origin timing", "routing", "offered traffic"])(
  "invalidates on changed analysis inputs: %s",
  (input) => {
    const d = cacheFixture();
    d.nodes[1].props!.cache = { rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000 } }] };
    const key = selectedCacheInput(d);
    const rule = (d.nodes[1].props!.cache as CacheTable).rules[0];
    if (input === "policy") rule.policy.coalesce = true;
    else if (input === "match") rule.match.types = ["Other"];
    else if (input === "identity") rule.id = "other";
    else if (input === "origin timing") d.nodes[2].props!.latencyMs = 500;
    else if (input === "routing") d.edges[1].props!.share = 0.5;
    else d.nodes[0].props!.ratePerSec = 400;
    expect(selectedCacheInput(d)).not.toBe(key);
  },
);
