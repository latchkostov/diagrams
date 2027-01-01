import { describe, expect, it } from "vitest";
import autoscaling from "../examples/autoscaling-basics.json";
import type { DiagramFile } from "../model/types";
import { additionWorld, line, node, play, state, whole } from "../test/additionWorlds";
import { additionOf, type Addition } from "./additions";
import { snapshotDigest } from "./digest";
import { createEngine, randomDraws } from "./engine";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants, assertResourceInvariants } from "./resourceInvariants";
import type { EngineOptions, SimEngine } from "./types";

const digest = (engine: SimEngine) => snapshotDigest(engine.snapshot(), randomDraws(engine));
const invariants: EngineOptions = {
  verifyLedger: assertLedgerInvariants,
  verifyOutcomes: assertOutcomeInvariants,
  verifyResources: assertResourceInvariants,
  verifyResilience: assertResilienceInvariants,
};

/** A source, a topic, and a reader of its own group; `more` is what joins later. */
const shop = (revision = "p3-w1", bus = "kafka.topic", rate = 60): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision },
    nodes: [
      node("src", "client.user", { ratePerSec: rate }),
      node("bus", bus, { partitions: 6 }),
      node("first", "service.dotnet", { concurrency: 4, latencyMs: 100, jitter: 0 }),
    ],
    edges: [line("src", "bus"), line("bus", "first", "async", { group: "one" })],
  }) as DiagramFile;
const unread = (...args: Parameters<typeof shop>): DiagramFile => {
  const d = shop(...args);
  return { ...d, nodes: d.nodes.slice(0, 2), edges: d.edges.slice(0, 1) };
};
const start = (d: DiagramFile, options: EngineOptions = {}) => {
  const engine = createEngine({ seed: 5, maxParticles: 0, ...invariants, ...options });
  engine.load(d);
  engine.setTraffic(true);
  return engine;
};

describe("a reader that is added to a run", () => {
  // Every component, connection, counter and random number, over brokers, planning settings, dot sizes, hot keys,
  // calls, retries, dead-letter queues, deny rules, bursts and changes by hand (src/test/additionWorlds.ts).
  it.each(Array.from({ length: 60 }, (_, i) => i + 1))("is one that was down until then (design %i)", (seed) => {
    const world = additionWorld(seed);
    expect(!!additionOf(world.diagram, whole(world))?.joins, world.said).toBe(world.joins);
    if (!world.joins) return;
    const until = world.at + 8000;
    const seen: string[] = [];
    play(world, "down", until, (engine) => seen.push(state(engine)));
    let step = 0;
    play(world, "added", until, (engine, at) => {
      const now = state(engine);
      const was = seen[step++];
      if (now !== was) expect(JSON.parse(now), `${world.said} at ${at}`).toEqual(JSON.parse(was));
    });
    expect(step).toBe(seen.length);
  });

  it("covers what it says it does", () => {
    const said = Array.from({ length: 60 }, (_, i) => JSON.parse(additionWorld(i + 1).said) as Record<string, unknown>);
    const count = (test: (of: Record<string, unknown>) => unknown) => said.filter(test).length;
    for (const broker of ["kafka.topic", "aws.sqs", "aws.kinesis"])
      for (const denies of ["", "busy", "bus"])
        expect(count((w) => w.broker === broker && w.denies === denies)).toBeGreaterThan(0);
    for (const scale of [1, 5]) expect(count((w) => w.hot && w.scale === scale)).toBeGreaterThan(0);
    for (const key of ["dead", "calls"]) expect(count((w) => w[key])).toBeGreaterThan(9);
    expect(new Set(said.map((w) => w.revision)).size).toBe(6);
  });

  it("is scaled by what waits, from the moment it joins", () => {
    const example = (autoscaling as unknown as DiagramFile).nodes.find((n) =>
      JSON.stringify(n).includes('"keda-kafka"'),
    )!;
    const props = structuredClone(example.props) as { autoscaling: { controller: { triggers: { source: object }[] } } };
    for (const trigger of props.autoscaling.controller.triggers) trigger.source = { node: "bus", group: "g" };
    const added: Addition = {
      nodes: [node("added", example.stencil, props)],
      edges: [line("bus", "added", "async", { group: "g" })],
    };
    const engine = start(unread());
    engine.step(20_000);
    const kept = engine.snapshot().nodes.bus.backlog;
    engine.extend(added);
    expect(engine.snapshot().nodes.added.replicas).toBe(0);
    let most = 0;
    for (let second = 0; second < 60; second++) {
      engine.step(1000);
      const { nodes, edges } = engine.snapshot();
      most = Math.max(most, nodes.added.replicas!);
      const { processed, inFlight, backlog } = nodes.added;
      const all = processed + inFlight + backlog + nodes.bus.lag.g + edges["bus-added"].active;
      expect(all).toBeCloseTo(nodes.bus.processed, 6);
    }
    expect(most).toBe(6);
    expect(engine.snapshot().nodes.bus.backlog).toBeLessThan(kept / 2);
  });

  it("is what a load makes of it, field by field", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { diagram, added, joins } = additionWorld(seed);
      if (!joins) continue;
      const read = (d: DiagramFile, more?: Addition) => {
        let seen = "";
        // The engine's own objects point at each other: each is written out once, and then by its number.
        const write = (root: unknown): string => {
          const known = new Map<unknown, number>();
          return JSON.stringify(root, (_, value: unknown) => {
            if (!value || typeof value !== "object") return value;
            if (known.has(value)) return `#${known.get(value)}`;
            known.set(value, known.size);
            return value instanceof Map || value instanceof Set ? [...(value as Iterable<unknown>)] : value;
          });
        };
        const engine = createEngine({
          seed: 1,
          verifyLedger: ({ nodes, edges }) => (seen ||= write([[...nodes], [...edges]])),
        });
        engine.load(d);
        if (more) engine.extend(more);
        engine.step(10);
        return seen;
      };
      expect(read(diagram, added)).toEqual(read(whole({ diagram, added })));
    }
  });

  it("is down when its boundary is", () => {
    const d = { ...unread(), groups: [{ id: "zone", label: "Zone", x: 0, y: 0, width: 9, height: 9 }] } as DiagramFile;
    const engine = start(d);
    engine.step(1000);
    engine.setFault({ kind: "boundary", boundary: "zone", down: true });
    engine.extend({ nodes: [{ ...node("added", "service.dotnet"), group: "zone" }], edges: [line("bus", "added")] });
    engine.step(2000);
    expect(engine.snapshot().nodes.added).toMatchObject({ status: "down", processed: 0 });
    engine.setFault({ kind: "boundary", boundary: "zone", down: false });
    engine.step(2000);
    expect(engine.snapshot().nodes.added.processed).toBeGreaterThan(0);
  });

  it("changes nothing when its replicas are too many", () => {
    const engine = start(unread()),
      without = start(unread());
    for (const e of [engine, without]) e.step(5000);
    const resources = structuredClone(
      (autoscaling as unknown as DiagramFile).nodes.find((n) => n.props?.resources)!.props!.resources,
    );
    const added = {
      nodes: Array.from({ length: 30 }, (_, i) => node(`n${i}`, "service.dotnet", { replicas: 1000, resources })),
      edges: Array.from({ length: 30 }, (_, i) => line("bus", `n${i}`)),
    };
    expect(() => engine.extend(added)).toThrow("budget exceeded");
    for (const e of [engine, without]) e.step(5000);
    expect(digest(engine)).toBe(digest(without));
    expect(Object.keys(engine.snapshot().nodes)).toEqual(["src", "bus"]);
  });

  it("asks nothing of a message budget, so it can't stop halfway", () => {
    const messageBudget = { remaining: 1000 };
    const engine = start(unread(), { messageBudget });
    engine.step(5000);
    expect(engine.snapshot().nodes.bus.backlog).toBeGreaterThan(100);
    messageBudget.remaining = 0;
    engine.extend({ nodes: [node("added", "service.dotnet")], edges: [line("bus", "added")] });
    expect(messageBudget.remaining).toBe(0);
    expect(Object.keys(engine.snapshot().nodes)).toContain("added");
  });

  it("opens the journey of a message that was kept, and ends it", () => {
    for (const stencil of ["kafka.topic", "aws.sqs"]) {
      const engine = start(unread("p3-w1", stencil, 1), { traceHistory: 50 });
      engine.step(4000);
      const saved = engine.checkpoint();
      const [first] = engine.tracer.recent();
      expect(first).toMatchObject({ done: true });
      engine.tracer.followRoot(first.rootId);
      const kept = engine.tracer.current()!;
      engine.extend({ nodes: [node("added", "service.dotnet")], edges: [line("bus", "added")] });
      expect(engine.tracer.current()).toMatchObject({ done: false });
      expect(engine.tracer.current()!.endedAt).toBeUndefined();
      engine.step(3000);
      const after = engine.tracer.current()!;
      expect(after).toMatchObject({ done: true });
      expect(after.endedAt).toBeGreaterThan(4000);
      expect(after.steps.slice(0, kept.steps.length)).toEqual(kept.steps);
      expect(after.steps.at(-1)).toMatchObject({ node: "added" });
      engine.restore(saved);
      expect(engine.tracer.recent()[0]).toEqual(first);
    }
  });

  it.each([1, 2, 3, 4, 5, 6])(
    "goes with a checkpoint from before it, and comes back with one from after (design %i)",
    (seed) => {
      const { diagram, added, scale, joins } = additionWorld(seed);
      if (!joins) return;
      const engine = start(diagram),
        without = start(diagram);
      for (const e of [engine, without]) e.setScale(scale);
      for (const e of [engine, without]) e.step(4000);
      const before = engine.checkpoint();
      engine.step(1000);
      engine.extend(added);
      engine.step(2000);
      const after = engine.checkpoint();
      engine.step(3000);
      const end = digest(engine);
      engine.restore(before);
      engine.step(6000);
      without.step(6000);
      expect(digest(engine)).toBe(digest(without));
      engine.restore(after);
      engine.step(3000);
      expect(digest(engine)).toBe(end);
      engine.restore(before);
      engine.step(1000);
      engine.extend(added);
      engine.step(5000);
      expect(digest(engine)).toBe(end);
    },
  );
});
