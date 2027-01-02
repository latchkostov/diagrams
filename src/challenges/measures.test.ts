import { expect, it } from "vitest";
import { uncounted } from "./measures";

const node = (failed: number) => ({ failed, dropped: failed });

it("counts nothing for the one component, and leaves what it was given alone", () => {
  const nodes = { api: node(3), db: node(4) };
  expect({ ...uncounted(nodes, "db") }).toEqual({ api: node(3), db: node(0) });
  expect(nodes.db).toEqual(node(4));
  expect(uncounted(nodes, undefined)).toBe(nodes);
});

it('takes "__proto__" for a component like any other, there or not', () => {
  const there = JSON.parse('{ "__proto__": { "failed": 4, "dropped": 4 }, "api": { "failed": 1, "dropped": 1 } }');
  const kept = uncounted<ReturnType<typeof node>>(there, "__proto__");
  expect(Object.entries(kept)).toEqual([
    ["__proto__", node(0)],
    ["api", node(1)],
  ]);
  const nodes = { api: node(1) };
  expect(uncounted(nodes, "__proto__")).toBe(nodes);
  expect(Object.hasOwn(Object.prototype, "failed")).toBe(false);
});
