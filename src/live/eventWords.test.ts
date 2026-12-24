import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { catalogs } from "virtual:i18n/catalogs";
import { getLocale } from "../i18n";
import { state, type Catalog } from "../i18n/core";
import type { DiagramFile } from "../model/types";
import { observeEngineEvents } from "../sim/engine";
import type { SimEvent, SimEventKind } from "../sim/types";
import { LiveController } from "./controller";
import { eventWords } from "./eventWords";

afterEach(() => {
  state.l = "en";
  state.c = undefined;
});

/** Every distinct line a saved simulation logs: numbers, node names and message types vary, the shape doesn't. */
function lines(name: string): SimEvent[] {
  const diagram = JSON.parse(readFileSync(`src/examples/${name}.json`, "utf8")) as DiagramFile;
  const found = new Map<string, SimEvent>();
  const controller = new LiveController(diagram);
  const engine = (controller as unknown as { engine: Parameters<typeof observeEngineEvents>[0] }).engine;
  for (const simulation of diagram.simulations ?? []) {
    controller.selectSimulation(simulation);
    const stop = observeEngineEvents(engine, (e) => found.set(`${e.kind} ${e.text.replace(/\d+/g, "0")}`, e));
    controller.setPlaying(true);
    for (let i = 0; i < 1500 && !controller.getState().run?.done; i++) {
      if (controller.getState().run?.waiting) controller.resume();
      controller.advance(20);
      controller.publish();
    }
    stop();
  }
  controller.dispose();
  return [...found.values()];
}

const event = (kind: SimEventKind, text: string, messageId?: number): SimEvent => ({
  time: 0,
  kind,
  nodeId: "a",
  text,
  ...(messageId === undefined ? {} : { messageId }),
});

/** One of each line the engine can write (src/sim/engine.ts, src/sim/engine). */
const SHAPES = [
  event("inject", "Orders API inject OrderPlaced #1", 1),
  event("deliver", "Orders deliver OrderPlaced #42", 42),
  event("process", "Orders (EU) process Order Placed #42", 42),
  event("fail", "Orders fail OrderPlaced #42 (attempt 2)", 42),
  event("fail", "Orders fail OrderPlaced #42 (link cut)", 42),
  event("retry", "Orders retry OrderPlaced #42 (attempt 1)", 42),
  event("retry", "Orders retry OrderPlaced #42 (Payments: attempt 2/3 after 200 ms, 503)", 42),
  event("retry", "Orders retry OrderPlaced #42 (Payments: attempt 2/3 after 200 ms, timed out)", 42),
  event("deadletter", "Orders deadletter OrderPlaced #42 (3 deliveries)", 42),
  event("deadletter", "Orders deadletter OrderPlaced #42 (1 deliveries; built-in dead-letter queue)", 42),
  event("drop", "Orders drop OrderPlaced #42 (node down)", 42),
  event("drop", "Orders drop OrderPlaced #42 (processing failed)", 42),
  event("drop", "Orders drop OrderPlaced #42 (delivery limit; no DLQ edge)", 42),
  event("drop", "Orders drop OrderPlaced #42 (skipped after 1 delivery; offset committed)", 42),
  event("drop", "Orders drop OrderPlaced #42 (skipped after 5 deliveries; offset committed)", 42),
  event("reject", "Orders reject OrderPlaced #42 (concurrency)", 42),
  event("reject", "Orders reject OrderPlaced #42 (shed: queue full)", 42),
  event("reject", "Orders reject OrderPlaced #42 (shed: waited too long)", 42),
  event("block", "Orders block OrderPlaced #42 (deny rule to Payments (EU))", 42),
  event("status", "Orders status (paused)"),
  event("status", "Orders status (up)"),
  event("status", "Orders status (down)"),
  event("status", "Orders status (failing over to the standby (1 of 2 units left))"),
  event("status", "Orders status (Orders → Payments breaker opened (62% failing over 10 s))"),
  event("status", "Orders status (Orders → Payments breaker opened (probes inconclusive))"),
  event("status", "Orders status (Orders → Payments breaker testing)"),
  event("status", "Orders status (Orders → Payments breaker closed)"),
  event("status", "Orders status (continuous traffic budget reached; restart to continue)"),
  event("status", "Orders status (Retries capped at 10 attempts per call)"),
  event("status", "Orders status OrderPlaced #42 (call depth limit)", 42),
  event("status", "Orders status (cache purge)"),
  event("status", "Orders status (cache deploy)"),
];

it("says every line in English exactly as the engine wrote it", () => {
  for (const e of SHAPES) expect(eventWords(e, getLocale())).toBe(e.text);
});

it("leaves no English in another language, only names and identifiers", async () => {
  state.l = "en-XA";
  state.c = (await catalogs["en-XA"]()).default as Catalog;
  for (const e of SHAPES) {
    const line = eventWords(e, getLocale());
    expect(line, e.text).toMatch(/^\[.*\]$/s);
    // The part in brackets is a message of its own.
    if (e.text.endsWith(")")) expect(line, e.text).toContain("([");
  }
});

it("reads the lines real runs write", () => {
  for (const name of ["kafka-order-pipeline", "api-route-table", "cache-stampede", "azure-service-bus-integration"])
    for (const e of lines(name)) expect(eventWords(e, "en")).toBe(e.text);
});
