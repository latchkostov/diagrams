import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  trimInterpolatedValues,
  trimSelectionMethods,
  trimTransitionMethods,
  UNUSED_SELECTION_METHODS,
} from "../../scripts/pan-zoom-transitions";

const reactFlow = createRequire(createRequire(import.meta.url).resolve("@xyflow/react"));
const systemPath = reactFlow.resolve("@xyflow/system");
const system = createRequire(systemPath);
/** The source folder of a D3 package React Flow installs. */
const d3 = (name: string) => path.dirname(system.resolve(name));

it("adapts the installed D3 entry while retaining the camera's transition operations", () => {
  const source = readFileSync(path.join(d3("d3-transition"), "transition/index.js"), "utf8");
  const trimmed = trimTransitionMethods(source);
  for (const name of ["duration", "ease", "on", "tween", "end", "selection", "each", "call"])
    expect(trimmed).toContain(`  ${name}:`);
  for (const name of ["select", "selectAll", "filter", "merge", "remove"]) {
    expect(trimmed).not.toContain(`transition_${name} from`);
    expect(trimmed).not.toContain(`  ${name}:`);
  }
  expect(trimmed).not.toContain("transition_attr");
  expect(trimmed).not.toContain("transition_style");
  expect(trimmed).not.toContain("transition_text");
  expect(() => trimTransitionMethods(source.replace("attr: transition_attr,", ""))).toThrow("entry changed");
});

describe("D3 selections", () => {
  const source = readFileSync(path.join(d3("d3-selection"), "selection/index.js"), "utf8");
  /** The methods a selection has, in `code`. */
  const methods = (code: string) => [...code.matchAll(/^ {2}(\w+): selection_\w+,$/gm)].map((m) => m[1]);

  it("keep what pans, zooms and drags one element, and nothing half removed", () => {
    const trimmed = trimSelectionMethods(source);
    expect(methods(trimmed)).toEqual([
      "filter",
      "selection",
      "call",
      "nodes",
      "node",
      "size",
      "empty",
      "each",
      "style",
      "property",
      "datum",
      "on",
    ]);
    for (const name of UNUSED_SELECTION_METHODS) expect(trimmed).not.toMatch(new RegExp(`selection_${name}\\b`));
    expect(() => trimSelectionMethods(source.replace("  raise: selection_raise,", ""))).toThrow("entry changed");
  });

  it("lose only methods that nothing the build ships calls", () => {
    const called = new RegExp(`\\.(${UNUSED_SELECTION_METHODS.join("|")})\\(`, "g");
    const calls = (code: string) => [...code.replace(/^\s*(?:\/\/|\*).*$/gm, "").matchAll(called)].map((m) => m[0]);
    for (const name of ["d3-drag", "d3-zoom"])
      for (const file of readdirSync(d3(name)).filter((file) => file.endsWith(".js")))
        expect(calls(readFileSync(path.join(d3(name), file), "utf8")), `${name}/${file}`).toEqual([]);
    // d3-transition's own versions of these methods are trimmed too: what is left of it.
    const transition = d3("d3-transition");
    for (const file of ["interrupt", "selection/index", "selection/interrupt", "selection/transition"])
      expect(calls(readFileSync(path.join(transition, `${file}.js`), "utf8")), file).toEqual([]);
    for (const file of [
      "delay",
      "duration",
      "ease",
      "easeVarying",
      "end",
      "on",
      "schedule",
      "selection",
      "transition",
      "tween",
    ])
      expect(calls(readFileSync(path.join(transition, "transition", `${file}.js`), "utf8")), file).toEqual([]);
    // React Flow's own code has other things with such names: only what it calls on a selection counts.
    const onSelection = new RegExp(
      `(?:[sS]election|select\\([^)]*\\))\\??\\.(?:${UNUSED_SELECTION_METHODS.join("|")})\\(`,
      "g",
    );
    const flow = readFileSync(path.join(path.dirname(systemPath), "../esm/index.js"), "utf8");
    expect(flow).toMatch(/d3Selection\??\.on\(/);
    expect(flow.match(onSelection)).toBeNull();
  });
});

describe("D3 value interpolation", () => {
  const file = path.join(path.dirname(createRequire(system.resolve("d3-zoom")).resolve("d3-interpolate")), "value.js");
  const source = readFileSync(file, "utf8");

  it("reads the view's numbers as D3 does, and refuses anything else", async () => {
    const here = (name: string) => pathToFileURL(path.join(path.dirname(file), name)).href;
    const [{ genericArray }, { default: number }, { default: original }] = await Promise.all([
      import(here("array.js")),
      import(here("number.js")),
      import(pathToFileURL(file).href),
    ]);
    const body = trimInterpolatedValues(source)
      .replace(/^import .*$/gm, "")
      .replace("export default", "return");
    const value = new Function("genericArray", "number", body)(genericArray, number) as typeof original;
    for (const [a, b] of [
      [2, 5],
      [
        [0, 0, 1],
        [120, -40, 2.5],
      ],
    ])
      for (const at of [0, 0.25, 1]) expect(value(a, b)(at)).toEqual(original(a, b)(at));
    expect(() => value("red", "blue")).toThrow(TypeError);
    expect(() => value({}, { x: 1 })).toThrow(TypeError);
  });

  it("fails closed when D3 changes it", () => {
    expect(() => trimInterpolatedValues(source.replace('import rgb from "./rgb.js";', ""))).toThrow("changed");
  });
});
