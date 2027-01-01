import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateLiteFiles, liteRegion } from "../../../scripts/skill-lite";
import { catalog } from "../../stencils/catalog";

describe("script-free directory channel", () => {
  it.each(["plan", "rules"])("requires a unique ordered %s region", (name) => {
    const begin = `<!-- BEGIN lite:${name} -->`;
    const end = `<!-- END lite:${name} -->`;
    const source = `${begin}\nShared knowledge\n${end}`;
    expect(liteRegion(source, name)).toBe("Shared knowledge\n");
    for (const invalid of [
      source.replace(begin, ""),
      source.replace(end, ""),
      `${begin}\n${source}`,
      `${source}\n${end}`,
      `${end}\nShared knowledge\n${begin}`,
    ])
      expect(() => liteRegion(invalid, name)).toThrow(`Expected one ordered lite:${name} region`);
  });

  it("ships only generated text files, with no bundled icon or fonts", () => {
    const expected = generateLiteFiles(process.cwd());
    // What the next release publishes; the committed folder is checked as released (packaging.test.ts).
    const files = Object.keys(expected).sort();
    expect(files.length).toBeLessThanOrEqual(512);
    for (const file of files) {
      expect(file).toMatch(/\.(md|json)$/);
      expect(path.basename(file)).not.toMatch(
        /^(package\.json|pnpm-workspace\.yaml|.*lock.*|\.npmrc|\.yarnrc.*|bower\.json|deno\.jsonc?|bunfig\.toml|composer\.json)$/i,
      );
      const data = Buffer.from(expected[file]);
      expect(data.subarray(0, 2).toString(), file).not.toBe("#!");
      expect(data.length, file).toBeLessThanOrEqual(262_144);
    }
    // Local budget for the whole submission, independent of the directory's per-file limit.
    expect(files.reduce((sum, file) => sum + Buffer.byteLength(expected[file]), 0)).toBeLessThan(48 * 1024);
    expect(files.filter((file) => file.endsWith(".json"))).toEqual([".claude-plugin/plugin.json"]);
    for (const file of files.filter((file) => file.endsWith(".md")))
      expect(expected[file], file).not.toMatch(/scripts\/|\.mjs\b|\/plugin\b|\bpnpm\b|https?:\/\//);
    const readme = expected["README.md"];
    const stencils = readme.split("\n### ").slice(1);
    for (const { id, simRole } of catalog)
      expect(
        stencils.find((section) => section.startsWith(simRole + "\n")),
        id,
      ).toContain(`\`${id}\``);
    expect(expected["SKILL.md"]).toContain('"private": true');
    const example = JSON.parse(readme.split("```json\n")[1].split("```")[0]);
    expect(example.format).toBe("diagrams/v2");
    for (const node of example.nodes) expect(catalog.some((s) => s.id === node.stencil)).toBe(true);
    for (const file of ["SKILL.md", "reference/format.md", "reference/simulation.md"]) {
      expect(expected[file], file).not.toMatch(/\]\(|\.md\b|\breadme\b|\bfetch\b|\bprops\.group\b/i);
    }
    const manifest = JSON.parse(expected[".claude-plugin/plugin.json"]);
    expect(manifest).not.toHaveProperty("icon");
    expect(manifest).toMatchObject({
      name: "livediagrams",
      displayName: "Live Diagrams",
      version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
    });
  });
});
