import { inflateRawSync } from "node:zlib";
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

interface Chunk {
  type: "chunk";
  code: string;
  modules: Record<string, { renderedLength: number }>;
}
type Output = Chunk | { type: "asset"; source: string | Uint8Array };

const isCountModule = (id: string) => /[/\\]src[/\\](?:visits[/\\]|static[/\\]visitCount\.ts)/.test(id);

const VERCEL = "_vercel/insights";
/** The line's own class: its styles are a file of their own, whose module no chunk lists. */
const STYLES = "visit-notice";
const MARKS = [VERCEL, PAGE, SCRIPT, "diagrams.visits", STYLES];

/** What a file says, whatever its name: a zip (the agent skill's) is opened. One that can't be read is a leak. */
function contents(source: string | Uint8Array): Buffer[] | null {
  const file = Buffer.from(source as Uint8Array);
  if (file.length < 4 || file.readUInt32LE(0) !== 0x04034b50) return [file];
  const entries: Buffer[] = [];
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50;) {
    const [flags, method, size] = [file.readUInt16LE(at + 6), file.readUInt16LE(at + 8), file.readUInt32LE(at + 18)];
    const body = at + 30 + file.readUInt16LE(at + 26) + file.readUInt16LE(at + 28);
    // Bit 3: sizes come after the data. scripts/skill-zip.ts never writes that.
    if (flags & 8 || (method !== 0 && method !== 8)) return null;
    const data = file.subarray(body, body + size);
    entries.push(method === 8 ? inflateRawSync(data) : data);
    at = body + size;
  }
  return entries;
}

/**
 * Files that hold what they mustn't. A build without visitor counts has none of their modules, as noPrivateExamples
 * checks for private diagrams, and no file of any kind that mentions them. With counts, the app's own chunks and styles
 * may have them, but never name Vercel's script: only the counting page's does. Everything else the site hands out (the
 * Interactive HTML template, the agent skill and its zip) is still held to the first rule.
 */
export function visitorCountLeaks(bundle: Record<string, Output>, on: boolean): string[] {
  return Object.entries(bundle).flatMap(([name, file]) => {
    if (on && (name === PAGE || name === SCRIPT)) return [];
    if (file.type === "chunk") {
      const has = Object.entries(file.modules).some(([id, m]) => isCountModule(id) && m.renderedLength > 0);
      const marks = on ? [VERCEL] : MARKS;
      return (has && !on) || marks.some((mark) => file.code.includes(mark)) ? [name] : [];
    }
    const marks = on && name.endsWith(".css") ? MARKS.filter((mark) => mark !== STYLES) : MARKS;
    const texts = contents(file.source);
    return marks.includes(name) || !texts || marks.some((mark) => texts.some((t) => t.includes(mark))) ? [name] : [];
  });
}

/** Fails any build of an exported viewer that has visitor counts in it, whatever the app around it may have. */
export function noVisitorCounts(): Plugin {
  return {
    name: "no-visitor-counts",
    generateBundle(_options, bundle) {
      const leaks = visitorCountLeaks(bundle, false);
      if (leaks.length) this.error(`Visitor counts in an exported viewer: ${leaks.join(", ")}`);
    },
  };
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
