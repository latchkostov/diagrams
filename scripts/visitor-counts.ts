import type { Plugin } from "vite";
import { buildStaticScript } from "./static-pages";

/**
 * The one switch for visitor counts on livediagrams.dev (docs/research/visitor-analytics.md). `false` takes all of it
 * out of every build: the notice, File ▸ Privacy's row, the counting page and Vercel's script.
 */
export const VISITOR_COUNTS = true;

/**
 * Which builds contain it. Only Vercel's production build of a project whose owner set VISITOR_COUNTS=1 there, so a
 * self-hosted copy (on Vercel too), a preview and the dev server never do. Read from the real environment only, never
 * from a .env file. The e2e build has the code so the tests can prove what it sends; on any address but
 * livediagrams.dev's it does nothing (countsHere in src/visits/site.ts).
 */
export function buildCountsVisitors(
  command: "build" | "serve",
  env: Record<string, string | undefined>,
  on: boolean = VISITOR_COUNTS,
): boolean {
  if (!on || command !== "build" || env.VITEST) return false;
  return env.VITE_E2E === "1" || (env.VERCEL_ENV === "production" && env.VISITOR_COUNTS === "1");
}

const PAGE = "visit-count.html";
const SCRIPT = "visit-count.js";

/** The page the hidden frame loads. Its address never changes and says nothing about the diagram. */
export const COUNT_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="robots" content="noindex" />
    <title>Visitor count</title>
    <script src="./${SCRIPT}"></script>
  </head>
  <body></body>
</html>
`;

type Output = { type: "chunk"; code: string } | { type: "asset"; source: string | Uint8Array };

/**
 * Files that hold what they mustn't. Vercel's script is named in the counting page's own script and nowhere else (the
 * Interactive HTML template included); a build without visitor counts mentions neither the counting page nor the
 * stored choice.
 */
export function visitorCountLeaks(bundle: Record<string, Output>, on: boolean): string[] {
  return Object.entries(bundle).flatMap(([name, file]) => {
    if (on && name === SCRIPT) return [];
    const source = file.type === "chunk" ? file.code : file.source;
    const text =
      typeof source === "string" ? source : /\.(?:js|html)$/.test(name) ? Buffer.from(source).toString() : "";
    const named = !on && (name === PAGE || name === SCRIPT || text.includes(PAGE) || text.includes("diagrams.visits"));
    return named || text.includes("_vercel/insights") ? [name] : [];
  });
}

/** Defines `__VISITOR_COUNTS__`, writes the counting page where it's on, and fails a build that breaks the rule above. */
export function visitorCounts(): Plugin {
  let on = false;
  let root = "";
  return {
    name: "visitor-counts",
    config(_config, { command }) {
      on = buildCountsVisitors(command, process.env);
      return { define: { __VISITOR_COUNTS__: JSON.stringify(on) } };
    },
    configResolved(config) {
      root = config.root;
    },
    generateBundle: {
      // After deploymentSwitches() has dropped the files nothing loads.
      order: "post",
      async handler(_options, bundle) {
        const leaks = visitorCountLeaks(bundle, on);
        if (leaks.length) this.error(`Visitor counts in files that mustn't have them: ${leaks.join(", ")}`);
        if (!on) return;
        this.emitFile({ type: "asset", fileName: PAGE, source: COUNT_PAGE });
        this.emitFile({ type: "asset", fileName: SCRIPT, source: await buildStaticScript(root, "visitCount") });
      },
    },
  };
}
