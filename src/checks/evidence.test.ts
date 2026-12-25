import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import { collectEvidence, EVIDENCE_LIMITS, gatherEvidence, startWork, type Evidence } from "./evidence";
import { evidenceText, withEvidence } from "./evidenceMerge";
import { EvidenceStopped, EvidenceUnavailable, MAIN_THREAD_NODES, playSimulations } from "./evidenceClient";
import { buildContext } from "./context";
import { runChecks } from "./run";
import { agentReport } from "./report";

// Run simulations (docs/research/architecture-checks.md, batch 5): the saved simulations played headless, their
// losses counted, then classified against the checks as they are (counts on the findings they bear out, `dropped` for
// the rest, what a simulation meant set apart). Bounded (60 s simulated each, a start-work bound, a wall-clock budget
// read through an injected clock) and deterministic. No millisecond budgets: ticks and slices are counted.

const TICKS_PER_MINUTE = EVIDENCE_LIMITS.simulatedMs / 10;

const burst = (node: string, count: number, extra: Partial<Simulation> = {}): Simulation => ({
  id: "s",
  title: "Poison batch",
  seed: 7,
  traffic: [{ id: "t", node, shape: { kind: "burst", count, spreadMs: 1000 } }],
  ...extra,
});

/** A shop sending orders through a queue to a worker; the simulation makes the worker fail every one. */
const queued = (extra: Partial<DiagramFile> = {}, sim: Partial<Simulation> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "Queued",
  nodes: [
    { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
    { id: "q", stencil: "azure.service-bus.queue", label: "orders", x: 300, y: 0, props: { maxDeliveryCount: 2 } },
    { id: "worker", stencil: "service.dotnet", label: "Ledger worker", x: 600, y: 0 },
  ],
  edges: [
    { id: "e1", from: "shop", to: "q", kind: "async" },
    { id: "e2", from: "q", to: "worker", kind: "async" },
  ],
  // A queue that keeps its dead letters never empties: the duration ends it (as saved quarantine stories do).
  simulations: [burst("shop", 20, { setup: { props: { worker: { failureRate: 1 } } }, durationMs: 30_000, ...sim })],
  ...extra,
});

/** A browser calling an API that fails some requests itself (no broker in front to redeliver them). */
const flaky = (sim: Partial<Simulation> = {}, failureRate = 0.5): DiagramFile => ({
  format: "diagrams/v1",
  title: "Flaky",
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0 },
    { id: "api", stencil: "service.node", label: "Payments API", x: 300, y: 0, props: { failureRate } },
    { id: "db", stencil: "postgres", label: "Ledger", x: 600, y: 0 },
  ],
  edges: [
    { id: "e1", from: "web", to: "api", kind: "sync" },
    { id: "e2", from: "api", to: "db", kind: "sync" },
  ],
  simulations: [{ ...burst("web", 40), title: "Checkout rush", ...sim }],
});

/** What the card shows: the counts classified against the checks as the file has them. */
const shown = (d: DiagramFile, ev: Evidence = collectEvidence(d)) => withEvidence(runChecks(d), ev, d.checks);
const counts = (d: DiagramFile, ev?: Evidence) =>
  Object.fromEntries(
    shown(d, ev)
      .result.findings.filter((f) => f.evidence)
      .map((f) => [f.id, f.evidence!.map((e) => `${e.count} ${e.what} in ${e.simulation}`)]),
  );

describe("simulation evidence", () => {
  it("attributes intentional link losses to their actual connection, preserving healthy-input failures", () => {
    const d = flaky({ timeline: [] }, 1);
    d.groups = ["a", "b"].map((id) => ({ id, label: id, x: 0, y: 0, width: 300, height: 300 }));
    d.nodes.forEach((n) => {
      n.group = n.id === "api" ? "b" : "a";
    });
    d.nodes.push({ id: "unused", stencil: "client.browser", label: "Unused", x: 0, y: 0, group: "a" });
    d.edges.push({ id: "unused-input", from: "unused", to: "api", kind: "sync" });
    const baseline = shown(d);
    d.simulations![0].timeline = [
      { atMs: 0, action: { do: "fault", fault: { kind: "link", edge: "unused-input", cut: true } } },
    ];
    const cutUnused = shown(d);
    expect(cutUnused.planned).toEqual([]);
    expect(cutUnused.result.findings).toEqual(baseline.result.findings);
    d.simulations![0].traffic.push({ id: "cut-traffic", node: "unused", shape: { kind: "burst", count: 10 } });
    const mixed = shown(d);
    expect(mixed.planned).toEqual([expect.objectContaining({ node: "api", count: 10, why: "down" })]);
    expect(mixed.result.findings.find((f) => f.id === "dropped:api")?.evidence).toEqual(
      baseline.result.findings.find((f) => f.id === "dropped:api")?.evidence,
    );
  });
  it("puts the losses on the finding they bear out", () => {
    const d = queued();
    expect(runChecks(d).findings.map((f) => `${f.severity} ${f.id}`)).toEqual(["warning dead-letter:q"]);
    const ev = collectEvidence(d);
    expect(ev.played).toEqual([{ id: "s", title: "Poison batch", playedMs: expect.any(Number), capped: false }]);
    const s = shown(d, ev);
    expect(s.result.findings[0].evidence).toEqual([{ simulation: "Poison batch", what: "dropped", count: 20 }]);
    expect(s.planned).toEqual([]);
    expect(s.counted).toBe(1);
    expect(evidenceText(s.result.findings[0].evidence![0])).toBe("20 dropped in “Poison batch”");
  });

  it("is deterministic: the same diagram gives the same counts, however the work is sliced", () => {
    const d = flaky();
    const first = collectEvidence(d);
    expect(first.dropped.map((f) => f.id)).toEqual(["dropped:api"]);
    expect(collectEvidence(structuredClone(d))).toEqual(first);
    expect(collectEvidence(d, { sliceTicks: 1 })).toEqual(first);
    expect(collectEvidence(d, { sliceTicks: 7 })).toEqual(first);
  });

  it("raises `dropped` where requests fail with nothing to deliver them again", () => {
    const [f] = shown(flaky()).result.findings;
    expect(f).toMatchObject({
      id: "dropped:api",
      rule: "dropped",
      severity: "suggestion",
      target: "api",
      elements: ["api"],
      title: "Failed requests to Payments API are lost",
    });
    // Run simulations reports what happened and where; it never offers a fix (the static checks do).
    expect(f.fix).toBeUndefined();
    expect(f.evidence).toHaveLength(1);
    // About half of 40 fail, from the seed.
    expect(f.evidence![0].count).toBeGreaterThan(10);
    expect(f.evidence![0].count).toBeLessThan(30);
  });

  /** A topic whose consumer retries in place while a simulation takes it down. */
  const inPlace = (): DiagramFile => ({
    format: "diagrams/v1",
    title: "In place",
    nodes: [
      { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
      { id: "topic", stencil: "kafka.topic", label: "orders", x: 300, y: 0 },
      {
        id: "pay",
        stencil: "service.go",
        label: "Payments",
        x: 600,
        y: 0,
        props: { retry: "inplace", retryBackoffMs: 500, concurrency: 8 },
      },
    ],
    edges: [
      { id: "e1", from: "shop", to: "topic", kind: "async" },
      { id: "e2", from: "topic", to: "pay", kind: "async" },
    ],
    simulations: [
      {
        id: "outage",
        title: "Payments goes down",
        seed: 3,
        traffic: [{ id: "t", node: "shop", shape: { kind: "constant", ratePerSec: 40, durationMs: 4000 } }],
        timeline: [
          { atMs: 2000, action: { do: "status", node: "pay", status: "down" } },
          { atMs: 8000, action: { do: "status", node: "pay", status: "up" } },
        ],
      },
    ],
  });

  it("raises `dropped` at a broker that loses messages no static finding explains, with no fix", () => {
    // No failure rate anywhere, so the static check is quiet, but the deliveries in flight run out and are lost.
    const d = inPlace();
    expect(runChecks(d).findings).toEqual([]);
    const s = shown(d);
    expect(s.result.findings.map((f) => f.id)).toEqual(["dropped:topic"]);
    const [f] = s.result.findings;
    expect(f.title).toBe("Messages are lost at orders");
    // It names the consumer that failed, not every consumer of the topic.
    expect(f.elements).toEqual(["topic", "pay"]);
    expect(f.message).toBe(
      "Messages Payments kept failing ran out of deliveries and were lost: orders has no dead-letter queue.",
    );
    // What happened and where, never a fix: no button, no chips (the static dead-letter check offers that one).
    expect(f.fix).toBeUndefined();
    expect(f.evidence![0].count).toBeGreaterThan(0);
    // The node the simulation takes down drops nothing itself: deliveries wait at the topic.
    expect(s.planned).toEqual([]);
  });

  it("never offers a fix: check_diagram's `dropped` findings have none, and counts leave static fixes as they were", () => {
    // At a broker ("Messages are lost at …") and at a service ("Failed requests to … are lost").
    for (const d of [inPlace(), flaky()]) {
      const s = shown(d);
      const report = agentReport(s.result, "all", { evidence: collectEvidence(d), planned: s.planned });
      const dropped = report.findings.filter((f) => f.rule === "dropped");
      expect(dropped, d.title).toHaveLength(1);
      expect(dropped[0].evidence, d.title).toHaveLength(1);
      expect(dropped[0], d.title).not.toHaveProperty("fix");
      // No fix anywhere, so no hint about sending one.
      expect(report.hint, d.title).toBeUndefined();
    }
    // A count on a static finding: its fix is dead-letter's own, as the checks worked it out.
    const d = queued();
    const [counted] = shown(d).result.findings;
    expect(counted.evidence).toHaveLength(1);
    expect(counted.fix?.label).toBe("Add dead-letter queue");
    expect(counted.fix).toEqual(runChecks(d).findings[0].fix);
  });

  it("counts what an outage of the only way through loses on its single-point finding", () => {
    const d: DiagramFile = {
      format: "diagrams/v1",
      title: "One way through",
      nodes: [
        { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0 },
        { id: "api", stencil: "service.node", label: "Orders API", x: 300, y: 0, props: { replicas: 1 } },
        { id: "db", stencil: "postgres", label: "Orders DB", x: 600, y: 0 },
      ],
      edges: [
        { id: "e1", from: "web", to: "api", kind: "sync" },
        { id: "e2", from: "api", to: "db", kind: "sync" },
      ],
      simulations: [
        {
          id: "o",
          title: "Orders API goes down",
          seed: 1,
          traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 20, durationMs: 4000 } }],
          timeline: [
            { atMs: 1000, action: { do: "status", node: "api", status: "down" } },
            { atMs: 2000, action: { do: "status", node: "api", status: "up" } },
          ],
        },
      ],
    };
    expect(runChecks(d).findings.map((f) => f.id)).toEqual(["single-point:api"]);
    const s = shown(d);
    // On purpose (the simulation takes it down), and still the finding's point: what one replica costs.
    expect(s.result.findings[0].evidence).toEqual([
      { simulation: "Orders API goes down", what: "dropped", count: expect.any(Number) },
    ]);
    expect(s.result.findings[0].evidence![0].count).toBeGreaterThan(10);
    expect(s.planned).toEqual([]);
  });

  describe("losses a simulation causes on purpose are planned, never findings", () => {
    /** The API takes requests from the start; the simulation takes it down from 0.2 s to 0.9 s. */
    const outage = (extra: Partial<Simulation> = {}) =>
      flaky(
        {
          timeline: [
            { atMs: 200, action: { do: "status", node: "api", status: "down" } },
            { atMs: 900, action: { do: "status", node: "api", status: "up" } },
          ],
          ...extra,
        },
        0,
      );

    it("at a node it takes down", () => {
      const s = shown(outage());
      expect(s.result.findings).toEqual([]);
      expect(s.planned).toEqual([
        { node: "api", simulation: "Checkout rush", what: "dropped", count: expect.any(Number), why: "down" },
      ]);
      expect(s.planned[0].count).toBeGreaterThan(0);
    });

    it("but not where it also expects nothing lost: then the loss is news", () => {
      const d = outage({
        expectations: [
          { id: "n", label: "No request lost", metric: { node: "api", field: "dropped" }, op: "==", value: 0 },
        ],
      });
      const s = shown(d);
      expect(s.planned).toEqual([]);
      expect(s.result.findings.map((f) => f.id)).toEqual(["dropped:api"]);
    });

    it("at a node it makes fail", () => {
      const d = flaky({ setup: { props: { api: { failureRate: 0.5 } } } }, 0);
      expect(shown(d).planned.map((p) => p.why)).toEqual(["fails"]);
    });
    it("counts every intentional loss when failures and outages happen in the same run", () => {
      const d = flaky(
        {
          setup: { props: { api: { failureRate: 1 } } },
          timeline: [{ atMs: 500, action: { do: "status", node: "api", status: "down" } }],
        },
        0,
      );
      const s = shown(d);
      expect(s.result.findings).toEqual([]);
      expect(s.planned).toEqual([expect.objectContaining({ node: "api", count: 40, why: "down" })]);
    });

    it.each(["boundary", "fail", "link"] as const)(
      "recognizes an intentional %s fault without an expectation",
      (kind) => {
        const d = outage({ timeline: [] });
        d.groups = [
          { id: "a", label: "Zone a", x: 0, y: 0, width: 300, height: 300 },
          { id: "b", label: "Zone b", x: 400, y: 0, width: 300, height: 300 },
        ];
        for (const n of d.nodes) n.group = n.id === "api" ? "b" : "a";
        const edge = d.edges.find((e) => e.to === "api")!;
        const fault =
          kind === "boundary"
            ? { kind, boundary: "b", down: true }
            : kind === "link"
              ? { kind, edge: edge.id, cut: true }
              : { kind, node: "api", rate: 0.5 as const };
        d.simulations![0].timeline = [{ atMs: 0, action: { do: "fault", fault } }];
        const s = shown(d);
        expect(s.result.findings).toEqual([]);
        expect(s.planned).toEqual([
          {
            node: "api",
            simulation: "Checkout rush",
            what: "dropped",
            count: expect.any(Number),
            why: kind === "fail" ? "fails" : "down",
          },
        ]);
        expect(s.planned[0].count).toBeGreaterThan(0);
      },
    );

    it("only for what its played timeline did: an outage after the losses, or past the minute, excuses nothing", () => {
      // The API fails every request (the design); the simulation's outage comes later, or never plays.
      for (const atMs of [20_000, 90_000]) {
        const d = flaky(
          {
            timeline: [
              { atMs, action: { do: "status", node: "api", status: "down" } },
              { atMs: atMs + 500, action: { do: "status", node: "api", status: "up" } },
            ],
            durationMs: 25_000,
          },
          1,
        );
        const s = shown(d);
        expect(s.planned, `outage at ${atMs}`).toEqual([]);
        expect(s.result.findings.map((f) => f.id)).toEqual(["dropped:api"]);
        expect(s.result.findings[0].evidence![0].count).toBe(40);
      }
    });

    it("where its own expectations count on a loss, but not where they expect none", () => {
      const expecting = (op: "==" | ">", value: number) =>
        flaky({
          expectations: [{ id: "x", label: "x", metric: { node: "api", field: "dropped" }, op, value }],
        });
      expect(shown(expecting(">", 0)).planned.map((p) => p.why)).toEqual(["expected"]);
      const none = shown(expecting("==", 0));
      expect(none.planned).toEqual([]);
      expect(none.result.findings.map((f) => f.id)).toEqual(["dropped:api"]);
    });

    it("expected broker losses are planned even where a dead-letter finding is; an expectation of none attaches", () => {
      const expecting = (op: "==", value: number) =>
        queued({}, { expectations: [{ id: "x", label: "x", metric: { node: "q", field: "dropped" }, op, value }] });
      const some = shown(expecting("==", 20));
      expect(some.result.findings.map((f) => f.id)).toEqual(["dead-letter:q"]);
      expect(some.result.findings[0].evidence).toBeUndefined();
      expect(some.planned).toEqual([
        { node: "q", simulation: "Poison batch", what: "dropped", count: 20, why: "expected" },
      ]);
      const none = shown(expecting("==", 0));
      expect(none.result.findings[0].evidence).toEqual([{ simulation: "Poison batch", what: "dropped", count: 20 }]);
      expect(none.planned).toEqual([]);
    });

    it("a broker the simulation takes down loses on purpose, not for want of a dead-letter queue", () => {
      // A queue with a working DLQ: while it's down, what's published to it is lost; nothing runs out of deliveries.
      const d: DiagramFile = {
        ...queued(),
        nodes: [
          ...queued().nodes.map((n) => (n.id === "worker" ? { ...n, props: undefined } : n)),
          { id: "dlq", stencil: "azure.service-bus.queue", label: "orders DLQ", x: 300, y: 200 },
          { id: "ops", stencil: "service.node", label: "Ops", x: 600, y: 200 },
        ],
        edges: [
          ...queued().edges,
          { id: "e3", from: "q", to: "dlq", kind: "async", props: { dlq: true } },
          { id: "e4", from: "dlq", to: "ops", kind: "async" },
        ],
        simulations: [
          burst("shop", 20, {
            title: "Queue outage",
            timeline: [
              { atMs: 0, action: { do: "status", node: "q", status: "down" } },
              { atMs: 3000, action: { do: "status", node: "q", status: "up" } },
            ],
          }),
        ],
      };
      expect(runChecks(d).findings).toEqual([]);
      const s = shown(d);
      expect(s.result.findings).toEqual([]);
      expect(s.planned).toEqual([{ node: "q", simulation: "Queue outage", what: "dropped", count: 20, why: "down" }]);
    });

    it("dead letters a simulation expects to keep aren't counted on `no-reader`", () => {
      const d = queued({
        nodes: [
          ...queued().nodes,
          { id: "dlq", stencil: "azure.service-bus.queue", label: "orders DLQ", x: 300, y: 200 },
        ],
        edges: [...queued().edges, { id: "e3", from: "q", to: "dlq", kind: "async", props: { dlq: true } }],
      });
      expect(runChecks(d).findings.map((f) => f.id)).toEqual(["no-reader:dlq"]);
      expect(counts(d)).toEqual({ "no-reader:dlq": ["20 unread in Poison batch"] });
      const keeps = structuredClone(d);
      keeps.simulations![0].expectations = [
        { id: "k", label: "Kept", metric: { node: "dlq", field: "backlog" }, op: "==", value: 20 },
      ];
      const s = shown(keeps);
      expect(s.counted).toBe(0);
      expect(s.planned).toEqual([
        { node: "dlq", simulation: "Poison batch", what: "unread", count: 20, why: "expected" },
      ]);
    });
  });

  it("keeps same-title runs without expectations separate and scales each two-burst outcome once", () => {
    const d = flaky(
      {
        id: "healthy",
        durationMs: 7000,
        traffic: [
          { id: "first", node: "web", shape: { kind: "burst", count: 12 } },
          { id: "second", node: "web", shape: { kind: "burst", count: 20, atMs: 2000 } },
        ],
      },
      0,
    );
    d.nodes.push({ id: "q", stencil: "azure.service-bus.queue", label: "Archive", x: 600, y: 200 });
    d.edges.push({ id: "copy", from: "api", to: "q", kind: "async" });
    const healthy = d.simulations![0];
    d.simulations!.push({
      ...healthy,
      id: "outage",
      scale: 4,
      timeline: [
        { atMs: 0, action: { do: "status", node: "api", status: "down" } },
        { atMs: 1000, action: { do: "status", node: "api", status: "up" } },
      ],
    });
    const ev = collectEvidence(d);
    expect(ev.expectationSummaries).toBeUndefined();
    const common = { title: healthy.title, playedMs: 7000, moreDestinations: 0 };
    const ledger = { id: "db", label: "Ledger" };
    // The second run loses three dots on purpose. The remaining five reach both the store and the unread queue.
    expect(ev.outcomeSummaries?.get("healthy")).toEqual({
      ...common,
      id: "healthy",
      scale: 1,
      dropped: 0,
      unread: 32,
      destinations: [{ ...ledger, processed: 32 }],
    });
    expect(ev.outcomeSummaries?.get("outage")).toEqual({
      ...common,
      id: "outage",
      scale: 4,
      dropped: 12,
      unread: 20,
      destinations: [{ ...ledger, processed: 20 }],
    });
    expect(ev.losses).toContainEqual(expect.objectContaining({ count: 12, onPurpose: { count: 12, why: "down" } }));
    const { outcomeSummaries, ...previous } = ev;
    expect(outcomeSummaries?.size).toBe(2);
    const result = runChecks(d);
    const merged = withEvidence(result, ev, d.checks);
    expect(merged).toEqual(withEvidence(result, previous, d.checks));
    const report = (evidence: Evidence) => agentReport(merged.result, "all", { evidence, planned: merged.planned });
    expect(report(ev)).toEqual(report(previous));
  });

  it("keeps terminal consumers including zeroes, excluding brokers, mixed inputs and direct injections", () => {
    const d = queued({}, { setup: {}, durationMs: 6000 });
    const sim = d.simulations![0];
    for (const id of ["mixed", "profile", "timeline", "stopped"]) {
      d.nodes.push({ id, stencil: "postgres", label: id, x: 600, y: 100 });
      d.edges.push({ id: "to-" + id, from: "shop", to: id });
    }
    d.edges.push({ id: "another", from: "shop", to: "mixed" });
    sim.traffic.push({ id: "local", node: "profile", shape: { kind: "burst", count: 2 } });
    sim.timeline = [
      { atMs: 0, action: { do: "inject", node: "timeline", count: 3 } },
      { atMs: 0, action: { do: "status", node: "stopped", status: "down" } },
    ];
    const outcome = collectEvidence(d).outcomeSummaries?.get(sim.id);
    expect(outcome?.destinations).toEqual([
      { id: "worker", label: "Ledger worker", processed: 20, p95Ms: expect.any(Number) },
      { id: "stopped", label: "stopped", processed: 0 },
    ]);
    expect(outcome).not.toHaveProperty("unread");
  });

  describe("destination latency", () => {
    const delivery = (): DiagramFile => ({
      format: "diagrams/v1",
      title: "Delivery",
      nodes: [
        { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0 },
        { id: "db", stencil: "postgres", label: "Ledger", x: 300, y: 0, props: { latencyMs: 100, jitter: 0 } },
      ],
      edges: [{ id: "send", from: "web", to: "db", kind: "async" }],
      simulations: [
        {
          id: "s",
          title: "Delivery",
          seed: 7,
          scale: 4,
          durationMs: 3000,
          traffic: [{ id: "t", node: "web", shape: { kind: "burst", count: 4, atMs: 1000 } }],
        },
      ],
    });
    const ledger = { id: "db", label: "Ledger", processed: 4 };

    it("scales one dot once and keeps full-run p95 in ms, including a measured zero", () => {
      const d = delivery();
      const normal = d.simulations![0];
      const slow = (atMs: number): Simulation => ({
        ...normal,
        id: "slow-" + atMs,
        timeline: [{ atMs, action: { do: "fault", fault: { kind: "slow", node: "db", factor: 2 } } }],
      });
      d.simulations = [
        normal,
        slow(0),
        slow(500), // Before the first completion: sample count still matches, but the window is shorter.
        { ...normal, id: "instant", setup: { props: { db: { latencyMs: 0 } } } },
        { ...normal, id: "idle", traffic: [] },
      ];
      const outcomes = collectEvidence(d).outcomeSummaries!;
      expect(outcomes.get(normal.id)?.destinations).toEqual([{ ...ledger, p95Ms: 100 }]);
      expect(outcomes.get("slow-0")?.destinations).toEqual([{ ...ledger, p95Ms: 200 }]);
      expect(outcomes.get("slow-500")?.destinations).toStrictEqual([ledger]);
      expect(outcomes.get("instant")?.destinations).toEqual([{ ...ledger, p95Ms: 0 }]);
      expect(outcomes.get("idle")?.destinations).toStrictEqual([{ ...ledger, processed: 0 }]);
    });

    it("includes queueing before a single worker finishes the batch", () => {
      const d = queued(
        {},
        { setup: { props: { worker: { concurrency: 1, latencyMs: 100, jitter: 0 } } }, durationMs: 6000 },
      );
      const outcome = collectEvidence(d).outcomeSummaries!.get("s")!;
      expect(outcome.destinations[0].processed).toBe(20);
      expect(outcome.destinations[0].p95Ms).toBeGreaterThan(800);
    });

    it("omits partial path samples when an upstream request joins the async flow", () => {
      const d = delivery();
      d.nodes.push({ id: "api", stencil: "service.node", label: "API", x: 150, y: 0 });
      d.edges = [
        { id: "publish", from: "web", to: "api", kind: "async" },
        { id: "request", from: "web", to: "api", kind: "sync" },
        { id: "store", from: "api", to: "db", kind: "async" },
      ];
      expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toStrictEqual([{ ...ledger, processed: 8 }]);
      d.edges.shift(); // Every delivery now starts with a synchronous hop.
      expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toStrictEqual([ledger]);
    });

    it("keeps processed counts without substituting synchronous response times", () => {
      const d = delivery();
      d.edges[0].kind = "sync";
      expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toStrictEqual([ledger]);
      d.planning = { revision: "p3-w3" };
      expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toStrictEqual([ledger]);
    });

    it("keeps path latency for a store until caching is active", () => {
      const d = delivery();
      d.planning = { revision: "p3-w3" };
      d.nodes[1].stencil = "redis.cache";
      expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toStrictEqual([{ ...ledger, p95Ms: 100 }]);
      // A cache table alone has no effect without an origin or a cache-aside lookup.
      d.nodes[1].props = { ...d.nodes[1].props, cache: { rules: [], default: { ttlMs: 1000 } } };
      expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toStrictEqual([{ ...ledger, p95Ms: 100 }]);
      d.nodes.push({ id: "origin", stencil: "postgres", label: "Origin", x: 600, y: 0 });
      d.edges.push({ id: "read", from: "db", to: "origin", kind: "sync" });
      expect(
        collectEvidence(d)
          .outcomeSummaries?.get("s")
          ?.destinations.map((d) => d.id),
      ).not.toContain("db");
    });
  });

  it("sums node drops when a failed call also causes a drop at each caller", () => {
    const d = flaky({ durationMs: 5000, traffic: burst("web", 1).traffic, setup: { status: { db: "down" } } }, 0);
    d.planning = { revision: "p3-w1" };
    const ev = collectEvidence(d);
    expect(ev.outcomeSummaries?.get("s")?.dropped).toBe(3);
  });

  it("counts work repeated at the destination after a timeout retry", () => {
    const d = flaky({ durationMs: 5000, traffic: burst("web", 1).traffic }, 0);
    d.planning = { revision: "p3-w2" };
    d.edges[1].props = {
      caller: {
        deadlineMs: 10,
        retry: { maxAttempts: 2, backoffMs: 10, strategy: "fixed", retryOn: ["timeout"] },
      },
    };
    expect(collectEvidence(d).outcomeSummaries?.get("s")?.destinations).toEqual([
      { id: "db", label: "Ledger", processed: 2 },
    ]);
  });

  it("bounds destinations in file order even when later destinations process more", () => {
    const d = flaky({ durationMs: 5000 }, 0);
    for (let i = 0; i < 9; i++) {
      const id = "sink" + i;
      d.nodes.push({ id, stencil: "grafana", label: "Same", x: 600, y: i });
      d.edges.push({ id: "e-" + id, from: "web", to: id });
    }
    d.simulations![0].setup = { status: { db: "down" } };
    const outcome = collectEvidence(d).outcomeSummaries?.get("s");
    expect(outcome?.destinations).toHaveLength(8);
    expect(outcome?.destinations[0]).toMatchObject({ id: "db", processed: 0 });
    expect(outcome?.destinations[7]).toMatchObject({ id: "sink6", processed: 40 });
    expect(outcome?.moreDestinations).toBe(2);
  });

  it("reports final expectations at 60 s but withholds even early verdicts for a capped 61 s run", () => {
    const d = flaky({
      traffic: [],
      durationMs: 60_000,
      scale: 4,
      expectations: [
        { id: "p", label: "Drains", metric: { system: "inSystem" }, op: "==", value: 0, when: "eventually" },
        { id: "f", label: "Toujours ≥ 1", metric: { system: "inSystem" }, op: ">", value: 0, when: "always" },
        { id: "u", label: "Unknown", metric: { node: "missing", field: "failed" }, op: "==", value: 0 },
      ],
    });
    const sim = d.simulations![0];
    d.simulations = [
      sim,
      { ...sim, id: "plain", durationMs: 100, expectations: [] },
      { ...sim, id: "long", durationMs: 61_000 },
      { ...sim, id: "skipped", traffic: burst("web", 40).traffic },
    ];
    const ev = collectEvidence(d, { now: () => 0, startWork: 0 });
    const common = { title: sim.title, playedMs: 60_000, scale: 4, total: 3 };
    expect(ev.expectationSummaries).toEqual([
      { ...common, id: sim.id, complete: true, passed: 1, failed: 1, pending: 1, failedLabels: ["Toujours ≥ 1"] },
      { ...common, id: "long", complete: false },
    ]);
    expect(ev.played.map((p) => p.id)).toEqual([sim.id, "plain", "long"]);
    expect([...ev.outcomeSummaries!.keys()]).toEqual([sim.id, "plain"]);
    expect(ev.outcomeSummaries?.get(sim.id)?.playedMs).toBe(60_000);
    expect(ev.tooBig).toEqual([sim.title]);
  });

  it("bounds authored failure labels without changing loss evidence, observations or findings", () => {
    const d = flaky({ scale: 4, durationMs: 5000 }, 1);
    const before = collectEvidence(d);
    const labels = ["  A < B  ", "Échec", "Retry?", "Fourth"];
    const metric = { node: "api", field: "failed" } as const;
    d.simulations![0].expectations = [
      { id: "p", label: "All 40", metric, op: "==", value: 40 },
      ...labels.map((label, i) => ({ id: String(i), label, metric, op: "==" as const, value: 0 })),
    ];
    const after = collectEvidence(d);
    const { expectationSummaries, ...original } = after;
    expect(expectationSummaries).toMatchObject([
      { passed: 1, failed: 4, pending: 0, failedLabels: labels.slice(0, 3) },
    ]);
    expect(original).toEqual(before);
    expect(shown(d, after)).toEqual(shown(d, before));
  });

  it("reports a p95 latency budget exceeded by a slow node in failedLabels", () => {
    const d = flaky({ durationMs: 5000 }, 0);
    d.edges = d.edges.map((e) => ({ ...e, kind: "async" }));
    d.nodes.find((n) => n.id === "api")!.props = { latencyMs: 400, jitter: 0, concurrency: 4 };
    d.nodes.find((n) => n.id === "db")!.props = { latencyMs: 40, jitter: 0 };
    d.simulations![0].expectations = [
      {
        id: "budget",
        label: "Ledger p95 within 200 ms",
        metric: { node: "db", field: "p95" },
        op: "<=",
        value: 200,
      },
    ];
    const ev = collectEvidence(d);
    expect(ev.expectationSummaries).toEqual([
      expect.objectContaining({
        complete: true,
        passed: 0,
        failed: 1,
        pending: 0,
        failedLabels: ["Ledger p95 within 200 ms"],
      }),
    ]);
  });

  it("keeps each expectation's value and moment when it was decided, only when asked", () => {
    const d = flaky({ durationMs: 10_000 }, 1);
    const metric = { node: "api", field: "failed" } as const;
    d.simulations![0].expectations = [
      { id: "end", label: "All 40", metric, op: "==", value: 40 },
      { id: "always", label: "At most 5", metric, op: "<=", value: 5, when: "always" },
      { id: "eventually", label: "Some", metric, op: ">", value: 9, when: "eventually" },
      { id: "at", label: "None at first", metric, op: "==", value: 0, when: "at", atMs: 0 },
    ];
    const plain = collectEvidence(d);
    expect(plain.expectationResults).toBeUndefined();
    const { expectationResults, ...rest } = collectEvidence(d, { results: true });
    // Nothing the panels show changes because someone asked for more.
    expect(rest).toEqual(plain);
    const [end, always, eventually, at] = expectationResults!.get("s")!;
    expect(end).toMatchObject({ status: "pass", value: 40 });
    // The sixth failure broke it, however many came later.
    expect(always).toMatchObject({ status: "fail", value: 6 });
    expect(eventually).toMatchObject({ status: "pass", value: 10 });
    expect(always.atMs).toBeLessThan(eventually.atMs!);
    expect(eventually.atMs).toBeLessThan(end.atMs!);
    expect(at).toMatchObject({ status: "pass", value: 0 });
    const summary = plain.expectationSummaries![0];
    expect(summary).toMatchObject({ passed: 3, failed: 1 });
  });

  it("decides nothing for a run that stopped before its end, and names a latency budget's slowest step", () => {
    const budget = { id: "b", label: "Fast", metric: { node: "db", field: "p95" }, op: "<=", value: 200 } as const;
    const d = flaky({ durationMs: 5000, expectations: [budget] }, 0);
    d.nodes.find((n) => n.id === "api")!.props = { latencyMs: 400, jitter: 0, concurrency: 4 };
    d.edges = d.edges.map((e) => ({ ...e, kind: "async" }));
    const [missed] = collectEvidence(d, { results: true }).expectationResults!.get("s")!;
    expect(missed).toMatchObject({ status: "fail", hop: { node: "api" } });
    const long = flaky({ durationMs: 61_000, expectations: [{ ...budget, when: "always" }] }, 0);
    expect(collectEvidence(long, { results: true }).expectationResults!.get("s")).toEqual([{ status: "pending" }]);
  });

  it("caps each simulation at 60 s of simulated time, and can stop between any two ticks", () => {
    const d = flaky({
      traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 2, durationMs: 600_000 } }],
    });
    const it = gatherEvidence(d, { sliceTicks: 1 });
    let slices = 0;
    let next = it.next();
    for (; !next.done; next = it.next()) if (next.value.kind === "slice") slices++;
    // A slice after every engine tick: 6,000 in a minute.
    expect(slices).toBe(TICKS_PER_MINUTE);
    expect(next.value.played).toEqual([
      { id: "s", title: "Checkout rush", playedMs: EVIDENCE_LIMITS.simulatedMs, capped: true },
    ]);
    expect(next.value.outcomeSummaries).toBeUndefined();
    const [f] = shown(d, next.value).result.findings;
    expect(f.evidence![0].capped).toBe(true);
    expect(evidenceText(f.evidence![0])).toMatch(/ in the first minute of “Checkout rush”$/);
  });

  describe("the wall-clock budget (an injected clock)", () => {
    it("leaves out what it didn't finish, never half-counted", () => {
      const d = flaky();
      d.simulations = [
        { ...d.simulations![0], id: "short", title: "Short" },
        {
          ...d.simulations![0],
          id: "long",
          title: "Long",
          expectations: [{ id: "e", label: "Drains", metric: { system: "inSystem" }, op: "==", value: 0 }],
          traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 2, durationMs: 600_000 } }],
        },
        { ...d.simulations![0], id: "after", title: "After" },
      ];
      // A clock that moves 1 ms each time it's read: a few hundred reads finish "Short"; "Long" would need 6,000.
      let t = 0;
      const ev = collectEvidence(d, { now: () => t++, wallMs: 1000, sliceTicks: 1 });
      expect(ev.played.map((p) => p.id)).toEqual(["short"]);
      expect(ev.unplayed).toEqual(["Long", "After"]);
      expect([...ev.outcomeSummaries!.keys()]).toEqual(["short"]);
      expect(ev.expectationSummaries).toBeUndefined();
      expect(shown(d, ev).result.findings[0].evidence!.map((e) => e.simulation)).toEqual(["Short"]);
    });

    it("leaves out a short simulation the deadline passes before its first slice, at the production slice size", () => {
      // Half a second: 50 ticks, fewer than a slice's 100, so no slice ever reads the clock.
      const d = flaky({ durationMs: 500 });
      let t = 0;
      const it = gatherEvidence(d, { now: () => t });
      expect(it.next().value).toEqual({ kind: "simulation", index: 1, total: 1, title: "Checkout rush" });
      t = EVIDENCE_LIMITS.wallMs + 1;
      const next = it.next();
      expect(next.done).toBe(true);
      const ev = next.value as Evidence;
      expect(ev.played).toEqual([]);
      expect(ev.unplayed).toEqual(["Checkout rush"]);
      expect(shown(d, ev).result.findings).toEqual([]);
    });

    it("is read between simulations: many short ones can't outrun it", () => {
      const d = flaky({ durationMs: 500 });
      d.simulations = Array.from({ length: 50 }, (_, i) => ({ ...d.simulations![0], id: `s${i}`, title: `S${i}` }));
      let t = 0;
      const ev = collectEvidence(d, { now: () => t++, wallMs: 20 });
      expect(ev.played.length).toBeGreaterThan(0);
      expect(ev.played.length).toBeLessThan(50);
      expect(ev.played.length + ev.unplayed.length).toBe(50);
    });
  });

  it("doesn't play a simulation that would start more work than the bound, before allocating any", () => {
    // A burst of 100,000 into a source with 2,000 routes: two hundred million copies in one tick.
    const d: DiagramFile = {
      format: "diagrams/v1",
      title: "Hostile",
      nodes: [
        { id: "src", stencil: "client.browser", label: "Src", x: 0, y: 0 },
        ...Array.from({ length: 2000 }, (_, i) => ({ id: `n${i}`, stencil: "postgres", label: `N${i}`, x: 300, y: i })),
      ],
      edges: Array.from({ length: 2000 }, (_, i) => ({
        id: `e${i}`,
        from: "src",
        to: `n${i}`,
        kind: "async" as const,
      })),
      simulations: [
        { id: "h", title: "Hostile", traffic: [{ id: "t", node: "src", shape: { kind: "burst", count: 100_000 } }] },
        { ...flaky().simulations![0], id: "ok", title: "Fine", traffic: [] },
      ],
    };
    expect(startWork(d.simulations![0], buildContext(d))).toBe(200_000_000);
    const ev = collectEvidence(d);
    expect(ev.tooBig).toEqual(["Hostile"]);
    expect(ev.played.map((p) => p.id)).toEqual(["ok"]);
  });

  it("is cancelled by not asking for more: nothing runs after the last step taken", () => {
    const it = gatherEvidence(flaky(), { sliceTicks: 1 });
    expect(it.next().value).toEqual({ kind: "simulation", index: 1, total: 1, title: "Checkout rush" });
    expect(it.next().value).toEqual({ kind: "slice" });
    expect(it.return(undefined as never).done).toBe(true);
    expect(it.next().done).toBe(true);
  });

  it("plays nothing for a diagram without saved simulations", () => {
    const d = flaky();
    delete d.simulations;
    expect(collectEvidence(d)).toEqual({ played: [], unplayed: [], tooBig: [], losses: [], dropped: [] });
  });
});

describe("withEvidence: the checks as they are now, not as they were when it played", () => {
  it("adds `dropped` after the checks' own findings, and puts counts on theirs", () => {
    expect(counts(queued())).toEqual({ "dead-letter:q": ["20 dropped in Poison batch"] });
    expect(shown(flaky()).result.findings.map((x) => x.id)).toEqual(["dropped:api"]);
  });

  it("honours Ignore here and Turn off this check", () => {
    const d = flaky();
    const ev = collectEvidence(d);
    const ignored = withEvidence(runChecks(d), ev, { ignore: [{ rule: "dropped", target: "api" }] });
    expect(ignored.result.findings).toEqual([]);
    expect(ignored.result.ignored.map((f) => f.id)).toEqual(["dropped:api"]);
    expect(ignored.counted).toBe(0);
    const off = withEvidence(runChecks(d), ev, { off: ["dropped"] });
    expect(off.result.findings).toEqual([]);
    expect(off.result.ignored).toEqual([]);
  });

  it("counts kept from a run with a check off show once it's turned back on, as a fresh run would", () => {
    const d = flaky();
    const played = collectEvidence({ ...d, checks: { off: ["dropped"] } });
    expect(shown(d, played)).toEqual(shown(d));
    expect(shown(d, played).result.findings.map((f) => f.id)).toEqual(["dropped:api"]);
  });

  it("turning dead-letter off after a run hides a broker's losses, as a fresh run would", () => {
    const d = inPlaceTopic();
    const played = collectEvidence(d);
    expect(shown(d, played).result.findings.map((f) => f.id)).toEqual(["dropped:topic"]);
    const off = { ...d, checks: { off: ["dead-letter"] } };
    expect(shown(off, played)).toEqual(shown(off));
    expect(shown(off, played).result.findings).toEqual([]);
  });

  it("puts counts on an ignored finding too, where Show again finds them", () => {
    const d = queued({ checks: { ignore: [{ rule: "dead-letter", target: "q" }] } });
    const s = shown(d);
    expect(s.result.findings).toEqual([]);
    expect(s.result.ignored[0].evidence?.[0].count).toBe(20);
  });
});

/** A topic whose consumer fails every message in a simulation that doesn't say so statically (no failure rate). */
function inPlaceTopic(): DiagramFile {
  return {
    format: "diagrams/v1",
    title: "Topic",
    nodes: [
      { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
      { id: "topic", stencil: "kafka.topic", label: "orders", x: 300, y: 0 },
      {
        id: "pay",
        stencil: "service.go",
        label: "Payments",
        x: 600,
        y: 0,
        props: { retry: "inplace", retryBackoffMs: 500 },
      },
    ],
    edges: [
      { id: "e1", from: "shop", to: "topic", kind: "async" },
      { id: "e2", from: "topic", to: "pay", kind: "async" },
    ],
    simulations: [
      {
        id: "o",
        title: "Down",
        seed: 3,
        traffic: [{ id: "t", node: "shop", shape: { kind: "constant", ratePerSec: 40, durationMs: 4000 } }],
        timeline: [
          { atMs: 2000, action: { do: "status", node: "pay", status: "down" } },
          { atMs: 8000, action: { do: "status", node: "pay", status: "up" } },
        ],
      },
    ],
  };
}

describe("playSimulations", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("without a worker, gives what collectEvidence gives, saying which simulation it's on", async () => {
    const d = flaky();
    const progress: string[] = [];
    const run = playSimulations(d, (p) => progress.push(`${p.index}/${p.total} ${p.title}`), { worker: false });
    expect(await run.done).toEqual(collectEvidence(d));
    expect(progress).toEqual(["1/1 Checkout rush"]);
  });

  it("without a worker, ends a slice within a tick of its budget: the clock is read between ticks", async () => {
    const d = flaky();
    // A clock that moves 1 ms a read: a 6 ms slice is a handful of ticks, never a hundred.
    let t = 0;
    let slices = 0;
    const run = playSimulations(d, () => {}, {
      worker: false,
      now: () => t++,
      wallMs: 1e9,
      setTimer: (fn) => {
        slices++;
        return setTimeout(fn, 0);
      },
    });
    const ev = await run.done;
    const ticks = ev.played[0].playedMs / 10;
    expect(ticks).toBeGreaterThan(100);
    expect(slices).toBeGreaterThanOrEqual(Math.floor(ticks / 7));
  });

  it("without a worker, declines a diagram too big to prepare between frames", async () => {
    const d = flaky();
    d.nodes = [
      ...d.nodes,
      ...Array.from({ length: MAIN_THREAD_NODES }, (_, i) => ({
        id: `x${i}`,
        stencil: "postgres",
        label: "x",
        x: 0,
        y: i,
      })),
    ];
    const run = playSimulations(d, () => {}, { worker: false });
    await expect(run.done).rejects.toEqual(new EvidenceUnavailable("unsupported"));
  });

  it("stops at once when cancelled", async () => {
    const d = flaky({
      traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 50, durationMs: 600_000 } }],
    });
    d.simulations!.push({ ...d.simulations![0], id: "two", title: "Two" });
    const progress: string[] = [];
    // Stopped as the first one starts.
    const run = playSimulations(
      d,
      (p) => {
        progress.push(p.title);
        run.cancel();
      },
      { worker: false },
    );
    await expect(run.done).rejects.toBeInstanceOf(EvidenceStopped);
    // Turns of the event loop, where a slice would have run: none does.
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(progress).toEqual(["Checkout rush"]);
  });

  it("terminates a worker that outlasts its budget", async () => {
    const terminated = vi.fn();
    class SilentWorker {
      onmessage: unknown = null;
      onerror: unknown = null;
      postMessage() {}
      terminate = terminated;
    }
    vi.stubGlobal("Worker", SilentWorker);
    let watchdog: (() => void) | undefined;
    let after = 0;
    const run = playSimulations(flaky(), () => {}, {
      wallMs: 100,
      setTimer: (fn, ms) => {
        watchdog = fn;
        after = ms;
        return 1;
      },
      clearTimer: () => {},
    });
    expect(after).toBeGreaterThan(100);
    watchdog!();
    await expect(run.done).rejects.toEqual(new EvidenceUnavailable("timeout"));
    expect(terminated).toHaveBeenCalled();
  });
});

it("counts shed pushed messages with no caller as lost in drill evidence", () => {
  const d = queued();
  d.planning = { revision: "p3-w2" };
  d.edges = [{ id: "push", from: "shop", to: "worker", props: { travelMs: 10 } }];
  d.nodes = d.nodes.filter((n) => n.id !== "q");
  d.nodes[1].props = { queue: { limit: 1 }, status: "paused", jitter: 0 };
  d.simulations = [
    burst("shop", 10, {
      durationMs: 1000,
      traffic: [{ id: "t", node: "shop", shape: { kind: "burst", count: 10, spreadMs: 0 } }],
    }),
  ];
  const ev = collectEvidence(d);
  expect(ev.outcomeSummaries?.get("s")?.dropped).toBe(9);
  expect(ev.losses).toContainEqual(expect.objectContaining({ node: "worker", count: 9, what: "dropped" }));
});

it("keeps what each expectation measured when asked: the last value, or the worst when it must always hold", () => {
  const d = flaky(
    {
      durationMs: 5_000,
      expectations: [
        { id: "end", label: "Few on the way", metric: { system: "inSystem" }, op: "<", value: 5 },
        {
          id: "always",
          label: "Never many on the way",
          metric: { system: "inSystem" },
          op: "<",
          value: 5,
          when: "always",
        },
      ],
    },
    0,
  );
  expect(collectEvidence(d).expectationSummaries?.[0]).not.toHaveProperty("values");
  const [end, always] = collectEvidence(d, { values: true }).expectationSummaries![0].values!;
  expect(end).toEqual({ status: "pass", value: 0 });
  expect(always.status).toBe("fail");
  expect(always.value).toBeGreaterThanOrEqual(5);
});

it("counts different messages when asked, however many copies of each arrive", () => {
  const at = { x: 0, y: 0 };
  const d: DiagramFile = {
    format: "diagrams/v1",
    title: "Copies",
    nodes: [
      { id: "web", stencil: "client.browser", label: "Web", ...at },
      { id: "api", stencil: "service.node", label: "API", ...at },
      { id: "reviews", stencil: "service.node", label: "Reviews", ...at, props: { failureRate: 1 } },
      { id: "a", stencil: "generic.queue", label: "A", ...at },
      { id: "b", stencil: "generic.queue", label: "B", ...at },
      { id: "db", stencil: "postgres", label: "Ledger", ...at },
      { id: "audit", stencil: "postgres", label: "Audit", ...at },
    ],
    edges: [
      { id: "e1", from: "web", to: "api", kind: "sync" },
      { id: "e2", from: "api", to: "reviews", kind: "sync", props: { caller: { fallback: {} } } },
      { id: "e3", from: "api", to: "a", kind: "async" },
      { id: "e4", from: "api", to: "b", kind: "async" },
      { id: "e5", from: "a", to: "db", kind: "async" },
      { id: "e6", from: "b", to: "db", kind: "async" },
      { id: "e7", from: "api", to: "audit", kind: "async", props: { share: 0.5 } },
    ],
    planning: { revision: "p4-w2" },
    simulations: [
      {
        ...burst("web", 40),
        expectations: [{ id: "all", label: "All", metric: { node: "db", field: "processed" }, op: "==", value: 80 }],
      },
    ],
  };
  const tallies = [{ at: ["db"] }, { of: "api", at: ["audit"] }, { of: "api", at: ["audit", "db"] }];
  const [summary] = collectEvidence(d, { values: true, tallies }).expectationSummaries!;
  expect(summary.values).toEqual([{ status: "pass", value: 80 }]);
  const [different, unaudited, nowhere] = summary.tallies!;
  expect([different, nowhere]).toEqual([40, 0]);
  expect(unaudited).toBeGreaterThan(5);
  expect(unaudited).toBeLessThan(35);
  expect(summary.standIns).toEqual({ e2: 40 });
  expect(summary.arrived).toMatchObject({ e1: 40, e2: 40, e3: 40, e5: 40 });
  expect(collectEvidence(d).expectationSummaries![0]).not.toHaveProperty("tallies");
  expect(collectEvidence(d).expectationSummaries![0]).not.toHaveProperty("arrived");
});
