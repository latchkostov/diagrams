import { expect, it } from "vitest";
import type { DiagramFile } from "../../model/types";
import { componentNames } from "./names";

const node = (id: string, label: string, group?: string) => ({ id, stencil: "service.go", label, x: 0, y: 0, group });
const box = { x: 0, y: 0, width: 9, height: 9 };
const diagram: DiagramFile = {
  format: "diagrams/v2",
  title: "D",
  groups: [
    { ...box, id: "cloud", label: "Cloud" },
    { ...box, id: "zone", label: "Zone", group: "cloud" },
    { ...box, id: "site", label: "Site" },
  ],
  nodes: [
    node("api", "API", "zone"),
    node("db", "Database", "site"),
    node("cache1", "Cache", "site"),
    node("cache2", "Cache"),
    node("plain", " "),
  ],
  edges: [],
};
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, "");

it("names the boundary that stands for a component on the canvas, or that tells two of one name apart", () => {
  const name = componentNames(diagram, (id) => (id === "api" ? "cloud" : undefined));
  expect(plain(name("api"))).toBe("API, in Cloud");
  expect(name("db")).toBe("Database");
  expect(plain(name("cache1"))).toBe("Cache, in Site");
  expect(name("cache2")).toBe("Cache");
  expect(name("plain")).toBe("plain");
  expect(componentNames(diagram, () => undefined)("api")).toBe("API");
});
