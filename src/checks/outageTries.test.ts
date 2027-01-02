import { expect, it } from "vitest";
import { loadExample } from "../examples";
import { lostForGood, type Account } from "./outageDamage";
import { outageWords } from "./outageWords";
import { edge, node, seeded, sweep } from "../test/outages";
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
  expect(o).toMatchObject({ missing: 0, deadLettered: 0, waiting: 0, tries: true });
  expect(lostIn(o)).toBe(`${o.lost} attempts failed`);
});

it("does so too where only some went to a dead-letter queue", () => {
  const o = cut(300);
  expect(o.deadLettered).toBeGreaterThan(0);
  expect(o.lost).toBeGreaterThan(10 * o.deadLettered);
  expect(lostIn(o)).toMatch(/attempts failed$/);
});

it("calls them lost where each one is", () => {
  const o = sweep(jobs(1000)).by("jobs");
  expect(o).toMatchObject({ missing: 100, lost: 100 });
  expect(o.tries).toBeUndefined();
  expect(lostIn(o)).toBe("100 messages lost");
});

it("never says that messages were lost where all of them arrived", async () => {
  const { outcomes } = sweep(await loadExample("shared-api-quotas"), { componentsOnly: false });
  const arrived = outcomes.filter((o) => o.missing === 0 && o.lost);
  expect(arrived.length).toBeGreaterThan(0);
  for (const o of arrived) expect(o.tries, o.node).toBe(true);
});

it("says so in an overloaded system too, where others get through in the place of those that fail", () => {
  const d = jobs(1000);
  d.nodes[2].props = { latencyMs: 100, concurrency: 2, jitter: 0.5, failureRate: 0.2 };
  d.edges[0].kind = "sync";
  for (let seed = 1; seed <= 5; seed++) {
    const { outcomes } = sweep(seeded(d, seed), { simulation: "s", componentsOnly: false });
    for (const o of outcomes) if (o.missing === 0 && o.lost) expect(o.tries, `${seed} ${o.node}`).toBe(true);
  }
});

/** One message that failed at these, and arrived in "db" so many times; handled only where it says. */
const account = (lost: string[], arrived: number, handled: string[] = []) =>
  ({
    arrived: [arrived ? [{ at: 9000, dots: arrived, node: "db" }] : undefined],
    lost: [lost.map((node) => ({ at: 8000, dots: 1, node }))],
    handled: new Map(handled.map((node) => [node, [8500]])),
    done: [9000],
  }) as unknown as Account;

it("counts a message once wherever it failed, however often, and only if it didn't get there", () => {
  const normal = account([], 1, ["api", "db"]);
  expect(lostForGood(account(["db", "db", "api"], 0), normal)).toBe(2);
  expect(lostForGood(account(["db", "db"], 1, ["db"]), normal)).toBe(0);
  // Another of two that do the same took it.
  expect(lostForGood(account(["db-a"], 1, ["db-b"]), normal)).toBe(0);
  // A broker that took it in, and gave up on it later.
  expect(lostForGood({ ...account(["jobs"], 0), handled: new Map([["jobs", [1000]]]) }, normal)).toBe(1);
  // Still on its way: held up.
  expect(lostForGood({ ...account(["db"], 0), done: [undefined] }, normal)).toBe(0);
  // A copy for a topic nobody reads never counts as missing, and is lost all the same.
  expect(lostForGood(account(["log"], 1, ["db"]), normal, (id) => id !== "log")).toBe(1);
});
