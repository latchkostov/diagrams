import { expect, it } from "vitest";
import type { DiagramFile, PlanningModel } from "../model/types";
import { createEngine } from "./engine";
import { assertLedgerInvariants, assertOutcomeInvariants, assertResourceInvariants } from "./resourceInvariants";

/** Orders through a topic to a function that fails half its attempts, keeps those, and calls a store that takes 500 ms. */
function design(
  revision: PlanningModel["revision"],
  latencyMs: number,
  retry: string,
  errorRate?: number,
): DiagramFile {
  const at = (x: number) => ({ x, y: 0 });
  const failing = errorRate === undefined ? { failureRate: 0.5 } : { api: { errorRate } };
  return {
    format: "diagrams/v2",
    title: "Retries in place",
    planning: { revision },
    nodes: [
      { id: "shop", stencil: "client.browser", label: "Shop", ...at(0), props: { ratePerSec: 20 } },
      { id: "orders", stencil: "azure.service-bus.topic", label: "Orders", ...at(300) },
      {
        id: "reader",
        stencil: "aws.lambda",
        label: "Reader",
        ...at(600),
        props: { latencyMs, retry, ...failing, concurrency: 200, replicas: 2, jitter: 0 },
      },
      { id: "store", stencil: "aws.dynamodb", label: "Store", ...at(900), props: { latencyMs: 500, jitter: 0 } },
    ],
    edges: [
      { id: "in", from: "shop", to: "orders" },
      { id: "out", from: "orders", to: "reader" },
      { id: "call", from: "reader", to: "store", kind: "sync" },
    ],
  };
}

function minute(d: DiagramFile, scale = 1) {
  const sim = createEngine({
    seed: 1,
    scale,
    maxParticles: 0,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
    verifyResources: assertResourceInvariants,
  });
  sim.load(d);
  sim.setTraffic(true);
  sim.step(60_000);
  const busy = sim.snapshot().nodes.reader.inFlight * scale;
  // Nothing new comes in: everything under way ends.
  sim.setTraffic(false);
  sim.step(20_000);
  return { busy, left: sim.snapshot().inSystem, reader: sim.snapshot().nodes.reader };
}

// About 20 messages/s for half a second each, so some ten are in work, whatever the reader does with its failures.
it.each<[PlanningModel["revision"], number, string]>([
  ["p3-w1", 0, "inplace"],
  ["p4-w2", 0, "inplace"],
  ["p4-w3", 0, "inplace"],
  ["p3-w1", 10, "inplace"],
  ["p3-w1", 0, "requeue"],
])("%s: a reader with %i ms of its own work and %s retries lets go of every message", (revision, latencyMs, retry) => {
  const { busy, left, reader } = minute(design(revision, latencyMs, retry));
  expect(busy).toBeLessThan(30);
  expect(left).toBe(0);
  expect(reader.failed).toBeGreaterThan(500);
});

it("also before requests wait, in larger dots, and when the failures are the function's own error rate", () => {
  expect(minute(design("p3", 0, "inplace")).left).toBe(0);
  expect(minute(design("p3-w1", 0, "inplace"), 10).left).toBe(0);
  expect(minute(design("p3-w1", 0, "inplace", 0.5)).left).toBe(0);
});
