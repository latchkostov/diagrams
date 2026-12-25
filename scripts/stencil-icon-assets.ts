import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

/** Enough to tell an icon's versions apart; two icons that share one fail the build. */
const HASH = 4;

/**
 * Per-icon content hashes preserve cached URLs when other glyphs change. The exported viewer keeps its own subsetted URL
 * module. `catalogIcons` are the icons of src/stencils/catalog.ts, in its order: the app has that list already, so the
 * table reads their names from it and lists only the hashes, plus the names of icons no stencil in the catalog uses.
 */
export function stencilIconAssets(catalogIcons: readonly string[] = []): Plugin {
  return {
    name: "stencil-icon-assets",
    apply: "build",
    enforce: "pre",
    transform(_code, id) {
      if (!/[/\\]src[/\\]stencils[/\\]iconUrls\.ts$/.test(id)) return;
      const dir = join(dirname(id), "icons");
      const files = readdirSync(dir)
        .filter((name) => name.endsWith(".svg"))
        .sort()
        .map((name) => {
          const file = join(dir, name);
          this.addWatchFile(file);
          const source = readFileSync(file);
          const hash = createHash("sha256").update(source).digest("base64url").slice(0, HASH);
          return { name: name.slice(0, -4), source, hash };
        });
      const taken = new Map<string, Buffer>();
      for (const file of files) {
        // Some file systems don't tell upper case from lower case.
        const other = taken.get(file.hash.toLowerCase());
        if (other && !other.equals(file.source))
          this.error(`Icons share the hash ${file.hash} (${file.name}): use a longer one`);
        taken.set(file.hash.toLowerCase(), file.source);
        this.emitFile({
          type: "asset",
          fileName: `assets/${file.hash}.svg`,
          source: file.source,
        });
      }
      const hashes = new Map(files.map((f) => [f.name, f.hash]));
      const listed = new Set(catalogIcons);
      for (const name of listed) if (!hashes.has(name)) this.error(`The stencil catalog names a missing icon: ${name}`);
      const others = files.map((f) => f.name).filter((name) => !listed.has(name));
      const names = [
        ...(listed.size ? ["...catalog.map((stencil) => stencil.icon)"] : []),
        ...others.map((name) => JSON.stringify(name)),
      ];
      return `
        ${listed.size ? 'import { catalog } from "./catalog";' : ""}
        const hashes = ${JSON.stringify([...listed, ...others].map((name) => hashes.get(name)).join(""))}.match(/.{${HASH}}/g);
        export const iconUrls = {};
        [...new Set([${names.join(", ")}])].forEach((name, i) => {
          iconUrls["./icons/" + name + ".svg"] = import.meta.env.BASE_URL + "assets/" + hashes[i] + ".svg";
        });
        export function iconUrl(icon) { return iconUrls["./icons/" + icon + ".svg"]; }
      `;
    },
  };
}
