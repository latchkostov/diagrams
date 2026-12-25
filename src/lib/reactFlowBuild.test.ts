import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  dropParentGrowth,
  dropUnusedComponents,
  shortenMessages,
  UNUSED_FLOW_METHODS,
  UNUSED_FLOW_PROPS,
} from "../../scripts/react-flow-build";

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
    expect(code).toContain("const builtinEdgeTypes = {\ndefault: () => null,\n};");
    // Every other line is React Flow's own, in its order: lines only go.
    const kept = (source: string) =>
      source
        .replaceAll("/* @__PURE__ */ ", "")
        .replace(/(const builtin(?:Node|Edge)Types = )\{[^}]*\}/g, "$1{}")
        .split("\n");
    const original = kept(react);
    const gone: string[] = [];
    let at = 0;
    for (const line of kept(code)) {
      // The two lines that lost a part of theirs.
      const same = (from: string) =>
        from === line ||
        from
          .replace(/, isReconnectable && \(jsx\(EdgeUpdateAnchors, .*?\}\)\)/, "")
          .replace(/jsx\((?:MarkerDefinitions\$1|SelectionListener), \{[^{}]*\}\), /g, "") === line;
      while (at < original.length && !same(original[at])) gone.push(original[at++]);
      expect(at, `not a line of React Flow's: ${line}`).toBeLessThan(original.length);
      at++;
    }
    const methods = gone.filter((line) => /^ {12}\w+(?:: |,)/.test(line)).map((line) => /\w+/.exec(line)![0]);
    expect(methods.sort()).toEqual([...UNUSED_FLOW_METHODS].sort());
  });

  it("leave out nothing the app uses", () => {
    const src = path.resolve(import.meta.dirname, "..");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" })
      // Only the app's own code: never the private examples, which are data.
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => [file, readFileSync(path.join(src, file), "utf8")] as const)
      .filter(([, code]) => code.includes("@xyflow/react"));
    expect(files.length).toBeGreaterThan(20);
    const props = new RegExp(`\\b(?:${UNUSED_FLOW_PROPS.join("|")})\\b`);
    const methods = new Set<string>(UNUSED_FLOW_METHODS);
    const used: string[] = [];
    let instances = 0;
    for (const [file, code] of files) {
      const prop = props.exec(code)?.[0];
      if (prop) used.push(`${file}: ${prop}`);
      // What useReactFlow() is taken apart into, or the names it goes by.
      const names = new Set<string>();
      for (const [, parts, name] of code.matchAll(/const (?:\{([^}]*)\}|(\w+)) = useReactFlow\b/g)) {
        instances++;
        for (const part of parts?.split(",") ?? []) {
          const method = part.split(":")[0].trim();
          if (methods.has(method)) used.push(`${file}: ${method}`);
        }
        if (name) names.add(name);
      }
      for (const [, name] of code.matchAll(/(\w+)\??: ReactFlowInstance\b/g)) names.add(name);
      for (const name of names)
        for (const [, method] of code.matchAll(new RegExp(`\\b${name}(?:\\.current)?[?!]?\\.(\\w+)`, "g")))
          if (methods.has(method)) used.push(`${file}: ${name}.${method}`);
    }
    expect(instances).toBeGreaterThan(3);
    expect(used).toEqual([]);
  });

  it("stop the build when React Flow changes the lines this is about", () => {
    for (const line of [
      "builtinNodeTypes = {",
      "builtinEdgeTypes = {",
      "case ConnectionLineType.Bezier:",
      "jsx(EdgeUpdateAnchors,",
      "jsx(MarkerDefinitions$1,",
      "jsx(SelectionListener,",
      ...UNUSED_FLOW_METHODS.map((name) => `            ${name}`),
    ])
      expect(() => dropUnusedComponents(react.replaceAll(line, "types = {")), line).toThrow("changed");
  });

  it("don't grow parents, which the app's boundaries aren't", () => {
    const code = dropParentGrowth(system);
    const [before, after] = system.split(/^function handleExpandParent[\s\S]*?^\}\n/m);
    expect(code.startsWith(before)).toBe(true);
    expect(code.endsWith(after)).toBe(true);
    expect(() => dropParentGrowth(system.replace("function handleExpandParent", "function growParent"))).toThrow(
      "changed",
    );
  });
});
