import { describe, expect, it } from "vitest";
import { annotationTitle, defaultColor } from "../canvas/annotations";
import { diagramToDrawio } from "../interop/drawio/write";
import { diagramV1Schema } from "../model/diagramSchema";
import type { JsonSchema } from "../model/jsonSchema";
import type { DiagramAnnotation, DiagramFile, Simulation, TrafficShape } from "../model/types";
import { trafficRateAt, trafficWindow } from "../sim/simulation";
import { compareVersions } from "./compare";
import { BY_HAND } from "./standards";

const at = { x: 0, y: 0, width: 100, height: 60 };
const plainFile = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p3-w2" },
  title: "T",
  nodes: [
    { id: "a", stencil: "generic.service", label: "Orders", x: 0, y: 0 },
    { id: "b", stencil: "kafka.topic", label: "Events", x: 300, y: 0 },
  ],
  edges: [{ id: "ab", from: "a", to: "b", kind: "sync" }],
  ...over,
});
const sim = (over: object) =>
  plainFile({
    simulations: [
      {
        id: "s",
        title: "Peak",
        traffic: [{ id: "t", node: "a", shape: { kind: "burst", count: 5 } }],
        expectations: [{ id: "e", label: "ok", metric: { node: "a", field: "p95" }, op: "<", value: 5 }],
        ...over,
      } as Simulation,
    ],
  });
const found = (a: DiagramFile, b: DiagramFile) =>
  compareVersions(a, b).entries.flatMap((e) => e.lines.map((l) => `${l.setting}: ${l.before} → ${l.after}`));
const props = (id: "a" | "b" | "ab", p: Record<string, unknown>) => {
  const set = <T extends { id: string }>(items: T[]) => items.map((i) => (i.id === id ? { ...i, props: p } : i));
  const d = plainFile();
  return { ...d, nodes: set(d.nodes), edges: set(d.edges) };
};

describe("a setting written out as what it is anyway", () => {
  const annotation = (over: object) => plainFile({ annotations: [{ id: "n", text: "x", ...at, ...over } as never] });
  const group = (over: object) => plainFile({ groups: [{ id: "g", label: "Shop", ...at, ...over }] });
  const cases: [string, DiagramFile, DiagramFile, DiagramFile][] = [
    ["flow direction", plainFile(), plainFile({ direction: "LR" }), plainFile({ direction: "TB" })],
    [
      "checks turned off",
      plainFile(),
      plainFile({ checks: { off: [] } }),
      plainFile({ checks: { off: ["dead-letter"] } }),
    ],
    ["boundary corners", group({}), group({ borderRadius: 20 }), group({ borderRadius: 18 })],
    [
      "zone corners",
      annotation({ kind: "zone" }),
      annotation({ kind: "zone", borderRadius: 18 }),
      annotation({ kind: "zone", borderRadius: 20 }),
    ],
    [
      "shape",
      annotation({ kind: "shape" }),
      annotation({ kind: "shape", shape: "rect" }),
      annotation({ kind: "shape", shape: "ellipse" }),
    ],
    [
      "text size",
      annotation({ kind: "text" }),
      annotation({ kind: "text", textSize: "m" }),
      annotation({ kind: "text", textSize: "l" }),
    ],
    ...(["note", "zone", "text", "shape"] as const).map((kind): (typeof cases)[number] => [
      `${kind} colour`,
      annotation({ kind }),
      annotation({ kind, color: defaultColor[kind] }),
      annotation({ kind, color: "red" }),
    ]),
    ["multipliers", sim({}), sim({ multipliers: { traffic: 1, capacity: 1 } }), sim({ multipliers: { traffic: 2 } })],
    [
      "when an expectation is checked",
      sim({}),
      sim({
        expectations: [{ id: "e", label: "ok", metric: { node: "a", field: "p95" }, op: "<", value: 5, when: "end" }],
      }),
      sim({
        expectations: [
          { id: "e", label: "ok", metric: { node: "a", field: "p95" }, op: "<", value: 5, when: "always" },
        ],
      }),
    ],
    [
      "traffic start",
      sim({}),
      sim({ traffic: [{ id: "t", node: "a", shape: { kind: "burst", count: 5, atMs: 0, spreadMs: 0 } }] }),
      sim({ traffic: [{ id: "t", node: "a", shape: { kind: "burst", count: 5, atMs: 50 } }] }),
    ],
    ["replicas", plainFile(), props("a", { replicas: 1 }), props("a", { replicas: 2 })],
    ["partitions", plainFile(), props("b", { partitions: 3 }), props("b", { partitions: 4 })],
    ["travel time", plainFile(), props("ab", { travelMs: 200 }), props("ab", { travelMs: 300 })],
    [
      "circuit breaker",
      props("ab", { caller: { breaker: {} } }),
      props("ab", { caller: { breaker: { failurePercent: 50, openMs: 5000 } } }),
      props("ab", { caller: { breaker: { failurePercent: 60 } } }),
    ],
  ];
  it.each(cases)("is no difference: %s", (_, left, written, other) => {
    expect(found(left, written)).toEqual([]);
    expect(found(written, left)).toEqual([]);
    expect(found(left, other)).toHaveLength(1);
    // Against another value, what was written is still shown.
    expect(found(written, other)[0]).toBeTruthy();
  });

  it("keeps a setting that means something else than leaving it out", () => {
    // Without a dot scale, Live picks one from the traffic (controller.ts).
    expect(found(sim({}), sim({ scale: 1 }))).toHaveLength(1);
    // A store has no such setting: whatever it says there isn't the usual.
    const store = (p?: object) => {
      const d = plainFile({ edges: [] });
      return { ...d, nodes: [{ ...d.nodes[0], stencil: "postgres", props: { ...p } }] };
    };
    expect(found(store(), store({ concurrency: 4 }))).toHaveLength(1);
    // Only a zone's corners have a usual radius.
    expect(found(annotation({ kind: "note" }), annotation({ kind: "note", borderRadius: 18 }))).toHaveLength(1);
  });

  it.each([
    ["blocking", 0, 10],
    ["non-blocking", 10, 0],
  ])("knows how long reading the reply takes when the call is %s", (wait, usual, other) => {
    const caller = (replyMs?: number) => props("ab", { caller: { wait, replyMs } });
    expect(found(caller(), caller(usual))).toEqual([]);
    expect(found(caller(), caller(other))).toHaveLength(1);
  });

  it("lists it with something that was added", () => {
    const [zone] = compareVersions(plainFile(), annotation({ kind: "zone", borderRadius: 18 })).entries;
    expect(zone.lines.map((l) => l.setting)).toEqual(["Border radius"]);
  });
});

describe("the usual values listed by hand", () => {
  const schema = diagramV1Schema as unknown as { properties: Record<string, JsonSchema>; $defs: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any -- a JSON schema

  it("are the file format's", () => {
    expect(BY_HAND.direction).toBe(schema.properties.direction.default);
    expect(BY_HAND.when).toBe(schema.$defs.Simulation.properties.expectations.items.properties.when.default);
  });

  it("are what the app draws", () => {
    const shape = (over: object) => ({ id: "n", kind: "shape", text: "", ...at, ...over }) as DiagramAnnotation;
    expect(annotationTitle(shape({ shape: BY_HAND.shape }))).toBe(annotationTitle(shape({})));
    expect(annotationTitle(shape({ shape: "ellipse" }))).not.toBe(annotationTitle(shape({})));
    // Everything but the attribute that carries the size itself.
    const drawn = (over: object) =>
      diagramToDrawio(plainFile({ annotations: [shape({ text: "x", ...over })] })).replace(/ dg_text_size="\w+"/, "");
    expect(drawn({ textSize: BY_HAND.textSize })).toBe(drawn({}));
    expect(drawn({ textSize: "l" })).not.toBe(drawn({}));
  });

  it("are what a simulation plays", () => {
    const zero = BY_HAND.trafficStart;
    const burst: TrafficShape = { kind: "burst", count: 5 };
    expect(trafficWindow({ ...burst, atMs: zero, spreadMs: zero })).toEqual(trafficWindow(burst));
    const steady: TrafficShape = { kind: "constant", ratePerSec: 5, durationMs: 100 };
    expect(trafficWindow({ ...steady, fromMs: zero })).toEqual(trafficWindow(steady));
    const ramp: TrafficShape = { kind: "ramp", stages: [{ durationMs: 100, targetRate: 10 }] };
    expect(trafficRateAt({ ...ramp, startRate: zero, fromMs: zero }, 30)).toBe(trafficRateAt(ramp, 30));
  });
});
