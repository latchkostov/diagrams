import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { trimTransitionMethods } from "../../scripts/pan-zoom-transitions";

const reactFlow = createRequire(createRequire(import.meta.url).resolve("@xyflow/react"));
const systemPath = reactFlow.resolve("@xyflow/system");
const system = createRequire(systemPath);

it("adapts the installed D3 entry while retaining the camera's transition operations", () => {
  const entry = system.resolve("d3-transition").replace(/[/\\]index\.js$/, "/transition/index.js");
  const source = readFileSync(entry, "utf8");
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
