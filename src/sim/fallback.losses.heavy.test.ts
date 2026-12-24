import fc from "fast-check";
import { expect, it } from "vitest";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { cacheFixture } from "../lab/cacheFixture";
import type { CacheTable } from "../model/caching";
import type { DiagramFile } from "../model/types";
import { propertyRuns } from "../test/fastCheck";
import { lossesFromTraces } from "../test/lossOracle";
import { recoveryWorkMs } from "../test/resilienceRecovery";
import { arbResilienceDiagram } from "../test/resilienceScenarios";
import { createEngine } from "./engine";
import "./cache/cacheRuntime";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import type { EdgeSimProps, SimEngine } from "./types";

const engine = (diagram: DiagramFile, scale = 1) => {
  const e = createEngine({
    seed: 7,
    scale,
    maxParticles: 0,
    traceHistory: 1000,
    verifyResilience: assertResilienceInvariants,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  e.load(diagram);
  return e;
};
const lostByNode = (e: SimEngine) =>
  Object.fromEntries(
    Object.values(e.snapshot().nodes)
      .filter((n) => n.dropped)
      .map((n) => [n.id, n.dropped]),
  );
const transition = fc.record({
  node: fc.nat({ max: 3 }),
  status: fc.constantFrom("paused" as const, "down" as const, "up" as const),
  ticks: fc.integer({ min: 1, max: 40 }),
});
const fallback = fc.option(fc.record({ latencyMs: fc.integer({ min: 0, max: 200 }) }), { nil: undefined });

it("each node loses exactly what no caller's fallback answered for, by the messages' own journeys", () => {
  let losing = 0,
    sparing = 0;
  fc.assert(
    fc.property(
      arbResilienceDiagram,
      fc.array(fallback, { minLength: 1, maxLength: 4 }),
      fc.array(transition, { maxLength: 8 }),
      fc.option(fc.integer({ min: 20, max: 200 }), { nil: undefined }),
      ({ diagram }, fallbacks, transitions, deadlineMs) => {
        let calls = 0;
        for (const edge of diagram.edges) {
          const caller = edge.props?.caller as EdgeSimProps["caller"];
          if (!caller) continue;
          caller.fallback = fallbacks[calls++ % fallbacks.length];
          // Tight timeouts let work drop long after its caller answered.
          if (deadlineMs) caller.deadlineMs = deadlineMs;
        }
        const tiers = diagram.nodes.filter((n) => n.id.startsWith("tier")).map((n) => n.id);
        const e = engine(diagram);
        e.inject("source", 4);
        for (const { node, status, ticks } of transitions) {
          e.setNodeStatus(tiers[node % tiers.length], status);
          e.step(ticks * 10);
        }
        for (const id of tiers) {
          e.setNodeStatus(id, "up");
          e.setNodeProps(id, { failureRate: 0 });
        }
        const seconds = Math.ceil(recoveryWorkMs(diagram, 1) / 1000) + 5;
        for (let i = 0; i < seconds && e.metrics().inSystem; i++) e.step(1000);
        expect(e.metrics().inSystem).toBe(0);
        const traces = e.tracer.recent().map(({ rootId }) => e.tracer.get(rootId)!);
        // A retry storm outgrows a journey's record; the oracle has nothing to say about it.
        if (traces.some((t) => t.steps.length >= 600)) return;
        const lost = lossesFromTraces(diagram, traces);
        expect(lostByNode(e)).toEqual(lost);
        const total = Object.values(lost).reduce((a, b) => a + b, 0);
        // Pushed work its queue shed with nobody waiting is lost too, by its own counter.
        const shed = Object.values(e.snapshot().nodes).reduce((sum, n) => sum + (n.shedLost ?? 0), 0);
        expect(e.lostTotal()).toBe(total + shed);
        // Each journey says the same of every drop: recovered, or lost.
        const steps = traces.flatMap((t) => t.steps);
        const drops = steps.filter((s) => s.kind === "drop");
        const recovered = new Set(steps.filter((s) => s.kind === "recover").map((s) => s.id));
        expect(drops.filter((s) => !recovered.has(s.id))).toHaveLength(total);
        if (total) losing++;
        if (drops.length > total) sparing++;
      },
    ),
    { numRuns: propertyRuns(120) },
  );
  expect(Math.min(losing, sparing)).toBeGreaterThan(5);
});

/** Services that read one item through a shared cache, or look it up and fetch it, each with a fallback or not. */
function sharedReaders(aside: boolean, covered: readonly boolean[], latencyMs: number, deadlineMs?: number) {
  const d = aside ? cacheAsideFixture() : cacheFixture();
  const cache = d.nodes.find((n) => n.id === "cache")!;
  (cache.props!.cache as CacheTable) = { rules: [], default: { ttlMs: 300, keys: 1, coalesce: true } };
  const service = d.nodes.find((n) => n.id === "service") ?? {
    ...structuredClone(d.nodes[0]),
    stencil: "generic.service",
    props: { latencyMs: 10, jitter: 0, concurrency: 100 },
  };
  const origin = d.nodes.find((n) => n.stencil === "generic.database")!;
  origin.props!.latencyMs = latencyMs;
  const templates = d.edges.filter((e) => e.from === service.id);
  const kept = d.edges.filter((e) => e.from === cache.id);
  d.nodes = [d.nodes[0], cache, origin];
  d.edges = kept;
  covered.forEach((protect, i) => {
    const id = `reader${i}`;
    const caller = { wait: i % 2 ? "blocking" : "non-blocking", deadlineMs, ...(protect ? { fallback: {} } : {}) };
    d.nodes.push({ ...structuredClone(service), id, label: id });
    d.edges.push({ id: `in${i}`, from: "source", to: id, kind: "sync", props: { travelMs: 10 } });
    if (!aside) d.edges.push({ id: `read${i}`, from: id, to: cache.id, kind: "sync", props: { travelMs: 10, caller } });
    else
      for (const edge of templates) {
        const own = (edge.props!.caller ?? {}) as { onMiss?: string };
        d.edges.push({
          ...edge,
          id: `${edge.id}${i}`,
          from: id,
          props: { travelMs: 10, caller: { ...caller, ...(own.onMiss ? { onMiss: `${own.onMiss}${i}` } : {}) } },
        });
      }
  });
  return { d, origin: origin.id };
}

it("a shared fetch costs nothing when every reader was answered, and its readers never answer for each other", () => {
  let spared = 0,
    lost = 0;
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
      fc.integer({ min: 0, max: 200 }),
      fc.option(fc.integer({ min: 20, max: 150 }), { nil: undefined }),
      fc.constantFrom(1, 2, 10),
      fc.array(transition, { minLength: 1, maxLength: 8 }),
      (aside, covered, latencyMs, deadlineMs, scale, transitions) => {
        const { d, origin } = sharedReaders(aside, covered, latencyMs, deadlineMs);
        const run = (diagram: DiagramFile) => {
          const e = engine(diagram, scale);
          const targets = [origin, "reader0", "cache", origin];
          const play = (list: typeof transitions) => {
            for (const { node, status, ticks } of list) {
              e.setNodeStatus(targets[node], status);
              e.inject("source", 2);
              e.step(ticks * 10);
            }
          };
          play(transitions.slice(0, transitions.length >> 1));
          const cp = e.checkpoint();
          const finish = () => {
            play(transitions.slice(transitions.length >> 1));
            for (const id of targets) e.setNodeStatus(id, "up");
            for (let i = 0; i < 60 && e.metrics().inSystem; i++) e.step(1000);
            return e.snapshot();
          };
          const first = finish();
          expect(first.inSystem).toBe(0);
          e.restore(cp);
          expect(finish()).toEqual(first);
          return first;
        };
        const s = run(d);
        const raw = Object.values(s.events).filter((event) => event.kind === "drop").length;
        const readers = covered.map((protect, i) => ({ protect, node: s.nodes[`reader${i}`] }));
        for (const { protect, node } of readers) {
          // A reader's own loss is its failure; it completes exactly when its fallback or the item answered.
          expect(node.dropped).toBeCloseTo(node.failed, 6);
          if (protect && !node.failed) expect(node.dropped).toBe(0);
        }
        const failed = readers.reduce((sum, { node }) => sum + node.failed, 0);
        if (covered.every(Boolean) && !failed) {
          expect(s.nodes[origin].dropped + s.nodes.cache.dropped).toBe(0);
          if (raw) spared++;
        } else if (failed) lost++;
      },
    ),
    { numRuns: propertyRuns(120) },
  );
  expect(Math.min(spared, lost)).toBeGreaterThan(5);
});
