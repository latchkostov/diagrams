import { describe, expect, it } from "vitest";
import longPolling from "../../examples/long-polling-cost.json";
import parcels from "../../examples/api-route-table.json";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation, TrafficShape } from "../../model/types";
import { judge, type Judged, type RunRow } from "./judge";
import { isRefused, trafficsOf, type Traffic, type Versions } from "./plan";
import { playVersions } from "./play";

// Setups in which a comparison once said something false (the review of #611), each with what may be said about it.

const node = (id: string, stencil: string, props: Record<string, unknown> = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  props,
});
const calls = (from: string, to: string, caller?: object): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind: "sync",
  ...(caller && { props: { caller } }),
});
const sends = (from: string, to: string, props?: object): DiagramEdge =>
  ({ id: `${from}-${to}`, from, to, kind: "async", ...(props && { props }) }) as DiagramEdge;
const diagram = (nodes: DiagramNode[], edges: DiagramEdge[], more: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p4-w3" },
  title: "D",
  direction: "LR",
  nodes,
  edges,
  ...more,
});
const service = (id: string, props: Record<string, unknown>) => node(id, "generic.service", { jitter: 0, ...props });
const steady = (id: string, ratePerSec: number, durationMs: number, fromMs?: number) => ({
  id: `t-${id}`,
  node: id,
  shape: { kind: "constant", ratePerSec, durationMs, ...(fromMs && { fromMs }) } as TrafficShape,
});
const sim = (traffic: Simulation["traffic"], more: Partial<Simulation> = {}): Simulation => ({
  id: "s",
  title: "S",
  seed: 1,
  traffic,
  ...more,
});
/** As the panel does it: what can't be played isn't. */
function played(older: DiagramFile, newer: DiagramFile, simulation: Simulation) {
  const versions: Versions = { older: { ...older, simulations: [simulation] }, newer };
  const traffic = trafficsOf(versions).find((one) => one.saved);
  if (!traffic || isRefused(traffic)) return { refused: traffic };
  const all = playVersions(versions, (traffic as Traffic).simulation);
  for (;;) {
    const next = all.next();
    if (!next.done) continue;
    if (next.value.end !== "complete") throw new Error(next.value.end);
    return { ...next.value, judged: judge(next.value.pairs, (traffic as Traffic).simulation.expectations) };
  }
}
function judged(older: DiagramFile, newer: DiagramFile, simulation: Simulation): Judged {
  const end = played(older, newer, simulation);
  if (!("judged" in end) || !end.judged) throw new Error("not compared");
  return end.judged;
}
const row = (of: Judged, kind: RunRow["kind"]) => of.rows.find((r) => r.kind === kind);
const verdict = (of: Judged, kind: RunRow["kind"]) => row(of, kind)?.verdict;

describe("what isn't done", () => {
  const web = node("web", "client.browser");
  const queue = node("queue", "generic.queue");
  const worker = service("worker", { concurrency: 1, latencyMs: 200 });

  it("is no better without the only consumer", () => {
    const older = diagram([web, queue, worker], [sends("web", "queue"), sends("queue", "worker")]);
    const newer = diagram([web, queue], [sends("web", "queue")]);
    const all = judged(older, newer, sim([steady("web", 20, 6000)]));
    for (const kind of ["finished", "backlog", "open"] as const) expect(verdict(all, kind), kind).toBe("worse");
    expect(row(all, "arrived")!.newer).toEqual(Array(8).fill(0));
    expect(verdict(all, "short")).not.toBe("better");
  });

  it("is counted once, with everything that was sent", () => {
    const fails = service("fails", { failureRate: 1 });
    const slow = service("slow", { concurrency: 1, latencyMs: 2000 });
    const both = diagram([web, fails, slow], [sends("web", "fails"), sends("web", "slow")]);
    const end = played(both, both, sim([steady("web", 20, 6000)], { durationMs: 6600 }));
    for (const { older } of "pairs" in end ? end.pairs! : []) {
      expect(older.short + older.open + older.arrived).toBe(older.sent);
      expect(older.arrived).toBe(0);
      expect(older.short).toBeGreaterThan(90);
    }
  });

  it("a part set aside or turned away isn't arrived", () => {
    const bad = service("bad", { failureRate: 1 });
    const good = service("good", {});
    const limited = service("limited", { admission: { concurrency: { limit: 1 } }, latencyMs: 5000 });
    const dead = node("dlq", "generic.queue", {});
    const d = diagram(
      [web, good, bad, limited, node("q", "generic.queue", { maxDeliveryCount: 2 }), dead],
      [sends("web", "good"), sends("web", "q"), sends("q", "bad"), sends("q", "dlq", { dlq: true })],
    );
    const end = played(d, d, sim([steady("web", 10, 3000)]));
    for (const { older } of "pairs" in end ? end.pairs! : []) expect(older).toMatchObject({ arrived: 0, open: 0 });
  });
});

describe("chance", () => {
  const breaker = { breaker: { minimumCalls: 10, failurePercent: 50, windowMs: 3000, openMs: 5000 } };
  const services = [service("a", {}), service("b", {})].map((n) => ({
    ...n,
    props: { ...n.props, latencyMs: 10, concurrency: 50, failureRate: 0.3 },
  }));
  const nodes = [node("s", "client.browser"), node("g", "haproxy", { latencyMs: 10, jitter: 0 }), ...services];
  const edges = [calls("s", "g", breaker), calls("g", "a"), calls("g", "b")];

  it.each([41, 91])("the order of two identical services decides nothing (seed %i)", (seed) => {
    const all = judged(
      diagram(nodes, edges),
      diagram(nodes, [...edges].reverse()),
      sim([steady("s", 40, 7000)], { seed }),
    );
    for (const { kind, verdict } of all.rows) expect(["same", "unclear", undefined], kind).toContain(verdict);
  });
});

describe("response times", () => {
  it("say nothing when the source's calls run out of time", () => {
    const nodes = ["a", "b"].flatMap((id) => [
      node(`web-${id}`, "client.browser"),
      service(id, { latencyMs: 500, concurrency: 100 }),
    ]);
    const on = (short: string) =>
      diagram(
        nodes,
        ["a", "b"].map((id) => calls(`web-${id}`, id, id === short ? { deadlineMs: 100 } : { deadlineMs: 5000 })),
      );
    const all = judged(on("a"), on("b"), sim([steady("web-a", 20, 6000), steady("web-b", 20, 6000)]));
    const times = all.rows.filter((r) => r.kind === "time");
    expect(times.length).toBeGreaterThan(0);
    for (const time of times) expect(time.verdict).toBeUndefined();
  });
});

describe("expectations", () => {
  const web = node("web", "client.browser");
  const expectation = (metric: Expectation["metric"], op: Expectation["op"], value: number, more = {}) => ({
    expectations: [{ id: "e", label: "E", metric, op, value, ...more }],
  });
  const slow = service("api", { latencyMs: 500, concurrency: 100 });

  it("aren't met by a call that nobody waits for any more", () => {
    const all = judged(
      diagram([web, slow], [calls("web", "api")]),
      diagram([web, slow], [{ ...sends("web", "api"), id: "web-api" }]),
      sim([steady("web", 20, 6000)], expectation({ node: "web", field: "p95" }, "<", 30)),
    );
    expect(row(all, "expectation")).toBeUndefined();
    expect(all.missing).toContainEqual({ kind: "expectation", label: "E", why: "unmeasured", in: "newer" });
  });

  it("aren't met by a group of readers that is gone", () => {
    const topic = node("topic", "kafka.topic");
    const readers = [service("fast", {}), service("slow", { latencyMs: 1000, concurrency: 1 })];
    const reads = [sends("topic", "fast", { group: "fast" }), sends("topic", "slow", { group: "slow" })];
    const all = judged(
      diagram([web, topic, ...readers], [sends("web", "topic"), ...reads]),
      diagram([web, topic, readers[0]], [sends("web", "topic"), reads[0]]),
      sim([steady("web", 20, 6000)], {
        durationMs: 7000,
        ...expectation({ node: "topic", field: "lag", group: "slow" }, "<", 10),
      }),
    );
    expect(all.missing).toContainEqual({ kind: "expectation", label: "E", why: "unmeasured", in: "newer" });
    expect(row(all, "expectation")).toBeUndefined();
  });

  it.each([
    ["before the first answer", 150, "unmeasured"],
    ["after the end", 8000, "pending"],
  ])("aren't compared when checked %s", (_, atMs, why) => {
    const d = diagram([web, slow], [calls("web", "api")]);
    const all = judged(
      d,
      d,
      sim([steady("web", 20, 6000)], {
        durationMs: 7000,
        ...expectation({ node: "web", field: "p95" }, "<", 30, { when: "at", atMs }),
      }),
    );
    expect(all.missing).toContainEqual({ kind: "expectation", label: "E", why, in: "older" });
  });
});

describe("the same traffic", () => {
  it("isn't when a request asked for later has another address", () => {
    const older = structuredClone(parcels) as unknown as DiagramFile;
    const app = older.nodes.find((n) => n.props?.trafficMix)!;
    delete app.props!.trafficMix;
    const newer = structuredClone(older);
    const route = newer.planning!.requestRoutes!.find(({ id }) => id === "track-parcel")!;
    (route.address as { path: string }).path = "/v2/parcels/8421";
    const change = {
      atMs: 1000,
      action: {
        do: "props" as const,
        node: app.id,
        props: { trafficMix: { mode: "shares", entries: [{ routeId: "track-parcel", share: 1 }] } },
      },
    };
    const end = played(older, newer, sim([steady(app.id, 30, 5000)], { timeline: [change] }));
    expect(end.refused).toMatchObject({ refusal: { why: "mix", id: app.id } });
  });

  it("isn't when a renamed source changes what it sends on the timeline", () => {
    const d = (label: string) =>
      diagram(
        [{ ...node("web", "client.browser"), label }, service("api", {})],
        [sends("web", "api", { filter: ["Shop", "Web"] })],
      );
    const change = { atMs: 1000, action: { do: "props" as const, node: "web", props: { messageType: "Sale" } } };
    const end = played(d("Shop"), d("Web"), sim([steady("web", 30, 5000)], { timeline: [change] }));
    expect(end.refused).toMatchObject({ refusal: { why: "mix", id: "web" } });
  });
});

describe("messages finished per second", () => {
  const api = (latencyMs: number) =>
    diagram(
      [node("web", "client.browser"), service("api", { latencyMs, concurrency: 100 })],
      [calls("web", "api", { deadlineMs: 30_000 })],
    );
  const plain = judged(api(1000), api(50), sim([steady("web", 20, 6000)]));
  it("doesn't change with a note, or with a wait before the traffic", () => {
    const note = { atMs: 30_000, action: { do: "note" as const, text: "Hi" } };
    const noted = judged(api(1000), api(50), sim([steady("web", 20, 6000)], { timeline: [note] }));
    const late = judged(api(1000), api(50), sim([steady("web", 20, 6000, 24_000)]));
    expect(verdict(plain, "finished")).toBe("better");
    for (const other of [noted, late]) {
      expect(verdict(other, "finished")).toBe("better");
      const [a, b] = [plain, other].map((of) => row(of, "finished")!.older as readonly number[]);
      b.forEach((value, i) => expect(Math.abs(value - a[i])).toBeLessThan(0.4));
    }
  });
});

describe("monthly use", () => {
  it("isn't compared for a batch, which has no rate", () => {
    const older = { ...(structuredClone(longPolling) as unknown as DiagramFile), simulations: [] };
    const phones = older.nodes.find((n) => typeof n.props?.ratePerSec === "number")!;
    const newer = structuredClone(older);
    newer.nodes.find((n) => n.id === phones.id)!.props!.ratePerSec = (phones.props!.ratePerSec as number) / 10;
    const batch = { atMs: 0, action: { do: "inject" as const, node: phones.id, count: 100 } };
    const end = played(older, newer, sim([], { timeline: [batch] }));
    expect("use" in end && end.use).toBe("unsteady");
  });
});

describe("the largest backlog", () => {
  it("names a component only when it's the same one in every run", () => {
    const d = diagram(
      [
        node("web", "client.browser"),
        ...["a", "b"].map((id) => node(id, "generic.service", { concurrency: 1, latencyMs: 100, jitter: 0.6 })),
      ],
      [sends("web", "a"), sends("web", "b")],
    );
    const all = judged(d, d, sim([steady("web", 15, 5000)], { seed: 3 }));
    expect(row(all, "backlog")).toMatchObject({ at: { older: undefined, newer: undefined } });
  });
});
