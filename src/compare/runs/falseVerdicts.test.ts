import { describe, expect, it } from "vitest";
import longPolling from "../../examples/long-polling-cost.json";
import parcels from "../../examples/api-route-table.json";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation, TrafficShape } from "../../model/types";
import { judge, type Judged, type RunRow } from "./judge";
import { isRefused, trafficsOf, type Traffic, type Versions } from "./plan";
import { playVersions } from "./play";
import { linesOf } from "./words";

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
const works = (of: Judged, node: string) =>
  of.rows.find((r): r is RunRow & { kind: "work" } => r.kind === "work" && r.node === node);
/** What is called better or worse. */
const claims = (of: Judged) =>
  of.rows.flatMap((r) => (r.verdict === "better" || r.verdict === "worse" ? [r.kind] : []));
const eight = (value: number) => Array(8).fill(value);

describe("what isn't done", () => {
  const web = node("web", "client.browser");
  const queue = node("queue", "generic.queue");
  const worker = service("worker", { concurrency: 1, latencyMs: 200 });

  it("is no better without the only consumer", () => {
    const older = diagram([web, queue, worker], [sends("web", "queue"), sends("queue", "worker")]);
    const newer = diagram([web, queue], [sends("web", "queue")]);
    const all = judged(older, newer, sim([steady("web", 20, 6000)]));
    expect(claims(all)).toEqual([]);
    expect(all.endsOnly).toEqual({ older: ["worker"], newer: [] });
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

describe("requests", () => {
  const api = (latencyMs: number) =>
    diagram(
      [node("web", "client.browser"), service("api", { latencyMs, concurrency: 100 })],
      [calls("web", "api", { deadlineMs: 30_000 })],
    );
  it("don't change with a note, or with a wait before the traffic", () => {
    const note = { atMs: 30_000, action: { do: "note" as const, text: "Hi" } };
    for (const simulation of [
      sim([steady("web", 20, 6000)]),
      sim([steady("web", 20, 6000)], { timeline: [note] }),
      sim([steady("web", 20, 6000, 24_000)]),
    ])
      expect(row(judged(api(1000), api(50), simulation), "requests")).toMatchObject({
        older: eight(120),
        newer: eight(120),
        verdict: "same",
      });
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

describe("the second review", () => {
  const web = node("web", "client.browser");

  it("counts what got through when a limit let in a part of a dot", () => {
    const limited = (limit: number) =>
      diagram(
        [
          web,
          node("fn", "aws.lambda", {
            jitter: 0,
            latencyMs: 10,
            replicas: 1,
            concurrency: limit,
            scaling: { mode: "fixed" },
            admission: { concurrency: { limit } },
          }),
          node("db", "postgres", { jitter: 0, latencyMs: 5, concurrency: 100 }),
        ],
        [sends("web", "fn"), calls("fn", "db")],
      );
    const db = works(judged(limited(1), limited(3), sim([steady("web", 400, 60_000)])), "db")!;
    db.older.forEach((older, i) => {
      expect(older).toBeGreaterThan(1000);
      expect(db.newer[i]).toBeGreaterThan(2 * older);
    });
  });

  it("counts what monitoring got like anything else", () => {
    const api = node("api", "client.browser");
    const on = (stencil: string) =>
      diagram(
        [web, api, service("a", { latencyMs: 20 }), node("b", stencil, { jitter: 0, latencyMs: 20, concurrency: 10 })],
        [sends("web", "a"), sends("api", "b")],
      );
    const all = judged(on("generic.service"), on("datadog"), sim([steady("web", 25, 4000), steady("api", 25, 4000)]));
    expect(claims(all)).toEqual([]);
    for (const id of ["a", "b"]) expect(works(all, id)).toMatchObject({ older: eight(100), newer: eight(100) });
  });

  it("says that messages end somewhere else when a dead-letter queue gets a reader", () => {
    const nodes = [
      web,
      node("q", "generic.queue", { maxDeliveryCount: 1 }),
      service("bad", { failureRate: 1 }),
      node("dead", "generic.queue"),
    ];
    const edges = [sends("web", "q"), sends("q", "bad"), sends("q", "dead", { dlq: true })];
    const older = diagram(nodes, edges);
    const newer = diagram([...nodes, node("db", "postgres")], [...edges, sends("dead", "db")]);
    const all = judged(older, newer, sim([steady("web", 25, 4000)]));
    expect(claims(all)).toEqual([]);
    expect(works(all, "bad")).toMatchObject({ older: eight(0), parts: { newer: { failed: eight(100) } } });
    expect(all.endsOnly).toEqual({ older: [], newer: ["db"] });
  });

  it("gives no verdict on what is met because every call fails at once", () => {
    const on = (deadlineMs: number) =>
      diagram([web, service("api", { latencyMs: 360, concurrency: 100 })], [calls("web", "api", { deadlineMs })]);
    const all = judged(
      on(2500),
      on(70),
      sim([steady("web", 40, 3000)], {
        expectations: [{ id: "e", label: "E", metric: { node: "web", field: "p95" }, op: "<", value: 150 }],
      }),
    );
    expect(row(all, "expectation")).toMatchObject({ older: false, newer: true, held: true });
    expect(verdict(all, "expectation")).toBeUndefined();
    expect(row(all, "requests")).toMatchObject({ older: eight(120), newer: eight(0), verdict: "worse" });
    expect(row(all, "time")!.verdict).toBeUndefined();
  });

  it("calls it no worse that a branch fails no more", () => {
    const on = (failureRate: number) =>
      diagram(
        [web, service("flaky", { failureRate }), service("slow", { concurrency: 1, latencyMs: 1000 })],
        [sends("web", "flaky"), sends("web", "slow")],
      );
    const traffic = sim([steady("web", 30, 3000)], { durationMs: 4000 });
    for (const all of [judged(on(1), on(0), traffic), judged(on(0), on(1), traffic)]) {
      expect(claims(all)).toEqual([]);
      expect(row(all, "backlog")!.older).toHaveLength(8);
    }
  });

  it("has no month of rates that follow each other", () => {
    const d = { ...(structuredClone(longPolling) as unknown as DiagramFile), simulations: [] };
    const phones = d.nodes.find((n) => typeof n.props?.ratePerSec === "number")!.id;
    const use = (...traffic: Simulation["traffic"]) => {
      const end = played(d, d, sim(traffic));
      return "use" in end && end.use;
    };
    const then = { ...steady(phones, 100, 2500, 2500), id: "then" };
    expect(use(steady(phones, 40, 2500), then)).toBe("unsteady");
    expect(use(steady(phones, 40, 2500), { ...then, shape: steady(phones, 100, 2500).shape })).not.toBe("unsteady");
  });
});

describe("the third review", () => {
  const web = node("web", "client.browser");

  it("counts a request that succeeds on another try as one that succeeded", () => {
    const on = (failureRate: number, retry?: object) =>
      diagram(
        [node("s", "client.browser"), service("w", { failureRate, latencyMs: 20, concurrency: 40 })],
        [calls("s", "w", { deadlineMs: 500, ...(retry && { retry }) })],
      );
    const retry = { maxAttempts: 3, backoffMs: 30, strategy: "fixed", retryOn: ["transient", "timeout"] };
    const all = judged(on(0.2), on(0.4, retry), sim([steady("s", 80, 3000)], { seed: 3823319417, durationMs: 4500 }));
    const requests = row(all, "requests") as RunRow & { kind: "requests" };
    expect(requests.verdict).toBe("better");
    expect([Math.min(...requests.older), Math.max(...requests.older)]).toEqual([187, 202]);
    expect([Math.min(...requests.newer), Math.max(...requests.newer)]).toEqual([221, 230]);
  });

  it("shows a branch that fails beside one that works", () => {
    const on = (failureRate: number) =>
      diagram(
        [
          web,
          service("fine", { latencyMs: 10 }),
          node("fn", "aws.lambda", {
            jitter: 0,
            latencyMs: 10,
            replicas: 1,
            concurrency: 40,
            scaling: { mode: "fixed" },
            admission: { concurrency: { limit: 40 } },
            failureRate,
          }),
        ],
        [sends("web", "fine"), sends("web", "fn")],
      );
    const all = judged(on(0), on(1), sim([steady("web", 30, 3000)], { durationMs: 5500 }));
    expect(works(all, "fine")).toMatchObject({ older: eight(90), newer: eight(90) });
    expect(works(all, "fn")).toMatchObject({
      older: eight(90),
      newer: eight(0),
      parts: { older: {}, newer: { failed: eight(90) } },
    });
    expect(claims(all)).toEqual([]);
  });

  const before = (failureRate: number, toWorker: Partial<DiagramEdge> | "none" = {}) =>
    diagram(
      [
        web,
        node("queue", "generic.queue", { maxDeliveryCount: 5, redeliveryMs: 10_000 }),
        service("api", { failureRate, latencyMs: 10, concurrency: 40 }),
        service("worker", { concurrency: 1, latencyMs: 500 }),
      ],
      [
        sends("web", "queue"),
        sends("queue", "api"),
        ...(toWorker === "none" ? [] : [{ ...sends("api", "worker"), ...toWorker }]),
      ],
    );
  it.each([
    ["fails every delivery", before(1)],
    ["is stopped by a deny rule", before(0, { props: { deny: true } } as Partial<DiagramEdge>)],
    ["isn't connected to the queue's component any more", before(0, "none")],
    ["sends it only other messages", before(0, { props: { filter: ["Other"] } } as Partial<DiagramEdge>)],
  ])("doesn't praise a queue that is empty because what is before it %s", (_, newer) => {
    const all = judged(before(0), newer, sim([steady("web", 30, 3000)], { durationMs: 5500 }));
    const backlog = row(all, "backlog")!;
    expect(Math.min(...(backlog.older as number[]))).toBeGreaterThan(80);
    expect(Math.max(...(backlog.newer as number[]))).toBeLessThan(10);
    expect(claims(all)).toEqual([]);
  });
});

describe("the fourth review", () => {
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
    const all = judged(on(8), on(1), sim([steady("web", 20, 20_000), steady("app", 400, 20_000)]));
    expect(Math.max(...all.scales)).toBeGreaterThan(1);
    expect(row(all, "requests")).toBeUndefined();
    expect(row(all, "time")).toBeUndefined();
    expect(all.missing).toContainEqual({ kind: "dots" });
    expect(claims(all)).toEqual([]);
    // What the worker did is told as it is.
    expect(Math.max(...works(all, "worker")!.newer)).toBeLessThan(Math.max(...works(all, "worker")!.older));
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
    const all = judged(on({}), on(props), sim([steady("web", 30, 3000)]));
    expect(row(all, "requests")).toBeUndefined();
    expect(all.missing).toContainEqual({ kind: "waits", nodes: ["web"], in: "newer" });
    expect(claims(all)).toEqual([]);
  });

  it("doesn't praise a queue whose reader takes none of its messages", () => {
    const on = (props?: object) =>
      diagram(
        [web, node("queue", "generic.queue"), service("worker", { concurrency: 1, latencyMs: 500 })],
        [sends("web", "queue"), sends("queue", "worker", props)],
      );
    const all = judged(on(), on({ filter: ["Other"] }), sim([steady("web", 30, 3000)], { durationMs: 5500 }));
    expect(Math.min(...(row(all, "backlog")!.older as number[]))).toBeGreaterThan(70);
    expect(row(all, "backlog")!.newer).toEqual(eight(0));
    expect(claims(all)).toEqual([]);
  });

  it("shows no share that no run had", () => {
    const d = diagram(
      [web, service("api", { latencyMs: 10, concurrency: 50 }), node("app", "client.browser"), service("log", {})],
      [calls("web", "api"), sends("app", "log")],
    );
    for (const rate of [300, 3000]) {
      const all = judged(d, d, sim([steady("web", 1, 4000), steady("app", rate, 4000)]));
      const text = linesOf(all, (id) => id).find((l) => l.key === "requests-web")?.older;
      if (all.scales.every((scale) => scale === 1)) expect(text).toContain("100%");
      else expect(text).toBeUndefined();
      expect(text ?? "").not.toMatch(/\d+%.*\d+%/);
    }
  });
});
