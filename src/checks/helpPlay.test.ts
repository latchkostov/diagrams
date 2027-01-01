import { expect, it } from "vitest";
import { applyOps } from "../ai/ops";
import type { DiagramFile, Simulation } from "../model/types";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { edge, fast, node } from "../test/outages";
import { buildContext } from "./context";
import { helpChanges, withChange } from "./helpChanges";
import { helpDifference, pairsOf, type HelpKind, type HelpTried } from "./helpPlan";
import { playHelp, type HelpEnd, type HelpOptions } from "./helpPlay";

const SIM: Simulation = { id: "own", title: "", traffic: [] };
/** Shoppers ask the shop, which asks the stock service: ten requests a second. */
const shop = (
  caller?: Record<string, unknown>,
  stock: Record<string, unknown> = fast,
  over: Partial<DiagramFile> = {},
): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p4-w4" },
    nodes: [
      node("shoppers", "client.browser", { ratePerSec: 10 }),
      node("shop", "service.node", fast),
      node("stock", "service.node", stock),
    ],
    edges: [edge("shoppers", "shop"), edge("shop", "stock", "sync", caller ? { caller } : undefined)],
    ...over,
  }) as unknown as DiagramFile;

const choose = (d: DiagramFile, sim = SIM, id = "stock") => helpChanges(buildContext(d), id, sim);
const kinds = (d: DiagramFile, sim = SIM, id = "stock") => choose(d, sim, id).changes.map((c) => c.kind);
const skipped = (d: DiagramFile, sim = SIM) =>
  Object.fromEntries(choose(d, sim).skipped.map(({ kind, why }) => [kind, why]));

function play(d: DiagramFile, opts: Partial<HelpOptions> = {}) {
  const it = playHelp(d, { node: "stock", wallMs: Infinity, ...opts });
  const tried = { choice: { changes: [], skipped: [] }, before: [], after: {} } as unknown as {
    choice: HelpTried["choice"];
    before: NonNullable<HelpTried["before"][number]>[];
    after: Partial<Record<HelpKind, NonNullable<HelpTried["before"][number]>[]>>;
  };
  let end: HelpEnd;
  for (;;) {
    const next = it.next();
    if (next.done) {
      end = next.value;
      break;
    }
    const step = next.value;
    if (step.kind === "choice") tried.choice = step.choice;
    if (step.kind === "before") tried.before[step.run] = step.outcome;
    if (step.kind === "after") (tried.after[step.change] ??= [])[step.run] = step.outcome!;
  }
  return { ...tried, end, did: (kind: HelpKind) => helpDifference(pairsOf(tried, kind)!) };
}

it("tries all six on a bare call to a service, in the order a request meets them", () => {
  expect(kinds(shop())).toEqual(["timeout", "retry", "breaker", "fallback", "replicas", "queue"]);
  expect(choose(shop()).skipped).toEqual([]);
  const by = Object.fromEntries(choose(shop()).changes.map((c) => [c.kind, c]));
  expect(by.timeout.edits).toEqual([{ id: "shop-stock", props: { caller: { deadlineMs: by.timeout.value } } }]);
  expect(by.replicas).toMatchObject({ edits: [{ id: "stock", props: { replicas: 2 } }], value: 2 });
  expect(by.retry).toMatchObject({ repeats: true, edits: [{ props: { caller: { retry: { budget: {} } } } }] });
});

it("leaves alone what is set, and keeps it beside what it adds", () => {
  const set = { deadlineMs: 700, breaker: {} };
  expect(skipped(shop(set))).toMatchObject({ timeout: "set", breaker: "set" });
  const fallback = choose(shop(set)).changes.find((c) => c.kind === "fallback")!;
  expect(fallback.edits[0].props).toEqual({ caller: { ...set, fallback: {} } });
  expect(skipped(shop(undefined, { ...fast, queue: { limit: 5 } }))).toMatchObject({ queue: "set" });
  expect(choose(autoscalingFixture(), SIM, "worker").skipped).toContainEqual({ kind: "replicas", why: "scales" });
});

it("says when a change is only for some of the calls", () => {
  const d = shop({ breaker: {} });
  d.nodes.push(node("admin", "service.node", fast));
  d.edges.push(edge("admin", "stock"));
  const by = Object.fromEntries(choose(d).changes.map((c) => [c.kind, c]));
  expect(by.breaker).toMatchObject({ some: true, edits: [{ id: "admin-stock" }] });
  expect(by.fallback.edits).toHaveLength(2);
  expect(by.fallback).not.toHaveProperty("some");
});

it("puts a limit on retries that have none, and changes nothing else about them", () => {
  const retry = { maxAttempts: 5, backoffMs: 50, retryOn: ["transient"] };
  const change = choose(shop({ retry })).changes.find((c) => c.kind === "retry")!;
  expect(change.limitOnly).toBe(true);
  expect(change.edits[0].props.caller).toEqual({ retry: { ...retry, budget: { percent: 20, minPerSec: 10 } } });
  expect(skipped(shop({ retry: { ...retry, budget: { percent: 10 } } })).retry).toBe("set");
});

it("doesn't repeat what isn't safe to repeat, nor try what the model doesn't play", () => {
  expect(
    skipped(shop({ retry: { maxAttempts: 1, backoffMs: 50, retryOn: ["transient"], idempotent: false } })).retry,
  ).toBe("unsafe");
  const old = (revision?: string) => shop(undefined, fast, { planning: revision ? { revision } : undefined } as never);
  expect(skipped(old())).toMatchObject({ timeout: "model", retry: "model", breaker: "model", fallback: "model" });
  expect(kinds(old())).toEqual(["replicas"]);
  expect(kinds(old("p3-w1"))).toEqual(["timeout", "replicas"]);
});

it("leaves out what the saved simulation sets itself: an edit of the diagram wouldn't show", () => {
  const sim = {
    ...SIM,
    setup: { edges: { "shop-stock": { caller: { breaker: null } } }, props: { stock: { replicas: 3 } } },
  } as unknown as Simulation;
  expect(skipped(shop(), sim)).toEqual({ breaker: "simulation", replicas: "simulation" });
});

it("changes a database's calls, but doesn't run one more of a hosted one, and has nothing for a topic", () => {
  const d = shop();
  d.nodes[2] = node("stock", "aws.dynamodb");
  expect(kinds(d)).not.toContain("replicas");
  const topic = shop();
  topic.nodes[2] = node("stock", "kafka.topic");
  topic.edges[1] = edge("shop", "stock", "async");
  expect(choose(topic)).toEqual({ changes: [], skipped: [] });
});

it("plays exactly what Try it makes of the diagram", () => {
  const d = shop({ deadlineMs: 700 });
  for (const change of choose(d).changes) {
    const made = applyOps(
      d,
      change.edits.map(({ id, props }) => ({ op: "update", target: id, props })),
    );
    expect(made.ok, change.kind).toBe(true);
    if (!made.ok) continue;
    const props = (f: DiagramFile) => [...f.nodes, ...f.edges].map((x) => [x.id, x.props ?? {}]);
    expect(props(made.diagram), change.kind).toEqual(props(withChange(d, change)));
  }
});

// Ten requests a second for the ten seconds the stock service is down: 100 of them, each asked once and refused at once.
// Only a fallback can answer them: a retry waits at most a few hundred milliseconds, and nothing else answers anything.
it("gets the answer that is known in advance", { timeout: 30_000 }, () => {
  const { before, did, after, end } = play(shop());
  expect(end).toBe("complete");
  expect(before.map((o) => o.missing)).toEqual([100, 100]);
  expect(did("fallback")).toMatchObject({ share: -1, recovery: 0 });
  expect(after.fallback!.map((o) => o.missing)).toEqual([0, 0]);
  expect(Math.abs(did("fallback").standIns - 100)).toBeLessThanOrEqual(1);
  for (const kind of ["timeout", "retry", "replicas", "queue"] as const)
    expect(did(kind), kind).toMatchObject({ share: 0, recovery: 0, standIns: 0 });
  expect(did("breaker")).toMatchObject({ share: 0, standIns: 0 });
});

it("shows a change that makes it worse: a limit on retries that would have outlasted the outage", () => {
  const retry = { maxAttempts: 6, backoffMs: 4000, strategy: "fixed", jitter: 0, retryOn: ["transient"] };
  const d = shop({ retry });
  // Forty a second ask again every four seconds until it's back. The limit lets through ten a second and a few more.
  d.nodes[0].props = { ratePerSec: 40 };
  d.nodes[1].props = { latencyMs: 10, concurrency: 2000 };
  const { before, did } = play(d, { done: ["timeout", "breaker", "fallback", "replicas", "queue"] });
  expect(before[0].missing).toBeLessThan(10);
  expect(did("retry").share).toBe(1);
});

it("stops when its time is up, with every change so far complete", () => {
  let now = 0;
  const { after, end } = play(shop(), { wallMs: 400, now: () => now++ });
  expect(end).toBe("time");
  for (const runs of Object.values(after).slice(0, -1)) expect(runs).toHaveLength(2);
});

it("goes on with what wasn't tried, and says when nothing reaches the component", () => {
  const rest = play(shop(), { done: ["timeout", "retry", "breaker", "replicas", "queue"] });
  expect(Object.keys(rest.after)).toEqual(["fallback"]);
  const idle = shop();
  idle.nodes.push(node("spare", "service.node", fast));
  idle.nodes.push(node("batch", "service.node", fast));
  idle.edges.push(edge("batch", "spare"));
  expect(play(idle, { node: "spare" }).end).toBe("traffic");
});
