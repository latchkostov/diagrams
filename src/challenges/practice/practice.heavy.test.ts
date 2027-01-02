import { beforeAll, describe, expect, it } from "vitest";
import { examples, loadExample } from "../../examples";
import { eventWords } from "../../live/eventWords";
import "../../sim/cache/cacheRuntime";
import { loadScaling } from "../../sim/scalingBridge";
import { OPENS_AT } from "../incident";
import { measures } from "../measures";
import { playSealed } from "../sealed";
import { causes, tryFaults, type Picture } from "./choose";
import { offersIn } from "./offer";
import { allFaults, practiceRun, sameCause } from "./run";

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
      const { controller } = await playSealed(diagram, practiceRun(diagram, fault), { losses: false });
      const healthy = await playSealed(diagram, practiceRun(diagram), { losses: false });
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
      const offers = offersIn([...tryFaults(diagram)]);
      expect(offers.length).toBeGreaterThan(3);
      for (const { fault, before, after } of offers) {
        const { controller, crossings } = await playSealed(diagram, practiceRun(diagram, fault), { losses: false });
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
