import { afterEach, describe, expect, it, vi } from "vitest";
import { snapshotDigest } from "../sim/digest";
import { randomDraws } from "../sim/engine";
import { advanceHeadless, createHeadlessRun } from "../sim/headless";
import { emptyInputs } from "./playbackInputs";
import type { DiagramFile, Simulation } from "../model/types";
import { additionWorld, line, node, whole } from "../test/additionWorlds";
import { LiveController } from "./controller";
import { replayLive } from "./deploy/replay";
import * as ring from "./checkpointRing";

const shop = (rate = 30): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    nodes: [
      node("src", "client.user", { ratePerSec: rate }),
      node("bus", "kafka.topic"),
      node("db", "postgres"),
      node("api", "service.dotnet"),
    ],
    edges: [line("src", "bus"), line("src", "api", "sync")],
  }) as DiagramFile;
const added = {
  nodes: [node("worker", "service.dotnet", { concurrency: 5, latencyMs: 100 })],
  edges: [line("bus", "worker"), line("worker", "db", "sync")],
};
const plus = (d: DiagramFile, more = added) => whole({ diagram: d, added: more });
const digest = (c: LiveController) => {
  const { snapshot, draws } = c.digestInputs();
  return snapshotDigest(snapshot, draws);
};
const play = (c: LiveController, ms: number) => {
  for (let at = 0; at < ms; at += 100) c.advance(100);
};
const live = (d = shop()) => {
  const c = new LiveController(d, { replayDelayMs: 0 });
  c.setTraffic(true);
  c.setPlaying(true);
  return c;
};
const renamed = (d: DiagramFile, id: string, label: string): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, label } : n)),
});
const withProps = (d: DiagramFile, id: string, props: object): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});
afterEach(() => vi.restoreAllMocks());

describe("a consumer added in Free play", () => {
  it("joins the run as it goes on, and works off what the topic kept", () => {
    const c = live();
    play(c, 20_000);
    const { generation, scale } = c.getState();
    const kept = c.realSnapshot().nodes.bus.backlog;
    expect(kept).toBeGreaterThan(500);
    expect(c.updateDiagram(plus(shop()))).toBe("joined");
    expect(c.snapshot().time).toBe(20_000);
    play(c, 20_000);
    expect(c.realSnapshot().nodes.bus.backlog).toBeLessThan(kept / 2);
    expect(c.getState()).toMatchObject({ generation, scale, traffic: true, playing: true });
    expect(c.controlLog().at(-1)?.op.kind).toBe("extend");
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])("is the same run again from its controls (design %i)", (seed) => {
    const world = additionWorld(seed);
    const c = live(world.diagram);
    play(c, 4000);
    expect(c.updateDiagram(whole(world))).toBe(world.joins ? "joined" : "reloaded");
    if (!world.joins) return;
    play(c, 2000);
    c.setNodeProps("added", { replicas: 2 });
    c.inject("bus", 30);
    play(c, 3000);
    const context = c.verificationContext();
    const again = replayLive(context, { remaining: 1e7 });
    again.play(9000, () => true);
    expect(snapshotDigest(again.engine.snapshot(), randomDraws(again.engine))).toBe(digest(c));
    const headless = createHeadlessRun(context.origin.diagram, context.origin.simulation, { remaining: 1e7 }, context);
    advanceHeadless(headless, 9000);
    expect(snapshotDigest(headless.engine.snapshot(), randomDraws(headless.engine))).toBe(digest(c));
  });

  it.each(["kafka.topic", "aws.sqs", "aws.kinesis"])(
    "restarts the run where a deny rule leads out of the broker already (%s)",
    (stencil) => {
      const d = {
        ...shop(20),
        nodes: [
          ...shop(20).nodes.map((n) => (n.id === "bus" ? { ...n, stencil } : n)),
          node("blocked", "service.dotnet"),
        ],
        edges: [...shop(20).edges, line("bus", "blocked", "async", { deny: true })],
      };
      const c = live(d),
        fresh = live(plus(d));
      play(c, 2000);
      expect(c.updateDiagram(plus(d))).toBe("reloaded");
      expect(c.joinRefusal).toBe("reader");
      play(c, 4000);
      play(fresh, 4000);
      expect(c.realSnapshot().nodes.worker.processed).toBeGreaterThan(0);
      expect(c.realSnapshot().nodes.worker.processed).toBe(fresh.realSnapshot().nodes.worker.processed);
    },
  );

  it("can be undone: the run goes back, and then it never had one", () => {
    const c = live(),
      without = live();
    c.inject("src", 7);
    without.inject("src", 7);
    play(c, 12_300);
    play(without, 12_300);
    const before = digest(c);
    c.updateDiagram(plus(shop()));
    play(c, 5000);
    const first = digest(c);
    // What was done since goes with it.
    c.setNodeStatus("api", "down");
    c.setTraffic(false);
    play(c, 4000);
    expect(c.updateDiagram(shop())).toBe("back");
    expect(digest(c)).toBe(before);
    expect(c.getState()).toMatchObject({ traffic: true, playing: true, snapshot: { time: 12_300 } });
    expect(c.getState().tweaks.size).toBe(0);
    expect(c.controlLog().map((e) => e.op.kind)).not.toContain("extend");
    // Redo, there and then: the same run as the first time.
    expect(c.updateDiagram(plus(shop()))).toBe("joined");
    play(c, 5000);
    expect(digest(c)).toBe(first);
    expect(c.updateDiagram(shop())).toBe("back");
    play(c, 8000);
    play(without, 8000);
    expect(digest(c)).toBe(digest(without));
    expect(c.verificationContext().controls).toEqual(without.verificationContext().controls);
  });

  it("is undone one by one, or two at once", () => {
    // A queue reads the topic, and then somebody reads the queue.
    const added = { nodes: [node("mails", "aws.sqs")], edges: [line("bus", "mails")] };
    const more = { nodes: [node("second", "service.java")], edges: [line("mails", "second")] };
    const plus = (d: DiagramFile, what = added) => whole({ diagram: d, added: what });
    const c = live();
    play(c, 3000);
    c.updateDiagram(plus(shop()));
    play(c, 1000);
    expect(c.updateDiagram(plus(plus(shop()), more))).toBe("joined");
    play(c, 1000);
    expect(c.updateDiagram(plus(shop()))).toBe("back");
    expect(c.snapshot().time).toBe(4000);
    c.updateDiagram(plus(plus(shop()), more));
    play(c, 1000);
    expect(c.updateDiagram(shop())).toBe("back");
    expect(c.snapshot().time).toBe(3000);
  });

  it("restarts when it's undone after a setting or an input changed, or when its checkpoint is gone", () => {
    const edited = live();
    play(edited, 3000);
    edited.updateDiagram(plus(shop()));
    expect(edited.updateDiagram(withProps(plus(shop()), "db", { latencyMs: 9 }))).toBe("patched");
    expect(edited.updateDiagram(withProps(shop(), "db", { latencyMs: 9 }))).toBe("reloaded");
    const input = live();
    play(input, 3000);
    input.updateDiagram(plus(shop()));
    input.setInputs({ ...emptyInputs(), capacity: 2 });
    expect(input.snapshot().time).toBe(3000);
    expect(input.updateDiagram(shop())).toBe("reloaded");
    const full = live();
    play(full, 3000);
    Object.defineProperty(full["engine"], "checkpoint", {
      value: () => ({ time: 3000, bytes: ring.CHECKPOINT_BYTES + 1 }),
    });
    expect(full.updateDiagram(plus(shop()))).toBe("joined");
    expect(full.updateDiagram(shop())).toBe("reloaded");
    expect(full.joinRefusal).toBeUndefined();
  });

  it("takes its Inputs with it when it's added again", () => {
    const c = live();
    play(c, 3000);
    c.updateDiagram(plus(shop()));
    c.setInputs({ ...emptyInputs(), props: { worker: { replicas: 6 } } });
    expect(c.updateDiagram(shop())).toBe("reloaded");
    play(c, 3000);
    expect(c.updateDiagram(plus(shop()))).toBe("reloaded");
    expect(c.effectiveProps("worker").replicas).toBe(6);
  });

  it("doesn't copy a run that is too big to keep: undoing it starts a new one", () => {
    const c = live();
    play(c, 1000);
    c["engine"].inject("bus", 180_000);
    play(c, 200);
    const copied = vi.spyOn(c["engine"], "checkpoint");
    expect(c.updateDiagram(plus(shop()))).toBe("joined");
    expect(copied).not.toHaveBeenCalled();
    expect(c.updateDiagram(shop())).toBe("reloaded");
  });

  it("is named without a restart, unless the name makes a queue a dead-letter queue", () => {
    const c = live();
    play(c, 3000);
    c.updateDiagram(plus(shop()));
    play(c, 1000);
    const named = renamed(plus(shop()), "worker", "Order mailer");
    expect(c.updateDiagram(named)).toBe("none");
    expect(c.snapshot().time).toBe(4000);
    expect(c.getState().diagramBasis).toContain("Order mailer");
    // Another component's name still starts the run again, as its messages are called after it.
    expect(c.updateDiagram(renamed(named, "api", "Checkout"))).toBe("reloaded");
    expect(c.joinRefusal).toBeUndefined();

    const audit = { nodes: [node("audit", "aws.sqs")], edges: [line("bus", "audit")] };
    const q = live();
    play(q, 3000);
    expect(q.updateDiagram(plus(shop(), audit))).toBe("joined");
    expect(q.updateDiagram(renamed(plus(shop(), audit), "audit", "Orders DLQ"))).toBe("reloaded");
    // Nothing can make such a name mean more later, either: a queue's name always starts the run again.
    const bare = { nodes: [node("jobs", "aws.sqs")], edges: [line("bus", "jobs", "async", { dlq: false })] };
    const named2 = live();
    play(named2, 3000);
    expect(named2.updateDiagram(plus(shop(), bare))).toBe("joined");
    expect(named2.updateDiagram(renamed(plus(shop(), bare), "jobs", "Orders DLQ"))).toBe("reloaded");
  });

  it("keeps the dots' size when an input changes, and takes edits of any component", () => {
    const c = live(shop(400));
    play(c, 2000);
    const { scale } = c.getState();
    c.updateDiagram(plus(shop(400)));
    c.setInputs({ ...emptyInputs(), capacity: 2 });
    expect(c.snapshot().time).toBe(2000);
    expect(c.scale).toBe(scale);
    expect(c.updateDiagram(withProps(plus(shop(400)), "worker", { latencyMs: 20 }))).toBe("patched");
    expect(c.effectiveProps("worker").latencyMs).toBe(20);
    // At once with an edit of something else.
    const both = live();
    play(both, 2000);
    expect(both.updateDiagram(withProps(plus(shop()), "db", { latencyMs: 77 }))).toBe("joined");
    expect(both.effectiveProps("db").latencyMs).toBe(77);
    expect(both.snapshot().time).toBe(2000);
    expect(both.updateDiagram(shop())).toBe("back");
    expect(both.effectiveProps("db").latencyMs).toBeUndefined();
  });

  it("lets go of what holds Live first, as slow motion does", () => {
    const c = live();
    play(c, 3000);
    c.hold(true, () => c.hold(false));
    expect(c.updateDiagram(plus(shop()))).toBe("joined");
    expect(c.isHeld).toBe(false);
    c.hold(true);
    expect(c.updateDiagram(shop())).toBe("reloaded");
  });
});

describe("what starts the run again, and why", () => {
  const sim = {
    id: "s",
    title: "Rush",
    durationMs: 60_000,
    traffic: [{ id: "a", node: "src", shape: { kind: "constant", ratePerSec: 30, durationMs: 60_000 } }],
  } as unknown as Simulation;
  const cases: [string, DiagramFile, string | undefined][] = [
    ["a component with no connection", plus(shop(), { nodes: [node("x", "service.java")], edges: [] }), "reader"],
    [
      "one that a service calls",
      plus(shop(), { nodes: [node("x", "service.java")], edges: [line("api", "x", "sync")] }),
      "reader",
    ],
    ["a source", plus(shop(), { nodes: [node("x", "client.user")], edges: [line("x", "bus")] }), "reader"],
    [
      "a dead-letter queue",
      plus(shop(), { nodes: [node("x", "aws.sqs")], edges: [line("bus", "x", "async", { dlq: true })] }),
      "reader",
    ],
    [
      "a reader that a service calls too",
      plus(shop(), { nodes: added.nodes, edges: [line("bus", "worker"), line("api", "worker", "sync")] }),
      undefined,
    ],
    ["a connection between two that are there", { ...shop(), edges: [...shop().edges, line("bus", "api")] }, undefined],
    ["a second reader of a topic", plus({ ...shop(), edges: [...shop().edges, line("bus", "api")] }), "reader"],
    [
      "two readers at once",
      plus(plus(shop()), { nodes: [node("x", "service.java")], edges: [line("bus", "x")] }),
      "reader",
    ],
    ["something removed", { ...shop(), nodes: shop().nodes.filter((n) => n.id !== "db") }, undefined],
    [
      "a reader, with a connection less",
      { ...plus(shop()), edges: plus(shop()).edges.filter((e) => e.id !== "src-api") },
      undefined,
    ],
  ];
  it.each(cases)("%s", (_, next, why) => {
    // The one with a second reader has its first from the start.
    const c = live(
      next.edges.some((e) => e.id === "bus-api") && why
        ? { ...next, nodes: shop().nodes, edges: next.edges.filter((e) => !e.id.includes("worker")) }
        : shop(),
    );
    play(c, 3000);
    expect(c.updateDiagram(next)).toBe("reloaded");
    expect(c.joinRefusal).toBe(why);
    expect(c.snapshot().time).toBe(0);
  });

  it("a saved simulation, and a run that is shared", () => {
    const saved = live();
    saved.selectSimulation(sim);
    play(saved, 3000);
    expect(saved.updateDiagram(plus(shop()))).toBe("reloaded");
    expect(saved.joinRefusal).toBe("saved");
    const shared = live();
    play(shared, 3000);
    shared.onOp(() => {});
    expect(shared.updateDiagram(plus(shop()))).toBe("reloaded");
    expect(shared.joinRefusal).toBe("shared");
  });
});
