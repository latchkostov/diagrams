import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { addTo, follow, followed, followRandom, noSums, type Followed } from "../test/callPathChecks";
import { propertyRuns } from "../test/fastCheck";
import { CallPaths } from "./callPath";
import { createEngine } from "./engine";
import { createSimulationRun } from "./simulation";
import "./cache/cacheRuntime";

const service = (id: string, latencyMs: number, props: Record<string, unknown> = {}): DiagramNode => ({
  id,
  stencil: "generic.service",
  label: id,
  x: 0,
  y: 0,
  props: { latencyMs, jitter: 0, failureRate: 0, concurrency: 1000, ...props },
});
const call = (from: string, to: string, caller: Record<string, unknown> = {}, networkDelayMs = 0): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind: "sync",
  props: { travelMs: 10, networkDelayMs, caller },
});
const design = (nodes: DiagramNode[], edges: DiagramEdge[], revision = "p4"): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Calls",
    planning: { revision },
    nodes: [{ id: "client", stencil: "client.browser", label: "Client", x: 0, y: 0 }, ...nodes],
    edges,
  }) as DiagramFile;
const burst = (count: number, more: Partial<Simulation> = {}): Simulation => ({
  id: "s",
  title: "s",
  seed: 3,
  scale: 1,
  traffic: [{ id: "t", node: "client", shape: { kind: "burst", count, atMs: 100 } }],
  ...more,
});
/** The client's calls, slowest first, their parts as words. */
const clientCalls = (d: DiagramFile, sim: Simulation, untilMs = 10_000) =>
  followed(d, sim, untilMs)
    .filter(({ node }) => node === "client")
    .sort((a, b) => b.ms - a.ms);
const words = ({ parts }: Followed, steps = false) =>
  parts
    .filter(({ reason }) => steps || reason !== "step")
    .map(({ kind, node, edge, reason, ms }) => [kind, node ?? edge, ms, ...(reason ? [reason] : [])].join(" "));

describe("where a call's time went", () => {
  it("names the way there, the work, and the reply's way back", () => {
    const d = design([service("shop", 50)], [call("client", "shop", {}, 30)]);
    const [only] = clientCalls(d, burst(1));
    expect(only.ms).toBe(110);
    expect(words(only, true)).toEqual(["there client-shop 30", "work shop 50", "back client-shop 30"]);
  });

  it("says what the simulator's own steps added", () => {
    const [only] = clientCalls(design([service("shop", 50)], [call("client", "shop")]), burst(1));
    expect(only.ms).toBe(60);
    expect(words(only, true)).toEqual(["other  10 step", "work shop 50"]);
  });

  it("names a wait for a turn and one for a free connection", () => {
    const threads = design([service("shop", 50, { concurrency: 1, replicas: 1 })], [call("client", "shop")]);
    expect(words(clientCalls(threads, burst(3))[0])).toEqual(["queue shop 100", "work shop 50"]);
    const pool = design(
      [service("shop", 20), service("stock", 100)],
      [call("client", "shop"), call("shop", "stock", { poolConnections: 1 })],
    );
    expect(words(clientCalls(pool, burst(3))[0])).toEqual([
      "work shop 20",
      // The pool's connection is taken again a step after it's given back, twice.
      "connection shop-stock 220",
      "work stock 100",
    ]);
  });

  it("follows the call that answers last when they're made at the same time", () => {
    const d = design(
      [service("shop", 20), service("price", 40), service("review", 300)],
      [call("client", "shop"), call("shop", "price"), call("shop", "review")],
    );
    expect(words(clientCalls(d, burst(1))[0])).toEqual(["work shop 20", "work review 300"]);
  });

  it("follows calls made one after another, each in its turn", () => {
    const d = cacheAsideFixture();
    const [slow] = followed(d, { ...burst(1), traffic: [{ ...burst(1).traffic[0], node: "source" }] }, 5000)
      .filter(({ node }) => node === "source")
      .sort((a, b) => b.ms - a.ms);
    // The lookup misses; only then does the service ask the database.
    expect(words(slow)).toEqual(["work service 10", "work cache 20", "work database 100"]);
  });

  it("names failed tries with their pauses, and the fallback's own time", () => {
    const retry = { maxAttempts: 3, backoffMs: 40, strategy: "fixed", retryOn: ["timeout"] };
    const d = design(
      [service("shop", 20), service("review", 5000)],
      [call("client", "shop"), call("shop", "review", { deadlineMs: 100, retry, fallback: { latencyMs: 10 } })],
    );
    const [only] = clientCalls(d, burst(1));
    expect(words(only)).toEqual(["work shop 20", "tries shop-review 380", "fallback shop-review 10"]);
  });

  it("shows where a call that timed out was stuck, and that nobody answers on a cut link", () => {
    const d = design(
      [service("shop", 20), service("stock", 5000)],
      [call("client", "shop", { deadlineMs: 200 }), call("shop", "stock")],
    );
    expect(words(clientCalls(d, burst(1))[0])).toEqual(["work shop 20", "work stock 160"]);
    // A link can be cut where it crosses a boundary.
    d.groups = [
      { id: "eu", label: "EU", x: 0, y: 0, width: 10, height: 10 },
      { id: "us", label: "US", x: 0, y: 0, width: 10, height: 10 },
    ] as DiagramFile["groups"];
    Object.assign(d.nodes[1], { group: "eu" });
    Object.assign(d.nodes[2], { group: "us" });
    const calls: Followed[] = [];
    const run = createSimulationRun(d, burst(1), { paths: follow((one) => calls.push(one)) });
    run.engine.setFault({ kind: "link", edge: "shop-stock", cut: true });
    run.step(5000);
    expect(words(calls.find(({ node }) => node === "client")!)).toEqual(["work shop 20", "unanswered shop-stock 170"]);
  });

  it("puts what the caller does after its answers where it belongs", () => {
    const d = design(
      [service("shop", 20), service("stock", 100)],
      [call("client", "shop"), call("shop", "stock", { wait: "non-blocking", replyMs: 30 })],
    );
    const [only] = clientCalls(d, burst(1));
    expect(words(only)).toEqual(["work shop 20", "work stock 100", "work shop 30"]);
  });

  it("follows a message through its queue, without its travel", () => {
    const d = design(
      [
        { id: "orders", stencil: "aws.sqs", label: "Orders", x: 0, y: 0 },
        service("worker", 100, { concurrency: 1, replicas: 1 }),
      ],
      [
        { id: "in", from: "client", to: "orders", kind: "async", props: { travelMs: 200 } },
        { id: "out", from: "orders", to: "worker", kind: "async", props: { travelMs: 300 } },
      ],
    );
    const slowest = followed(d, burst(9), 10_000)
      .filter(({ node }) => node === "worker")
      .sort((a, b) => b.ms - a.ms)[0];
    expect(slowest.how).toBe("path");
    expect(slowest.parts.map(({ kind, node }) => [kind, node])).toEqual([
      ["broker", "orders"],
      ["queue", "worker"],
      ["work", "worker"],
    ]);
    expect(slowest.parts.reduce((sum, { ms }) => sum + ms, 0)).toBe(slowest.ms);
  });
});

/** A tree of calls where nothing waits, fails or varies: its critical path can be worked out by hand. */
interface Tree {
  latency: number;
  delay: number;
  below: Tree[];
}
const { tree } = fc.letrec<{ tree: Tree }>((tie) => ({
  tree: fc.record({
    latency: fc.integer({ min: 1, max: 30 }).map((n) => n * 10),
    delay: fc.integer({ min: 0, max: 5 }).map((n) => n * 10),
    below: fc.oneof(
      { maxDepth: 3, withCrossShrink: true },
      fc.constant([] as Tree[]),
      fc.array(tie("tree"), { maxLength: 3 }),
    ),
  }),
}));

it("names a whole way through a random tree of calls, and no way through it is longer", () => {
  fc.assert(
    fc.property(tree, (root) => {
      const nodes: DiagramNode[] = [];
      const edges: DiagramEdge[] = [];
      const own = new Map<string, number>();
      const below = new Map<string, string[]>();
      /** How long the longest way takes from here, without the simulator's steps. */
      const build = (t: Tree, from: string): number => {
        const id = `n${nodes.length}`;
        nodes.push(service(id, t.latency));
        edges.push(call(from, id, {}, t.delay));
        own.set(id, t.latency).set(`${from}-${id}`, t.delay);
        below.set(from, [...(below.get(from) ?? []), id]);
        return t.latency + 2 * t.delay + Math.max(0, ...t.below.map((next) => build(next, id)));
      };
      const longest = build(root, "client");
      const [only] = clientCalls(design(nodes, edges), burst(1), 20_000);
      const named = only.parts.filter(({ reason }) => reason !== "step");
      const steps = only.parts.filter(({ reason }) => reason === "step").reduce((sum, { ms }) => sum + ms, 0);
      const way = named.filter(({ kind }) => kind === "work").map(({ node }) => node!);
      let at = "client";
      for (const node of way) {
        expect(below.get(at)).toContain(node);
        at = node;
      }
      expect(below.has(at)).toBe(false);
      for (const { ms, node, edge } of named) expect(ms).toBe(own.get(node ?? edge!));
      expect(longest - (only.ms - steps)).toBeGreaterThanOrEqual(0);
      expect(longest - (only.ms - steps)).toBeLessThanOrEqual(steps);
    }),
    { numRuns: propertyRuns(60) },
  );
});

it("adds up to the measured time on random designs", () => {
  const sums = noSums();
  for (let seed = 1; seed <= 36; seed++) followRandom(seed, sums);
  expect(sums.calls).toBeGreaterThan(5000);
  expect(sums.worstMs).toBeLessThan(1e-6);
  expect(sums.odd).toEqual([]);
  expect((sums.other.paused ?? 0) / sums.measuredMs).toBeLessThan(0.001);
  for (const kind of ["queue", "work", "connection", "there", "back", "tries", "attempts", "broker"])
    expect(sums.kinds, kind).toContain(kind);
});

it("adds up when requests share a cache's fetch", () => {
  const sums = noSums();
  fc.assert(
    fc.property(
      fc.record({
        seed: fc.integer(),
        scale: fc.constantFrom(1, 10),
        coalesce: fc.boolean(),
        slowMs: fc.constantFrom(100, 900),
        timeout: fc.boolean(),
        direct: fc.boolean(),
        stale: fc.boolean(),
        failureRate: fc.constantFrom(0, 0.4),
      }),
      (p) => {
        const d = cacheAsideFixture();
        d.nodes[1].props!.concurrency = 1000;
        d.nodes[2].props!.cache = {
          rules: [],
          default: { ttlMs: 500, keys: 3, coalesce: p.coalesce, ...(p.stale ? { staleWhileRevalidateMs: 300 } : {}) },
        };
        d.nodes[3].stencil = "generic.service";
        d.nodes[3].props = { latencyMs: p.slowMs, failureRate: p.failureRate, jitter: 0.3, concurrency: 20 };
        if (p.timeout) d.edges[2].props!.caller = { onMiss: "lookup", wait: "blocking", deadlineMs: 300 };
        if (p.direct) {
          d.nodes.push({
            id: "direct",
            stencil: "client.browser",
            label: "Direct",
            x: 0,
            y: 0,
            props: { ratePerSec: 50 },
          });
          d.edges.push(
            { id: "read", from: "direct", to: "cache", kind: "sync" },
            { id: "origin", from: "cache", to: "database", kind: "sync" },
          );
        }
        const e = createEngine({ seed: p.seed, scale: p.scale, maxParticles: 0, paths: follow((c) => addTo(sums, c)) });
        e.load(d);
        e.setTraffic(true);
        e.step(3000);
      },
    ),
    { numRuns: propertyRuns(40) },
  );
  expect(sums.calls).toBeGreaterThan(5000);
  expect(sums.worstMs).toBeLessThan(1e-6);
  expect(sums.odd).toEqual([]);
  expect((sums.other.paused ?? 0) / sums.measuredMs).toBeLessThan(0.001);
});

it("reports the calls near the percentile the readouts show, and changes nothing about the run", () => {
  const d = design(
    [service("shop", 20, { jitter: 0.5, concurrency: 4, replicas: 1 }), service("stock", 60, { jitter: 0.5 })],
    [call("client", "shop"), call("shop", "stock")],
  );
  const sim = burst(200, {
    traffic: [{ id: "t", node: "client", shape: { kind: "constant", ratePerSec: 40, durationMs: 5000 } }],
  });
  const plain = createSimulationRun(d, sim);
  plain.step(8000);
  for (const node of ["client", "shop", "stock"]) {
    const p95 = plain.engine.measure({ node, field: "p95" })!;
    const paths = new CallPaths([{ node, ms: p95 }]);
    const run = createSimulationRun(d, sim, { paths });
    run.step(8000);
    expect(run.engine.snapshot()).toEqual(plain.engine.snapshot());
    const report = paths.report({ node, ms: p95 })!;
    expect(report.toMs).toBeLessThanOrEqual(p95);
    expect(report.fromMs).toBeGreaterThan(p95 / 1.2);
    expect(report.parts.reduce((sum, { ms }) => sum + ms, 0)).toBeCloseTo(report.meanMs, 6);
  }
  expect(new CallPaths([]).report({ node: "client", ms: 100 })).toBeUndefined();
});
