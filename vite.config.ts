import { staticPages } from "./scripts/static-pages";
import { publicExamplesOnly } from "./scripts/public-examples-only";
import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exampleMetadataPlugin } from "./scripts/example-metadata";
import { stencilIconAssets } from "./scripts/stencil-icon-assets";
import { skillAssetsPlugin } from "./scripts/skill-assets";
import { securityHeaders } from "./scripts/security-headers";
import { interactiveViewer } from "./scripts/interactive-viewer";
import { deploymentSwitches } from "./scripts/deployment-env";
import { selfHostBuildHeaders, selfHostPreviewHeaders } from "./scripts/self-host-headers";
import { i18n } from "./scripts/i18n-plugin";
import { schemaAssets } from "./scripts/schema-assets";
import { engineVersion } from "./scripts/engine-version";
import { viewerBundleFixture } from "./scripts/viewer-bundle";
import { lazySurfaceHmr } from "./scripts/lazy-surface-hmr";
import { panZoomTransitions } from "./scripts/pan-zoom-transitions";
import { reactFlowBuild } from "./scripts/react-flow-build";
import { noVisitorCounts, visitorCounts } from "./scripts/visitor-counts";
import { preloadLists } from "./scripts/preload-lists";
import { catalog } from "./src/stencils/catalog";

/**
 * `VITE_E2E=1` builds the app for the e2e suite: a production build that keeps the dev-only test hooks
 * (the `?storage=test` provider, the Lab tab). Every other build must leave them out.
 */
const E2E_BUILD = process.env.VITE_E2E === "1";

/**
 * The commit this build is from (Vercel's, else the checkout's), shown by the Lab's on-device evals so a
 * run says which code it measured (run 5 measured a stale production deploy without knowing it).
 */
const BUILD_SHA = (() => {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
})();

/** Fails a production build if anything from src/examples/private (local-only work diagrams) ships. */
export function noPrivateExamples(): Plugin {
  const isPrivate = (id: string) =>
    /[/\\]examples[/\\]private[/\\]/.test(id) || /[/\\]localOnly\.dev\.ts(?:\?|$)/.test(id);
  return {
    name: "no-private-examples",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        const leaked = Object.entries(out.modules).filter(([id, m]) => isPrivate(id) && m.renderedLength > 0);
        if (leaked.length) this.error(`Local-only example or fingerprint data bundled into ${out.fileName}`);
      }
    },
  };
}

/** Fails a build that isn't the e2e build if a dev-only test hook ships (see E2E_BUILD). */
function noTestHooks(): Plugin {
  // The test storage provider, and the Lab (a development tool whose Load JSON stores pasted diagrams).
  const isHook = (id: string) =>
    /[/\\]interop[/\\]storage[/\\]testProvider\.ts$/.test(id) || /[/\\]src[/\\]lab[/\\]LabView\.tsx$/.test(id);
  return {
    name: "no-test-hooks",
    apply: "build",
    generateBundle(_options, bundle) {
      if (E2E_BUILD) return;
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        const hooks = Object.entries(out.modules).filter(([id, m]) => isHook(id) && m.renderedLength > 0);
        // The camera's command journal (src/canvas/camera/journal.ts), the interaction journal
        // (src/canvas/interaction/journal.ts) and the React Flow store probe (src/canvas/interaction/flowProbe.ts)
        // fold away outside e2e builds.
        if (
          hooks.length ||
          out.code.includes("Test storage") ||
          out.code.includes("__cameraJournal") ||
          out.code.includes("__interactionJournal") ||
          out.code.includes("__flowProbe") ||
          out.code.includes("__historyProbe") ||
          out.code.includes("__documentProbe") ||
          out.code.includes("__guidesProbe") ||
          out.code.includes("__passwordWork")
        )
          this.error(`e2e-only test hooks bundled into ${out.fileName}; only VITE_E2E=1 builds may include them`);
      }
    },
  };
}

/**
 * The canvas's code in two chunks. Left alone, the bundler splits what CanvasView imports (beyond the entry)
 * into a dozen small chunks, shared with the live session, the Lab, the stencil library, the converters and
 * so on, and the canvas's first view queues for each of them. Instead: "CanvasView" holds what only code
 * that comes with the canvas uses (React Flow included); "canvas-shared" holds the rest, the few modules
 * that code able to load without a canvas (the stencil library, the command palette, the converters, ...)
 * also imports, so opening that code never downloads the canvas itself. The plugin reads the module graph
 * once it is known; the groups (build.rolldownOptions.output.codeSplitting) apply it.
 */
function canvasChunks() {
  const groups = new Map<string, string>();
  const eager = new Set<string>();
  const plugin: Plugin = {
    name: "canvas-chunk",
    apply: "build",
    buildEnd() {
      groups.clear();
      eager.clear();
      const info = (id: string) => this.getModuleInfo(id);
      const ids = [...this.getModuleIds()];
      const reach = (from: Iterable<string>) => {
        const seen = new Set<string>();
        const stack = [...from];
        for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
          if (seen.has(id)) continue;
          seen.add(id);
          stack.push(...(info(id)?.importedIds ?? []));
        }
        return seen;
      };
      const canvas = ids.find((id) => /[/\\]src[/\\]canvas[/\\]CanvasView\.tsx$/.test(id));
      if (!canvas) return;
      const initial = reach(ids.filter((id) => info(id)?.isEntry));
      // Group scripts only: moving our CSS ahead of the entry's React Flow stylesheet reverses
      // equal-specificity overrides (node move and editing-pane default cursors, among others).
      for (const id of initial) if (/[/\\]src[/\\].*\.tsx?$/.test(id)) eager.add(id);
      const own = [...reach([canvas])].filter((id) => !initial.has(id));
      // Code that only ever loads with the canvas: its own modules, what they alone import dynamically (the
      // live session, its dialogs, ...), the version comparison (it opens over the canvas and draws with its
      // renderers; the shell imports it), an incident on call (a canvas that runs, drawn by Live: what it needs of
      // either must not move into the parts that the gallery and the palette download), and the Lab (a development
      // tool made of canvases).
      const withCanvas = new Set(own);
      const lazy = ids.filter((id) => info(id)?.dynamicImporters.length);
      const overCanvas = (id: string) =>
        /[/\\]src[/\\](?:lab[/\\]LabView|compare[/\\]CompareDialog|challenges[/\\]OnCallApp)\.tsx$/.test(id);
      for (let grew = true; grew;) {
        grew = false;
        for (const id of lazy) {
          const onlyFromCanvas = info(id)?.dynamicImporters.every((by) => withCanvas.has(by));
          // Startup's modules never join (another module may still import() one): waiting for them would never end.
          if (withCanvas.has(id) || initial.has(id) || !(overCanvas(id) || onlyFromCanvas)) continue;
          for (const dep of reach([id])) if (!initial.has(dep)) withCanvas.add(dep);
          grew = true;
        }
      }
      const shared = reach(lazy.filter((id) => !withCanvas.has(id)));
      for (const id of own) groups.set(id, shared.has(id) ? "canvas-shared" : "CanvasView");
      // Optional surfaces share this runtime without acquiring the canvas implementation.
      for (const id of own)
        if (
          /[/\\]src[/\\](?:lib[/\\](?:lazySurface|lazySurfaces|machine)\.tsx?|canvas[/\\]interaction[/\\]context\.ts)$/.test(
            id,
          )
        )
          groups.set(id, "canvas-shared");
      // Live's static graph already downloads together. Give it the same two-part
      // layout as the canvas instead of paying a gzip dictionary and import wrappers
      // for each shared helper. Preserve independent consumers (planning, checks,
      // the Lab) by keeping their dependencies in the shared part.
      const live = ids.find((id) => /[/\\]src[/\\]live[/\\]LiveSession\.tsx$/.test(id));
      if (!live) return;
      const beforeLive = reach([...initial, canvas]);
      const liveOwn = [...reach([live])].filter((id) => !beforeLive.has(id));
      // Reuse the independent-consumer closure above: optional canvas readouts
      // and the Lab may use Live UI, but Your diagrams must never acquire it.
      for (const id of liveOwn)
        // File dialogs need their formatters even while a Live download is held.
        if (!/[/\\]src[/\\]i18n[/\\]/.test(id) && (/[/\\]src[/\\].*\.tsx?$/.test(id) || id.endsWith("?url")))
          // Edit's inspector, rooms and image exports also need these without the Live implementation.
          groups.set(
            id,
            /[/\\]src[/\\](?:live[/\\](?:format|scalingWait)|sim[/\\]scalingBridge|canvas[/\\]camera[/\\]frameCapture)\.ts$/.test(
              id,
            )
              ? "live-helpers"
              : shared.has(id)
                ? "live-shared"
                : "LiveSession",
          );
    },
  };
  return {
    plugin,
    eager,
    // Only these modules: everything they import is in the entry, which always loads first, or in a group.
    group: { name: (id: string) => groups.get(id) ?? null, includeDependenciesRecursively: false },
  };
}
/**
 * Message luck and following calls (src/sim/luck.ts): only What breaks first and latency budgets use them, each in a
 * worker of its own, so the engine Live downloads leaves them out. In dev and tests one engine serves both.
 */
const messageLuck = (on: (command: "build" | "serve") => boolean): Plugin => ({
  name: "message-luck",
  enforce: "pre",
  config: (_config, { command }) => ({ define: { __MESSAGE_LUCK__: JSON.stringify(on(command)) } }),
});
/** Workers take the app's `define`. The two that need it have it replaced, in the one module that reads it. */
const messageLuckInWorkers = (): Plugin => {
  let plays = false;
  return {
    name: "message-luck-in-workers",
    enforce: "pre",
    // Each worker is a build of its own, with this plugin made anew.
    buildStart({ input }) {
      plays = Object.values(input).some((id) =>
        /[/\\]src[/\\](?:checks[/\\]outageWorker|live[/\\]followCallsWorker)\.ts$/.test(id),
      );
    },
    transform(code, id) {
      if (plays && /[/\\]src[/\\]sim[/\\]luck\.ts$/.test(id))
        return code.replace(/= typeof __MESSAGE_LUCK__.*;/, "= true;");
    },
  };
};

const canvas = canvasChunks();
const preload = preloadLists();
// The Interactive HTML export's template: its own single-file build, emitted beside the app.
const viewer = interactiveViewer(() => [noPrivateExamples(), noVisitorCounts()]);

export default defineConfig({
  // Relative base so the build can be served from any sub-path (e.g. latchkostov.com/tools/diagrams/).
  base: "./",
  // Linux gates share installed dependencies, but never another server's optimizer metadata.
  cacheDir:
    process.env.E2E_GATE === "1"
      ? `tests/.output/vite-cache-${process.env.E2E_DEV_PORT ?? process.env.E2E_PORT ?? "default"}`
      : undefined,
  // React Flow's store asks for the package's entry for React 17, which carries its own useSyncExternalStore. This is
  // the same code on React's.
  resolve: { alias: { "use-sync-external-store/shim/with-selector.js": "use-sync-external-store/with-selector.js" } },
  // Reports contain HTML snapshots. Watching them adds work and broadcasts reloads
  // during the same test run, even though none is application source.
  server: { watch: { ignored: ["**/tests/.output/**"] } },
  plugins: [
    ...(process.env.VITEST || process.env.E2E_GATE === "1" ? [publicExamplesOnly()] : []),
    // Messages inlined where they're used, each language a lazy catalog (src/i18n, docs/I18N.md).
    i18n(),
    staticPages(),
    exampleMetadataPlugin(),
    schemaAssets(),
    ...(process.env.VITEST ? [] : [lazySurfaceHmr()]),
    react(),
    panZoomTransitions(),
    reactFlowBuild(),
    messageLuck((command) => command !== "build"),
    noPrivateExamples(),
    noTestHooks(),
    // The agent skill's /skill/ folder and zip, with the current viewer template.
    skillAssetsPlugin(viewer.api.template),
    // CSP and the other security headers on `vite preview`, exactly as vercel.json sends them. Not in dev.
    securityHeaders(),
    stencilIconAssets(catalog.map((stencil) => stencil.icon)),
    canvas.plugin,
    preload.plugin,
    viewer,
    ...(E2E_BUILD ? [viewerBundleFixture()] : []),
    // Self-hosting switches (src/lib/deployment.ts, docs/SELF-HOSTING.md), folded to constants; the brand name.
    deploymentSwitches(),
    // Visitor counts on livediagrams.dev (one switch, off in every other build); after the switches drop dead files.
    visitorCounts(),
    // `vite preview` with a self-hosted copy's headers, for PREVIEW_HEADERS=self-host (the e2e suite).
    selfHostPreviewHeaders(),
    selfHostBuildHeaders(),
  ],
  // Always defined, so `import.meta.env.VITE_E2E === "1"` folds to a constant and the hooks drop out.
  define: {
    "import.meta.env.VITE_E2E": JSON.stringify(E2E_BUILD ? "1" : ""),
    // A plain constant, not import.meta.env: env keys land in the entry chunk's env object.
    __BUILD_SHA__: JSON.stringify(BUILD_SHA),
    // The simulation engine's version (src/sim/version.ts): shared Live follows only the same engine.
    __ENGINE_VERSION__: JSON.stringify(engineVersion(fileURLToPath(new URL(".", import.meta.url)))),
    // Test-only engine oracles (EngineOptions.sameArrivals) run under Vitest and fold out of every shipped build.
    __TEST_ORACLES__: JSON.stringify(!!process.env.VITEST),
    // A run takes what is added to its diagram (src/sim/joins.ts). The viewers' own builds say no.
    __RUN_JOINS__: "true",
    // Source names only serve Node-side generated surface tests, not the browser's runtime policies.
    __LAZY_SURFACE_METADATA__: JSON.stringify(!!process.env.VITEST),
  },
  worker: { plugins: () => [messageLuckInWorkers()] },
  build: {
    modulePreload: { resolveDependencies: preload.resolveDependencies },
    // Icons are many small SVGs; serving them as cached files keeps them out of the main JS chunk.
    assetsInlineLimit: 0,
    rolldownOptions: {
      // Every imported constant inlined where it's read (the default inlines only some reads): the self-hosting
      // switches (src/lib/deployment.ts) fold in every chunk, so the code they turn off drops out.
      optimization: { inlineConst: true },
      output: {
        // Keep upstream notices, including the MIT-licensed image-export port, in the shipped JavaScript.
        comments: { legal: true },
        codeSplitting: {
          groups: [
            canvas.group,
            // The file-format catalogue, role lookup, grammar and validators already load together.
            // Keep their initialization in one model chunk; splitting the schema constants
            // across manual groups creates a dependency cycle and wastes compression headroom. A schema missing
            // here lands in the shell's chunk, which runs after this one: only the built app crashes
            // (bundleSplit.build.heavy.test.ts checks). i18n/core is the one shell module the validators use.
            {
              name: "native",
              test: /[/\\]src[/\\](?:interop[/\\](?:native|codec)|i18n[/\\]core|lib[/\\]thumbnail|canvas[/\\](?:membership|nodes[/\\]size)|stencils[/\\](?:roles|catalog|vendorCatalog|vendorParents)|model[/\\](?:annotations|borderRadius|collapsed|colors|groupHierarchy|requestRouting|quotaSchema|simLimits|edgeRoute|types|kedaBindings|resourceBudget|autoscalingSchema|autoscaling|faults|brokerRoutes|checks|comments|admissionSchema|admission|ids|relations|revisions|jsonSchema|prices|simProps|caching|cacheValidation|cacheAside|routingValidation|resourceValidation))\.ts$/,
              includeDependenciesRecursively: false,
            },
            // Pure playback grammar/resolution helpers: shared by Live, checks and planning. Keep the engine
            // and optional UI outside this group; their existing on-demand boundaries stay intact.
            {
              name: "playback-model",
              test: /[/\\]src[/\\](?:sim[/\\](?:admission|ledger|units|breaker|admissionPolicy|retryPolicy|scale|dueHeap|timing|colors|defaults|topology|routeMatching)|stencils[/\\](?:profileFamilies|profiles)|model[/\\](?:brokers|resourceRuntime|routingAppearance))\.ts$/,
              includeDependenciesRecursively: false,
            },
            // These small, shared Live helpers otherwise pay separate import/export and gzip overheads.
            {
              name: "live-helpers",
              test: /[/\\]src[/\\](?:live[/\\](?:format|healthWindow|storm|readoutDiagram|diagramReader|checkpointRing)|sim[/\\](?:capacityInputs|replayControls|deadLetter|deque|shedQueue)|trace[/\\](?:format|path))\.ts$/,
              includeDependenciesRecursively: false,
            },
            // The inspector's words for settings, which the version comparison says them with. Loaded on demand as before,
            // as one chunk: five of a few hundred bytes each cost every list of preloads more than they hold.
            {
              name: "setting-words",
              test: /[/\\]src[/\\](?:planning[/\\](?:admissionFieldBindings|routeLook)|canvas[/\\]inspector[/\\](?:sideLabel|simFields)|i18n[/\\]settingsWords)\.ts$/,
              includeDependenciesRecursively: false,
            },
            // Keep the diagram-free identity table independent: the shell can initialize its example list
            // without a cycle through translation callbacks.
            {
              name: "examples",
              test: /[/\\]src[/\\]examples[/\\]identity\.ts$/,
              includeDependenciesRecursively: false,
            },
            {
              name: "shell-runtime",
              // Only modules already in the entry's static graph, plus React's startup runtime. Sharing
              // their dictionary does not bring any optional surface into the startup closure.
              test: (id) =>
                canvas.eager.has(id) ||
                /[/\\]node_modules[/\\](?:react[/\\]|react-dom[/\\](?:(?:index|client)\.js$|cjs[/\\]react-dom(?:-client)?\.production\.js$)|scheduler[/\\])/.test(
                  id,
                ),
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  // Shared runtime defaults also used by the parity/benchmark configs that extend this config.
  test: {
    globalSetup: ["src/test/globalSetup.ts"],
    setupFiles: ["src/test/setup.ts"],
    environment: "node",
    testTimeout: process.env.CI ? 40_000 : 5_000,
    css: { include: [/tokens\.css/] },
  },
});
