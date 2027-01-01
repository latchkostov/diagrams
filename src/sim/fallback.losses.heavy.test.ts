import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { cacheFixture } from "../lab/cacheFixture";
import { fallbackFixture } from "../lab/fallbackFixture";
import type { CacheTable } from "../model/caching";
import type { DiagramFile } from "../model/types";
import { watchCheckpoints } from "../test/checkpointProbe";
import { propertyRuns, propertyTimeout } from "../test/fastCheck";
import { lossesFromTraces, wholeJourneys } from "../test/lossOracle";
import { recoveryWorkMs } from "../test/resilienceRecovery";
import { arbResilienceDiagram } from "../test/resilienceScenarios";
import { assertCacheInvariants } from "./cacheInvariants";
import { createEngine, observeEngineEvents } from "./engine";
import "./cache/cacheRuntime";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import type { EdgeSimProps, SimEngine } from "./types";
import { realSnapshot } from "./units";

vi.setConfig({ testTimeout: propertyTimeout(40_000) });

/** `rate` is the planned demand on the cache: a sampled run follows single items only when they are hot enough. */
const engine = (diagram: DiagramFile, scale = 1, rate = 0) => {
  const e = createEngine({
    seed: 7,
    scale,
    maxParticles: 0,
    traceHistory: 1000,
    verifyResilience: assertResilienceInvariants,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  e.load(diagram, { cache: { "": { rate, fetchMs: 50 } } });
  return e;
};
const lostByNode = (e: SimEngine) =>
  Object.fromEntries(
    Object.values(e.snapshot().nodes)
      .filter((n) => n.dropped)
      .map((n) => [n.id, n.dropped]),
  );
const transition = fc.record({
  node: fc.nat({ max: 11 }),
  status: fc.constantFrom("paused" as const, "down" as const, "up" as const, "cut" as const),
  ticks: fc.integer({ min: 1, max: 40 }),
});
const fallback = fc.option(fc.record({ latencyMs: fc.integer({ min: 0, max: 200 }) }), { nil: undefined });
/** A tier that publishes to a queue as a request. Its worker fails, and calls a service of its own. */
const publishing = fc.record({
  from: fc.nat({ max: 3 }),
  delivered: fc.constantFrom("sync" as const, "async" as const),
  deliveries: fc.integer({ min: 1, max: 3 }),
  failureRate: fc.constantFrom(0, 0.5, 1),
  deadLetter: fc.constantFrom("none" as const, "built-in" as const, "sync" as const, "async" as const),
});

/** Only connections between zones can be cut, so each node gets a zone of its own. */
function allowLinkCuts(d: DiagramFile) {
  d.groups = d.nodes.map(({ id }) => ({ id: `zone-${id}`, label: id, x: 0, y: 0, width: 400, height: 400 }));
  for (const node of d.nodes) node.group = `zone-${node.id}`;
}

function addQueue(d: DiagramFile, tiers: string[], q: typeof publishing extends fc.Arbitrary<infer T> ? T : never) {
  const place = { x: 0, y: 800 };
  const travel = { travelMs: 10 };
  d.nodes.push(
    {
      ...place,
      id: "events",
      stencil: "generic.queue",
      label: "Events",
      props: { maxDeliveryCount: q.deliveries, ...(q.deadLetter === "built-in" ? { deadLetter: "built-in" } : {}) },
    },
    {
      ...place,
      id: "worker",
      stencil: "generic.service",
      label: "Worker",
      props: { latencyMs: 20, jitter: 0, failureRate: q.failureRate, retryBackoffMs: 100 },
    },
    { ...place, id: "mail", stencil: "generic.service", label: "Mail", props: { latencyMs: 20, jitter: 0 } },
  );
  const caller = { deadlineMs: 200 };
  d.edges.push(
    {
      id: "publish",
      from: tiers[q.from % tiers.length],
      to: "events",
      kind: "sync",
      props: { ...travel, networkDelayMs: 10, caller },
    },
    { id: "deliver", from: "events", to: "worker", kind: q.delivered, props: travel },
    { id: "send", from: "worker", to: "mail", kind: "sync", props: { ...travel, caller: { ...caller } } },
  );
  if (q.deadLetter !== "sync" && q.deadLetter !== "async") return;
  d.nodes.push(
    { ...place, id: "dead", stencil: "generic.queue", label: "Failed events", props: {} },
    { ...place, id: "archive", stencil: "generic.service", label: "Archive", props: { latencyMs: 10, jitter: 0 } },
  );
  d.edges.push(
    { id: "dead-letter", from: "events", to: "dead", kind: q.deadLetter, props: { ...travel, dlq: true } },
    { id: "keep", from: "dead", to: "archive", kind: "async", props: travel },
  );
}

it("each node loses exactly what no caller's fallback answered for, by the messages' own journeys", () => {
  const seen = { runs: 0, long: 0, losing: 0, sparing: 0, sampled: 0, undecided: 0, afterQueue: 0, cut: 0 };
  fc.assert(
    fc.property(
      arbResilienceDiagram,
      fc.array(fallback, { minLength: 1, maxLength: 4 }),
      fc.option(publishing, { nil: undefined }),
      fc.array(transition, { maxLength: 8 }),
      fc.option(fc.integer({ min: 20, max: 200 }), { nil: undefined }),
      fc.boolean(),
      ({ diagram, scale }, fallbacks, queue, transitions, deadlineMs, sampled) => {
        const tiers = diagram.nodes.filter((n) => n.id.startsWith("tier")).map((n) => n.id);
        if (queue) addQueue(diagram, tiers, queue);
        let calls = 0;
        for (const edge of diagram.edges) {
          const caller = edge.props?.caller as EdgeSimProps["caller"];
          if (!caller) continue;
          caller.fallback = fallbacks[calls++ % fallbacks.length];
          // Longer retry storms outgrow a journey's record.
          if (caller.retry) caller.retry.maxAttempts = Math.min(caller.retry.maxAttempts, tiers.length > 3 ? 2 : 3);
          // Tight timeouts let work drop long after its caller answered.
          if (deadlineMs) caller.deadlineMs = deadlineMs;
        }
        allowLinkCuts(diagram);
        const at = sampled ? scale : 1;
        const targets = diagram.nodes.map((n) => n.id).filter((id) => id !== "source");
        const links = diagram.edges.filter((edge) => edge.props?.caller).map((edge) => edge.id);
        const e = engine(diagram, at);
        const play = (list: typeof transitions) => {
          for (const { node, status, ticks } of list) {
            const id = targets[node % targets.length];
            if (status === "cut") e.setFault({ kind: "link", edge: links[node % links.length], cut: true });
            else e.setNodeStatus(id, status);
            const answers = () => {
              const { nodes, edges } = e.snapshot();
              const own = diagram.edges.filter((edge) => edge.from === id);
              return nodes[id].status === "up"
                ? 0
                : own.reduce((n, edge) => n + (edges[edge.id].calls?.fallback ?? 0), 0);
            };
            const before = answers();
            e.step(ticks * 10);
            // A caller that is paused or down answers nothing, not even the part of a cohort its callee refused.
            expect(answers()).toBe(before);
          }
        };
        const half = transitions.length >> 1;
        e.inject("source", 4);
        play(transitions.slice(0, half));
        /** Drops the journeys show whose caller hasn't finished: neither lost nor made good. */
        const undecided = () => {
          const steps = e.tracer.recent().flatMap(({ rootId }) => e.tracer.get(rootId)!.steps);
          const count = (kind: string) => steps.filter((s) => s.kind === kind).length;
          return count("drop") > count("recover") + Object.values(lostByNode(e)).reduce((a, b) => a + b, 0);
        };
        // The checkpoint should hold losses that still wait for their caller.
        if (at === 1) {
          for (let i = 0; i < 40 && !undecided(); i++) e.step(10);
          if (undecided()) seen.undecided++;
        }
        const cp = e.checkpoint();
        const finish = () => {
          play(transitions.slice(half));
          for (const edge of links) e.setFault({ kind: "link", edge, cut: false });
          for (const id of targets) e.setNodeStatus(id, "up");
          for (const id of tiers) e.setNodeProps(id, { failureRate: 0 });
          const seconds = Math.ceil(recoveryWorkMs(diagram, at) / 1000) + 5;
          for (let i = 0; i < seconds && e.metrics().inSystem; i++) e.step(1000);
          return e.snapshot();
        };
        const snapshot = finish();
        expect(snapshot.inSystem).toBe(0);
        const traces = e.tracer.recent().map(({ rootId }) => e.tracer.get(rootId)!);
        e.restore(cp);
        expect(finish()).toEqual(snapshot);
        seen.runs++;
        if (!wholeJourneys(traces)) {
          seen.long++;
          return;
        }
        const lost = lossesFromTraces(diagram, traces);
        const total = Object.values(lost).reduce((a, b) => a + b, 0);
        const steps = traces.flatMap((t) => t.steps);
        const drops = steps.filter((s) => s.kind === "drop");
        // Each journey says the same of every drop: recovered, or lost.
        const recovered = new Set(steps.filter((s) => s.kind === "recover").map((s) => s.id));
        expect(drops.filter((s) => !recovered.has(s.id))).toHaveLength(total);
        if (at === 1) {
          expect(lostByNode(e)).toEqual(lost);
          // Pushed work its queue shed with nobody waiting is lost too, by its own counter.
          const shed = Object.values(snapshot.nodes).reduce((sum, n) => sum + (n.shedLost ?? 0), 0);
          expect(e.lostTotal()).toBe(total + shed);
        } else {
          // Refusals split a sampled dot, so a journey's drop is not always a whole one.
          expect(Object.keys(lostByNode(e)).sort()).toEqual(Object.keys(lost).sort());
          for (const [id, dots] of Object.entries(lostByNode(e))) expect(dots).toBeLessThanOrEqual(lost[id] + 1e-6);
          seen.sampled++;
        }
        if (total) seen.losing++;
        if (drops.length > total) seen.sparing++;
        if (lost.events || lost.dead) seen.afterQueue++;
        if (drops.some((s) => s.reason === "link cut")) seen.cut++;
      },
    ),
    { numRuns: propertyRuns(200) },
  );
  const { runs, long, ...cases } = seen;
  expect(Math.min(...Object.values(cases)), JSON.stringify(seen)).toBeGreaterThan(3);
  expect(long, JSON.stringify(seen)).toBeLessThanOrEqual(runs * 0.03);
});

type SharedExtras = { staleMs?: number; second?: boolean; back?: "plain" | "fallback" };
/**
 * Services that read one item through a shared cache, or look it up and fetch it, each with a fallback or not.
 * `second` adds a second origin to each miss, without a fallback; `back` makes the origin read the item back.
 */
function sharedReaders(
  aside: boolean,
  covered: readonly boolean[],
  latencyMs: number,
  deadlineMs?: number,
  { staleMs, second, back }: SharedExtras = {},
) {
  const d = aside ? cacheAsideFixture() : cacheFixture();
  const cache = d.nodes.find((n) => n.id === "cache")!;
  (cache.props!.cache as CacheTable) = {
    rules: [],
    default: { ttlMs: 600, keys: 1, coalesce: true, ...(staleMs && { staleWhileRevalidateMs: staleMs }) },
  };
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
  if (aside && second) {
    d.nodes.push({ ...structuredClone(origin), id: "origin2", label: "Origin 2" });
    const retry = { maxAttempts: 2, backoffMs: 50, strategy: "fixed", retryOn: ["transient"] };
    covered.forEach((_, i) => {
      const caller = { wait: "blocking", deadlineMs, onMiss: `lookup${i}`, retry };
      d.edges.push({
        id: `second${i}`,
        from: `reader${i}`,
        to: "origin2",
        kind: "sync",
        props: { travelMs: 10, caller },
      });
    });
  }
  if (back) {
    Object.assign(origin, { stencil: "generic.service", props: { latencyMs, jitter: 0, concurrency: 100 } });
    const caller = { deadlineMs: 100, ...(back === "fallback" ? { fallback: { latencyMs: 0 } } : {}) };
    d.edges.push({ id: "back", from: origin.id, to: cache.id, kind: "sync", props: { travelMs: 10, caller } });
    if (aside) {
      d.nodes.push({
        ...structuredClone(d.nodes[0]),
        id: "store",
        stencil: "generic.database",
        label: "Store",
        props: {},
      });
      d.edges.push({
        id: "back-fetch",
        from: origin.id,
        to: "store",
        kind: "sync",
        props: { travelMs: 10, caller: { ...caller, onMiss: "back" } },
      });
    }
  }
  return { d, origin: origin.id };
}

it("a shared fetch costs nothing when every reader was answered, and its readers never answer for each other", () => {
  let spared = 0,
    lost = 0;
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.oneof(
        fc.array(fc.constant(true), { minLength: 1, maxLength: 3 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
      ),
      fc.integer({ min: 0, max: 200 }),
      fc.option(fc.integer({ min: 20, max: 150 }), { nil: undefined }),
      fc.constantFrom(1, 2, 10),
      fc.array(transition, { minLength: 1, maxLength: 8 }),
      fc.record({
        staleMs: fc.constantFrom(undefined, undefined, 200, 2000),
        second: fc.boolean(),
        back: fc.constantFrom(undefined, "plain" as const, "fallback" as const),
      }),
      (aside, covered, latencyMs, deadlineMs, scale, transitions, extras) => {
        const { d, origin } = sharedReaders(aside, covered, latencyMs, deadlineMs, extras);
        const run = (diagram: DiagramFile) => {
          const e = engine(diagram, scale, 1000);
          const targets = [origin, "reader0", "cache", aside && extras.second ? "origin2" : origin];
          const play = (list: typeof transitions) => {
            for (const { node, status, ticks } of list) {
              if (status === "cut") e.setFault({ kind: "purge", node: "cache" });
              else e.setNodeStatus(targets[node % 4], status);
              e.inject("source", 2);
              e.step(ticks * 10);
            }
          };
          e.setFault({ kind: "purge", node: "cache" });
          play(transitions.slice(0, transitions.length >> 1));
          const watch = watchCheckpoints();
          try {
            const cp = e.checkpoint();
            const cache = watch.sources[0][0].get("cache")!.cache!;
            assertCacheInvariants(cache);
            const finish = () => {
              play(transitions.slice(transitions.length >> 1));
              for (const id of targets) e.setNodeStatus(id, "up");
              for (let i = 0; i < 60 && e.metrics().inSystem; i++) e.step(1000);
              return e.snapshot();
            };
            const first = finish();
            expect(first.inSystem).toBe(0);
            assertCacheInvariants(cache, true);
            e.restore(cp);
            expect(finish()).toEqual(first);
            assertCacheInvariants(watch.copies[0][0].get("cache")!.cache!, true);
            return first;
          } finally {
            watch.stop();
          }
        };
        const s = run(d);
        const raw = Object.values(s.events).filter((event) => event.kind === "drop").length;
        const readers = covered.map((protect, i) => ({
          protect: protect && !(aside && extras.second),
          node: s.nodes[`reader${i}`],
        }));
        for (const { protect, node } of readers) {
          // A reader's own loss is its failure; it completes exactly when its fallback or the item answered.
          expect(node.dropped).toBeCloseTo(node.failed, 6);
          if (protect && !node.failed) expect(node.dropped).toBe(0);
        }
        const failed = readers.reduce((sum, { node }) => sum + node.failed, 0);
        if (covered.every(Boolean) && !failed) {
          // A refresh with no reader, or a drop an unprotected request retried, is lost all the same.
          if (!extras.staleMs && !(aside && extras.second)) {
            expect(s.nodes[origin].dropped + s.nodes.cache.dropped).toBe(0);
            if (raw) spared++;
          }
        } else if (failed) lost++;
      },
    ),
    { numRuns: propertyRuns(200) },
  );
  expect(Math.min(spared, lost)).toBeGreaterThan(5);
});

it("two paused calls replay overlapping cache replies and partial refusals at scale 10", () => {
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.boolean(),
      fc.integer({ min: 1, max: 8 }),
      fc.integer({ min: 20, max: 60 }),
      fc.integer({ min: 1100, max: 1500 }),
      (warm, resumes, limit, slow, ticks) => {
        const d = cacheAsideFixture();
        d.nodes[2].props!.cache = { rules: [], default: { ttlMs: 60000, keys: 1, coalesce: true } };
        const policy = { wait: "non-blocking", replyMs: 20 };
        d.edges[1].props!.caller = policy;
        d.edges[2].props!.caller = { ...policy, onMiss: "lookup", deadlineMs: 150 };
        d.nodes.push({
          ...d.nodes[1],
          id: "backend",
          props: { concurrency: 1, jitter: 0, latencyMs: 100, queue: { limit } },
        });
        d.edges.push({
          id: "side",
          from: "service",
          to: "backend",
          kind: "sync",
          props: { networkDelayMs: 50, caller: { ...policy, fallback: {} } },
        });
        const e = engine(d, 10, 5000);
        e.setFault({ kind: "purge", node: "cache", mode: "hard" });
        if (warm) {
          e.inject("source", 1);
          e.step(3000);
        }
        // An older slow lookup arrives after its sibling's hit or failed origin fetch.
        e.setNodeProps("cache", { latencyMs: slow * 10 });
        e.inject("source", 1);
        e.step(30);
        e.setNodeProps("cache", { latencyMs: 10 });
        e.setNodeStatus("database", "paused");
        e.inject("source", 1);
        e.step(50);
        e.setNodeStatus("service", "paused");
        e.step(ticks * 10);
        e.setNodeStatus("database", "up");
        e.step(1500);
        const token = e.checkpoint();
        const finish = () => {
          e.setNodeStatus("service", resumes ? "up" : "down");
          e.step(3000);
          return realSnapshot(e.snapshot());
        };
        const result = finish();
        expect(result.inSystem).toBe(0);
        const side = result.edges.side.calls!;
        expect(side.failed).toBeGreaterThan(0);
        expect((side.fallback ?? 0) + (side.unanswered ?? 0)).toBeCloseTo(side.failed, 6);
        const { cache, service } = result.nodes;
        expect(service.failed + service.processed).toBeCloseTo(warm ? 30 : 20, 6);
        expect(cache.cache!.fetches).toBe(!warm && resumes ? 2 : 1);
        expect(cache.cacheDetails!.window!.fetches).toBe(!warm && resumes ? 1 : 0);
        expect(cache.cache!.fills).toBe(warm || resumes ? 1 : 0);
        e.restore(token);
        expect(finish()).toEqual(result);
      },
    ),
    { numRuns: propertyRuns(100) },
  );
});

const settings = fc.record({
  /** Per origin: whether this service's request to it has a fallback. */
  covered: fc.tuple(fc.boolean(), fc.boolean()),
  /** Whether the source answers for this service from a fallback. */
  above: fc.boolean(),
  deadlineMs: fc.option(fc.integer({ min: 60, max: 400 }), { nil: undefined }),
});

it("readers with different fallbacks lose exactly what their own requests left unanswered", () => {
  const seen = { runs: 0, apart: 0, lost: 0, spared: 0, mixed: 0, back: 0, retried: 0 };
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.array(settings, { minLength: 1, maxLength: 4 }),
      fc.boolean(),
      fc.constantFrom(undefined, "plain" as const, "fallback" as const),
      fc.constantFrom(1, 3, 5),
      fc.constantFrom(1, 10),
      fc.array(fc.record({ origin: fc.nat({ max: 1 }), up: fc.boolean(), ticks: fc.integer({ min: 1, max: 15 }) }), {
        minLength: 1,
        maxLength: 6,
      }),
      (aside, readers, second, back, maxAttempts, scale, changes) => {
        const { d, origin } = sharedReaders(
          aside,
          readers.map(() => false),
          20,
          undefined,
          { second, back },
        );
        const origins = aside && second ? [origin, "origin2"] : [origin];
        const caller = (id: string) => {
          const props = d.edges.find((edge) => edge.id === id)!.props!;
          return (props.caller ??= {}) as NonNullable<EdgeSimProps["caller"]>;
        };
        const requests = readers.map((_, i) =>
          origins.map(
            (to) => d.edges.find((edge) => edge.from === `reader${i}` && edge.to === (aside ? to : "cache"))!.id,
          ),
        );
        (d.nodes.find((n) => n.id === "cache")!.props!.cache as CacheTable).default!.ttlMs = 60_000;
        const retry = {
          maxAttempts,
          backoffMs: 50,
          strategy: "fixed" as const,
          retryOn: ["transient" as const, "timeout" as const],
        };
        if (!aside) caller("fetch").retry = retry;
        readers.forEach(({ covered, above, deadlineMs }, i) => {
          if (above) caller(`in${i}`).fallback = {};
          requests[i].forEach((id, k) => {
            Object.assign(caller(id), {
              deadlineMs,
              ...(covered[k] ? { fallback: {} } : {}),
              ...(aside ? { retry } : {}),
            });
          });
        });
        const e = engine(d, scale, 100);
        e.setFault({ kind: "purge", node: "cache" });
        const drops: Record<string, number> = {};
        const stop = observeEngineEvents(e, ({ kind, nodeId }) => {
          if (kind === "drop") drops[nodeId] = (drops[nodeId] ?? 0) + 1;
        });
        const [first, ...rest] = changes;
        if (!first.up) e.setNodeStatus(origins[first.origin % origins.length], "down");
        e.inject("source", 1);
        // Every reader has joined the one fetch by now; only the origins change after that.
        e.step(60 + first.ticks * 10);
        for (const { origin, up, ticks } of rest) {
          e.setNodeStatus(origins[origin % origins.length], up ? "up" : "down");
          e.step(ticks * 10);
        }
        for (const id of origins) e.setNodeStatus(id, "up");
        for (let i = 0; i < 60 && e.metrics().inSystem; i++) e.step(1000);
        stop();
        const s = e.snapshot();
        expect(s.inSystem).toBe(0);
        seen.runs++;
        const asked = origins.map((_, k) =>
          aside
            ? readers.filter(
                (_, i) => (s.edges[requests[i][k]].calls!.requests ?? s.edges[requests[i][k]].delivered) > 0,
              )
            : [readers[0]],
        );
        // A late reader started a second fetch: the readers of each are no longer known from outside.
        if (asked.some((list) => list.length !== 1)) {
          seen.apart++;
          return;
        }
        const finished = readers.map((_, i) => s.nodes[`reader${i}`].processed > 0);
        const sourceDone = s.nodes.source.processed > 0;
        const above = (i: number) => readers[i].above && sourceDone;
        const answered = (i: number, k: number) => {
          const own = readers[i].covered.slice(0, origins.length);
          const sameService = readers[i] === asked[k][0];
          return ((!aside || sameService ? own[k] : own.every(Boolean)) && finished[i]) || above(i);
        };
        origins.forEach((id, k) => {
          const all = readers.every((_, i) => answered(i, k));
          expect(s.nodes[id].dropped, `${id}: ${JSON.stringify(drops)}`).toBeCloseTo(
            all ? 0 : (drops[id] ?? 0) / scale,
            6,
          );
          if (drops[id]) seen[all ? "spared" : "lost"]++;
          if (drops[id] && back && k === 0) seen.back++;
          if (drops[id] && !all && readers.some((_, i) => answered(i, k))) seen.mixed++;
          if (drops[id] && s.nodes[id].processed) seen.retried++;
        });
        readers.forEach((_, i) =>
          expect(s.nodes[`reader${i}`].dropped).toBeCloseTo(finished[i] || above(i) ? 0 : 1, 6),
        );
        if (!aside && !back)
          expect(s.nodes.cache.dropped).toBeCloseTo(
            s.nodes.cache.processed ? 0 : readers.filter((_, i) => !answered(i, 0)).length,
            6,
          );
      },
    ),
    { numRuns: propertyRuns(250) },
  );
  const { runs, apart, ...cases } = seen;
  expect(Math.min(...Object.values(cases)), JSON.stringify(seen)).toBeGreaterThan(3);
  expect(apart, JSON.stringify(seen)).toBeLessThanOrEqual(runs * 0.1);
});

it("a refresh nobody waits for is never answered, and loses what it dropped unless it finished", () => {
  let dropped = 0,
    finished = 0;
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.boolean(),
      fc.integer({ min: 1, max: 3 }),
      fc.constantFrom(1, 10),
      fc.integer({ min: 1, max: 20 }),
      (aside, protect, maxAttempts, scale, ticks) => {
        const { d, origin } = sharedReaders(aside, [protect], 20, undefined, { staleMs: 60_000 });
        const fetch = d.edges.find((edge) => edge.to === origin)!;
        const caller = (fetch.props!.caller ??= {}) as NonNullable<EdgeSimProps["caller"]>;
        caller.retry = { maxAttempts, backoffMs: 50, strategy: "fixed", retryOn: ["transient"] };
        if (protect) caller.fallback = {};
        (d.nodes.find((n) => n.id === "cache")!.props!.cache as CacheTable).default!.ttlMs = 1000;
        const e = engine(d, scale, 1000);
        e.setFault({ kind: "purge", node: "cache" });
        let drops = 0;
        const stop = observeEngineEvents(e, ({ kind, nodeId }) => {
          if (kind === "drop" && nodeId === origin) drops++;
        });
        e.inject("source", 1);
        e.step(1500);
        const fills = e.snapshot().nodes.cache.cache!.fills;
        expect(fills).toBe(1);
        e.setNodeStatus(origin, "down");
        e.inject("source", 1);
        e.step(ticks * 10);
        e.setNodeStatus(origin, "up");
        e.step(5000);
        stop();
        const s = e.snapshot();
        expect(s.inSystem).toBe(0);
        const done = s.nodes.cache.cache!.fills > fills;
        expect(s.nodes[origin].dropped).toBeCloseTo(done && protect ? 0 : drops / scale, 6);
        expect(s.edges[fetch.id].calls!.fallback ?? 0).toBe(0);
        if (drops) dropped++;
        if (drops && done) finished++;
      },
    ),
    { numRuns: propertyRuns(200) },
  );
  expect(Math.min(dropped, finished)).toBeGreaterThan(5);
});

it("only a miss has a reader to answer: a sampled cache's refreshes never count as answered", () => {
  let refused = 0;
  fc.assert(
    fc.property(
      fc.constantFrom(2, 10, 20),
      fc.integer({ min: 50, max: 400 }),
      fc.integer({ min: 1, max: 5 }),
      fc.integer({ min: 100, max: 400 }),
      (scale, ratePerSec, limit, latencyMs) => {
        const { d, origin } = sharedReaders(false, [false], latencyMs, undefined, { staleMs: 60_000, back: "plain" });
        d.edges = d.edges.filter((edge) => edge.id !== "back");
        d.nodes[0].props!.ratePerSec = ratePerSec;
        // Many items: the run follows their share of hits, not each of them.
        const cache = d.nodes.find((n) => n.id === "cache")!.props!.cache as CacheTable;
        Object.assign(cache.default!, { keys: 1000, coalesce: undefined });
        Object.assign(d.nodes.find((n) => n.id === origin)!.props!, { concurrency: 1, queue: { limit } });
        d.edges.find((edge) => edge.id === "fetch")!.props = { travelMs: 10, caller: { fallback: {} } };
        const e = engine(d, scale, ratePerSec);
        e.setTraffic(true);
        e.step(2000);
        e.setTraffic(false);
        for (let i = 0; i < 400 && e.metrics().inSystem; i++) e.step(1000);
        const s = realSnapshot(e.snapshot());
        const { fallback = 0, unanswered } = s.edges.fetch.calls!;
        expect(s.inSystem).toBe(0);
        expect(fallback).toBeLessThanOrEqual(s.nodes.cache.cache!.misses + 1e-6);
        expect(e.fallbackCalls("cache") * scale).toBeCloseTo(fallback, 3);
        if (unanswered) refused++;
      },
    ),
    { numRuns: propertyRuns(20) },
  );
  expect(refused).toBeGreaterThan(5);
});

/**
 * What became of each visit's refused calls, from its journey alone: whether the page completed the visit, how many of
 * its calls (or parts of them) were finally refused, and how many of those its fallback answered.
 */
const refusals = (e: SimEngine) =>
  e.tracer.recent().map(({ rootId }) => {
    const { steps } = e.tracer.get(rootId)!;
    const at = (node: string, ...kinds: string[]) => steps.filter((s) => s.node === node && kinds.includes(s.kind));
    return {
      done: at("page", "done").length > 0,
      replyAt: at("reviews", "done").length ? at("reviews", "send").at(-1)?.until : undefined,
      refused: at("reviews", "reject").length + at("page", "end").filter((s) => s.reason === "breaker open").length,
      answered: at("page", "fallback").length,
    };
  });

it("the refused part of a cohort is answered once, by a caller that runs, and only if it completes the rest", () => {
  const seen = { resumed: 0, failed: 0, shedReplied: 0, probeHeld: 0 };
  fc.assert(
    fc.property(
      fc.constantFrom(2, 4, 10, 50),
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: 1, max: 6 }),
      fc.boolean(),
      fc.integer({ min: 5, max: 40 }),
      fc.integer({ min: 0, max: 10 }),
      fc.integer({ min: 1, max: 200 }),
      fc.boolean(),
      (scale, visits, limit, blocking, latency, pauseAt, ticks, resumes) => {
        // At 50 a retry meets a half-open breaker, which lets a few of its requests through; below that a queue sheds.
        const probes = scale === 50;
        const d = fallbackFixture({
          wait: blocking ? "blocking" : "non-blocking",
          ...(probes && {
            retry: { maxAttempts: 2, backoffMs: 200, strategy: "fixed", jitter: 0, retryOn: ["transient"] },
            breaker: { minimumCalls: 1, openMs: 100, halfOpenCalls: limit },
          }),
        });
        const reviews = d.nodes.find((n) => n.id === "reviews")!;
        // The kept part replies during some pauses, and after others.
        reviews.props = { jitter: 0, latencyMs: latency * 10, ...(!probes && { concurrency: 1, queue: { limit } }) };
        d.edges[1].props!.networkDelayMs = 50;
        const e = engine(d, scale);
        const read = () => realSnapshot(e.snapshot());
        if (probes) e.setNodeStatus("reviews", "down");
        e.inject("source", probes ? 1 : visits);
        e.step(pauseAt * 10);
        e.setNodeStatus("page", "paused");
        e.setNodeStatus("reviews", "up");
        const before = read().edges.call.calls!;
        e.step(ticks * 10);
        const paused = read();
        expect(paused.edges.call.calls!.fallback).toBe(before.fallback);
        if (probes && paused.edges.call.calls!.failed && ticks > 40) {
          // Pausing holds a due retry and defers any new retry decision.
          expect(paused.edges.call.calls!).toMatchObject({
            retried: before.retried,
            backingOff: before.backingOff,
            failed: scale,
          });
          seen.probeHeld++;
        }
        const held = refusals(e).filter((v) => v.refused > v.answered);
        e.setNodeStatus("page", resumes ? "up" : "down");
        for (let i = 0; i < 100 && e.metrics().inSystem; i++) e.step(1000);
        const s = read();
        const { fallback = 0, unanswered = 0, failed } = s.edges.call.calls!;
        const { degraded = 0 } = s.nodes.page;
        expect(s.inSystem).toBe(0);
        // A probe is a second attempt: the first failed too, and is no final failure.
        if (!probes) expect(fallback + unanswered).toBeCloseTo(failed, 6);
        expect(e.fallbackCalls("page") * scale).toBeCloseTo(fallback, 6);
        // The connection and the node agree: a visit the page completed has no refused request without an answer.
        const visited = refusals(e);
        for (const v of visited) if (v.done) expect(v.answered).toBe(v.refused);
        if (visited.every((v) => v.done)) {
          expect(unanswered).toBe(0);
          expect(degraded).toBeCloseTo(fallback, 6);
        }
        if (resumes) expect(unanswered).toBe(0);
        else {
          expect(s.nodes.page.processed).toBe(paused.nodes.page.processed);
          expect(fallback).toBe(before.fallback);
        }
        if (!held.length) return;
        if (resumes) seen.resumed++;
        else if (blocking && held.some((v) => v.replyAt !== undefined && v.replyAt <= paused.time)) {
          // Even a successful reply during the pause cannot complete the visit after shutdown.
          seen.shedReplied++;
        } else seen.failed++;
      },
    ),
    { numRuns: propertyRuns(1500) },
  );
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(5);
});
