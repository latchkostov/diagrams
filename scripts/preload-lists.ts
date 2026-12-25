import type { Plugin, Rolldown } from "vite";

/** What of a chunk decides which files are there once it runs. */
export type PreloadChunk = Pick<Rolldown.OutputChunk, "fileName" | "isEntry" | "imports"> & {
  viteMetadata?: { importedCss: Set<string> };
};

/**
 * Vite lists the files each `import()` needs, to fetch them at once rather than one after another. The lists hold much
 * that is there already: what the page itself loaded, and what the importing chunk came with. Left out here, from the
 * chunks as built: naming those files again only makes the importing chunk larger. Vite asks about scripts only, and
 * lists the stylesheets itself.
 *
 * The imported chunk is in its own list too. `import()` asks for it in the same moment, so it is left out as well,
 * unless it brings a stylesheet that isn't there yet: Vite waits for that one before it imports.
 */
export function neededPreloads(chunks: ReadonlyMap<string, PreloadChunk>) {
  /** The files that are there once these chunks run: they, what they import, and the styles of all of them. */
  const loadedWith = (from: Iterable<PreloadChunk>) => {
    const files = new Set<string>();
    const styles = new Set<string>();
    const seen = new Set(from);
    for (const chunk of seen) {
      files.add(chunk.fileName);
      for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css);
      for (const name of chunk.imports) {
        const next = chunks.get(name);
        if (next) seen.add(next);
      }
    }
    return { files, styles };
  };
  const from = (file: string) => {
    const chunk = chunks.get(file);
    return loadedWith(chunk ? [chunk] : []);
  };
  const entries = [...chunks.values()].filter((chunk) => chunk.isEntry);
  if (entries.length > 1)
    throw new Error(
      `preload-lists: the lists assume one page, and the build has ${entries.length} entries ` +
        `(${entries.map((chunk) => chunk.fileName).join(", ")}). Files one page loaded aren't there on another: ` +
        "work out the page's files per entry in scripts/preload-lists.ts",
    );
  const page = loadedWith(entries);
  const byHost = new Map<string, ReturnType<typeof loadedWith>>();
  return (file: string, scripts: string[], host: string): string[] => {
    const here = byHost.get(host) ?? from(host);
    byHost.set(host, here);
    const waits = [...from(file).styles].some((css) => !page.styles.has(css) && !here.styles.has(css));
    return scripts.filter((dep) => (dep === file ? waits : !page.files.has(dep) && !here.files.has(dep)));
  };
}

/** The plugin reads the finished chunks; `resolveDependencies` (build.modulePreload) then answers from them. */
export function preloadLists() {
  let needed: ReturnType<typeof neededPreloads> | undefined;
  const plugin: Plugin = {
    name: "preload-lists",
    apply: "build",
    enforce: "pre",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((out) => out.type === "chunk");
      needed = neededPreloads(new Map(chunks.map((chunk) => [chunk.fileName, chunk])));
    },
  };
  return {
    plugin,
    resolveDependencies(file: string, deps: string[], { hostId, hostType }: { hostId: string; hostType: string }) {
      if (hostType === "html") return deps;
      if (!needed) throw new Error("preload-lists: Vite asked for a list before the chunks were ready");
      return needed(file, deps, hostId);
    },
  };
}
