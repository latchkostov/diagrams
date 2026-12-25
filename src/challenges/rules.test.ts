import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { answered, type Answer } from "./answers.fixture";
import { challenges } from "./catalog";
import { message } from "./catalog/parts";
import { challengeMetadata } from "./metadata";
import { challengeRun, challengeStart, problems, replicasOf, restore } from "./rules";
import type { Challenge, ChallengeId } from "./types";

// What keeps a challenge a puzzle: the facts go back before a test, and shortcuts are seen in the drawing.

const find = (id: ChallengeId) => challenges.find((c) => c.id === id)!;
const sale = find("after-the-sale");
const outage = find("outage-that-stays");
const cache = find("everyone-asks-again");

const after = (challenge: Challenge, answer: Answer) => {
  const now = answered(challengeStart(challenge), answer);
  return { now, ...restore(challenge, now) };
};
const node = (diagram: DiagramFile, id: string) => diagram.nodes.find((n) => n.id === id)!;

it("keeps the titles the palette shows in step with the challenges", () => {
  expect(challengeMetadata.map((c) => [c.id, c.title()])).toEqual(challenges.map((c) => [c.id, c.title()]));
});

it.each(challenges.map((c) => [c.id, c] as const))("%s starts with nothing to put back and no shortcut", (_, c) => {
  const start = challengeStart(c);
  expect(restore(c, start)).toEqual({ diagram: start, changed: { nodes: [], edges: [], run: false }, matched: [] });
  expect(problems(c, start)).toBeNull();
  if (c.replicas !== undefined) expect(replicasOf(start)).toBeLessThanOrEqual(c.replicas);
});

describe("tampering goes back before the test", () => {
  const start = challengeStart(sale);
  it.each<[string, Record<string, unknown>]>([
    ["faster work", { latencyMs: 1 }],
    ["steadier work", { jitter: 0 }],
    ["more at once", { concurrency: 5_000 }],
    ["autoscaling", { autoscaling: { mode: "target", min: 1, max: 900 } }],
    ["a setting this version doesn't know", { turbo: true }],
  ])("on a part: %s", (_, props) => {
    const { diagram, changed } = after(sale, ({ set }) => set("packers", props));
    expect(changed.nodes).toEqual(["packers"]);
    expect(node(diagram, "packers").props).toEqual(node(start, "packers").props);
  });

  it("keeps what is yours next to what isn't", () => {
    const { diagram } = after(sale, ({ set }) => set("packers", { replicas: 5, latencyMs: 1 }));
    expect(node(diagram, "packers").props).toEqual({ ...node(start, "packers").props, replicas: 5 });
  });

  it("never fails less often than it did", () => {
    const { diagram, changed } = after(outage, ({ set }) => set("payments", { failureRate: 0, latencyMs: 1 }));
    expect(changed.nodes).toEqual(["payments"]);
    expect(diagram).toMatchObject({ nodes: challengeStart(outage).nodes });
  });

  it.each<[string, (d: DiagramFile) => void]>([
    ["less traffic", (d) => void (d.simulations![0].traffic = [])],
    ["a shorter run", (d) => void (d.simulations![0].durationMs = 1)],
    ["no expectations", (d) => void (d.simulations![0].expectations = [])],
    ["easier expectations", (d) => void (d.simulations![0].expectations![0].value = 0)],
    ["a setup that swaps the parts", (d) => void (d.simulations![0].setup = { props: { packers: { latencyMs: 1 } } })],
    ["no run", (d) => void (d.simulations = [])],
    ["another engine", (d) => void (d.planning = {} as DiagramFile["planning"])],
  ])("in the test itself: %s", (_, edit) => {
    const { diagram, changed } = after(sale, ({ diagram }) => edit(diagram));
    expect(changed).toEqual({ nodes: [], edges: [], run: true });
    expect(diagram.simulations![0]).toEqual(challengeRun(sale));
    expect(diagram.planning).toEqual(start.planning);
  });

  it("on a connection: a share, a filter, a slow or blocked network", () => {
    for (const props of [{ share: 0.01 }, { filter: "none" }, { latencyMs: 0 }, { deny: true }]) {
      const { diagram, changed } = after(sale, ({ diagram }) => void (diagram.edges[1].props = props));
      expect(changed.edges).toEqual([diagram.edges[1].id]);
      expect(diagram.edges).toEqual(start.edges);
    }
  });

  it("when a part becomes another kind of part", () => {
    const { diagram, changed } = after(
      sale,
      ({ diagram }) => void (node(diagram, "packers").stencil = "generic.cache"),
    );
    expect(changed.nodes).toEqual(["packers"]);
    expect(node(diagram, "packers").stencil).toBe("generic.batch-job");
  });

  it("when a copy is faster than the part it copies", () => {
    const { diagram, changed } = after(sale, ({ add }) =>
      add({ id: "more", stencil: "generic.batch-job", props: { latencyMs: 1, concurrency: 900, replicas: 2 } }),
    );
    expect(changed.nodes).toEqual(["more"]);
    expect(node(diagram, "more").props).toEqual(node(start, "packers").props);
  });

  it("says a part straight from the stencils was matched, not changed", () => {
    const { diagram, changed, matched } = after(sale, ({ diagram }) =>
      diagram.nodes.push({ id: "more", stencil: "generic.batch-job", label: "More", x: 0, y: 0 }),
    );
    expect([changed.nodes, matched]).toEqual([[], ["more"]]);
    expect(node(diagram, "more").props).toMatchObject({ latencyMs: 400, concurrency: 2 });
  });

  it("keeps the cache the run empties, even when its settings are removed", () => {
    const { diagram } = after(cache, ({ set }) => set("cache", { cache: undefined }));
    expect(node(diagram, "cache").props?.cache).toEqual(node(challengeStart(cache), "cache").props?.cache);
  });

  it("changes nothing in the diagram it's given, and is done after one time", () => {
    const now = answered(start, ({ set }) => set("packers", { latencyMs: 1 }));
    const copy = structuredClone(now);
    const once = restore(sale, now);
    expect(now).toEqual(copy);
    expect(restore(sale, once.diagram).diagram).toBe(once.diagram);
  });
});

describe("shortcuts", () => {
  it("needs the customer", () => {
    const { diagram } = after(sale, ({ diagram }) => {
      diagram.nodes = diagram.nodes.filter((n) => n.id !== "shoppers");
    });
    expect(problems(sale, diagram)).toEqual({ kind: "missing", part: "Shoppers" });
  });

  it("doesn't count a drawn dependency as asking", () => {
    const { diagram } = after(outage, ({ diagram }) => {
      for (const e of diagram.edges) if (e.to === "payments") e.relation = "depends";
    });
    expect(problems(outage, diagram)?.kind).toMatch(/unreached|unasked/);
  });

  it("counts the replicas of services, and of nothing else", () => {
    const { diagram } = after(sale, ({ set, add }) => {
      set("orders", { replicas: 40 });
      set("shop", { replicas: 3 });
      add({ id: "gate", stencil: "nginx", props: { replicas: 9 } });
    });
    expect(replicasOf(diagram)).toBe(5);
  });

  it("counts replicas as the engine runs them: whole, and never fewer than one", () => {
    for (const [replicas, count] of [
      [0, 1],
      [-4, 1],
      [2.9, 2],
      ["9", 1],
    ] as const) {
      const { diagram } = after(sale, ({ set }) => set("packers", { replicas }));
      expect(replicasOf(diagram)).toBe(1 + count);
    }
  });

  it("names a service of another kind that does the part's work", () => {
    const { diagram } = after(sale, ({ add }) =>
      add({ id: "x", stencil: "service.node", label: "Night shift" }, message("orders", "x"), message("x", "shipped")),
    );
    expect(problems(sale, diagram)).toEqual({ kind: "around", part: "Packers", by: "Night shift" });
    const past = after(sale, ({ diagram }) => void diagram.edges.push(message("orders", "shipped")));
    expect(problems(sale, past.diagram)).toEqual({ kind: "around", part: "Packers" });
  });
});
