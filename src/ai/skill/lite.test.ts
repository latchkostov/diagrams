import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateLiteFiles, LITE_DIR, liteRegion } from "../../../scripts/skill-lite";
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
    const root = process.cwd();
    const expected = generateLiteFiles(root);
    const files: string[] = [];
    const walk = (rel: string) => {
      for (const name of readdirSync(path.join(root, LITE_DIR, rel))) {
        const file = path.posix.join(rel, name);
        const stat = lstatSync(path.join(root, LITE_DIR, file));
        expect(stat.isSymbolicLink(), file).toBe(false);
        if (stat.isDirectory()) walk(file);
        else {
          expect(stat.isFile(), file).toBe(true);
          files.push(file);
        }
      }
    };
    walk("");
    expect(files.sort()).toEqual(Object.keys(expected).sort());
    expect(files.length).toBeLessThanOrEqual(512);
    for (const file of files) {
      expect(file).toMatch(/\.(md|json)$/);
      expect(path.basename(file)).not.toMatch(
        /^(package\.json|pnpm-workspace\.yaml|.*lock.*|\.npmrc|\.yarnrc.*|bower\.json|deno\.jsonc?|bunfig\.toml|composer\.json)$/i,
      );
      const data = readFileSync(path.join(root, LITE_DIR, file));
      expect(data.subarray(0, 2).toString(), file).not.toBe("#!");
      expect(data.length, file).toBeLessThanOrEqual(262_144);
      expect(data.equals(Buffer.from(expected[file])), `${file}: run pnpm regen`).toBe(true);
      if (file.endsWith(".md"))
        for (const [, href] of data.toString("utf8").matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g))
          expect(existsSync(path.join(root, LITE_DIR, path.dirname(file), href)), `${file} -> ${href}`).toBe(true);
    }
    // Local budget for the whole submission, independent of the directory's per-file limit.
    expect(files.reduce((sum, file) => sum + Buffer.byteLength(expected[file]), 0)).toBeLessThan(48 * 1024);
    expect(files.filter((file) => file.endsWith(".json"))).toEqual([".claude-plugin/plugin.json"]);
    for (const file of files.filter((file) => file.endsWith(".md")))
      expect(expected[file], file).not.toMatch(/scripts\/|\.mjs\b|\/plugin\b|\bpnpm\b|https?:\/\//);
    const stencils = expected["reference/stencils.md"].split("\n## ").slice(1);
    for (const { id, simRole } of catalog)
      expect(
        stencils.find((section) => section.startsWith(simRole + "\n")),
        id,
      ).toContain(`\`${id}\``);
    expect(expected["SKILL.md"]).toContain('"private": true');
    const manifest = JSON.parse(expected[".claude-plugin/plugin.json"]);
    expect(manifest).not.toHaveProperty("icon");
    expect(manifest).toMatchObject({
      name: "livediagrams",
      displayName: "Live Diagrams",
      version: "1.1.0",
    });
  });
});
