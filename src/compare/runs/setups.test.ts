import { describe, expect, it } from "vitest";
import longPolling from "../../examples/long-polling-cost.json";
import parcels from "../../examples/api-route-table.json";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation, TrafficShape } from "../../model/types";
import { isRefused, RUNS, trafficsOf, type Traffic, type Versions } from "./plan";
import { playVersions } from "./play";
import { tableOf, type Row, type Table } from "./table";

// Setups of the reviews of #611 in which a number would mislead by itself: what has to stand beside it, or not be there.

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
    return { ...next.value, table: tableOf(next.value.pairs, (traffic as Traffic).simulation.expectations) };
  }
}
function table(older: DiagramFile, newer: DiagramFile, simulation: Simulation): Table {
  const end = played(older, newer, simulation);
  if (!("table" in end) || !end.table) throw new Error("not compared");
  return end.table;
}
const requests = ({ rows }: Table) => rows.find((r): r is Row & { kind: "requests" } => r.kind === "requests");
const component = ({ rows }: Table, id: string) =>
  rows.find((r): r is Row & { kind: "component" } => r.kind === "component" && r.node === id);
const each = (value: number) => Array(RUNS).fill(value);

describe("requests", () => {
  const web = node("web", "client.browser");
  const two = [
    { id: "read", label: "Read", address: { method: "GET", path: "/read" }, appearance: { paletteSlot: 0 } },
    { id: "write", label: "Write", address: { method: "POST", path: "/write" }, appearance: { paletteSlot: 1 } },
  ];

  it("says nothing of requests when a queue can let in a part of a dot", () => {
    const targets = Array.from({ length: 8 }, (_, i) => service(`t${i}`, { latencyMs: 5, concurrency: 500 }));
    const on = (limit: number) =>
      diagram(
        [
          web,
          service("worker", { latencyMs: 100, concurrency: 1, replicas: 1, queue: { limit } }),
          node("app", "client.browser"),
          node("gate", "haproxy", { latencyMs: 5, jitter: 0 }),
          ...targets,
        ],
        [calls("web", "worker"), calls("app", "gate"), ...targets.map(({ id }) => calls("gate", id))],
      );
    const all = table(on(8), on(1), sim([steady("web", 20, 20_000), steady("app", 400, 20_000)]));
    expect(all.scale).toBeGreaterThan(1);
    expect(all.rows.some((r) => r.kind === "requests" || r.kind === "time")).toBe(false);
    // What the worker did is told as it is.
    expect(Math.max(...component(all, "worker")!.newer!.processed)).toBeLessThan(
      Math.max(...component(all, "worker")!.older!.processed),
    );
  });

  it.each([
    ["a request filter", { requestFilter: { methods: ["GET"] } }],
    ["a type filter", { filter: ["Other"] }],
    ["a share", { share: 0.5 }],
    ["a deny rule", { deny: true }],
  ])("doesn't count what %s keeps from being asked as succeeded", (_, props) => {
    const on = (more: object) =>
      diagram(
        [
          node("web", "client.browser", {
            trafficMix: { mode: "shares", entries: two.map(({ id }) => ({ routeId: id, share: 0.5 })) },
          }),
          service("api", { failureRate: 1, latencyMs: 10, concurrency: 40 }),
        ],
        [{ ...calls("web", "api"), props: more } as DiagramEdge],
        { planning: { revision: "p4-w3", requestRoutes: two } } as unknown as Partial<DiagramFile>,
      );
    const all = table(on({}), on(props), sim([steady("web", 30, 3000)]));
    expect(requests(all)).toBeUndefined();
    expect(all.missing).toContainEqual({ kind: "waits", nodes: ["web"] });
  });

  const api = (props: Record<string, unknown>) => service("api", { concurrency: 50, ...props });

  it("shows those that a source lost while it was down", () => {
    const d = (latencyMs: number) => diagram([web, api({ latencyMs })], [calls("web", "api")]);
    const up = { atMs: 2000, action: { do: "status" as const, node: "web", status: "up" as const } };
    const down = { setup: { status: { web: "down" as const } }, timeline: [up] };
    const all = table(d(200), d(50), sim([steady("web", 30, 6000)], down));
    const { sent, answered, lost } = requests(all)!.newer;
    expect(Math.min(...lost)).toBeGreaterThan(50);
    expect(answered.map((n, i) => n + lost[i])).toEqual(sent);
  });

  it("shows what a router's deny rule blocked beside the answers that it gave", () => {
    const on = (deny: boolean) =>
      diagram(
        [
          node("web", "client.browser", { trafficMix: { mode: "shares", entries: [{ routeId: "read", share: 1 }] } }),
          node("gw", "kong", {
            jitter: 0,
            routeTable: { rules: [], default: { targets: [{ edgeId: "gw-api", weight: 1 }] } },
          }),
          api({ latencyMs: 100 }),
        ],
        [calls("web", "gw"), { ...calls("gw", "api"), ...(deny && { props: { deny } }) }],
        { planning: { revision: "p4-w3", requestRoutes: two } } as unknown as Partial<DiagramFile>,
      );
    const all = table(on(false), on(true), sim([steady("web", 30, 4000)]));
    expect(requests(all)!.newer.answered).toEqual(each(120));
    expect(component(all, "gw")!.newer!.blocked).toEqual(each(120));
    expect(component(all, "api")!.newer!.processed).toEqual(each(0));
    expect(all.trouble).toBe(true);
  });

  it("shows that none is answered while all still wait", () => {
    const on = (failureRate: number) =>
      diagram([web, api({ latencyMs: 10_000, failureRate })], [calls("web", "api", { deadlineMs: 20_000 })]);
    const all = table(on(0), on(1), sim([steady("web", 20, 2000)], { durationMs: 3000 }));
    for (const side of ["older", "newer"] as const)
      expect(requests(all)![side]).toMatchObject({ answered: each(0), waiting: each(40) });
  });
});

describe("expectations", () => {
  const web = node("web", "client.browser");
  const expectation = (metric: Expectation["metric"], op: Expectation["op"], value: number, more = {}) => ({
    expectations: [{ id: "e", label: "E", metric, op, value, ...more }],
  });
  const slow = service("api", { latencyMs: 500, concurrency: 100 });

  it("aren't met by a call that nobody waits for any more", () => {
    const all = table(
      diagram([web, slow], [calls("web", "api")]),
      diagram([web, slow], [{ ...sends("web", "api"), id: "web-api" }]),
      sim([steady("web", 20, 6000)], expectation({ node: "web", field: "p95" }, "<", 30)),
    );
    expect(all.missing).toContainEqual({ kind: "expectation", label: "E", in: "newer" });
  });

  it("aren't met by a group of readers that is gone", () => {
    const topic = node("topic", "kafka.topic");
    const readers = [service("fast", {}), service("slow", { latencyMs: 1000, concurrency: 1 })];
    const reads = [sends("topic", "fast", { group: "fast" }), sends("topic", "slow", { group: "slow" })];
    const all = table(
      diagram([web, topic, ...readers], [sends("web", "topic"), ...reads]),
      diagram([web, topic, readers[0]], [sends("web", "topic"), reads[0]]),
      sim([steady("web", 20, 6000)], {
        durationMs: 7000,
        ...expectation({ node: "topic", field: "lag", group: "slow" }, "<", 10),
      }),
    );
    expect(all.missing).toContainEqual({ kind: "expectation", label: "E", in: "newer" });
  });

  it.each([
    ["before the first answer", 150],
    ["after the end", 8000],
  ])("aren't compared when checked %s", (_, atMs) => {
    const d = diagram([web, slow], [calls("web", "api")]);
    const all = table(
      d,
      d,
      sim([steady("web", 20, 6000)], {
        durationMs: 7000,
        ...expectation({ node: "web", field: "p95" }, "<", 30, { when: "at", atMs }),
      }),
    );
    expect(all.missing).toContainEqual({ kind: "expectation", label: "E", in: "older" });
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
