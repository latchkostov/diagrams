import { readFileSync } from "node:fs";
import fc from "fast-check";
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
function lines(name: string): { events: SimEvent[]; names: Map<string, string> } {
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
  return { events: [...found.values()], names: new Map(diagram.nodes.map((n) => [n.id, n.label])) };
}

/** The node each line below is about: its name is what the line starts with. */
const nameOf = (e: SimEvent) => e.text.slice(0, e.text.indexOf(` ${e.kind} `));
const say = (e: SimEvent, label = nameOf(e)) => eventWords(e, getLocale(), label);
const pseudo = async () => {
  state.l = "en-XA";
  state.c = (await catalogs["en-XA"]()).default as Catalog;
};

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
  ...[
    "it is down",
    "a call it makes timed out",
    "it shed the request",
    "throttled",
    "timed out",
    "breaker open",
    "failed",
  ].map((why) => event("fallback", `Orders fallback GET /orders #42 (Reviews (EU): ${why})`, 42)),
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

/** The engine's own codes and property names, and what people read instead. */
const REASONS: [SimEvent, string][] = (
  [
    ["route-not-found", "no route matches"],
    ["route-no-eligible-target", "no eligible connection"],
    ["unknown endpoint", "unknown endpoint"],
    ["invalid admission data", "invalid admission data"],
    ["conflicting shared quota", "conflicting shared quota"],
    ["unknown shared allocation", "unknown shared allocation"],
    ["unknown inputTokens cost", "unknown input token cost"],
    ["tpm: outputTokens", "tpm: output tokens"],
    ["rpm: requests", "rpm: requests"],
  ] as const
).map(([code, words]) => [
  event("reject", `API reject GET /orders #42 (${code})`, 42),
  `API reject GET /orders #42 (${words})`,
]);
const reason = (line: string) => line.slice(line.lastIndexOf("(") + 1, -1);

it("says every line in English exactly as the engine wrote it", () => {
  for (const e of SHAPES) expect(say(e)).toBe(e.text);
});

it("leaves no English in another language, only names and identifiers", async () => {
  await pseudo();
  for (const e of [...SHAPES, ...REASONS.map(([e]) => e)]) {
    const line = say(e);
    expect(line, e.text).toMatch(/^\[.*\]$/s);
    // The part in brackets is a message of its own.
    if (e.text.endsWith(")")) expect(line, e.text).toContain("([");
  }
});

it("reads the lines real runs write", () => {
  for (const name of [
    "kafka-order-pipeline",
    "api-route-table",
    "cache-stampede",
    "azure-service-bus-integration",
    "optional-reviews",
  ]) {
    const { events, names } = lines(name);
    const said = new Map(REASONS.map(([e, line]) => [reason(e.text), reason(line)]));
    for (const e of events) {
      const known = said.get(reason(e.text));
      expect(eventWords(e, "en", names.get(e.nodeId))).toBe(known ? e.text.replace(reason(e.text), known) : e.text);
    }
  }
});

it("says the engine's codes in words", () => {
  for (const [e, line] of REASONS) expect(say(e)).toBe(line);
});

it("takes a name that holds the engine's own words as a name", async () => {
  await pseudo();
  const line = (e: SimEvent, label: string) => say(e, label).replace(/[[\]]/g, "");
  const same = (e: SimEvent, label: string, plain: SimEvent, plainLabel: string, swap: [string, string][]) =>
    expect(line(e, label)).toBe(swap.reduce((text, [from, to]) => text.replace(from, to), line(plain, plainLabel)));
  same(
    event("status", "Payment status (eu) status (down)"),
    "Payment status (eu)",
    event("status", "N status (down)"),
    "N",
    [["N", "Payment status (eu)"]],
  );
  same(
    event("fail", "Orders fail fast fail A #7 (attempt 2)", 7),
    "Orders fail fast",
    event("fail", "N fail A #7 (attempt 2)", 7),
    "N",
    [["N", "Orders fail fast"]],
  );
  same(event("deliver", "N deliver Order #1 (down) #1", 1), "N", event("deliver", "N deliver M #1", 1), "N", [
    ["M #1", "Order #1 (down) #1"],
  ]);
  const opened = (from: string, to: string) =>
    event("status", `${from} status (${from} → ${to} breaker opened (62% failing over 10 s))`);
  for (const [from, to] of [
    ["Auth", "Pay → DB"],
    ["Auth → Pay", "DB"],
    ["Auth", "Pay breaker closed"],
  ])
    same(opened(from, to), from, opened("N", "T"), "N", [
      ["N", from],
      ["N", from],
      ["T", to],
    ]);
});

it("keeps the engine's line for a node renamed or removed since", async () => {
  await pseudo();
  const e = event("fail", "Orders fail OrderPlaced #42 (attempt 2)", 42);
  expect(say(e, "Purchases")).toBe(e.text);
  expect(eventWords(e, getLocale())).toBe(e.text);
});

it("tells apart two events that share one text", async () => {
  await pseudo();
  const text = "Orders fail retry A #7 (attempt 2)";
  const failed = event("fail", text, 7);
  const retried = event("retry", text, 7);
  expect(say(failed, "Orders")).not.toBe(say(retried, "Orders fail"));
  expect(say(retried, "Orders fail")).toContain("Orders fail");
});

// Names built from what the engine itself writes, so every wrong place to cut a line turns up.
const piece = fc.constantFrom(
  ...[
    "Orders",
    "status",
    "fail",
    "retry",
    "deliver",
    "drop",
    "block",
    "(down)",
    "(attempt 2)",
    "(link cut)",
    "#42",
    "→",
  ],
  ...[
    "breaker opened",
    "breaker closed",
    "deny rule to",
    "a call it makes timed out",
    "fallback",
    "attempt 2/3 after 200 ms,",
    "3 deliveries",
    "timed out",
    "(",
    ")",
    ":",
  ],
);
const name = fc.array(piece, { minLength: 1, maxLength: 5 }).map((parts) => parts.join(" "));
/** The other node's name comes in the brackets, where " #42 (" would read as the message's own id: nothing can tell. */
const other = name.filter((n) => !n.includes("#42"));

it("cuts a line at the right place whatever the names are", async () => {
  await pseudo();
  const cases: [SimEventKind, ((to: string, from: string) => string) | undefined, boolean][] = [
    ["inject", undefined, true],
    ["deliver", undefined, true],
    ["fail", () => "attempt 2", true],
    ["fail", () => "link cut", true],
    ["retry", (to) => `${to}: attempt 2/3 after 200 ms, 503`, true],
    ["deadletter", () => "3 deliveries; built-in dead-letter queue", true],
    ["drop", () => "skipped after 5 deliveries; offset committed", true],
    ["reject", () => "route-not-found", true],
    ["block", (to) => `deny rule to ${to}`, true],
    ["fallback", (to) => `${to}: a call it makes timed out`, true],
    ["status", () => "down", false],
    ["status", (to, from) => `${from} → ${to} breaker testing`, false],
    ["status", (to, from) => `${from} → ${to} breaker opened (62% failing over 10 s)`, false],
  ];
  const text = (from: string, kind: string, type: string, to: string, detail: (typeof cases)[number][1], id: boolean) =>
    `${from} ${kind}${id ? ` ${type} #42` : ""}${detail ? ` (${detail(to, from)})` : ""}`;
  fc.assert(
    fc.property(name, name, other, fc.constantFrom(...cases), (from, type, to, [kind, detail, id]) => {
      const of = (a: string, b: string, c: string) =>
        say(event(kind, text(a, kind, b, c, detail, id), id ? 42 : undefined), a);
      // Stand-ins no phrase and no pseudo letter can be mistaken for, then the names in their place.
      const expected = of("⟦a⟧", "⟦b⟧", "⟦c⟧")
        .replaceAll("⟦a⟧", () => from)
        .replaceAll("⟦b⟧", () => type)
        .replaceAll("⟦c⟧", () => to);
      expect(of(from, type, to).replace(/[~·]/g, "")).toBe(expected.replace(/[~·]/g, ""));
    }),
    { numRuns: 1500 },
  );
});
