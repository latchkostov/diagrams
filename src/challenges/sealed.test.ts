import { beforeAll, describe, expect, it } from "vitest";
import { cacheFixture } from "../lab/cacheFixture";
import { LiveController } from "../live/controller";
import { eventWords } from "../live/eventWords";
import type { Simulation } from "../model/types";
import "../sim/cache/cacheRuntime";
import { loadScaling } from "../sim/scalingBridge";
import { incidentRun, suspects } from "./incident";
import { incidents } from "./incidents";
import { playIncident, SealedController } from "./sealed";
import { TROUBLES } from "./types";

// Nothing a person can see, hear, open or copy before they've answered may hold the cause. The places are listed in
// docs/research/on-call-practice.md; those on the page itself are in tests/e2e/on-call.spec.ts.

beforeAll(() => loadScaling());
const cases = incidents.map((incident) => [incident.id, incident] as const);

/** Every key in `value`, however deep. */
function keys(value: unknown, found = new Set<string>()): Set<string> {
  if (value && typeof value === "object")
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      keys(inner, found);
    }
  return found;
}
/** A fault, a release or a simulation by any of the names the engine has for it. */
const TELLS = /fault|rollout|deploy|timeline|marker|drill|link cut|slow down|version going|rolling/i;

describe.each(cases)("%s", (_, incident) => {
  it("is a healthy diagram, with nothing in it that says otherwise", () => {
    const diagram = incident.start();
    expect(diagram.simulations).toBeUndefined();
    expect(JSON.stringify(diagram)).not.toMatch(TELLS);
  });

  it("keeps the fault out of everything Live is given, in every second of the run", async () => {
    const diagram = incident.start();
    const controller = new SealedController(diagram);
    controller.selectSimulation(incidentRun(incident));
    controller.setPlaying(true);
    const check = () => {
      const state = controller.getState();
      expect(state).toMatchObject({ simulation: null, running: null, run: null });
      for (const snap of [state.snapshot, controller.snapshot()]) {
        expect([...keys(snap)].filter((key) => TELLS.test(key))).toEqual([]);
        for (const event of snap.events) {
          expect(event.kind).not.toBe("status");
          expect(`${event.text} ${eventWords(event, "x")}`).not.toMatch(TELLS);
        }
      }
      // `configuration` is what each component is set to: as it was drawn, also where a slowdown works.
      expect(JSON.stringify(state.configuration)).not.toMatch(TELLS);
      for (const node of diagram.nodes)
        expect(state.configuration[node.id]?.latencyMs, node.id).toBe(node.props?.latencyMs);
    };
    check();
    for (let second = 0; second < 60; second++) {
      controller.advance(1_000);
      check();
      controller.publish();
      check();
    }
    expect(controller.snapshot().time).toBe(60_000);
  });

  it("shows it once it's found: from before the fault, with Live's own marks", async () => {
    const { controller } = await playIncident(incident, incident.start(), { reveal: true });
    expect(controller.snapshot().faults ?? []).toEqual([]);
    for (let i = 0; i < 10; i++) controller.advance(1_000);
    controller.publish();
    const { snapshot, run } = controller.getState();
    expect(run).not.toBeNull();
    const release = Object.values(snapshot.nodes).some((n) => n.rollout);
    expect(release || !!snapshot.faults?.length).toBe(true);
  });

  it("names the cause in no title, problem, hint or clue", () => {
    const diagram = incident.start();
    const { components, connections } = suspects(diagram);
    const cause = [...components, ...connections].find((s) => s.id === incident.cause.at)!;
    const { clues, hints } = incident;
    const said = [
      incident.title(),
      incident.problem(),
      ...hints.map((hint) => hint()),
      ...Object.values(clues.at).map((clue) => clue()),
      clues.lines(),
      ...components.filter((s) => s.id !== cause.id).map((s) => clues.others(s.name)),
    ];
    for (const text of said) expect(text).not.toContain(cause.name);
    // The address and the browser's storage have this.
    expect(incident.id).not.toMatch(new RegExp([cause.id, ...TROUBLES.filter((x) => x !== "slow")].join("|")));
  });

  it("has a clue for every wrong answer", () => {
    const { clues, cause } = incident;
    const { components, connections } = suspects(incident.start());
    const ids = [...components, ...connections].map((s) => s.id);
    expect(ids).toContain(cause.at);
    // Each clue is for something on the diagram, and never for the cause: that would say "not this, but this".
    for (const id of Object.keys(clues.at)) expect(ids).toContain(id);
    expect(Object.keys(clues.at)).not.toContain(cause.at);
  });
});

it("keeps a fault out of a cache's numbers too, for a case that has one", () => {
  const diagram = cacheFixture();
  const run: Simulation = {
    id: "cache",
    title: "Cache",
    seed: 1,
    durationMs: 60_000,
    traffic: [{ id: "readers", node: "source", shape: { kind: "constant", ratePerSec: 200, durationMs: 60_000 } }],
    timeline: [{ atMs: 2_000, action: { do: "fault", fault: { kind: "slow", node: "origin", factor: 5 } } }],
  };
  const play = (controller: LiveController) => {
    controller.selectSimulation(run);
    controller.setPlaying(true);
    for (let i = 0; i < 5; i++) controller.advance(1_000);
    controller.publish();
    return controller.getState().snapshot.nodes.cache.cacheDetails;
  };
  // The engine does say it, so this can fail.
  expect(play(new LiveController(diagram))?.sinceFault).toBeDefined();
  const sealed = play(new SealedController(diagram));
  expect(sealed).toBeDefined();
  expect([...keys(sealed)].filter((key) => TELLS.test(key))).toEqual([]);
});
