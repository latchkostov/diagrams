import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, TrafficShape } from "../model/types";
import { mulberry32 } from "../sim/rng";
import { accounts, edge, node, seeded, SEEDS } from "../test/outages";

// What must hold for any diagram What breaks first plays, on many that are made up here: an outage never changes what
// becomes of a message it can't touch, and what a branch is said to carry is what it was drawn.

/** What makes messages meet at the same component without one having to wait for another. */
const FEATURES = {
  "balancers in a row": "balancers",
  "competing consumers": "consumers",
  "caches that coalesce and refresh": "caches",
  "copies that meet again": "copies",
} as const;
type Feature = (typeof FEATURES)[keyof typeof FEATURES];

/**
 * Two or three sources, each with a way of its own (a front, and what the features add) into what they share. Nothing
 * ever queues, so all that a component on one way could change for the others is their luck.
 */
function madeUp(seed: number, features: readonly Feature[]): { diagram: DiagramFile; own: string[] } {
  const next = mulberry32(seed);
  const upTo = (n: number) => 1 + Math.floor(next() * n);
  const has = (feature: Feature) => features.includes(feature);
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const service = (id: string) =>
    nodes.push(
      node(id, "service.node", {
        latencyMs: 5 * upTo(20),
        concurrency: 1000,
        jitter: 0.3,
        failureRate: 0.1 * upTo(3),
      }),
    );
  const policy = () => ({
    ttlMs: 500 * upTo(6),
    keys: 10 * upTo(20),
    coalesce: next() < 0.7,
    ...(next() < 0.7 ? { staleWhileRevalidateMs: 500 * upTo(4) } : {}),
  });
  const share = () => (next() < 0.5 ? undefined : { share: 0.3 + 0.1 * upTo(6) });

  // What all of them share, from its way in to the stores.
  let into = "hub";
  service("hub");
  edges.push(edge("hub", "hubDb"));
  nodes.push(node("hubDb", "postgres"));
  if (has("consumers")) {
    into = "jobs";
    nodes.push(node("jobs", "azure.service-bus.queue"));
    edges.push(edge("jobs", "hub", "async"));
    for (let i = upTo(3); i > 0; i--) {
      service(`worker${i}`);
      nodes.push(node(`db${i}`, "postgres"));
      edges.push(edge("jobs", `worker${i}`, "async"), edge(`worker${i}`, `db${i}`, "sync", share()));
    }
  }
  if (has("balancers"))
    for (let i = 1 + upTo(2); i > 0; i--) {
      nodes.push(node(`lb${i}`, "haproxy"));
      service(`side${i}`);
      edges.push(edge(`lb${i}`, into, into === "jobs" ? "async" : "sync"), edge(`lb${i}`, `side${i}`));
      into = `lb${i}`;
    }

  const own: string[] = [];
  const sources = 1 + upTo(2);
  if (has("caches")) {
    // One that all of them ask, each for items of its own.
    const rules = Array.from({ length: sources }, (_, i) => ({
      id: `rule${i}`,
      label: `Rule ${i}`,
      match: { types: [`Ask${i}`] },
      policy: policy(),
    }));
    nodes.push(node("cdn", "generic.cdn", { cache: { rules } }));
    edges.push(edge("cdn", into));
    into = "cdn";
  }
  for (let i = 0; i < sources; i++) {
    nodes.push(node(`web${i}`, "client.browser", { ratePerSec: 3 + upTo(5), emits: `Ask${i}` }));
    service(`front${i}`);
    edges.push(edge(`web${i}`, `front${i}`));
    let last = `front${i}`;
    const mine = [last];
    if (has("copies")) {
      for (const way of ["left", "right"]) {
        service(`${way}${i}`);
        edges.push(edge(last, `${way}${i}`, "async"), edge(`${way}${i}`, `join${i}`, "async", share()));
        mine.push(`${way}${i}`);
      }
      service((last = `join${i}`));
      mine.push(last);
    }
    if (has("caches")) {
      nodes.push(node(`cache${i}`, "generic.cdn", { cache: { default: policy(), rules: [] } }));
      edges.push(edge(last, `cache${i}`));
      last = `cache${i}`;
      mine.push(last);
    }
    edges.push(edge(last, into, last.startsWith("cache") || into !== "jobs" ? "sync" : "async"));
    if (!i) own.push(...mine);
  }
  return {
    diagram: seeded(
      {
        format: "diagrams/v1",
        title: `Made up ${seed}`,
        nodes,
        edges,
        ...(has("caches") ? { planning: { revision: "p3-w3" } as DiagramFile["planning"] } : {}),
      },
      seed,
    ),
    own,
  };
}

describe("a component that can't touch a message gets exactly 0 for it, on 20 made-up diagrams", () => {
  it.each([
    ...Object.entries(FEATURES).map(([name, feature]) => [name, [feature]] as const),
    ["all of these together", Object.values(FEATURES)] as const,
  ])(
    "with %s",
    (_name, features) => {
      let lost = 0;
      for (const seed of SEEDS) {
        const { diagram, own } = madeUp(seed, features);
        const { play, normal, from, stories, harm } = accounts(diagram, "s");
        const others = diagram.nodes.flatMap(({ id }) => (id.startsWith("web") && id !== "web0" ? from(id) : []));
        expect(others.length).toBeGreaterThan(100);
        lost += others.filter((i) => normal.lost[i]).length;
        for (const down of [own[0], own[own.length - 1]]) {
          const now = play(down);
          expect(stories(now, others), `${diagram.title}, ${down}`).toBe(stories(normal, others));
          expect(harm(down, now, others)).toEqual({ missing: 0, waiting: 0, recoveredMs: 0 });
          // The outage itself is seen.
          expect(harm(down, now).missing).toBeGreaterThan(1);
        }
      }
      // They do run on luck: many are lost with nothing down.
      expect(lost).toBeGreaterThan(200);
    },
    60_000,
  );
});

describe("a cache's own fetches", () => {
  it.each([
    ["that requests share", { coalesce: true }],
    ["in the background", { staleWhileRevalidateMs: 300 }],
  ])(
    "%s keep their luck once the outage is forgotten, however many it left out",
    (_name, how) => {
      for (const seed of SEEDS) {
        // Asked for so rarely that no item stays fresh from the outage on.
        const policy = { ttlMs: 500, keys: 100, popularity: "even", ...how };
        const { plan, play, normal, stories } = accounts(
          seeded(
            {
              format: "diagrams/v1",
              title: "Cached",
              nodes: [
                node("web", "client.browser", { ratePerSec: 20 }),
                node("front", "service.node", { latencyMs: 10, concurrency: 1000 }),
                node("cache", "generic.cdn", { cache: { default: policy, rules: [] } }),
                node("origin", "service.node", { latencyMs: 20, concurrency: 1000, failureRate: 0.4 }),
                node("db", "postgres"),
              ],
              edges: [edge("web", "front"), edge("front", "cache"), edge("cache", "origin"), edge("origin", "db")],
              planning: { revision: "p3-w3" } as DiagramFile["planning"],
            },
            seed,
          ),
          "s",
        );
        const later = normal.messages.flatMap(({ bornAt }, i) => (bornAt >= plan.startMs + 15_000 ? [i] : []));
        expect(later.length).toBeGreaterThan(150);
        expect(stories(play("front"), later)).toBe(stories(normal, later));
      }
    },
    120_000,
  );
});

describe("copies of one message that meet again", () => {
  it("keep their own luck when one is missing", () => {
    for (const seed of SEEDS) {
      const { diagram } = madeUp(seed, ["copies"]);
      const { play, normal, plan, from } = accounts(diagram, "s");
      const met = from("web0").filter((i) => {
        const { bornAt } = normal.messages[i];
        return bornAt >= plan.startMs && bornAt < plan.startMs + 9000;
      });
      const arrived = (of: typeof normal) => met.map((i) => of.arrived[i]?.length ?? 0);
      const withoutLeft = arrived(play("left0"));
      const withoutRight = arrived(play("right0"));
      // Each does what it always does: together they are the two that arrive when neither is.
      expect(withoutLeft.map((count, i) => count + withoutRight[i])).toEqual(arrived(normal));
      expect(Math.max(...withoutLeft)).toBe(1);
    }
  }, 120_000);
});

it("keeps nothing of a run but plain data", () => {
  const { normal } = accounts(madeUp(1, ["copies"]).diagram, "s");
  expect(structuredClone(normal)).toEqual(normal);
});

describe("a load balancer's targets", () => {
  it("all get their share behind other balancers, on 20 made-up chains", () => {
    for (const seed of SEEDS) {
      const next = mulberry32(seed);
      const nodes = [node("web", "client.browser", { ratePerSec: 40 })];
      const edges: DiagramEdge[] = [];
      const expected = new Map<string, number>();
      let from = "web";
      let part = 1;
      const name = () => Math.floor(next() * 2 ** 32).toString(36);
      for (let deep = 0; deep < 2; deep++) {
        const lb = `lb-${name()}`;
        nodes.push(node(lb, "haproxy"));
        edges.push(edge(from, lb));
        const width = 2 + Math.floor(next() * 3);
        part /= width;
        for (let i = deep ? 0 : 1; i < width; i++) {
          const target = `target-${name()}`;
          nodes.push(node(target, "service.node", { latencyMs: 10, concurrency: 1000 }));
          edges.push(edge(lb, target));
          expected.set(target, part);
        }
        from = lb;
      }
      const { normal } = accounts(seeded({ format: "diagrams/v1", title: `Chain ${seed}`, nodes, edges }, seed), "s");
      const got = new Map<string, number>();
      for (const list of normal.arrived) for (const e of list ?? []) got.set(e.node, (got.get(e.node) ?? 0) + 1);
      const total = [...got.values()].reduce((a, b) => a + b, 0);
      for (const [target, fair] of expected) {
        expect(got.get(target), `chain ${seed}`).toBeGreaterThan(total * fair * 0.7);
        expect(got.get(target), `chain ${seed}`).toBeLessThan(total * fair * 1.3);
      }
    }
  }, 120_000);
});

describe("independent branches get the share they were drawn", () => {
  const shapes: Record<string, TrafficShape> = {
    steady: { kind: "constant", ratePerSec: 20, durationMs: 60_000 },
    ramp: { kind: "ramp", stages: [{ durationMs: 30_000, targetRate: 60 }] },
    burst: { kind: "burst", count: 500, atMs: 0, spreadMs: 4000 },
  };
  const planning = {
    revision: "p3-a1",
    requestRoutes: [{ id: "all", label: "All", address: { method: "GET", path: "/" } }],
  } as DiagramFile["planning"];

  /** Two ways on from "split", one of them slow: by shares, where a message can go both ways or none, or by weights. */
  const branches = (by: "share" | "weight", slowMs: number, slow: number): DiagramFile => {
    const props = (share: number) => (by === "share" ? { share } : undefined);
    const targets = [
      { edgeId: "split-slow", weight: slow * 100 },
      { edgeId: "split-quick", weight: 100 - slow * 100 },
    ];
    return {
      format: "diagrams/v1",
      title: "Branches",
      nodes: [
        by === "share"
          ? node("web", "client.browser", { ratePerSec: 1 })
          : node("web", "client.browser", {
              ratePerSec: 1,
              trafficMix: { mode: "shares", entries: [{ routeId: "all", share: 1 }] },
            }),
        by === "share"
          ? node("split", "service.node", { latencyMs: 5, concurrency: 1000 })
          : node("split", "kong", {
              latencyMs: 5,
              routeTable: {
                rules: [{ id: "all", label: "All", match: { path: { kind: "prefix", value: "/" } }, targets }],
              },
            }),
        node("slow", "service.node", { latencyMs: slowMs, concurrency: 1000 }),
        node("quick", "service.node", { latencyMs: 10, concurrency: 1000 }),
        node("slowDb", "postgres"),
        node("quickDb", "postgres"),
      ],
      edges: [
        edge("web", "split"),
        edge("split", "slow", "async", props(slow)),
        edge("split", "quick", "async", props(1 - slow)),
        edge("slow", "slowDb"),
        edge("quick", "quickDb"),
      ],
      ...(by === "weight" ? { planning } : {}),
    };
  };

  it.each([10, 1000, 5000, 12_000, 20_000].flatMap((ms) => Object.keys(shapes).map((shape) => [ms, shape] as const)))(
    "over a path of %i ms, with %s traffic",
    (slowMs, shape) => {
      for (const [i, by] of (["share", "weight"] as const).entries()) {
        const part = [0.6, 0.25][i];
        const d = seeded(branches(by, slowMs, part), 3 + i, { web: shapes[shape] });
        const { plan, normal, harm } = accounts(d, "s");
        const back = plan.startMs + 10_000;
        const sent = normal.messages.filter(({ bornAt }) => bornAt >= plan.startMs && bornAt < back);
        const took = (to: string) => sent.filter(({ choices }) => choices.includes(`split-${to}`)).length;
        const ways = { slow: took("slow"), quick: took("quick") };
        // One that takes neither way ends at the split.
        const none = sent.filter(({ choices }) => !choices.some((c) => !c.startsWith("!"))).length;
        // The luck itself is fair...
        const spread = 4 * Math.sqrt((part * (1 - part)) / sent.length);
        expect(Math.abs(ways.slow / sent.length - part)).toBeLessThan(spread);
        // ... and what is reported is that, whatever the path's length and the traffic's shape.
        const meets = (id: string) =>
          normal.arrived.some((list) => list?.some((e) => e.node === id && e.at > plan.startMs && e.at < back));
        for (const way of ["slow", "quick"] as const) {
          const drawn = (100 * ways[way]) / (ways.slow + ways.quick + none);
          for (const id of [way, `${way}Db`]) {
            // Nothing gets to the end of the longest path while it's down.
            if (id === "slowDb" && !meets(id)) expect(harm(id).missing).toBe(0);
            else expect(Math.abs(harm(id).missing! - drawn), `${by}, ${id}: ${drawn}`).toBeLessThan(5);
          }
        }
      }
    },
    120_000,
  );
});

describe("however a run ends", () => {
  it("gives targets that get equal traffic equal shares, whatever their speed", () => {
    for (const seed of SEEDS) {
      const next = mulberry32(seed);
      const targets = [2, 3, 4, 5, 7][seed % 5];
      const nodes = [
        node("web", "client.browser", { ratePerSec: 20 }),
        node("lb", "haproxy", { healthChecks: false }),
        node("db", "postgres"),
      ];
      const edges = [edge("web", "lb")];
      for (let i = 0; i < targets; i++) {
        // From 10 ms to 20 s.
        const latencyMs = i ? Math.round(10 * 2000 ** next()) : 20_000;
        nodes.push(node(`target${i}`, "service.node", { latencyMs, concurrency: 1000 }));
        edges.push(edge("lb", `target${i}`), edge(`target${i}`, "db"));
      }
      const { harm, plan } = accounts(seeded({ format: "diagrams/v1", title: "Targets", nodes, edges }, seed), "s");
      expect(plan.candidates.filter((id) => id.startsWith("target"))).toHaveLength(targets);
      for (let i = 0; i < targets; i++)
        // By chance: a block of turns is even, but ends anywhere.
        expect(Math.abs(harm(`target${i}`).missing! - 100 / targets), `${seed}: target${i}`).toBeLessThan(2.5);
    }
  }, 120_000);

  it("shows as waiting what is still there at the end, less what normally is", () => {
    let behind = 0;
    let caughtUp = 0;
    for (const seed of [...SEEDS, ...SEEDS.map((s) => s + 100)]) {
      const next = mulberry32(seed);
      const concurrency = 1 + Math.floor(next() * 8);
      const ratePerSec = 5 + Math.floor(next() * 20);
      // From a third busy to not keeping up at all.
      const latencyMs = (1000 * concurrency * (0.3 + 0.8 * next())) / ratePerSec;
      const { normal, play, harm } = accounts(
        seeded(
          {
            format: "diagrams/v1",
            title: "Queue",
            nodes: [
              node("web", "client.browser", { ratePerSec }),
              node("front", "service.node", { latencyMs: 10, concurrency: 1000 }),
              node("side", "service.node", { latencyMs: 2000 * next(), concurrency: 1000 }),
              node("log", "postgres"),
              node("jobs", "azure.service-bus.queue"),
              node("worker", "service.node", { latencyMs, concurrency, jitter: 0.5 * next() }),
              node("db", "postgres"),
            ],
            edges: [
              edge("web", "front"),
              edge("front", "jobs", "async"),
              edge("front", "side", "async"),
              edge("jobs", "worker", "async"),
              edge("worker", "db"),
              edge("side", "log"),
            ],
          },
          seed,
        ),
        "s",
      );
      const now = play("worker");
      const { waiting, missing } = harm("worker", now);
      const left = (of: typeof normal) =>
        of.messages.length - of.arrived.filter((list) => list?.some((e) => e.node === "db")).length;
      const more = left(now) - left(normal);
      expect(waiting, `${seed}`).toBe(Math.max(0, more));
      if (more > 5) {
        behind++;
        expect(Math.abs(missing! - (50 * more) / (10 * ratePerSec))).toBeLessThan(5);
      } else caughtUp++;
    }
    expect(behind).toBeGreaterThan(8);
    expect(caughtUp).toBeGreaterThan(8);
  }, 120_000);

  it("counts a backlog of seconds up to its last message", () => {
    const { harm } = accounts(
      seeded(
        {
          format: "diagrams/v1",
          title: "Backlog",
          nodes: [
            node("web", "client.browser", { ratePerSec: 20 }),
            node("jobs", "azure.service-bus.queue"),
            node("worker", "service.node", { latencyMs: 65, concurrency: 2, jitter: 0 }),
          ],
          edges: [edge("web", "jobs", "async"), edge("jobs", "worker", "async")],
        },
        1,
        { web: { kind: "constant", ratePerSec: 20, durationMs: 60_000 } },
      ),
      "s",
    );
    expect(harm("worker")).toMatchObject({ missing: 41, waiting: 82 });
  });
});

describe("where calls wait, and a call has got there before its dot is drawn to", () => {
  const calls = (ratePerSec: number) =>
    accounts(
      seeded(
        {
          format: "diagrams/v1",
          title: "Calls",
          nodes: [
            node("web", "client.browser", { ratePerSec }),
            node("jobs", "azure.service-bus.queue"),
            node("worker", "service.node", { latencyMs: 80, concurrency: 2, jitter: 0 }),
            node("api", "service.node", { latencyMs: 10, jitter: 0 }),
            node("db", "postgres", { latencyMs: 10, jitter: 0 }),
          ],
          edges: [
            edge("web", "jobs", "async"),
            edge("jobs", "worker", "async"),
            edge("worker", "api"),
            edge("api", "db"),
          ],
          planning: { revision: "p3-w3" } as DiagramFile["planning"],
        },
        1,
      ),
      "s",
    );

  it("only what is left to arrive is waiting", () => {
    const counts = new Set<number>();
    for (let rate = 80; rate <= 110; rate += 2) {
      const { play, normal, harm } = calls(rate / 10);
      const now = play("worker");
      const { waiting, recoveredMs } = harm("worker", now);
      const left = (of: typeof normal) => of.messages.length - of.arrived.filter((list) => list?.length).length;
      expect(waiting, `${rate / 10} a second`).toBe(Math.max(0, left(now) - left(normal)));
      if (!waiting) expect(recoveredMs, `${rate / 10} a second`).not.toBeNull();
      counts.add(waiting);
    }
    expect(counts.size).toBeGreaterThan(5);
  });

  it("what had failed before the outage isn't in it", () => {
    const { plan, normal } = accounts(
      seeded(
        {
          format: "diagrams/v1",
          title: "Failing",
          nodes: [
            node("web", "client.browser", { ratePerSec: 40 }),
            node("api", "service.node", { latencyMs: 10, failureRate: 0.5 }),
          ],
          edges: [edge("web", "api")],
          planning: { revision: "p3-w3" } as DiagramFile["planning"],
        },
        1,
      ),
      "s",
    );
    const { first, met } = normal.visits.get("api")!;
    const before = normal.done.flatMap((at, i) => (at !== undefined && at <= plan.startMs && first[i] ? [i] : []));
    expect(before.length).toBeGreaterThan(100);
    expect(before.filter((i) => met[i] === 1)).toEqual([]);
  });
});

it("weighs what a second pass loses by the traffic, however little of it arrives by the end", () => {
  // The shared service is one of two that are called at once, and one of ten 24 s later. A load balancer's turns make no
  // kinds of their own. Busiest from 24 s on, and over at 50 s: what is sent after 26 s never gets to the second pass.
  const service = (id: string, latencyMs = 10) => node(id, "service.node", { latencyMs, concurrency: 1000, jitter: 0 });
  const others = Array.from({ length: 9 }, (_, i) => `other${i}`);
  const d = seeded(
    {
      format: "diagrams/v1",
      title: "Twice",
      nodes: [
        node("web", "client.browser", { ratePerSec: 40 }),
        service("first"),
        node("lb1", "haproxy", { healthChecks: false }),
        service("slow", 24_000),
        service("second"),
        node("lb2", "haproxy", { healthChecks: false }),
        service("shared"),
        ...others.map((id) => service(id)),
        service("last"),
      ],
      edges: [
        edge("web", "first", "async"),
        edge("first", "lb1"),
        edge("lb1", "shared"),
        edge("lb1", "other0"),
        edge("first", "slow", "async"),
        edge("slow", "second", "async"),
        edge("second", "lb2"),
        ...["shared", ...others].map((id) => edge("lb2", id)),
        edge("second", "last", "async"),
      ],
      planning: { revision: "p3-w3" } as DiagramFile["planning"],
    },
    1,
    {
      web: {
        kind: "ramp",
        stages: [
          { durationMs: 1000, targetRate: 40 },
          { durationMs: 29_000, targetRate: 42 },
          { durationMs: 30_000, targetRate: 42 },
        ],
      },
    },
  );
  d.simulations![0].durationMs = 50_000;
  const { plan, harm } = accounts(d, "s");
  expect(plan).toMatchObject({ startMs: 24_000, simulation: { durationMs: 50_000 } });
  // Half of them at once, and a tenth of as many that were sent before. In a run long enough for all: 60.0.
  expect(Math.abs(harm("shared").missing! - 60)).toBeLessThan(4);
});

it("is back to normal when the last message that was late has arrived, however shortly before the end", () => {
  const { plan, play, normal, harm } = accounts(
    seeded(
      {
        format: "diagrams/v1",
        title: "Just in time",
        nodes: [
          node("web", "client.browser", { ratePerSec: 10 }),
          node("jobs", "azure.service-bus.queue"),
          node("worker", "service.node", { latencyMs: 100, concurrency: 1, jitter: 0 }),
          node("db", "postgres"),
        ],
        edges: [edge("web", "jobs", "async"), edge("jobs", "worker", "async"), edge("worker", "db")],
      },
      1,
      { web: { kind: "constant", ratePerSec: 10, durationMs: 18_700 } },
    ),
    "s",
  );
  const now = play("worker");
  const last = Math.max(...now.arrived.flatMap((list) => list?.map(({ at }) => at) ?? []));
  expect(plan.simulation.durationMs).toBe(30_000);
  expect(last).toBeGreaterThan(29_500);
  expect(now.arrived.filter((list) => list?.length)).toHaveLength(normal.messages.length);
  // To the reading before.
  expect(harm("worker", now)).toEqual({ missing: 0, waiting: 0, recoveredMs: 29_500 - (plan.startMs + 10_000) });
});

it("counts a message as there when it is, not from a try that failed long before to the next", () => {
  // Handed out again 14.5 s later: after the outage, for those that failed just before it.
  const { normal, plan } = accounts(
    seeded(
      {
        format: "diagrams/v1",
        title: "Retried",
        nodes: [
          node("web", "client.browser", { ratePerSec: 20 }),
          node("jobs", "azure.service-bus.queue", { redeliveryMs: 14_500 }),
          node("worker", "service.node", { latencyMs: 20, concurrency: 100, failureRate: 0.5 }),
          node("db", "postgres"),
        ],
        edges: [edge("web", "jobs", "async"), edge("jobs", "worker", "async"), edge("worker", "db")],
        planning: { revision: "p4" } as DiagramFile["planning"],
      },
      1,
    ),
    "s",
  );
  expect(plan.startMs).toBe(5000);
  const { met } = normal.visits.get("worker")!;
  const sent = (from: number, to: number) =>
    normal.messages.flatMap(({ bornAt }, i) => (bornAt >= from && bornAt < to ? [i] : []));
  const between = sent(1000, 4000);
  expect(between.filter((i) => (normal.arrived[i]?.[0]?.at ?? 0) > 15_000).length).toBeGreaterThan(10);
  expect(between.filter((i) => met[i] === 1)).toEqual([]);
  expect(sent(5000, 14_000).filter((i) => met[i] !== 1)).toEqual([]);
});

it("doesn't count a message that comes by a second time as one that first got there then", () => {
  const { normal } = accounts(
    seeded(
      {
        format: "diagrams/v1",
        title: "Twice",
        nodes: [
          node("web", "client.browser", { ratePerSec: 20 }),
          node("api", "service.node", { latencyMs: 10, concurrency: 1000 }),
          node("slow", "service.node", { latencyMs: 4000, concurrency: 1000 }),
        ],
        edges: [edge("web", "api"), edge("api", "slow", "async", { share: 0.5 }), edge("slow", "api", "async")],
      },
      1,
    ),
    "s",
  );
  const { first, last, met } = normal.visits.get("api")!;
  const again = normal.messages.flatMap(({ bornAt }, i) =>
    bornAt > 1000 && bornAt < 4000 && last[i] > first[i] + 6 ? [i] : [],
  );
  expect(again.length).toBeGreaterThan(20);
  expect(again.filter((i) => met[i] === 1)).toEqual([]);
});
