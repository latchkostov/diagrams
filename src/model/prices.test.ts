import { describe, expect, it } from "vitest";
import type { DiagramFile } from "./types";
import { fromFlow, toFlow } from "../canvas/convert";
import { parseNative, serializeNative, validateDiagram } from "../interop/native";
import { drawioPageToDiagram, readDrawio } from "../interop/drawio/read";
import { diagramToDrawio } from "../interop/drawio/write";
import { parseMermaid } from "../interop/mermaid/read";
import { diagramToMermaid } from "../interop/mermaid/write";
import { makePayload, parsePayload, remapPayload } from "../editor/clipboard";
import { diagramDiff } from "./diagramDiff";
import type { DiagramPrices } from "./prices";

const prices: DiagramPrices = {
  currency: "EUR",
  asOf: "2026-12-24",
  note: "From our price list",
  stencils: { "aws.sqs": { operations: { price: 0.4, per: 1_000_000 } } },
};
const diagram = (extra: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "Prices",
  nodes: [{ id: "q", stencil: "aws.sqs", label: "Orders", x: 0, y: 0 }],
  edges: [],
  ...extra,
});
const read = (value: unknown) => {
  const r = validateDiagram(structuredClone(value));
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("prices in the file", () => {
  it("leaves a file without prices exactly as it was", () => {
    const text = serializeNative(diagram());
    const r = parseNative(text);
    expect(r.ok && serializeNative(r.diagram)).toBe(text);
    const flow = toFlow(diagram());
    expect(fromFlow(flow.meta, flow.nodes, flow.edges)).not.toHaveProperty("prices");
  });

  it("keeps prices through the editor, the file, draw.io and Mermaid", async () => {
    const d = diagram({ prices });
    expect(read(d)).toMatchObject({ warnings: [], diagram: { prices } });
    const flow = toFlow(d);
    expect(fromFlow(flow.meta, flow.nodes, flow.edges).prices).toEqual(prices);
    expect(read(drawioPageToDiagram((await readDrawio(diagramToDrawio(d))).pages[0]).diagram).diagram.prices).toEqual(
      prices,
    );
    expect(read(parseMermaid(diagramToMermaid(d)).diagram).diagram.prices).toEqual(prices);
  });

  it("counts a changed price as a change to the diagram", () => {
    expect(diagramDiff(diagram(), diagram({ prices }))).toMatchObject({ hasChanges: true, pricesChanged: true });
  });

  it.each([
    ["no currency", { ...prices, currency: undefined }],
    ["a currency that isn't a code", { ...prices, currency: "euros" }],
    ["a date that isn't one", { ...prices, asOf: "24/12/2026" }],
    ["a month there isn't", { ...prices, asOf: "2026-19-01" }],
    ["a day no month has", { ...prices, asOf: "2026-12-39" }],
    ["day zero", { ...prices, asOf: "2026-12-00" }],
    ["a negative price", { ...prices, stencils: { "aws.sqs": { operations: { price: -1, per: 1 } } } }],
    ["a price for nothing", { ...prices, stencils: { "aws.sqs": { operations: { price: 1, per: 0 } } } }],
    ["a price that isn't a number", { ...prices, stencils: { "aws.sqs": { operations: { price: "1", per: 1 } } } }],
    ["a list", []],
    ["null", null],
  ])("ignores a prices field with %s, says so and keeps the diagram", (_, bad) => {
    const r = read({ ...diagram(), prices: bad });
    expect(r.diagram).not.toHaveProperty("prices");
    expect(r.warnings).toEqual(["The prices field wasn't valid and was ignored."]);
    expect(r.diagram.nodes).toHaveLength(1);
  });

  it("keeps fields a newer version adds", () => {
    const newer = { ...prices, region: "eu-west-1" };
    expect(read({ ...diagram(), prices: newer }).diagram.prices).toEqual(newer);
  });
});

describe("a component's own prices", () => {
  const own = { for: "aws.sqs", currency: "USD", asOf: "2025-06-01", drivers: { operations: { price: 1, per: 1e6 } } };
  const priced = () => {
    const d = diagram({ prices });
    d.nodes[0].props = { costInputs: { batch: 10, prices: own } };
    return d;
  };

  it("travel with a copied card, with their currency and date; the diagram's prices don't", () => {
    const payload = parsePayload(JSON.stringify(makePayload(priced(), ["q"])))!;
    expect(payload).not.toHaveProperty("prices");
    const taken = { nodes: new Set(["q"]), edges: new Set<string>(), groups: new Set<string>() };
    const copy = remapPayload(payload, taken, { x: 0, y: 0 });
    expect(copy.nodes[0].props).toEqual({ costInputs: { batch: 10, prices: own } });
  });

  it("are checked with the component's other settings", () => {
    const d = priced();
    d.nodes[0].props = { costInputs: { prices: { ...own, currency: "US" } } };
    const r = validateDiagram(d);
    expect(r.ok && r.warnings.length === 0).toBe(false);
  });
});
