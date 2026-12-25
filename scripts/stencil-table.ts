import { normalizePath, type Plugin } from "vite";
import { catalog } from "../src/stencils/catalog";
import type { Stencil } from "../src/model/types";

/**
 * The stencil catalog (src/stencils/catalog.ts) with only the fields a build reads, for the parts of the agent
 * skill's download: an exported file draws a stencil's name, icon and colour and never shows its description, vendor
 * or palette category; the skill's scripts need ids, names and roles. The whole catalog costs each about 11 kB of zip.
 */
export type StencilField = Exclude<keyof Stencil, "id">;

const SOURCE = /[/\\]src[/\\]stencils[/\\]catalog\.ts$/;
const FULL = /[/\\]src[/\\]stencils[/\\]vendorCatalog\.ts$/;

/** The module that takes the catalog's place: one text column per field, in the catalog's order. */
export function stencilTable(fields: readonly StencilField[], list: readonly Stencil[] = catalog): string {
  const keys = ["id", ...fields] as const;
  const columns = keys.map((key) =>
    list
      .map((s) => {
        const value = s[key];
        if (value === undefined || value.includes("|"))
          throw new Error(`stencil table: ${s.id} has no "${key}", or one with "|"`);
        return value;
      })
      .join("|"),
  );
  const [ids, ...rest] = columns.map((column) => `${JSON.stringify(column)}.split("|")`);
  return (
    `const ${rest.map((column, i) => `c${i} = ${column}`).join(", ")};\n` +
    `export const catalog = ${ids}.map((id, i) => ({ id, ${fields.map((key, i) => `${key}: c${i}[i]`).join(", ")} }));\n`
  );
}

/** Puts it in place of src/stencils/catalog.ts, and fails the build if the whole catalog comes back another way. */
export function stencilTablePlugin(fields: readonly StencilField[]): Plugin {
  return {
    name: "stencil-table",
    enforce: "pre",
    load: (id) => (SOURCE.test(id) ? { code: stencilTable(fields), moduleType: "js" } : null),
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle))
        if (out.type === "chunk")
          for (const [id, module] of Object.entries(out.modules))
            if (module.renderedLength > 0 && FULL.test(normalizePath(id)))
              this.error("stencil table: the full stencil catalog got into the build");
    },
  };
}
