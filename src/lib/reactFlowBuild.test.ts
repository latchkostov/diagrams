import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dropUnusedComponents, shortenMessages } from "../../scripts/react-flow-build";

const app = createRequire(import.meta.url);
const esm = (entry: string) => readFileSync(path.join(path.dirname(entry), "../esm/index.js"), "utf8");
const reactPath = app.resolve("@xyflow/react");
const react = esm(reactPath);
const system = esm(createRequire(reactPath).resolve("@xyflow/system"));

describe("React Flow's messages", () => {
  it("keep their names, for the two it throws", () => {
    const code = shortenMessages(system);
    const table = /const errorMessages = (.*);/.exec(code)![1];
    const messages = new Function(`return ${table}`)() as Record<string, () => string>;
    const used = new Set([...(system + react).matchAll(/errorMessages\['(\w+)'\]/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(10);
    for (const name of used) expect(messages[name]()).toBe(name);
    expect(code).not.toContain("memoize them");
  });

  it("stop the build when React Flow changes them, or starts printing them in production", () => {
    expect(() => shortenMessages(system.replace("const errorMessages = {", "const messages = {"))).toThrow("changed");
    expect(() => shortenMessages(system.replaceAll("NODE_ENV === 'development'", "NODE_ENV !== 'test'"))).toThrow(
      "changed",
    );
  });
});

describe("React Flow's unused components", () => {
  it("can be dropped, and only names, marks and built-in types change", () => {
    const code = dropUnusedComponents(react);
    expect(code).not.toContain(".displayName");
    expect(code.match(/ = \/\* @__PURE__ \*\/ memo\(/g)?.length).toBe(react.match(/ = memo\(/g)?.length);
    expect(code).toContain("const builtinNodeTypes = {\ndefault: DefaultNode,\n};");
    expect(code).toContain("const builtinEdgeTypes = {\ndefault: BezierEdgeInternal,\n};");
    const rest = (source: string) =>
      source
        .replace(/^\w+\.displayName = .*\n/gm, "")
        .replaceAll("/* @__PURE__ */ ", "")
        .replace(/(const builtin(?:Node|Edge)Types = )\{[^}]*\}/g, "$1{}")
        .replace(/(?<=\n {4}\};\n)[^;]*?switch \(type\) \{[\s\S]*?default:\n(.*\n) {4}\}\n/, "$1");
    expect(rest(code)).toBe(rest(react));
  });

  it("stop the build when React Flow changes the lines this is about", () => {
    for (const line of ["builtinNodeTypes = {", "builtinEdgeTypes = {", "case ConnectionLineType.Bezier:"])
      expect(() => dropUnusedComponents(react.replace(line, "types = {")), line).toThrow("changed");
  });
});
