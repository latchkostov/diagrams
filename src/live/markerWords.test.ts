import { afterEach, expect, it } from "vitest";
import { faultDrillFixture } from "../lab/faultDrillFixture";
import { catalogs } from "virtual:i18n/catalogs";
import { pseudoText } from "../i18n/pseudo";
import { state, type Catalog } from "../i18n";
import { createSimulationRun } from "../sim/simulation";
import { markerWords } from "./markerWords";

const { l, c } = state;
afterEach(() => Object.assign(state, { l, c }));

const names = new Map([["payments-svc", "Payments service"]]);
const name = (id: string) => names.get(id);

it("names a step's node, and shows the id of one that's gone", () => {
  expect(markerWords({ atMs: 0, kind: "status", label: "status: payments-svc" }, name)).toBe(
    "status: Payments service",
  );
  expect(markerWords({ atMs: 0, kind: "inject", label: "inject: old-node" }, name)).toBe("inject: old-node");
});

it("never reads a traffic profile's name for words of its own", () => {
  for (const label of ["Flash sale ends", "status: orders"])
    expect(markerWords({ atMs: 0, kind: "traffic", label })).toBe(label);
});

it("says a fault in the language of now, not of the run's start", async () => {
  const d = faultDrillFixture();
  const fault = createSimulationRun(d, d.simulations![0])
    .state()
    .markers.find((m) => m.kind === "fault")!;
  expect(markerWords(fault)).toBe("Zone outage: Zone b");
  Object.assign(state, { l: "en-XA", c: (await catalogs["en-XA"]()).default as Catalog });
  expect(markerWords(fault)).toContain(pseudoText("Zone outage"));
});
