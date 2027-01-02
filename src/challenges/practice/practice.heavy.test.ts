import { beforeAll, describe, expect, it } from "vitest";
import { examples, loadExample } from "../../examples";
import { eventWords } from "../../live/eventWords";
import "../../sim/cache/cacheRuntime";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../../live/controller";
import { nodeProblems } from "../../live/problems";
import { tellStory } from "../../live/storyFacts";
import { storyRequest } from "../../live/storyRequest";
import { createHeadlessRun } from "../../sim/headless";
import { observeEngineEvents } from "../../sim/engine";
import { FAULT_AT, OPENS_AT } from "../incident";
import { storyOf } from "./story";
import { measures } from "../measures";
import { causes, tryFaults, type Picture } from "./choose";
import { changesIn, offersIn } from "./offer";
import type { DiagramFile } from "../../model/types";
import { playPractice } from "./play";
import { allFaults, causeOf, LASTS, practiceRun, sameCause, sparedBy, type PracticeFault } from "./run";

// Nothing a person is given before they answer may hold the fault, in any diagram: the places on the page itself are in
// tests/e2e/practise-outage.spec.ts. And what the worker promised is what the panel then shows.

beforeAll(() => loadScaling());

const TELLS = /fault|rollout|deploy|timeline|marker|drill|link cut|slow down|five times|version going|rolling/i;
function keys(value: unknown, found = new Set<string>()): Set<string> {
  if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      keys(inner, found);
    }
  return found;
}

it.each(examples.map((e) => e.slug))(
  "%s: gives nothing away, and stays as it was",
  async (slug) => {
    const diagram = (await loadExample(slug))!;
    const before = JSON.stringify(diagram);
    const faults = allFaults(diagram);
    /** A component may be called "rollout", and then it is. (A routed request has a `marker` in any run.) */
    const ids = new Set([...diagram.nodes, ...diagram.edges].map((x) => x.id));
    /** What the diagram itself is called, and everything in it: a message may well be a "ChargerFault". */
    const names: string[] = [];
    JSON.parse(before, (_, value: unknown) => void (typeof value === "string" && value && names.push(value)));
    names.sort((a, b) => b.length - a.length);
    const unnamed = (text: string) => names.reduce((rest, name) => rest.replaceAll(name, ""), text);
    // One of each kind, where the most can be seen of it: at what most connections lead to.
    const into = new Map(diagram.nodes.map((n) => [n.id, diagram.edges.filter((e) => e.to === n.id).length]));
    const most = faults
      .filter((f) => f.kind !== "link")
      .sort((a, b) => into.get(b.node)! - into.get(a.node)!)
      .slice(0, 2);
    for (const fault of [...most, ...faults.filter((f) => f.kind === "link").slice(0, 1)]) {
      const { controller } = await playPractice(diagram, fault);
      const healthy = await playPractice(diagram);
      for (let second = 0; second < 5; second++) {
        const state = controller.getState();
        expect(state).toMatchObject({ simulation: null, running: null, run: null });
        // What a component is set to is what was drawn: a slowdown isn't in it.
        expect(state.configuration).toEqual(healthy.controller.getState().configuration);
        for (const snap of [state.snapshot, controller.snapshot()]) {
          expect([...keys(snap)].filter((key) => TELLS.test(key) && !ids.has(key) && key !== "marker")).toEqual([]);
          for (const node of Object.values(snap.nodes)) expect(node).toMatchObject({ status: "up", dropped: 0 });
          for (const event of snap.events) {
            expect(["status", "drop"]).not.toContain(event.kind);
            expect(unnamed(`${event.text} ${eventWords(event, "x")}`)).not.toMatch(TELLS);
          }
        }
        controller.advance(1_000);
        controller.publish();
      }
      controller.dispose();
      healthy.controller.dispose();
    }
    expect(JSON.stringify(diagram)).toBe(before);
  },
  60_000,
);

describe("what's offered", () => {
  // Small ones, with requests that wait, requests that don't, and messages.
  it.each(["notification-fanout", "kafka-order-pipeline", "vendor-edge-storefront", "serverless-burst-buffer"])(
    "%s: the panel's numbers leave the fault as the one cause",
    async (slug) => {
      const diagram = (await loadExample(slug))!;
      const offers = offersIn(diagram, [...tryFaults(diagram)]);
      expect(offers.length).toBeGreaterThan(3);
      for (const { fault, before, after } of offers) {
        const { controller, crossings } = await playPractice(diagram, fault);
        expect(controller.snapshot().time).toBe(OPENS_AT);
        const seen: Picture = Object.fromEntries(
          Object.keys(after).map((id) => [
            id,
            Object.fromEntries(
              measures(diagram, controller.getState(), crossings, id).map((m) => [m.key, Math.round(m.value)]),
            ),
          ]),
        );
        const promised = Object.fromEntries(
          Object.entries(after).map(([id, m]) => [
            id,
            Object.fromEntries(Object.entries(m).map(([key, value]) => [key, Math.round(value)])),
          ]),
        );
        expect(seen, JSON.stringify(fault)).toEqual(promised);
        const found = causes(diagram, seen, before);
        expect(found).toHaveLength(1);
        expect(sameCause(found[0], fault)).toBe(true);
        controller.dispose();
      }
      // No two of them may leave the same answer.
      for (const [i, a] of offers.entries())
        for (const b of offers.slice(i + 1)) expect(sameCause(a.fault, b.fault)).toBe(false);
    },
    120_000,
  );
});

// The engine counts what a cut connection loses as failures of the component it leads to, which never got it.
it.each(["optional-reviews", "slow-payment-provider", "retry-storm", "contoso-dmz"])(
  "%s: no component is blamed for what a cut connection kept from it",
  async (slug) => {
    const diagram = (await loadExample(slug))!;
    const cuts = offersIn(diagram, [...tryFaults(diagram)]).filter((o) => o.fault.kind === "link");
    expect(cuts.length).toBeGreaterThan(0);
    let blamed = 0;
    for (const { fault, after } of cuts) {
      const far = sparedBy(diagram, fault);
      if (!far) continue;
      expect(after[far].failed).toBe(0);
      // That hides nothing: it failed nothing of what did reach it.
      const run = createHeadlessRun(diagram, practiceRun(diagram, fault), { remaining: Infinity });
      let own = 0;
      const stop = observeEngineEvents(run.engine, (e) => {
        if (e.kind !== "fail" || e.nodeId !== far) return;
        if (e.text.endsWith("(link cut)")) blamed++;
        else own++;
      });
      run.step(LASTS - 1_000);
      stop();
      expect(own).toBe(0);
      for (const reveal of [false, true]) {
        const { controller, crossings } = await playPractice(diagram, fault, { reveal });
        for (let second = 0; second < 15; second++) {
          controller.advance(1_000);
          controller.publish();
          // The canvas flashes a component when these rise, and marks it red for the last ten seconds of them.
          expect(controller.snapshot().nodes[far]).toMatchObject({ failed: 0, dropped: 0 });
          const state = controller.getState();
          expect(measures(diagram, state, crossings, far).find((m) => m.key === "failed")?.value).toBe(0);
          expect(nodeProblems(state.snapshot.nodes[far]).map((p) => p.key)).not.toContain("failed");
        }
        controller.dispose();
      }
    }
    if (slug === "optional-reviews") expect(blamed).toBeGreaterThan(0);
  },
  120_000,
);

it("tells what followed in order, without what was going on before", async () => {
  const diagram = (await loadExample("retry-storm"))!;
  const read = (fault?: PracticeFault) => {
    const controller = new LiveController(diagram);
    controller.selectSimulation({ ...practiceRun(diagram, fault), durationMs: 60_000 });
    controller.setPlaying(true);
    for (let i = 0; i < 60; i++) controller.advance(1_000);
    controller.publish();
    const moments = tellStory(storyRequest(controller))!;
    controller.dispose();
    return moments;
  };
  const without = read();
  // So this can fail.
  expect(without.some((m) => m.atMs < FAULT_AT)).toBe(true);
  const offers = offersIn(diagram, [...tryFaults(diagram)]);
  expect(offers.length).toBeGreaterThan(0);
  for (const { fault } of offers) {
    const times = storyOf(fault, read(fault), without).map((m) => m.atMs);
    expect(times[0]).toBe(FAULT_AT);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  }
}, 120_000);

it("stops on the way when nobody waits for it", async () => {
  const diagram = (await loadExample("optional-reviews"))!;
  let seconds = 0;
  const { controller } = await playPractice(diagram, undefined, {
    pause: async () => void seconds++,
    stopped: () => seconds >= 3,
  });
  expect(controller.snapshot().time).toBe(3_000);
  controller.dispose();
});

// Ids come from the files people open.
it.each(["page", "reviews", "catalog", "views", "read-reviews"])(
  'a diagram in which "%s" has the id "__proto__" is practised like any other',
  async (id) => {
    const original = (await loadExample("optional-reviews"))!;
    const as = (x: string) => (x === id ? "__proto__" : x);
    const diagram: DiagramFile = {
      ...original,
      simulations: undefined,
      nodes: original.nodes.map((n) => ({ ...n, id: as(n.id) })),
      edges: original.edges.map((e) => ({ ...e, id: as(e.id), from: as(e.from), to: as(e.to) })),
    };
    const clean = () => Object.getOwnPropertyNames(Object.prototype).sort();
    const before = clean();
    // As they come out of a worker.
    const offers = offersIn(diagram, structuredClone([...tryFaults(diagram)]));
    const places = (all: typeof offers) => all.map((o) => causeOf(o.fault).at);
    expect(places(offers)).toEqual(places(offersIn(original, [...tryFaults(original)])).map(as));
    // Nothing is offered at the reviews under their own name either.
    expect(places(offers).includes("__proto__")).toBe(id !== "reviews");
    for (const { fault, before: usual, after } of offers) {
      expect(Object.keys(after)).toContain("__proto__");
      expect(changesIn(diagram, { fault, before: usual, after }).length).toBeGreaterThan(0);
      for (const reveal of [false, true]) {
        const { controller, crossings } = await playPractice(diagram, fault, { reveal });
        controller.advance(1_000);
        controller.publish();
        expect(measures(diagram, controller.getState(), crossings, "__proto__").length).toBeGreaterThan(0);
        controller.dispose();
      }
    }
    expect(clean()).toEqual(before);
    expect(({} as { failed?: number }).failed).toBeUndefined();
  },
  60_000,
);
