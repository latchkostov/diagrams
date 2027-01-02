import { expect, it } from "vitest";
import { DEFAULT_PARITY_MEMORY, parityContainerArgs, parityMemory } from "../../scripts/parity.mjs";
import { normalizeScriptOutput } from "../../tests/parity/lib/scriptOutput";

it("folds a temporary directory inside the checkout before folding the checkout", () => {
  const root = "/work/project",
    temporary = `${root}/tests/.output/tmp/run-abc`;
  expect(normalizeScriptOutput(`${temporary}/laid.json\n${root}/schema.json\n`, root, temporary)).toBe(
    "<tmp>/laid.json\n<repo>/schema.json\n",
  );
});

it("does the same for Windows separators, spaces and CRLF", () => {
  const root = "L:\\diagram projects",
    temporary = `${root}\\tests\\.output\\tmp\\run-abc`;
  expect(normalizeScriptOutput(`${temporary}\\export.html\r\n${root}\\schema.json\r\n`, root, temporary)).toBe(
    "<tmp>/export.html\n<repo>/schema.json\n",
  );
});

it("preserves transcripts when temporary files live outside the checkout", () => {
  expect(
    normalizeScriptOutput("/tmp/run-abc/laid.json\n/work/project/schema.json\n", "/work/project", "/tmp/run-abc"),
  ).toBe("<tmp>/laid.json\n<repo>/schema.json\n");
});

it("limits the parity browser container to 6g by default on every host and honors PARITY_MEMORY", () => {
  expect(DEFAULT_PARITY_MEMORY).toBe("6g");
  expect(parityMemory(undefined)).toBe("6g");
  expect(parityMemory("")).toBe("6g");
  expect(parityMemory(" 8G ")).toBe("8g");
  expect(parityMemory("4096m")).toBe("4096m");
  for (const invalid of ["0g", "6gb", "-4g", "auto"]) expect(() => parityMemory(invalid)).toThrow("PARITY_MEMORY");

  const ciArgs = parityContainerArgs({ image: "img", inside: "true", env: { CI: "true" } });
  expect(ciArgs.slice(ciArgs.indexOf("--memory"), ciArgs.indexOf("--memory") + 2)).toEqual(["--memory", "6g"]);

  const overrideArgs = parityContainerArgs({ image: "img", inside: "true", env: { PARITY_MEMORY: "10G" } });
  expect(overrideArgs.slice(overrideArgs.indexOf("--memory"), overrideArgs.indexOf("--memory") + 2)).toEqual([
    "--memory",
    "10g",
  ]);
});
