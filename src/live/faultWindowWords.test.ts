import { expect, it } from "vitest";
import { faultWindowLabel } from "./faultWindowWords";
import { cacheFixture } from "../lab/cacheFixture";
import { faultDrillFixture } from "../lab/faultDrillFixture";

it("provides a purge clause for the latency scope's single since", () => {
  expect(faultWindowLabel({ kind: "purge", node: "cache" }, cacheFixture())).toBe("Edge cache was purged");
});

it("words a node outage window like a zone's", () => {
  const diagram = faultDrillFixture();
  const label = diagram.nodes.find((n) => n.id === "worker")!.label;
  expect(faultWindowLabel({ kind: "node", node: "worker", down: true }, diagram)).toBe(`${label} went down`);
  expect(faultWindowLabel({ kind: "node", node: "worker", down: false }, diagram)).toBe(`${label} was restored`);
});
