import { describe, expect, it } from "vitest";
import { diagramV1Schema, diagramV2Schema } from "../model/diagramSchema";
import { answerFor, COUNTED } from "./counted";
import { randomSetup } from "./fixtures/randomSetup";

type Schema = Record<string, unknown> & { $defs?: Record<string, Schema>; properties?: Record<string, Schema> };

/** Every setting a file's schema has, by its path: `nodes[].props.retry`, `simulations[].setup.edges.*.caller`. */
function settings(root: Schema): Set<string> {
  const paths = new Set<string>();
  const walk = (schema: Schema | undefined, path: string, inside: readonly string[]) => {
    if (!schema || typeof schema !== "object") return;
    const ref = schema.$ref as string | undefined;
    if (ref) {
      const name = ref.split("/").at(-1)!;
      if (!inside.includes(name)) walk(root.$defs![name], path, [...inside, name]);
      return;
    }
    for (const part of ["allOf", "anyOf", "oneOf"])
      for (const each of (schema[part] as Schema[] | undefined) ?? []) walk(each, path, inside);
    walk(schema.items as Schema | undefined, `${path}[]`, inside);
    for (const [key, value] of Object.entries(schema.properties ?? {})) {
      const at = path ? `${path}.${key}` : key;
      paths.add(at);
      walk(value, at, inside);
    }
    if (typeof schema.additionalProperties === "object")
      walk(schema.additionalProperties as Schema, `${path}.*`, inside);
  };
  walk(root, "", []);
  return paths;
}

const all = new Set([diagramV1Schema, diagramV2Schema].flatMap((s) => [...settings(s as unknown as Schema)]));

describe("every setting of a file", () => {
  it("has an answer: counted, said on the row, or no effect", () => {
    expect(all.size).toBeGreaterThan(400);
    expect([...all].filter((path) => !answerFor(path))).toEqual([]);
  });

  it("and the answers are about settings that exist", () => {
    const known = [...all];
    const gone = Object.keys(COUNTED).filter((path) => {
      const at = path.replace(/\.\*\*$/, "");
      return !known.some((p) => p === at || p.startsWith(`${at}.`) || p.startsWith(`${at}[`));
    });
    expect(gone).toEqual([]);
  });
});

describe("what's counted", () => {
  it("is in the diagrams that are compared with playback", () => {
    const used = new Set<string>();
    const walk = (value: unknown, path: string) => {
      if (path) used.add(path);
      if (Array.isArray(value)) for (const each of value) walk(each, `${path}[]`);
      else if (value && typeof value === "object")
        for (const [key, each] of Object.entries(value)) {
          walk(each, path ? `${path}.${key}` : key);
          // Things a file names itself: component ids, headers.
          if (each && typeof each === "object") walk(each, `${path}.*`);
        }
    };
    for (let seed = 1; seed <= 180; seed++) {
      const { diagram, simulation } = randomSetup(seed);
      walk({ ...diagram, simulations: [simulation] }, "");
    }
    // Checked below or elsewhere: a saved simulation's settings are the diagram's own, in another place.
    const same = (path: string) =>
      path.replace(/^simulations\[\]\.setup\.(props|edges)\.\*/, (_, kind: string) =>
        kind === "props" ? "nodes[].props" : "edges[].props",
      );
    const missing = [...all].filter(
      (path) => answerFor(path) === "counted" && !used.has(path) && !used.has(same(path)),
    );
    expect(missing).toEqual([]);
  });
});
