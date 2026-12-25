import MagicString from "magic-string";
import { parseAst, type Plugin } from "vite";

type Node = { type: string; start: number; end: number; source?: Node; options?: Node | null; value?: unknown };

/** `import(`, with any space, line break or comment before the bracket (a comment may also be in an ordinary import). */
const LAZY = /\bimport\s*[(/]/;

/**
 * For a build that is one file: turns each `import("./panel")` into an ordinary import, wrapped in a promise. With
 * nothing to download, a lazy import only makes the bundler keep the module, and all it reaches, in start-up wrappers
 * (15 kB of the skill's zip). Callers still get a promise, so nothing that waits for a panel changes.
 *
 * Modules then run in import order at startup, and their styles would follow that order too: the entry
 * (src/export/viewerEntry.tsx) names the style sheets of lazily loaded panels itself, to keep the cascade.
 */
export function eagerImports(): Plugin {
  return {
    name: "eager-imports",
    // After TypeScript and JSX, and after Vite's own import analysis of the source.
    enforce: "post",
    transform(code, id) {
      if (!LAZY.test(code)) return null;
      const names = new Map<string, string>();
      const text = new MagicString(code);
      const visit = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(visit);
        if (typeof value !== "object" || value === null) return;
        const node = value as Node;
        if (node.type === "ImportExpression") {
          const from = node.source?.value;
          if (typeof from !== "string") return this.error(`eager imports: ${id} imports a path made while running`);
          if (node.options) return this.error(`eager imports: ${id} imports ${from} with options, which would be lost`);
          const name = names.get(from) ?? `__eager_${names.size}`;
          names.set(from, name);
          text.overwrite(node.start, node.end, `Promise.resolve(${name})`);
          return;
        }
        Object.values(node).forEach(visit);
      };
      visit(parseAst(code).body);
      if (!names.size) return null;
      text.prepend([...names].map(([from, name]) => `import * as ${name} from ${JSON.stringify(from)};\n`).join(""));
      return { code: text.toString(), map: text.generateMap({ hires: true }) };
    },
  };
}
