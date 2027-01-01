import { expect, it } from "vitest";
import { validateDiagram } from "../../interop/native";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../../model/types";
import { answerOf, type Level, type TryPlan } from "./plan";
import { searchTraffic } from "./search";
import { tryWords } from "./words";

// What people will mostly ask it about: small, ordinary systems, whose limit is plain arithmetic. Each is given half of what
// it can take, nine tenths, just more, and half as much again. The answers have to be right, clear and readable.

type Props = Record<string, unknown>;
const node = (id: string, stencil: string, label: string, props: Props = {}): DiagramNode => ({
  id,
  stencil,
  label,
  x: 0,
  y: 0,
  props,
});
const edge = (from: string, to: string, kind: "sync" | "async", props: Props = {}): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind,
  props: { travelMs: 10, ...props },
});
const system = (nodes: DiagramNode[], edges: DiagramEdge[]): DiagramFile => ({
  format: "diagrams/v2",
  title: "Everyday",
  planning: { revision: "p4-w4" },
  nodes: [node("browser", "client.browser", "Browser"), ...nodes],
  edges,
});
/** So many at a time, each taking so long. */
const service = (id: string, label: string, concurrency: number, latencyMs: number, more: Props = {}) =>
  node(id, "service.go", label, { replicas: 1, jitter: 0, concurrency, latencyMs, ...more });
const waits = { caller: { wait: "blocking" } };
const quota = { id: "rate", unit: "requests", algorithm: "token-bucket", amount: 50, windowMs: 1000, burst: 10 };
const asks = edge("browser", "api", "sync");

/** Of what it can take. */
const PARTS = [0.5, 0.9, 1.03, 1.5];
/** The settings it holds and doesn't hold at, for each part; and one in between that isn't clear. */
type Answer = [holds: number, fails: number, unclear?: number];
const [HALF, MOST, OVER, FAR]: Answer[] = [
  [2, 2.5],
  [1, 1.25],
  [0.75, 1],
  [0.6, 0.75],
];
const PLAIN = [HALF, MOST, OVER, FAR];
// At 103% it grows by so little that what waits is worked off soon after.
const SLOWLY: Answer[] = [HALF, MOST, [0.75, 1.25, 1], FAR];
// Exactly as much as it can take is too much here: times vary, or the cache has to be filled first.
const UNEVEN: Answer[] = [[1.5, 2], MOST, OVER, FAR];

/** What gave way first, and how that was seen. */
type Seen = [first: string, how: RegExp];
const TURNED_AWAY = /^It turned away [\d.]+% of what reached it\.$/;
const GREW = /^What waited there kept growing, to \d+ by the time the traffic ended\.$/;

const SYSTEMS: [name: string, perSec: number, diagram: DiagramFile, answers: Answer[], seen: Seen, barely?: Seen][] = [
  [
    "a service with a short queue",
    100,
    system([service("api", "Orders", 10, 100, { queue: { limit: 10 } })], [asks]),
    PLAIN,
    ["Orders", TURNED_AWAY],
  ],
  [
    "a service with an endless queue",
    100,
    system([service("api", "Orders", 10, 100)], [asks]),
    SLOWLY,
    ["Orders", GREW],
  ],
  [
    "a service that is called with a deadline",
    100,
    system(
      [service("api", "Orders", 10, 100)],
      [edge("browser", "api", "sync", { caller: { wait: "blocking", deadlineMs: 500 } })],
    ),
    PLAIN,
    ["Orders", GREW],
    // Just too much takes a while to show, and then the answers are late before the queue is long.
    ["Browser", /^It gave up on [\d.]+% of its work, because answers came too late\. It mostly waited for Orders\.$/],
  ],
  [
    "a service whose times vary",
    100,
    system([service("api", "Orders", 10, 100, { jitter: 0.2, queue: { limit: 20 } })], [asks]),
    UNEVEN,
    ["Orders", TURNED_AWAY],
  ],
  [
    "a service with a database",
    // Twenty at a time, each 20 ms at work, 20 ms on the way and 60 ms in the database.
    200,
    system(
      [
        service("api", "Orders", 20, 20, { queue: { limit: 20 } }),
        node("db", "postgres", "Database", { latencyMs: 60, jitter: 0 }),
      ],
      [asks, edge("api", "db", "sync", waits)],
    ),
    PLAIN,
    ["Orders", TURNED_AWAY],
  ],
  [
    "a queue with a worker",
    50,
    system(
      [node("queue", "azure.service-bus.queue", "Queue"), service("worker", "Worker", 5, 100)],
      [edge("browser", "queue", "async"), edge("queue", "worker", "async")],
    ),
    SLOWLY,
    ["Queue", /^What waited there kept growing, to \d+ by the time the traffic ended\. Not keeping up: Worker\.$/],
  ],
  [
    "an API with a quota",
    50,
    system([node("api", "generic.external-api", "Partner", { latencyMs: 50, api: { quotas: [quota] } })], [asks]),
    PLAIN,
    ["Partner", TURNED_AWAY],
  ],
  [
    "a cache in front of a database",
    // Ten at a time, each 20 ms at work, 20 ms on the way and 10 ms in the cache. Once a second one asks the database.
    200,
    system(
      [
        service("api", "Catalog", 10, 20, { queue: { limit: 20 } }),
        node("cache", "generic.cache", "Cache", {
          latencyMs: 10,
          jitter: 0,
          cache: { rules: [], default: { ttlMs: 1000, keys: 1 } },
        }),
        node("db", "postgres", "Database", { latencyMs: 100, jitter: 0 }),
      ],
      [
        asks,
        edge("api", "cache", "sync", waits),
        edge("api", "db", "sync", { caller: { ...waits.caller, onMiss: "api-cache" } }),
      ],
    ),
    UNEVEN,
    ["Catalog", TURNED_AWAY],
  ],
];

function search(diagram: DiagramFile, ratePerSec: number) {
  const simulation: Simulation = {
    id: "s",
    title: "S",
    seed: 7,
    durationMs: 20_000,
    traffic: [{ id: "t", node: "browser", shape: { kind: "constant", ratePerSec, durationMs: 20_000 } }],
  };
  const steps = searchTraffic(diagram, simulation, { own: false, now: () => 0 });
  const played = new Map<number, Level>();
  let plan!: TryPlan;
  for (;;) {
    const { done, value } = steps.next();
    if (done) return { plan, played };
    if (value.kind === "plan") plan = value.plan;
    if (value.kind !== "played") continue;
    const { level, run } = value.next;
    const runs = [...(played.get(level) ?? [undefined, undefined])];
    runs[run] = value.reading;
    played.set(level, runs);
  }
}

it.each(SYSTEMS)("is right about %s", { timeout: 60_000 }, (name, perSec, diagram, answers, seen, barely) => {
  expect(validateDiagram(diagram).ok).toBe(true);
  for (const [i, part] of PARTS.entries()) {
    const { plan, played } = search(diagram, perSec * part);
    const { holds, fails, unsure, mixed, sure } = answerOf(plan, played);
    const at = (level?: number) => (level === undefined ? undefined : plan.levels[level]);
    const [low, high, unclear] = answers[i];
    const load = `${part * 100}%`;
    const [first, how] = (part === 1.03 && barely) || seen;
    expect([at(holds), at(fails), at(unsure), mixed, sure], load).toEqual([low, high, unclear, [], true]);
    // By arithmetic.
    expect(low * part, load).toBeLessThanOrEqual(1);
    expect(high * part, load).toBeGreaterThanOrEqual(1);
    const { headline, lines, notes } = tryWords(
      { status: "done", plan, played },
      (id) => diagram.nodes.find((n) => n.id === id)!.label,
      (id) => id === "queue",
      undefined,
    );
    const plainly = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
    expect(plainly(headline), load).toBe(`Measured: holds at ${low}×, not at ${high}×`);
    const about = plainly(notes.join(" "));
    if (process.env.EVERYDAY)
      console.log([name, load, plainly(headline), ...lines.map(plainly), "NOTES", about].join(" | "));
    expect(lines.length, load).toBe(2);
    expect(plainly(lines[0]), load).toMatch(new RegExp(`^First to give way: ${first}, [\\d.]+ s into the run\\.$`));
    expect(plainly(lines[1]), load).toMatch(how);
    // What doesn't keep up shows soon, at the latest when its queue is full.
    expect(Number(/([\d.]+) s into/.exec(plainly(lines[0]))![1]), load).toBeLessThan(15);
    if (unclear) expect(about, load).toContain(`At ${unclear}×, work had begun to pile up, but not enough to be sure.`);
    expect(about, load).not.toMatch(/by itself|at any traffic/);
  }
});
