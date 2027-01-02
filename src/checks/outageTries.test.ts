import { describe, expect, it } from "vitest";
import { loadExample } from "../examples";
import { lostForGood, type Account } from "./outageDamage";
import { outageWords } from "./outageWords";
import { accounts, edge, node, seeded, sweep } from "../test/outages";
import type { DiagramFile } from "../model/types";

// Attempts that failed and were made again aren't lost messages: the row may not say so beside what didn't arrive.

/** Orders wait in a queue, and a worker that stores them gives up on a call after `deadlineMs`. */
const jobs = (deadlineMs: number): DiagramFile => ({
  format: "diagrams/v2",
  title: "Jobs",
  planning: { revision: "p4-w4" },
  nodes: [
    node("web", "client.browser", { ratePerSec: 10 }),
    node("jobs", "azure.service-bus.queue"),
    node("worker", "service.node", { latencyMs: 10, concurrency: 20, jitter: 0 }),
    node("db", "postgres"),
  ],
  edges: [
    edge("web", "jobs", "async"),
    edge("jobs", "worker", "async"),
    edge("worker", "db", "sync", { caller: { deadlineMs } }),
  ],
});
const cut = (deadlineMs: number) =>
  sweep(jobs(deadlineMs), { only: { kind: "connection", id: "worker-db" }, componentsOnly: false }).by("worker-db");
const lostIn = (o: ReturnType<typeof cut>) => outageWords(o, (id) => id).find((w) => w.key === "lost")!.text;

it("calls deliveries that worked in the end attempts that failed, not lost messages", () => {
  const o = cut(1000);
  expect(o).toMatchObject({ missing: 0, deadLettered: 0, waiting: 0, lost: 0 });
  expect(o.attempts).toBeGreaterThan(0);
  expect(lostIn(o)).toBe(`${o.attempts} attempts failed`);
});

it("does so too where some went to a dead-letter queue, which isn't lost either", () => {
  const o = cut(300);
  expect(o.deadLettered).toBeGreaterThan(0);
  expect(o.lost).toBe(0);
  expect(o.attempts).toBeGreaterThan(10 * o.deadLettered);
  expect(lostIn(o)).toMatch(/attempts failed$/);
});

it("calls them lost where each one is", () => {
  const o = sweep(jobs(1000)).by("jobs");
  expect(o).toMatchObject({ missing: 100, lost: 100 });
  expect(o.attempts).toBeUndefined();
  expect(lostIn(o)).toBe("100 messages lost");
});

it("never says that messages were lost where all of them arrived", async () => {
  const { outcomes } = sweep(await loadExample("shared-api-quotas"), { componentsOnly: false });
  const arrived = outcomes.filter((o) => o.missing === 0);
  expect(arrived.some((o) => o.attempts)).toBe(true);
  for (const o of arrived) expect(o.lost, o.node).toBe(0);
});

it("says so in an overloaded system too, where others get through in the place of those that fail", () => {
  const d = jobs(1000);
  d.nodes[2].props = { latencyMs: 100, concurrency: 2, jitter: 0.5, failureRate: 0.2 };
  d.edges[0].kind = "sync";
  for (let seed = 1; seed <= 5; seed++) {
    const { outcomes } = sweep(seeded(d, seed), { simulation: "s", componentsOnly: false });
    for (const o of outcomes) if (o.missing === 0) expect(o.lost, `${seed} ${o.node}`).toBe(0);
  }
});

type Lost = NonNullable<Account["lost"][number]>[number];
/** One message, and what of it was lost where. */
const account = (...lost: (Pick<Lost, "node"> & Partial<Lost>)[]) =>
  ({ lost: [lost.map((e) => ({ at: 8000, dots: 1, ...e }))] }) as unknown as Account;

it("counts a message once wherever it was lost, and leaves a failed call to its caller", () => {
  const db = { node: "db", call: true };
  // The store, the API that waited for it, and the visitor who waited for that.
  expect(lostForGood(account(db, db, { node: "api", call: true }, { node: "web" }))).toBe(1);
  // Nobody is left without an answer: it was tried again.
  expect(lostForGood(account(db, db))).toBe(0);
  // Two consumers lost their copies.
  expect(lostForGood(account({ node: "mail" }, { node: "audit" }))).toBe(1);
  // It was sent again, and got there.
  expect(lostForGood(account({ node: "mail", again: true }))).toBe(0);
  // Parts of a split one.
  expect(lostForGood(account({ node: "jobs", dots: 0.3 }, { node: "jobs", dots: 0.2 }))).toBe(0.5);
  // Monitoring that is down itself isn't asked.
  expect(lostForGood(account({ node: "log" }), (id) => id !== "log")).toBe(0);
});

describe("against the engine's own counters", () => {
  /** Orders at 20 a second go through services that each wait for the next one, down to a database. */
  const chain = (...through: string[]): DiagramFile => {
    const way = ["web", ...through, "db"];
    return {
      format: "diagrams/v2",
      title: "Orders",
      planning: { revision: "p4-w4" },
      nodes: [
        node("web", "client.browser", { ratePerSec: 20 }),
        ...through.map((id) => node(id, "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 })),
        node("db", "postgres"),
      ],
      edges: way.slice(1).map((to, i) => edge(way[i], to)),
    };
  };
  /** What each component counts as lost in one outage, over the run with nothing down. */
  const counted = (d: DiagramFile, down: string) => {
    const { play, normal } = accounts(d);
    const now = play(down);
    return (id: string) => Math.round(now.totals.get(id)!.lost - normal.totals.get(id)!.lost);
  };

  it.each([
    ["no caller but the source", "api", ["api"]],
    ["one caller that waits", "db", ["api"]],
    ["two callers that wait", "db", ["front", "api"]],
  ] as const)("counts an order once, with %s", (_, down, through) => {
    const d = chain(...through);
    const o = sweep(d).by(down);
    const lost = counted(d, down);
    // The source's own counter says how many of its orders got no answer. Everyone on the way counts them again.
    expect(o.lost).toBe(lost("web"));
    expect(Math.abs(o.lost - 201)).toBeLessThanOrEqual(1);
    expect(o).toMatchObject({ missing: 100 });
    expect(o.attempts).toBeUndefined();
    expect(lostIn(o)).toBe(`${o.lost} messages lost`);
    if (down === "db") for (const id of through) expect(lost(id), id).toBe(o.lost);
  });

  it("counts visitors who gave up while the work for them went on", async () => {
    const d = await loadExample("cache-stampede");
    const { plan, by } = sweep(d, { only: { kind: "component", id: "cdn" } });
    const { normal, play } = accounts(d);
    const now = play("cdn");
    const lost = now.totals.get("shoppers")!.lost - normal.totals.get("shoppers")!.lost;
    // Many of them did with nothing down too.
    expect(plan.baselineLoses).toBe(true);
    expect(lost).toBeGreaterThan(0);
    expect(by("cdn").lost).toBe(Math.round(lost));
  }, 30_000);

  it("counts an order that got no answer, though its e-mail ends in a dead-letter queue", () => {
    const d = jobs(300);
    // The API sends the job, and then can't save the order.
    d.nodes.push(
      node("api", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }),
      node("orders", "postgres"),
    );
    d.edges = [edge("web", "api"), edge("api", "jobs", "async"), edge("api", "orders"), ...d.edges.slice(1)];
    d.nodes.find((n) => n.id === "worker")!.props = { latencyMs: 10, concurrency: 20, jitter: 0, failureRate: 1 };
    const { normal, play } = accounts(d);
    const now = play("orders");
    expect(now.totals.get("jobs")!.deadLettered).toBeGreaterThan(0);
    const lost = now.totals.get("web")!.lost - normal.totals.get("web")!.lost;
    expect(lost).toBeGreaterThan(90);
    expect(sweep(d).by("orders").lost).toBe(Math.round(lost));
  });

  /** An API tells two services of each order, in a boundary that goes down. */
  const copies = (): DiagramFile => ({
    format: "diagrams/v2",
    title: "Copies",
    planning: { revision: "p4-w4" },
    groups: [{ id: "zone", label: "Zone", x: 0, y: 0, width: 400, height: 300 }],
    nodes: [
      node("web", "client.browser", { ratePerSec: 20 }),
      node("api", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }),
      { ...node("mail", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }), group: "zone" },
      { ...node("audit", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }), group: "zone" },
    ],
    edges: [edge("web", "api"), edge("api", "mail", "async"), edge("api", "audit", "async")],
  });

  it("counts a message once when each of two consumers loses its copy", () => {
    const { by } = sweep(copies(), { only: { kind: "boundary", id: "zone" }, componentsOnly: false });
    const both = by("zone");
    // Down together, each consumer loses as many as it does alone. The messages are the same ones.
    const alone = ["mail", "audit"].map((id) => [sweep(copies()).by(id).lost, counted(copies(), id)(id)]);
    for (const [lost, engine] of alone) expect(lost).toBe(engine);
    // The API still answers, which is the third place a message arrives in.
    expect(both.missing).toBe(67);
    expect(both.lost).toBe(alone[0][0]);
    expect(both.lost).toBe(alone[1][0]);
  });

  it("counts a copy that is lost while another branch is still on its way at the end", () => {
    const slow = { latencyMs: 1000, concurrency: 1, jitter: 0 };
    const d: DiagramFile = {
      ...chain("api"),
      nodes: [
        node("web", "client.browser", { ratePerSec: 20 }),
        node("api", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }),
        node("audit", "postgres"),
        node("queue", "azure.service-bus.queue"),
        node("worker", "service.node", slow),
      ],
      edges: [
        edge("web", "api"),
        edge("api", "audit", "async"),
        edge("api", "queue", "async"),
        edge("queue", "worker", "async"),
      ],
    };
    const o = sweep(d).by("audit");
    expect(o.lost).toBe(counted(d, "audit")("audit"));
    expect(o.lost).toBeGreaterThan(190);
    expect(o.attempts).toBeUndefined();
    // What waits in the queue while its worker is down is still to come, not lost.
    expect(sweep(d).by("worker").lost).toBeLessThanOrEqual(1);
  });

  /** A queue hands a job to a worker, which calls an API that sends an e-mail, and then a database. */
  const twice = (): DiagramFile => ({
    format: "diagrams/v2",
    title: "Twice",
    planning: { revision: "p4-w4" },
    groups: [{ id: "zone", label: "Zone", x: 0, y: 0, width: 400, height: 300 }],
    nodes: [
      node("web", "client.browser", { ratePerSec: 10 }),
      node("jobs", "azure.service-bus.queue"),
      node("worker", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }),
      node("api", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }),
      { ...node("mail", "service.node", { latencyMs: 10, concurrency: 50, jitter: 0 }), group: "zone" },
      { ...node("db", "postgres"), group: "zone" },
    ],
    edges: [
      edge("web", "jobs", "async"),
      edge("jobs", "worker", "async"),
      edge("worker", "api"),
      edge("worker", "db"),
      edge("api", "mail", "async"),
    ],
  });

  it("counts no e-mail that is sent again with the job, and gets there", () => {
    const o = sweep(twice(), { only: { kind: "boundary", id: "zone" }, componentsOnly: false }).by("zone");
    const alone = sweep(twice()).by("mail");
    expect(alone.lost).toBe(counted(twice(), "mail")("mail"));
    expect(alone.lost).toBeGreaterThan(90);
    expect(o.lost).toBeLessThan(alone.lost);
  });

  it("counts none when each is delivered again until it arrives", () => {
    const { missing, lost, attempts } = cut(1000);
    expect({ missing, lost }).toEqual({ missing: 0, lost: 0 });
    expect(attempts).toBeGreaterThan(0);
  });

  it.each(["built-in", "drawn"])("counts none that end in a dead-letter queue (%s), only the others", (kind) => {
    const d = jobs(300);
    if (kind === "drawn") {
      d.nodes.push(node("dead", "azure.service-bus.queue"));
      d.edges.push(edge("jobs", "dead", "async", { dlq: true }));
    }
    const o = sweep(d, { only: { kind: "connection", id: "worker-db" }, componentsOnly: false }).by("worker-db");
    expect(o.deadLettered).toBeGreaterThan(0);
    expect(o.lost).toBe(0);
    // The queue itself down loses what is sent to it, and that is on no dead-letter queue.
    expect(sweep(d).by("jobs")).toMatchObject({ lost: 100, deadLettered: 0 });
  });
});
