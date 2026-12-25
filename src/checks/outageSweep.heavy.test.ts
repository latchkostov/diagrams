import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import { accounts, edge, node, seeded, sweep } from "../test/outages";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import { outageSimulation } from "./outagePlan";

// What breaks first against ordinary runs. A sweep compares each message with itself, on luck of its own. Here the same
// outages are played as Live plays them, each on a seed of its own, and only the arrivals are counted: with nothing down,
// and with the component down. The mean over many such runs must be the share the sweep shows. It says nothing about
// single messages, so it can't be wrong in the same way.

const RATE = 20;
/** Ordinary runs of each kind, and sweeps, for every diagram. */
const RUNS = 60;
const SWEEPS = 10;
/** Points a share may be off besides chance: what is in a component when it goes down is lost too, and is no traffic. */
const OFF = 1.5;

const web = node("web", "client.browser", { ratePerSec: RATE });
const service = (id: string, latencyMs: number, props: Record<string, unknown> = {}) =>
  node(id, "service.node", { latencyMs, concurrency: 1000, jitter: 0.3, ...props });
const queue = (id: string) => node(id, "azure.service-bus.queue");
const db = (id: string) => node(id, "postgres");

/** It knows nothing of its targets, and gives each as many. */
const balancer = node("lb", "haproxy", { healthChecks: false, latencyMs: 10 });
interface More {
  file?: Partial<DiagramFile>;
  /** Of the traffic, this many messages a second are what a share is of: where some never arrive within the run. */
  per?: number;
  runs?: number;
}

/** What each is about, and the components whose share is checked. */
const DIAGRAMS: [name: string, nodes: DiagramNode[], edges: DiagramEdge[], down: string[], more?: More][] = [
  [
    "a queue that hasn't caught up by the end",
    [web, queue("jobs"), service("worker", 65, { concurrency: 2 }), db("db")],
    [edge("web", "jobs", "async"), edge("jobs", "worker", "async"), edge("worker", "db")],
    ["jobs", "worker"],
  ],
  [
    "a fast and a slow worker on one queue",
    [web, queue("q"), service("fast", 250, { concurrency: 4 }), service("slow", 333, { concurrency: 2 }), db("db")],
    [
      edge("web", "q", "async"),
      edge("q", "fast", "async"),
      edge("q", "slow", "async"),
      edge("fast", "db"),
      edge("slow", "db"),
    ],
    ["fast", "slow"],
  ],
  [
    "a quick way and a slow way behind a load balancer",
    [web, node("lb", "haproxy"), service("front", 10), service("slow", 8000), service("quick", 50), db("db")],
    [edge("web", "lb"), edge("lb", "front"), edge("lb", "quick"), edge("front", "slow", "async")].concat(
      edge("slow", "db"),
      edge("quick", "db"),
    ),
    ["lb", "front", "quick"],
  ],
  [
    "seven targets of different speed",
    [web, node("lb", "haproxy"), ...[10, 20, 50, 100, 200, 400, 800].map((ms, i) => service(`s${i}`, ms))],
    Array.from({ length: 7 }, (_, i) => edge("lb", `s${i}`)).concat(edge("web", "lb")),
    ["s0", "s3", "s5"],
  ],
  [
    "shares and failures, with a queue that retries",
    [
      web,
      service("api", 20, { failureRate: 0.1 }),
      queue("jobs"),
      service("worker", 100, { failureRate: 0.2, concurrency: 8 }),
      service("mail", 50),
      db("db"),
    ],
    [
      edge("web", "api"),
      edge("api", "jobs", "async", { share: 0.6 }),
      edge("api", "mail", "async", { share: 0.4 }),
      edge("jobs", "worker", "async"),
      edge("worker", "db"),
    ],
    ["api", "jobs", "worker", "mail", "db"],
    // Chance decides most here.
    { runs: 120 },
  ],
  [
    "a service that turns some away",
    [
      web,
      service("front", 10),
      service("api", 150, { concurrency: 2, queue: { limit: 5 } }),
      service("audit", 30),
      db("db"),
      db("log"),
    ],
    [
      edge("web", "front"),
      edge("front", "api", "async"),
      edge("front", "audit", "async"),
      edge("api", "db"),
      edge("audit", "log"),
    ],
    ["front", "api", "audit"],
    { file: { planning: { revision: "p3-w3" } as DiagramFile["planning"] } },
  ],
  [
    "a cache in front of a service",
    [
      web,
      service("front", 10),
      node("cache", "generic.cdn", { cache: { default: { ttlMs: 1000, keys: 40, popularity: "even" }, rules: [] } }),
      service("origin", 30, { failureRate: 0.1 }),
      db("db"),
    ],
    [edge("web", "front"), edge("front", "cache"), edge("cache", "origin"), edge("origin", "db")],
    ["front", "cache", "origin"],
    { file: { planning: { revision: "p3-w3" } as DiagramFile["planning"] } },
  ],
  [
    "a target that's never done within the run",
    [web, balancer, service("quick", 50), service("slow", 40_000), db("db")],
    [edge("web", "lb"), edge("lb", "quick"), edge("lb", "slow"), edge("quick", "db"), edge("slow", "db")],
    ["quick"],
    { per: RATE },
  ],
  [
    "a target that's rarely done within the run",
    [web, balancer, service("quick", 10), service("slow", 30_000, { jitter: 0.5 }), db("db")],
    [edge("web", "lb"), edge("lb", "quick"), edge("lb", "slow"), edge("quick", "db"), edge("slow", "db")],
    ["quick"],
    { per: RATE },
  ],
  [
    "three targets, beside a copy that takes longer than the run",
    [web, service("front", 50), service("audit", 35_000, { jitter: 0 }), db("log"), balancer, db("db")].concat(
      ["a", "b", "c"].map((id) => service(id, 10)),
    ),
    [edge("web", "front"), edge("front", "audit", "async"), edge("audit", "log"), edge("front", "lb")].concat(
      ["a", "b", "c"].flatMap((id) => [edge("lb", id), edge(id, "db")]),
    ),
    ["a", "c"],
  ],
  [
    "a small backlog beside a slower branch",
    [
      node("web", "client.browser", { ratePerSec: 20.4 }),
      service("front", 10),
      queue("jobs"),
      service("worker", 60, { concurrency: 2, jitter: 0 }),
      service("side", 900),
      db("db"),
      db("log"),
    ],
    [
      edge("web", "front"),
      edge("front", "jobs", "async"),
      edge("jobs", "worker", "async"),
      edge("worker", "db"),
      edge("front", "side", "async"),
      edge("side", "log"),
    ],
    ["worker"],
  ],
  [
    "a slow worker that others stand in for",
    [
      web,
      queue("q"),
      service("fast", 20, { concurrency: 4 }),
      service("slow", 1500, { concurrency: 4, jitter: 0 }),
      db("db"),
    ],
    [
      edge("web", "q", "async"),
      edge("q", "fast", "async"),
      edge("q", "slow", "async"),
      edge("fast", "db"),
      edge("slow", "db"),
    ],
    ["slow"],
  ],
];

const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;
/** How far off the mean of such values may be, as a standard deviation. */
const error = (values: readonly number[]) =>
  Math.sqrt(values.reduce((sum, v) => sum + (v - mean(values)) ** 2, 0) / (values.length - 1) / values.length);

describe("the share is what ordinary runs lose, on luck of their own", () => {
  it.each(DIAGRAMS)(
    "%s",
    (title, nodes, edges, down, { file: also, per, runs: count = RUNS } = {}) => {
      const file = { format: "diagrams/v1", title, nodes, edges, ...also } as DiagramFile;
      const sweeps = Array.from({ length: SWEEPS }, (_, i) => sweep(seeded(file, 1 + i), { simulation: "s" }));
      const { plan } = sweeps[0];
      const ctx = buildContext(file);
      const ends = arrivalsOf(ctx, plan.simulation);
      let seed = 1000;
      /** What arrives in one ordinary run: in all, and of ten seconds' traffic once it's steady. */
      const play = (id?: string) => {
        const counted = ends.counter();
        const got = { all: 0, steady: 0 };
        const run = createSimulationRun(
          file,
          { ...(id ? outageSimulation(plan, id) : plan.simulation), seed: seed++ },
          {
            onHandled(h) {
              const dots = h.dots * counted(h);
              got.all += dots;
              if (h.at >= 15_000 && h.at < 25_000) got.steady += dots;
            },
          },
        );
        run.setTraceActions(false);
        run.step(plan.simulation.durationMs!);
        return got;
      };
      const runs = (id?: string) => Array.from({ length: count }, () => play(id));
      const normal = runs();
      const steady = per ? 10 * per : mean(normal.map((of) => of.steady));
      const percent = (dots: number) => (100 * dots) / steady;
      const off = down.map((id) => {
        const now = runs(id);
        const [before, after] = [normal, now].map((of) => of.map(({ all }) => percent(all)));
        const expected = Math.min(100, mean(before) - mean(after));
        const shown = sweeps.map((s) => s.by(id).missing ?? 0);
        return {
          id,
          expected: expected.toFixed(1),
          shown: mean(shown).toFixed(1),
          within: OFF + 4 * Math.hypot(error(before), error(after), error(shown)),
          by: Math.abs(mean(shown) - expected),
        };
      });
      expect(off.filter(({ by, within }) => by > within)).toEqual([]);
      // Chance alone could hide an error only if it were large.
      expect(Math.max(...off.map(({ within }) => within))).toBeLessThan(8);
    },
    60_000,
  );
});

it("moves no more than the messages do as the traffic grows by one per cent at a time", () => {
  // Three at a time, 100 ms each: 30 a second.
  const CAPACITY = 30;
  const shown = (percent: number) => {
    const ratePerSec = (CAPACITY * percent) / 100;
    const file: DiagramFile = {
      format: "diagrams/v1",
      title: "Steps",
      nodes: [
        node("web", "client.browser", { ratePerSec }),
        queue("jobs"),
        service("worker", 100, { concurrency: 3, jitter: 0 }),
        db("db"),
      ],
      edges: [edge("web", "jobs", "async"), edge("jobs", "worker", "async"), edge("worker", "db")],
    };
    const { harm } = accounts(seeded(file, 1), "s");
    return { ratePerSec, ...harm("worker") };
  };
  let before = shown(50);
  expect(before).toMatchObject({ missing: 0, waiting: 0 });
  let most = 0;
  for (let percent = 51; percent <= 115; percent++) {
    const now = shown(percent);
    // From the outage on, 25 s of what was added can be waiting; and two more messages, by where in the run they fall.
    const added = 25 * (now.ratePerSec - before.ratePerSec) + 2;
    expect(Math.abs(now.waiting - before.waiting), `${percent}%`).toBeLessThanOrEqual(added);
    expect(Math.abs(now.missing! - before.missing!), `${percent}%`).toBeLessThanOrEqual(
      (100 * added) / (10 * before.ratePerSec),
    );
    most = Math.max(most, now.missing!);
    before = now;
  }
  expect(most).toBeGreaterThan(80);
}, 60_000);
