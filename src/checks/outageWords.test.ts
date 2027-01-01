import { expect, it } from "vitest";
import { whatBreaksOutcomes } from "../lab/whatBreaksFixture";
import type { DiagramFile } from "../model/types";
import type { Recovery } from "./outagePlan";
import { outageBoundary, outageRecovery, outageWords } from "./outageWords";

const box = { x: 0, y: 0, width: 10, height: 10 };
const node = (id: string, label: string, group?: string) => ({
  ...{ id, stencil: "service.node", label, x: 0, y: 0 },
  ...(group && { group }),
});
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "eu", label: "Europe", ...box },
    { id: "us", label: "America", ...box },
    { id: "eu-cell", label: "Cell", group: "eu", ...box },
    { id: "us-cell", label: "Cell", group: "us", ...box },
  ],
  nodes: [
    node("web", "Web"),
    ...[node("eu-api", "API", "eu-cell"), node("eu-db", "Orders", "eu-cell")],
    ...[node("us-api", "API", "us-cell"), node("us-db", "Orders", "us-cell")],
  ],
  edges: [
    { id: "in", from: "web", to: "eu-api" },
    { id: "eu-write", from: "eu-api", to: "eu-db" },
    { id: "us-write", from: "us-api", to: "us-db" },
  ],
};

it("says where a boundary or a connection is when its name is somebody else's too", () => {
  const within = outageBoundary(shop, () => undefined);
  expect([within("eu-cell", "boundary"), within("us-cell", "boundary")]).toEqual(["Europe", "America"]);
  expect(within("eu", "boundary")).toBeUndefined();
  expect([within("eu-write", "connection"), within("us-write", "connection")]).toEqual(["Cell", "Cell"]);
  expect(within("in", "connection")).toBeUndefined();
});

it("names the collapsed parent of a hidden boundary even when its name is unique", () => {
  const within = outageBoundary({ ...shop, groups: shop.groups!.filter((g) => g.id !== "us-cell") }, (id) =>
    id === "group:eu-cell" ? "eu" : undefined,
  );
  expect(within("eu-cell", "boundary")).toBe("Europe");
});

it("names the collapsed boundary that both ends of a connection are in", () => {
  const within = outageBoundary(shop, (id) => (id.startsWith("eu-") ? "eu" : undefined));
  expect(within("eu-write", "connection")).toBe("Europe");
  // One end is still there to see.
  expect(within("in", "connection")).toBeUndefined();
});

it("says a name that several callers have once, with how many there are", () => {
  const text = (callers: string[]) =>
    outageWords({ ...whatBreaksOutcomes[0], callers }, (id) => id.split("#")[0])
      .find((w) => w.key === "callers")!
      .text.replace(/[\u2066-\u2069]/g, "");
  expect(text(["API#1", "Web", "API#2"])).toBe("Callers hit: API (×2) and Web");
  expect(text(["A#1", "A#2", "B", "C", "D", "E", "F", "G", "H"])).toMatch(/^Callers hit: A \(×2\), B.* more$/);
});

it("doesn't call it not back to normal when the simulation can't tell, and says what still waits", () => {
  const plan = { simulation: { id: "s", title: "S", traffic: [], durationMs: 30_000 }, startMs: 5000 };
  const says = (recoveredMs: Recovery) => {
    const o = { ...whatBreaksOutcomes[0], waiting: 7, recoveredMs };
    const waiting = outageWords(o, (id) => id).find((w) => w.key === "waiting")?.text;
    return [outageRecovery(o, plan).replace(/[\u2066-\u2069]/g, ""), waiting];
  };
  expect(says("unknown")).toEqual([
    "The simulation can't tell when it's back to normal",
    "7 messages still held up at the end",
  ]);
  expect(says(null)[0]).not.toBe(says("unknown")[0]);
  expect(says(2500)[1]).toBeUndefined();
});
