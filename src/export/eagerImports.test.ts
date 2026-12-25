import { describe, expect, it } from "vitest";
import { eagerImports } from "../../scripts/eager-imports";

// The exported file's build turns lazy imports into ordinary ones (scripts/eager-imports.ts): each spelling of one is
// either converted or stops the build, never left as it is.

const run = (code: string): string | undefined => {
  const transform = eagerImports().transform as (code: string, id: string) => { code: string } | null;
  const context = {
    error(message: string) {
      throw new Error(message);
    },
  };
  return transform.call(context as never, code, "/src/panel.js")?.code;
};

describe("eager imports", () => {
  it.each([
    ["plain", 'import("./panel")'],
    ["a space", 'import ("./panel")'],
    ["a line break", 'import\n("./panel")'],
    ["a comment before the bracket", 'import /* the panel */ ("./panel")'],
    ["a line comment before the bracket", 'import // the panel\n("./panel")'],
    ["a comment inside", 'import(/* @vite-ignore */ "./panel")'],
  ])("converts a lazy import written with %s", (_name, lazy) => {
    expect(run(`export const open = () => ${lazy};`)).toBe(
      'import * as __eager_0 from "./panel";\nexport const open = () => Promise.resolve(__eager_0);',
    );
  });

  it("imports a module once, however often it's opened", () => {
    expect(run('const a = () => import("./a"), b = () => import("./b"), c = () => import ("./a");')).toBe(
      'import * as __eager_0 from "./a";\nimport * as __eager_1 from "./b";\n' +
        "const a = () => Promise.resolve(__eager_0), b = () => Promise.resolve(__eager_1), c = () => Promise.resolve(__eager_0);",
    );
  });

  it.each([
    ["import attributes", 'import("./data.json", { with: { type: "json" } })', /data\.json with options/],
    ["a path made while running", "import(`./${name}`)", /path made while running/],
  ])("stops the build on %s", (_name, lazy, message) => {
    expect(() => run(`export const open = (name) => ${lazy};`)).toThrow(message);
  });

  it.each([
    'import { a } from "./a";\nexport default a;',
    'import /* named */ { a } from "./a";\nexport default a;',
    "export const url = import.meta.url;",
    'export const text = "import(1)";',
  ])("leaves other code alone: %s", (code) => {
    expect(run(code)).toBeUndefined();
  });
});
