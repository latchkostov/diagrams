import { describe, expect, it } from "vitest";
import { validateDiagram } from "../interop/native";
import { prng } from "../lab/generators";
import type { DiagramFile } from "../model/types";
import { compareVersions } from "./compare";
import { asMarkdown, asText } from "./exportText";
import { EDGE_SETTINGS, NODE_SETTINGS } from "./settingWords";

// Files people, tools and agents wrote by hand: names that every JavaScript object already has, and settings in a
// shape they never have. A comparison may show them plainly, but it must show them.

/** What `{}.name` finds without looking at the file at all. */
const INHERITED = Object.getOwnPropertyNames(Object.prototype);

const file = (node: object, edge: object = {}): DiagramFile =>
  ({
    format: "diagrams/v2",
    planning: { revision: "p3-w2" },
    title: "Shop",
    nodes: [
      { id: "a", stencil: "aws.lambda", label: "Orders", x: 0, y: 0, ...node },
      { id: "b", stencil: "kafka.topic", label: "Events", x: 300, y: 0 },
    ],
    edges: [{ id: "ab", from: "a", to: "b", kind: "async", ...edge }],
  }) as DiagramFile;

/** Every line as text, or the reason there isn't any. */
function read(older: DiagramFile, newer: DiagramFile) {
  const { entries } = compareVersions(older, newer);
  for (const e of entries)
    for (const l of e.lines)
      for (const text of [l.setting, l.before, l.after]) if (text !== undefined) expect(typeof text).toBe("string");
  expect(typeof asText({ older: "a", newer: "b" }, entries)).toBe("string");
  expect(typeof asMarkdown({ older: "a", newer: "b" }, entries)).toBe("string");
  return entries.flatMap((e) => e.lines);
}

describe("names every object has", () => {
  it.each(INHERITED)("tells of a custom property called %s", (name) => {
    const own = (value: unknown) => Object.fromEntries([[name, value]]);
    for (const place of [(p: object) => file({ props: p }), (p: object) => file({}, { props: p })]) {
      expect(read(file({}), place(own("x")))).toMatchObject([{ after: "x" }]);
      expect(read(place(own("x")), file({}))).toMatchObject([{ before: "x" }]);
      expect(read(place(own("x")), place(own("y")))).toMatchObject([{ before: "x", after: "y" }]);
      expect(read(place(own("x")), place(own("x")))).toEqual([]);
      expect(read(place(own({ deep: 1 })), place(own({ deep: 2 })))).toHaveLength(1);
    }
  });

  it.each(INHERITED)("shows the value %s as it is written", (value) => {
    for (const words of [NODE_SETTINGS, EDGE_SETTINGS])
      for (const [path, w] of Object.entries(words)) {
        if (!w.value || path.includes("*")) continue;
        const names = { diagram: file({}) } as never;
        const known = new Proxy(names as object, { get: (o, k) => (k in o ? Reflect.get(o, k) : (id: string) => id) });
        const at = { names: known as never, keys: [value], parent: {}, root: {} };
        expect(typeof w.value(value, at), path).toBe("string");
      }
  });
});

describe("settings in a shape they never have", () => {
  it("compares a component and a connection whose settings are null", () => {
    const none = file({ props: null }, { props: null });
    expect(read(none, file({}))).toEqual([]);
    expect(read(file({}), none)).toEqual([]);
    expect(read(none, file({ props: { latencyMs: 5 } }))).toHaveLength(1);
  });

  it("shows prices without a currency as numbers", () => {
    const prices = (price: number, rest: object = {}) =>
      file({
        props: { costInputs: { prices: { for: "aws.lambda", drivers: { requests: { price, per: 1 } }, ...rest } } },
      });
    expect(read(prices(2), prices(3))).toHaveLength(1);
    expect(read(prices(2, { currency: "nonsense" }), prices(3, { currency: "nonsense" }))).toHaveLength(1);
    const own = (price: number) =>
      ({ ...file({}), prices: { "aws.lambda": { requests: { price, per: 1 } } } }) as never;
    expect(read(own(2), own(3)).length).toBeGreaterThan(0);
  });

  it("reads whatever the app opens", () => {
    const random = prng(7);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const odd = (): unknown =>
      pick<unknown>([
        null,
        true,
        0,
        -1,
        "",
        "x",
        "toString",
        [],
        {},
        [null],
        ["x"],
        [{}],
        [[]],
        { toString: "x" },
        { id: {} },
        { kind: 1 },
      ]);
    const put = (path: string): object => {
      const parts = path.replaceAll("[]", ".[]").split(".");
      return parts.reduceRight<unknown>(
        (v, key) => (key === "[]" ? [v] : { [key === "*" ? pick(["a", "toString"]) : key]: v }),
        odd(),
      ) as object;
    };
    let opened = 0;
    for (const [words, make] of [
      [NODE_SETTINGS, (props: object) => file({ props })],
      [EDGE_SETTINGS, (props: object) => file({}, { props })],
    ] as const)
      for (const path of Object.keys(words))
        for (let i = 0; i < 40; i++) {
          const [older, newer] = [validateDiagram(make(put(path))), validateDiagram(make(put(path)))];
          if (!older.ok || !newer.ok) continue;
          opened++;
          expect(
            () => read(older.diagram, newer.diagram),
            JSON.stringify([older.diagram, newer.diagram]),
          ).not.toThrow();
          read(file({}), newer.diagram);
        }
    expect(opened).toBeGreaterThan(300);
  });
});
