import type { Rollup } from "vite";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { APPROVED_STUN, APPROVED_TRACKERS } from "../../scripts/deployment-env";
import { selfHostHeaderManifest } from "../../scripts/self-host-headers";
import { catalog } from "../stencils/catalog";
import { productionBuild } from "../test/productionBuild";
import { checkLocaleSizes } from "../../scripts/locale-budget.mjs";
import { UNUSED_SELECTION_METHODS } from "../../scripts/pan-zoom-transitions";

// What the production build loads up front, checked on the real build: the code that only some sessions
// use stays out of the startup JavaScript (the entry and the chunks it preloads), and out of the canvas's
// first view too. Each pattern names a module that once was, or could easily be, imported statically.
// Two builds: without Edit together (VITE_ENABLE_COLLAB unset, every copy's default), which carries none of it,
// and with it (livediagrams.dev's), where rooms, Yjs and the room's endpoints load only on use.

/** Never in the startup JavaScript. */
const NOT_AT_STARTUP: [string, RegExp][] = [
  ["the layouts of Tidy up and Auto-layout", /[/\\]src[/\\]editor[/\\](?:layouts?|tidy)\.ts$/],
  ["smart guides", /[/\\]src[/\\]canvas[/\\](?:guides|guideLines)\.ts$/],
  ["recognising and reading an imported file", /[/\\]src[/\\]interop[/\\](?:importText|sniff)\.ts$/],
  ["what runs the checks", /[/\\]src[/\\]canvas[/\\]checks[/\\]runner\.ts$/],
  ["D3 colours", /[/\\]d3-color[/\\]/],
  [
    "toast renderer and interaction store",
    /[/\\]src[/\\]interop[/\\]ui[/\\](?:Toaster\.tsx|toastRuntime\.ts|toastEngagement\.ts|toastFeedback\.ts)$/,
  ],
  ["the review report", /[/\\]src[/\\]report[/\\](?!lazyReportDialog\.tsx$)/],
  ["the k6 load test", /[/\\]src[/\\]loadtest[/\\](?!lazyLoadTestDialog\.tsx$)/],
  ["monthly use and its billing rules", /[/\\]src[/\\]cost[/\\]/],
  ["full trace journey construction", /[/\\]src[/\\]trace[/\\]journey\.ts$/],
  ["tutorial lesson data", /[/\\]src[/\\]tutorials[/\\]catalog[/\\]/],
  ["tutorial runtime", /[/\\]src[/\\]tutorials[/\\](?:runner|machine|checks|TutorialApp|TutorialsView)\.tsx?$/],
  ["tutorial command titles", /[/\\]src[/\\]tutorials[/\\]metadata\.ts$/],
  ["tutorial titles and catalog", /[/\\]src[/\\]tutorials[/\\](?:metadata\.ts$|catalog[/\\])/],
  [
    "example discovery details",
    /[/\\]src[/\\]examples[/\\](?:metadata\.ts|details\.ts|ExampleDetails\.tsx|GalleryDetails\.tsx)$/,
  ],
  ["production tutorial metadata", /[/\\]src[/\\]tutorials[/\\]metadata\.ts$/],
  ["route presentation and authoring", /[/\\]src[/\\]model[/\\]routingAppearance\.ts$/],
  ["resource playback arithmetic", /[/\\]src[/\\]model[/\\]resourceRuntime\.ts$/],
  ["AI authoring simulation schemas", /[/\\]src[/\\]model[/\\]aiSimProps\.ts$/],
  ["node settings container", /[/\\]src[/\\]canvas[/\\]inspector[/\\]NodeSettings\.tsx$/],
  ["autoscaling authoring presets", /[/\\]src[/\\]model[/\\]autoscalingLessons\.ts$/],
  ["settings paste and editing codecs", /[/\\]src[/\\]model[/\\]settingsInput\.ts$/],
  ["routing form helpers", /[/\\]src[/\\]model[/\\]routingEdits\.ts$/],
  ["selected-edge pointer adapter", /[/\\]src[/\\]canvas[/\\]interaction[/\\]usePointerGesture\.ts$/],
  [
    "route shaping controls",
    /[/\\]src[/\\]canvas[/\\]edges[/\\](?:EdgeRouteHandles\.tsx|segments\.ts|segmentKeyboard\.ts|useSegmentKeyboard\.ts)$/,
  ],
  ["saved-route authoring schema", /[/\\]src[/\\]model[/\\]edgeRouteSchema\.ts$/],
  ["saved-route image readiness", /[/\\]src[/\\]canvas[/\\]edges[/\\]imageReadiness\.ts$/],
  ["selection route reset", /[/\\]src[/\\]palette[/\\]routeActions\.ts$/],
  ["node simulation fields", /[/\\]src[/\\]canvas[/\\]inspector[/\\]SimulationFields\.tsx$/],
  ["slow-motion scrubber", /[/\\]src[/\\]live[/\\]slowmo[/\\]SlowTimeline\.tsx$/],
  ["stencil artwork URLs", /[/\\]src[/\\]stencils[/\\]iconUrls\.ts$/],
  ["message type inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]MessageFields\.tsx$/],
  ["message type picker", /[/\\]src[/\\]components[/\\]MessageTypePicker\.tsx$/],
  ["message type propagation", /[/\\]src[/\\]model[/\\]messageTypes\.ts$/],
  ["edge reconnect handles", /[/\\]src[/\\]canvas[/\\]edges[/\\]EdgeEnds\.tsx$/],
  ["edge inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]EdgePanel\.tsx$/],
  ["edge inspector loading and recovery", /[/\\]src[/\\]canvas[/\\]inspector[/\\]lazyEdgePanel\.tsx$/],
  ["node inspector identity fields", /[/\\]src[/\\]canvas[/\\]inspector[/\\]NodeIdentity\.tsx$/],
  ["connection dot resolver", /[/\\]src[/\\]canvas[/\\]interaction[/\\]connectTarget\.ts$/],
  ["dependency and deny details", /[/\\]src[/\\]canvas[/\\]edges[/\\]SettingsCard\.tsx$/],
  ["saved-route geometry", /[/\\]src[/\\]canvas[/\\]geometry[/\\](?:shaped|fixedNudge)\.ts$/],
  ["extended outline geometry", /[/\\]src[/\\]canvas[/\\]shapes[/\\]extendedGeometry\.ts$/],
  ["outline attachment sampling", /[/\\]src[/\\]canvas[/\\]shapes[/\\]attachmentGeometry\.ts$/],
  ["provider and format artwork", /[/\\]src[/\\]interop[/\\]ui[/\\]BrandGlyph\.tsx$/],
  ["boundary inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]GroupPanel\.tsx$/],
  ["custom colour picker", /[/\\]src[/\\]components[/\\]ColorPickerModal\.tsx$/],
  ["bulk inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]MultiPanel\.tsx$/],
  ["diagram inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]DiagramPanel\.tsx$/],
  ["connection inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]EdgePanel\.tsx$/],
  ["extended shape glyphs", /[/\\]src[/\\]components[/\\](?:ShapeIcon\.tsx|shapeIconPaths\.ts)$/],
  [
    "Markdown rendering and parsing",
    /[/\\]src[/\\]components[/\\]markdown[/\\](MarkdownView\.tsx|markdownParser\.ts)$/,
  ],
  ["inspector Markdown editing", /[/\\]src[/\\]components[/\\]markdown[/\\]MarkdownEditor\.tsx$/],
  ["annotation editing", /[/\\]src[/\\]canvas[/\\]nodes[/\\]AnnotationEditor\.tsx$/],
  ["annotation Markdown enhancement", /[/\\]src[/\\]canvas[/\\]nodes[/\\]AnnotationFormatting\.tsx$/],
  ["Markdown formatting keys", /[/\\]src[/\\]components[/\\]markdown[/\\]markdownKeys\.ts$/],
  ["stencil gallery descriptions", /[/\\]src[/\\]i18n[/\\]galleryChrome\.ts$/],
  ["stencil education", /[/\\]src[/\\]stencils[/\\]education(?:Summary)?\.ts$/],
  ["stencil display messages", /[/\\]src[/\\]i18n[/\\]stencils\.ts$/],
  ["File operation messages", /[/\\]src[/\\]interop[/\\]ui[/\\]fileMessages\.ts$/],
  ["canvas File actions", /[/\\]src[/\\]interop[/\\]fileActions\.ts$/],
  ["numeric planning formatters", /[/\\]src[/\\]i18n[/\\]format\.ts$/],
  ["planning explanations and profiles", /[/\\]src[/\\](?:planning[/\\](?!lazy\.tsx)|stencils[/\\]profiles\.ts$)/],
  ["the draw.io converter", /[/\\]src[/\\]interop[/\\]drawio[/\\]/],
  ["the Mermaid converter", /[/\\]src[/\\]interop[/\\]mermaid[/\\]/],
  ["the infrastructure importers (compose reader)", /[/\\]src[/\\]interop[/\\]infra[/\\]/],
  ["the AsyncAPI reader", /[/\\]src[/\\]interop[/\\]infra[/\\]asyncapi\.ts$/],
  ["the Kubernetes reader", /[/\\]src[/\\]interop[/\\]infra[/\\](?:kubernetes|k8sHosts|k8sSettings)\.ts$/],
  ["the Terraform reader", /[/\\]src[/\\]interop[/\\]infra[/\\](?:terraform|tfRefs|tfTypes)\.ts$/],
  ["the traces reader", /[/\\]src[/\\]interop[/\\]traces[/\\]/],
  ["the YAML parser", /[/\\]node_modules[/\\](\.pnpm[/\\][^/\\]+[/\\]node_modules[/\\])?yaml[/\\]/],
  ["the Import report", /[/\\]src[/\\]interop[/\\]ui[/\\]ImportReportDialog\.tsx$/],
  ["html-to-image (image export)", /[/\\]html-to-image[/\\]/],
  ["the image export", /[/\\]src[/\\]interop[/\\]image\.ts$/],
  ["password-link crypto", /[/\\]src[/\\]interop[/\\]shareCrypto\.ts$/],
  ["the password dialogs", /[/\\]src[/\\]interop[/\\]ui[/\\]passwordDialogs\.tsx$/],
  ["the import and export dialogs", /[/\\]src[/\\]interop[/\\]ui[/\\]dialogs\.tsx$/],
  ["the examples gallery", /[/\\]src[/\\]components[/\\]ExamplesDialog\.tsx$/],
  ["Your diagrams", /[/\\]src[/\\]components[/\\]LibraryDialog\.tsx$/],
  ["the embed viewer", /[/\\]src[/\\]interop[/\\]embed[/\\]/],
  ["the Interactive HTML export", /[/\\]src[/\\]export[/\\]/],
  ["the Lab", /[/\\]src[/\\]lab[/\\]/],
  // Collaboration: none of it without VITE_ENABLE_COLLAB; with it, rooms, their crypto and Yjs load on use.
  ["collaboration", /[/\\]src[/\\]collab[/\\]/],
  ["Yjs", /[/\\]node_modules[/\\](\.pnpm[/\\][^/\\]+[/\\]node_modules[/\\])?(yjs|lib0)[/\\]/],
  ["the live session", /[/\\]src[/\\]live[/\\]LiveSession\.tsx$/],
  ["production badge attributes", /[/\\]src[/\\]live[/\\]badgeAttributes\.ts$/],
  [
    "hover and docked Live readouts",
    /[/\\]src[/\\]live[/\\](?:NodeDetails|HoverCard|HoverReadout|EdgeDetailSection|BreakerReadout|hoverSummary|lazyNodeSections|DockedLive|verdictSection)\.tsx?$/,
  ],
  ["custom property editing", /[/\\]src[/\\]canvas[/\\]inspector[/\\]PropsEditor\.tsx$/],
  ["fault execution and outage indexes", /[/\\]src[/\\]model[/\\]faultRuntime\.ts$/],
  ["fault display messages", /[/\\]src[/\\]model[/\\]faultWords\.ts$/],
  ["run-end result messages", /[/\\]src[/\\]live[/\\]runEndResult\.ts$/],
  ["recording", /[/\\]src[/\\]live[/\\]record[/\\]Recorder\.tsx$/],
  ["slow motion", /[/\\]src[/\\]live[/\\]slowmo[/\\]/],
  ["autoscaling execution", /[/\\]src[/\\]sim[/\\]autoscaling\.ts$/],
  ["KEDA execution", /[/\\]src[/\\]sim[/\\]keda\.ts$/],
  ["processor property resolution", /[/\\]src[/\\]sim[/\\]defaults\.ts$/],
  ["the simulation engine", /[/\\]src[/\\]sim[/\\]engine\.ts$/],
  ["the architecture checks", /[/\\]src[/\\]checks[/\\]/],
  ["the AI panel", /[/\\]src[/\\]ai[/\\]ui[/\\]AiPanel\.tsx$/],
  ["the command palette's search", /[/\\]src[/\\]palette[/\\]PaletteDialog\.tsx$/],
  ["persisted file handles", /[/\\]src[/\\](?:lib[/\\]fileHandleStore|interop[/\\]fileHandle)\.ts$/],
  ["the stencil search index", /[/\\]src[/\\]lib[/\\]stencil(?:Display)?Search\.ts$/],
  ["the canvas", /[/\\]src[/\\]canvas[/\\]CanvasView\.tsx$/],
  ["React Flow", /[/\\]@xyflow[/\\]/],
];

/**
 * The entry and every chunk index.html preloads with it (fetched in parallel, no round trip between them). The
 * diagram grammar shares native; React, translation lookup and small shell stores share shell-runtime. These
 * modules already loaded together. Keeping them together avoids paying imports and gzip dictionaries per helper.
 */
const STARTUP_CHUNKS = ["examples", "index", "native", "preload-helper", "rolldown-runtime", "shell-runtime"];

/** Not in the canvas's first view either: they load when used, or once the canvas is idle. */
const NOT_WITH_CANVAS = NOT_AT_STARTUP.filter(
  ([what]) =>
    ![
      "the canvas",
      "stencil artwork URLs",
      "React Flow",
      "the stencil search index",
      "canvas File actions",
      "stencil display messages",
      // Inline editing must take the very first key after a double-click, including caret movement.
      "annotation editing",
    ].includes(what),
);

/**
 * Neither can read a constant too early: Live's implementation with Rolldown's re-export of it for import(), and
 * the entry, whose own code is only the preload polyfill, with the shell. Don't add one that holds our modules.
 */
const HARMLESS_CYCLES = ["LiveSession + LiveSession", "index + shell-runtime"];

interface Build {
  chunks: Rollup.OutputChunk[];
  assets: Rollup.OutputAsset[];
  html: string;
}

let chunks: Rollup.OutputChunk[];
let assets: Rollup.OutputAsset[];
let html: string;
/** The build with Edit together on (VITE_ENABLE_COLLAB=1), as livediagrams.dev builds. */
let rooms: Build;

/**
 * What a self-hoster's shell or .env might set: the fixtures must not see it (productionBuild clears every
 * deployment variable and reads no .env file), so both still build the defaults, the approved endpoints included.
 */
const AMBIENT = {
  VITE_ENABLE_COLLAB: "1",
  VITE_COLLAB_TRACKERS: "wss://tracker.intranet.example",
  VITE_COLLAB_STUN: "none",
};

beforeAll(async () => {
  const saved = { ...process.env };
  Object.assign(process.env, AMBIENT);
  try {
    ({ chunks, assets, html } = await productionBuild({}));
    rooms = await productionBuild({ VITE_ENABLE_COLLAB: "1" });
  } finally {
    for (const key of Object.keys(AMBIENT)) if (!(key in saved)) Reflect.deleteProperty(process.env, key);
    Object.assign(process.env, saved);
  }
}, 240_000);

/** The build without Edit together: every copy's default. */
const plain = (): Build => ({ chunks, assets, html });

it("keeps accounting's internal ports out of shipped property names", () => {
  const accounting = chunks.filter((chunk) =>
    Object.keys(chunk.modules).some((id) => /[/\\]sim[/\\]engine[/\\]accounting\.ts$/.test(id)),
  );
  expect(accounting.length).toBeGreaterThan(0);
  for (const chunk of accounting)
    expect(chunk.code).not.toMatch(
      /\b(?:queueBacklog|threadOccupancy|memoryRequests|readFrame|observeEvent|recordEvent|dotsOf|countRoute):/,
    );
});

it("keeps checkpoint graph slot labels out of shipped property names", () => {
  const checkpoint = chunks.filter((chunk) =>
    Object.keys(chunk.modules).some((id) => /[/\\]sim[/\\]engine[/\\]checkpoint\.ts$/.test(id)),
  );
  expect(checkpoint.length).toBeGreaterThan(0);
  for (const chunk of checkpoint)
    expect(/\b(?:echoExpiries|echoByTime|drawnTrips|logicalIndices):/.test(chunk.code)).toBe(false);
});

it("keeps readouts' internal ports out of shipped property names", () => {
  const readouts = chunks.filter((chunk) =>
    Object.keys(chunk.modules).some((id) => /[/\\]sim[/\\]engine[/\\]readouts\.ts$/.test(id)),
  );
  expect(readouts.length).toBeGreaterThan(0);
  for (const chunk of readouts)
    expect(chunk.code).not.toMatch(
      /\b(?:faultEdges|capacityMultiplier|threadOccupancy|cacheRuntime|queueBacklog|responseLatency):/,
    );
});

it("keeps the graph module's internal ports out of shipped property names", () => {
  const graph = chunks.filter((chunk) =>
    Object.keys(chunk.modules).some((id) => /[/\\]sim[/\\]engine[/\\]graph\.ts$/.test(id)),
  );
  expect(graph.length).toBeGreaterThan(0);
  for (const chunk of graph)
    expect(chunk.code).not.toMatch(
      /\b(?:compileCaches|compileNodeRouting|buildNodes|connectNodes|resetNodes|resetEdges|loadCacheRuntime|travelByConsumer|initializeFleet):/,
    );
});

it("minifies private Live controller and renderer member names", () => {
  const code = chunks.map((chunk) => chunk.code).join("\n");
  for (const member of [
    "invalidateVerification",
    "replayTarget",
    "rememberProps",
    "lastPulseAt",
    "drawDimmed",
    "focusHeads",
    "freshStyles",
    "overlayDrawn",
  ])
    expect(code, member).not.toContain(member);
  const live = liveChunk();
  expect(live).toBeDefined();
  expect(live!.code).not.toContain(".getImageData(");
  // The ordinary production sub-path smoke reads these counters, without VITE_E2E.
  expect(live!.code).toContain(".dataset.particles");
  expect(live!.code).toContain(".dataset.frames");
  expect(live!.code).not.toContain("__liveProbe");
  expect(live!.code).not.toContain("__liveBench");
  expect(live!.code).not.toContain(".dataset.traceLabels=JSON.stringify(");
});

const chunkIn = (b: Build, fileName: string) => {
  const found = b.chunks.find((c) => c.fileName === fileName);
  if (!found) throw new Error(`No chunk ${fileName}`);
  return found;
};
/** `from` and every chunk they import statically: what loads together with them. */
function closure(from: Rollup.OutputChunk[], b: Build = plain()): Set<Rollup.OutputChunk> {
  const seen = new Set<Rollup.OutputChunk>();
  for (const stack = [...from]; stack.length;) {
    const c = stack.pop()!;
    if (seen.has(c)) continue;
    seen.add(c);
    stack.push(...c.imports.map((name) => chunkIn(b, name)));
  }
  return seen;
}
const bundled = (set: Iterable<Rollup.OutputChunk>) =>
  [...set].flatMap((c) =>
    Object.entries(c.modules)
      .filter(([, m]) => m.renderedLength > 0)
      .map(([id]) => id),
  );
const found = (ids: string[], list: [string, RegExp][]) =>
  list.filter(([, pattern]) => ids.some((id) => pattern.test(id))).map(([what]) => what);

const startup = (b: Build = plain()) => {
  const src = (re: RegExp) => [...b.html.matchAll(re)].map((m) => m[1].replace(/^\.\//, ""));
  const entry = src(/<script\b[^>]*type="module"[^>]*\bsrc="([^"]+)"/g);
  expect(entry).toHaveLength(1);
  const preloaded = src(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g);
  const set = closure([chunkIn(b, entry[0])], b);
  // index.html preloads exactly what the entry imports statically.
  expect(new Set([...set].map((c) => c.fileName))).toEqual(new Set([...entry, ...preloaded]));
  return set;
};
const canvasChunk = (b: Build = plain()) => {
  const canvas = b.chunks.find((c) => c.name === "CanvasView");
  if (!canvas) throw new Error("No CanvasView chunk");
  return canvas;
};

/** Identify the implementation, not Rolldown's empty namespace facade with the same name. */
const liveChunk = (b: Build = plain()) => {
  const live = b.chunks.find((chunk) =>
    Object.entries(chunk.modules).some(
      ([id, module]) => /[/\\]src[/\\]live[/\\]LiveSession\.tsx$/.test(id) && module.renderedLength > 0,
    ),
  );
  if (!live) throw new Error("No LiveSession implementation chunk");
  expect(live.name).toBe("LiveSession");
  return live;
};

/** Chunks that import each other statically, by name: one of them runs before what it reads from the other exists. */
function cycles(b: Build): string[] {
  const reach = new Map(
    b.chunks.map((c) => [
      c,
      closure(
        c.imports.map((name) => chunkIn(b, name)),
        b,
      ),
    ]),
  );
  const found = b.chunks
    .filter((c) => reach.get(c)!.has(c))
    .map((c) => [...reach.get(c)!].filter((other) => reach.get(other)!.has(c)).map((other) => other.name));
  return [...new Set(found.map((names) => names.sort().join(" + ")))].sort();
}

describe("production bundle split", () => {
  it("has no chunks that import each other", () => {
    // A module that several chunk groups need, and that no group names, lands in whichever chunk Rolldown picks. When
    // that one also imports from the group, a constant is read before it's set, and only the built app crashes.
    for (const build of [plain(), rooms]) expect(cycles(build)).toEqual(HARMLESS_CYCLES);
  });
  // Of two stylesheets, the bundler decides which loads first, and a rule may land ahead of the one it overrides.
  it("links one stylesheet, with the tool rail's rules after the tokens and the app's", () => {
    for (const build of [plain(), rooms]) {
      const linked = [...build.html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(?:\.?\/)?([^"]+)"/g)];
      expect(linked.map(([, href]) => href.replace(/-[\w-]{8}\.css$/, ".css"))).toEqual(["assets/index.css"]);
      const css = String(build.assets.find((a) => a.fileName === linked[0][1])!.source);
      const at = ["--frame-rail-w:", ".app{", ".tool-rail{"].map((rule) => css.indexOf(rule));
      expect(Math.min(...at)).toBeGreaterThan(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
  });
  it("keeps viewport transitions without unused DOM transition helpers", () => {
    for (const build of [plain(), rooms]) {
      const modules = bundled(closure([canvasChunk(build)], build)).map((id) => id.replaceAll("\\", "/"));
      expect(
        modules.filter((id) =>
          /\/d3-transition\/src\/transition\/(?:(?:attr|style|text)(?:Tween)?|select|selectAll|filter|merge|remove)\.js$/.test(
            id,
          ),
        ),
      ).toEqual([]);
      for (const name of ["duration", "ease", "on", "tween", "end", "schedule", "selection"])
        expect(
          modules.some((id) => id.endsWith(`/d3-transition/src/transition/${name}.js`)),
          name,
        ).toBe(true);
      expect(modules.some((id) => id.endsWith("/d3-interpolate/src/zoom.js"))).toBe(true);
      // Selections of the one element React Flow pans, zooms or drags.
      expect(
        modules.filter((id) =>
          UNUSED_SELECTION_METHODS.some((name) => id.endsWith(`/d3-selection/src/selection/${name}.js`)),
        ),
      ).toEqual([]);
    }
  });
  it("compresses Live's existing static graph together without coupling independent consumers to its UI", () => {
    for (const build of [plain(), rooms]) {
      const canvas = closure([...startup(build), canvasChunk(build)], build);
      const live = liveChunk(build)!;
      const extra = [...closure([live], build)].filter((chunk) => !canvas.has(chunk));
      // Rolldown emits a tiny namespace facade for the dynamic session import as well.
      expect(extra.map((chunk) => chunk.name).sort()).toEqual([
        "LiveSession",
        "LiveSession",
        "live-helpers",
        "live-shared",
      ]);
      expect(
        extra.filter((chunk) => Object.values(chunk.modules).every((module) => !module.renderedLength)),
      ).toHaveLength(1);
      const shared = extra.find((chunk) => chunk.name === "live-shared")!;
      const sharedNames = [...closure([shared], build)].map((chunk) => chunk.name);
      expect(sharedNames).not.toContain("CanvasView");
      expect(sharedNames).not.toContain("LiveSession");
      const dialogs = build.chunks.find((chunk) => chunk.name === "dialogs")!;
      expect([...closure([dialogs], build)].map((chunk) => chunk.name)).not.toContain("live-shared");
      // An image can be exported while Live's download is held.
      const image = build.chunks.find((chunk) => chunk.name === "image")!;
      expect([...closure([image], build)].map((chunk) => chunk.name)).not.toContain("live-shared");
    }
  });
  it("leaves what only a running canvas needs out of what opens without one, whoever else uses it", () => {
    // By module and not by chunk name: one more view that imports Live or the canvas moves their code into the shared
    // chunks without a new name anywhere, and everything that loads those downloads it (canvasChunks, vite.config.ts).
    const controller: [string, RegExp] = ["Live's controller", /[/\\]src[/\\]live[/\\]controller\.ts$/];
    const drawing: [string, RegExp][] = [
      ["Live's frame loop", /[/\\]src[/\\]live[/\\]session[/\\](?:RendererLoop|useFrameLoop)\.tsx$/],
      ["Live's badges", /[/\\]src[/\\]live[/\\]NodeBadges\.tsx$/],
    ];
    const engine: [string, RegExp] = ["the simulation engine", /[/\\]src[/\\]sim[/\\]engine\.ts$/];
    const camera: [string, RegExp] = [
      "the open canvas's camera",
      /[/\\]src[/\\]canvas[/\\]camera[/\\](?:useModeFit|useMoveHandlers|usePaneCamera|useReveal)\.ts$/,
    ];
    const incident: [string, RegExp] = [
      "an incident and its answer",
      /[/\\]src[/\\]challenges[/\\](?:sealed|investigation|incidents[/\\](?!cards\.ts$)\w+)\.ts$/,
    ];
    for (const b of [plain(), rooms]) {
      // A room follows a run that somebody shares, with or without a canvas. So with Edit together, Live's shared part
      // has the controller. It never has what draws.
      const running = b === rooms ? drawing : [controller, ...drawing];
      const loads = (file: string) => {
        const home = b.chunks.filter((chunk) => bundled([chunk]).some((id) => id.replaceAll("\\", "/").endsWith(file)));
        expect(home, file).toHaveLength(1);
        return bundled(closure(home, b));
      };
      // React Flow's one module is in the shared part, with the routing that a gallery card's picture needs.
      expect(found(loads("/palette/PaletteDialog.tsx"), [...running, camera, engine, incident])).toEqual([]);
      for (const view of ["/GalleryView.tsx", "/tutorials/TutorialsView.tsx", "/challenges/ChallengeApp.tsx"])
        expect(found(loads(view), [...running, camera, incident]), view).toEqual([]);
      // Edit and the checks: the canvas itself, what runs the checks, and the panels that say what a setting does.
      expect(found(bundled(closure([canvasChunk(b)], b)), [...running, engine, incident])).toEqual([]);
      expect(found(loads("/canvas/checks/runner.ts"), [...running, engine])).toEqual([]);
      for (const panel of ["/NodeSettings.tsx", "/inspector/MultiPanel.tsx", "/ai/ui/AiPanel.tsx"])
        expect(found(loads(panel), running), panel).toEqual([]);
    }
  });
  it("opens Edit settings without downloading the LiveSession implementation", () => {
    for (const build of [plain(), rooms]) {
      for (const name of ["Disclosure", "NodeSettings"]) {
        const panel = build.chunks.find((chunk) =>
          Object.entries(chunk.modules).some(
            ([id, module]) => id.replaceAll("\\", "/").endsWith(`/${name}.tsx`) && module.renderedLength > 0,
          ),
        );
        expect(panel, name).toBeDefined();
        expect(closure([panel!], build).has(liveChunk(build)), name).toBe(false);
      }
    }
  });
  it("keeps every emitted locale catalog within its gzip budget", () => {
    const catalogs = plain().chunks.filter((c) =>
      Object.keys(c.modules).some((id) => id.includes("virtual:i18n/catalog/")),
    );
    expect(catalogs.length).toBeGreaterThan(20);
    expect(() =>
      checkLocaleSizes(catalogs.map((c) => ({ file: c.fileName, gzip: gzipSync(c.code, { level: 9 }).length }))),
    ).not.toThrow();
  });
  it("keeps the third trim's canvas and Live reserve", () => {
    const b = plain();
    const canvas = closure([...startup(b), canvasChunk(b)], b);
    const live = liveChunk(b);
    expect(live).toBeDefined();
    const extra = [...closure([live!], b)].filter((c) => !canvas.has(c));
    expect(
      [...canvas].some((c) =>
        Object.keys(c.modules).some((id) => /[/\\]src[/\\]live[/\\]checkpointRing\.ts$/.test(id)),
      ),
    ).toBe(false);
    expect(
      [...canvas].some((c) =>
        Object.keys(c.modules).some((id) => /[/\\]src[/\\]sim[/\\]engine[/\\]checkpoint\.ts$/.test(id)),
      ),
    ).toBe(false);
    const gzip = (set: Iterable<Rollup.OutputChunk>) =>
      [...set].reduce((bytes, c) => bytes + gzipSync(c.code, { level: 9 }).length, 0);
    const code = b.chunks.map((c) => c.code).join("\n");
    expect(code).not.toContain("data-processed");
    expect(code).not.toContain("data-utilization");
    expect(code).not.toContain("logicalBefore");
    expect(
      found(
        bundled(closure([live!], b)),
        NOT_AT_STARTUP.filter(([what]) => what === "production badge attributes"),
      ),
    ).toEqual(["production badge attributes"]);
    // 359.8 kB, 1 kB to spare, and 2.8 kB for what the next features draw on the canvas itself: levels of detail,
    // comments, comparing versions, a diagram from traces. The rest of a feature loads when used.
    expect(gzip(canvas)).toBeLessThanOrEqual(363_600);
    expect(
      [...canvas].flatMap((c) =>
        Object.entries(c.modules)
          .filter(([id]) => /[/\\]src[/\\]canvas[/\\]AnnotateGroup\.tsx$/.test(id))
          .flatMap(([, module]) => module.renderedExports),
      ),
    ).not.toContain("matchAnnotate");
    // The app bezel owns history; the fallback strip is only for the development/E2E Lab.
    expect(canvasChunk(b).code.includes("bezel-history")).toBe(false);
    expect(gzip(extra)).toBeLessThanOrEqual(126_300);
    expect(live!.code).not.toContain("live-ai-panel");
    expect(
      found(bundled(canvas), [
        ["stencil library contents", /[/\\]src[/\\]canvas[/\\]Palette\.tsx$/],
        ["annotation search", /[/\\]src[/\\]canvas[/\\]annotateSearch\.ts$/],
        ["frame decoration geometry", /[/\\]src[/\\]canvas[/\\]camera[/\\]frameEdges\.ts$/],
      ]),
    ).toEqual([]);
    expect(
      found(bundled(closure([live!], b)), [
        ["capacity panel helpers", /[/\\]src[/\\]live[/\\]capacityModel\.ts$/],
        ["recording formats and messages", /[/\\]src[/\\]live[/\\]record[/\\]recordModel\.ts$/],
        // With no boundary collapsed, Live downloads nothing of theirs.
        [
          "what draws a run on collapsed boundaries",
          /[/\\]src[/\\]canvas[/\\]summary[/\\](?:live|trouble|SummaryCard|SummaryLayer|summary)\.(?:tsx?|css)$/,
        ],
      ]),
    ).toEqual([]);
    expect(
      found(
        bundled(closure([live!], b)),
        NOT_AT_STARTUP.filter(([what]) => what === "full trace journey construction"),
      ),
    ).toEqual([]);
  });
  it("downloads main-thread drawing only when the worker path needs its fallback", () => {
    const b = plain();
    const fallback = b.chunks.find((c) =>
      Object.entries(c.modules).some(
        ([id, m]) => /[/\\]src[/\\]live[/\\]mainThreadRenderer\.ts$/.test(id) && m.renderedLength > 0,
      ),
    );
    expect(fallback).toBeDefined();
    expect(fallback!.name).toBe("MainThreadLoop");
    // Moving the fallback must preserve the production probe exclusion too.
    expect(fallback!.code).not.toContain(".getImageData(");
    const modules = [
      ["main-thread particle renderer", /[/\\]src[/\\]live[/\\]particleRenderer\.ts$/],
      ["main-thread renderer host", /[/\\]src[/\\]live[/\\]mainThreadRenderer\.ts$/],
      ["march drawing", /[/\\]src[/\\]live[/\\]marchRenderer\.ts$/],
      ["main-thread canvas fonts", /[/\\]src[/\\]live[/\\]canvasFonts\.ts$/],
    ] satisfies [string, RegExp][];
    expect(found(bundled(closure([liveChunk(b)], b)), modules)).toEqual([]);
    expect(found(bundled(closure([fallback!], b)), modules)).toEqual(modules.map(([name]) => name));
    // The worker draws the exact same implementation, already delivered in its own asset.
    expect(assets.some((asset) => /particleWorker-.*\.js$/.test(asset.fileName))).toBe(true);
  });
  it("gives messages luck and paths of their own only in the workers that follow them, not in Live", () => {
    const named = /(outageWorker|followCallsWorker)-.*\.js$/;
    const workers = assets.filter((asset) => named.test(asset.fileName));
    expect(workers).toHaveLength(2);
    for (const worker of workers) expect(String(worker.source)).toContain(".whereabouts=");
    const lucky = /\bwhereabouts\b|\.luck\b|\.paths\?\./;
    const all = plain().chunks.filter((chunk) => lucky.test(chunk.code));
    expect(all.map((chunk) => chunk.fileName)).toEqual([]);
    // Nor does any other worker carry it, though some of them play runs too.
    const others = assets.filter((asset) => /\.js$/.test(asset.fileName) && lucky.test(String(asset.source)));
    expect(others.map((asset) => asset.fileName).sort()).toEqual(workers.map((asset) => asset.fileName).sort());
  });
  it("loads What would help? only when it's asked for, not with the Checks card", () => {
    const b = plain();
    const card = b.chunks.find((chunk) =>
      Object.keys(chunk.modules).some((id) => /[/\\]src[/\\]checks[/\\]ui[/\\]ChecksCard\.tsx$/.test(id)),
    );
    const parts = [
      ["its list", /[/\\]src[/\\]checks[/\\]ui[/\\]HelpList\.tsx$/],
      ["its words", /[/\\]src[/\\]checks[/\\]helpWords\.ts$/],
      ["its runs", /[/\\]src[/\\]checks[/\\]help(?:Runs|Client|Play|Changes)\.ts$/],
    ] satisfies [string, RegExp][];
    expect(found(bundled(closure([...startup(b), card!], b)), parts)).toEqual([]);
  });
  it("loads the drill sheet only when it's asked for, not with the Checks card that has its button", () => {
    const b = plain();
    const holds = (path: RegExp) =>
      b.chunks.find((chunk) => Object.entries(chunk.modules).some(([id, m]) => path.test(id) && m.renderedLength > 0));
    const card = holds(/[/\\]src[/\\]checks[/\\]ui[/\\]ChecksCard\.tsx$/);
    const parts = [
      ["its page and dialog", /[/\\]src[/\\]report[/\\](?!lazy\w+\.tsx$)/],
      ["its run", /[/\\]src[/\\]checks[/\\]outageReplay\.ts$/],
    ] satisfies [string, RegExp][];
    expect(found(bundled(closure([...startup(b), card!], b)), parts)).toEqual([]);
    expect(holds(/[/\\]src[/\\]report[/\\]drillSheet\.ts$/)).toBeDefined();
  });
  it("loads Try it in the simulation only when it's asked for, not with Inputs & capacity", () => {
    const b = plain();
    const panel = b.chunks.find((chunk) =>
      Object.keys(chunk.modules).some((id) => /[/\\]src[/\\]live[/\\]CapacityPanel\.tsx$/.test(id)),
    );
    const parts = [
      ["its result", /[/\\]src[/\\]live[/\\]tryTraffic[/\\]Try(?:Traffic|Result)\.tsx$/],
      ["its words", /[/\\]src[/\\]live[/\\]tryTraffic[/\\](?:words|names)\.ts$/],
      ["its runs", /[/\\]src[/\\]live[/\\]tryTraffic[/\\](?:plan|play|search|tryRuns)\.ts$/],
    ] satisfies [string, RegExp][];
    expect(found(bundled(closure([...startup(b), liveChunk(b)!, panel!], b)), parts)).toEqual([]);
  });
  it("gives every worker that plays runs what plays caches, scaling and deployments", () => {
    const plays: string[] = [];
    // A worker is an asset of its own, whatever its name and however it's started.
    for (const { fileName, source } of plain().assets) {
      const code = String(source);
      // engine.ts's own words, which no build renames.
      if (!/^assets\/.*\.js$/.test(fileName) || !code.includes("continuous traffic budget reached")) continue;
      plays.push(fileName.replace(/^assets\/|-[\w-]{8}\.js$/g, ""));
      for (const runtime of ["Cache", "Scaling"]) {
        // The guard throws while its variable is empty. What fills it (installCacheRuntime) is only there if something
        // in this worker calls it: to look for any assignment would also find a local variable of the same short name.
        const guard = new RegExp(`!([\\w$]+)\\)throw\\s*(?:new )?Error\\([\`"']${runtime} runtime must be loaded`);
        const holds = guard.exec(code)?.[1];
        expect(holds, `${fileName}: the ${runtime} guard`).toBeDefined();
        const fills = new RegExp(`function ([\\w$]+)\\(([\\w$]+)\\)\\{${holds!.replaceAll("$", "\\$")}=\\2\\}`);
        const install = fills.exec(code)?.[1];
        const calls = install ? code.split(`${install}(`).length - 2 : 0;
        expect(calls, `${fileName} loads the ${runtime} runtime`).toBeGreaterThan(0);
      }
    }
    // Simulation evidence, following calls, What breaks first?, and the checks.
    expect(plays).toEqual(
      expect.arrayContaining(["evidenceWorker", "followCallsWorker", "outageWorker", "tryWorker", "worker"]),
    );
  });
  it("loads the cache runtime separately from Live and keeps it below 6.25 KiB gzip", () => {
    const b = plain();
    const cache = b.chunks.find((chunk) =>
      Object.keys(chunk.modules).some((id) => /[/\\]src[/\\]sim[/\\]cache[/\\]cacheRuntime\.ts$/.test(id)),
    );
    expect(cache).toBeDefined();
    expect(closure([liveChunk(b)!], b).has(cache!)).toBe(false);
    // 4.6 KiB of its own, and 1.3 KiB every Live session used to load: shared fetches and packed checkpoints, which
    // only a diagram with cache rules runs.
    expect(gzipSync(cache!.code, { level: 9 }).length).toBeLessThanOrEqual(6.25 * 1024);
  });
  it("leaves what a run with a cache, slow motion, a menu, an edit and the simulation panel alone need out of Live", () => {
    const parts = [
      ["recording a journey for slow motion", /[/\\]src[/\\]live[/\\]slowmo[/\\]record\.ts$/],
      ["slow motion itself", /[/\\]src[/\\]live[/\\]slowmo[/\\](session|machine|controller|card|pacing)\.ts$/],
      ["the live submenus' rows", /[/\\]src[/\\]live[/\\]liveSubmenus\.ts$/],
      ["edits made from Live", /[/\\]src[/\\]live[/\\](liveEdits|addConsumer|capacityFix|stormSimulation)\.ts$/],
      ["drafts for the simulation panel", /[/\\]src[/\\]live[/\\]simDrafts\.ts$/],
      ["cache popularity", /[/\\]src[/\\]sim[/\\]cache[/\\]popularity\.ts$/],
      ["cache limits on automatic scale", /[/\\]src[/\\]sim[/\\]cache[/\\]cacheScale\.ts$/],
    ] satisfies [string, RegExp][];
    for (const b of [plain(), rooms]) expect(found(bundled(closure([liveChunk(b)], b)), parts)).toEqual([]);
  });
  it("keeps React Flow's unused components, developer advice and store shim out of the canvas", () => {
    for (const b of [plain(), rooms]) {
      const canvas = [...closure([canvasChunk(b)], b)].filter((chunk) =>
        bundled([chunk]).some((id) => id.includes("@xyflow")),
      );
      expect(canvas).toHaveLength(1);
      const { code } = canvas[0];
      // Its zoom buttons, its own edges, their reconnect handles and arrowheads, and the names of all of them.
      for (const unused of [
        "react-flow__controls-interactive",
        "react-flow__edge-textwrapper",
        "react-flow__edgeupdater",
        "react-flow__arrowhead",
        ".displayName=",
        "Help: https",
        "memoize them",
        // Of what useReactFlow() returns, methods the app never calls.
        "getIntersectingNodes",
        "updateEdgeData",
        "flowToScreenPosition",
      ])
        expect(code.includes(unused), unused).toBe(false);
      // Still there: what the canvas is made of.
      for (const used of ["react-flow__minimap", "react-flow__background", "react-flow__resize-control"])
        expect(code.includes(used), used).toBe(true);
      expect(bundled([canvas[0]]).filter((id) => /use-sync-external-store-shim/.test(id))).toEqual([]);
    }
  });
  it("lists for an import() only scripts that aren't there yet, and never lets one wait for its styles", () => {
    for (const b of [plain(), rooms]) {
      const styles = (set: Iterable<Rollup.OutputChunk>) =>
        [...set].flatMap((c) => [...(c.viteMetadata?.importedCss ?? [])]);
      const built = new Set([...b.chunks, ...b.assets].map((out) => out.fileName));
      const path = (file: string) => `assets/${file.replace(/^\.\//, "")}`;
      const page = startup(b);
      let calls = 0;
      let styled = 0;
      for (const chunk of b.chunks) {
        const list = /__vite__mapDeps=.*?\[("[^\]]*")\]/.exec(chunk.code)?.[1];
        if (!list) continue;
        const files = (JSON.parse(`[${list}]`) as string[]).map(path);
        expect(files.filter((file) => !built.has(file))).toEqual([]);
        const here = [...page, ...closure([chunk], b)];
        const known = new Set([...here.map((c) => c.fileName), ...styles(here)]);
        // Vite adds the stylesheets itself, the page's too: it finds those in the document and doesn't wait.
        const again = files.filter((file) => file.endsWith(".js") && known.has(file));
        expect(again, chunk.fileName).toEqual([]);
        for (const [, imported, indexes] of chunk.code.matchAll(
          /import\(`(\.\/[^`]+)`\)(?:(?!import\(`)[^])*?__vite__mapDeps\(\[([\d,]+)\]\)/g,
        )) {
          calls++;
          const listed = indexes.split(",").map((i) => files[Number(i)]);
          if (!listed.some((file) => file.endsWith(".css") && !known.has(file))) continue;
          styled++;
          expect(listed, chunk.fileName).toContain(path(imported));
        }
      }
      expect(calls).toBeGreaterThan(50);
      expect(styled).toBeGreaterThan(10);
    }
  });
  it("names the catalog's icons once: the canvas reads them from the catalog", () => {
    const b = plain();
    const icons = b.chunks.find((c) =>
      Object.keys(c.modules).some((id) => /[/\\]stencils[/\\]iconUrls\.ts$/.test(id)),
    )!;
    const [, module] = Object.entries(icons.modules).find(([id]) => /[/\\]stencils[/\\]iconUrls\.ts$/.test(id))!;
    const listed = catalog.filter((stencil) => module.code!.includes(`"${stencil.icon}"`));
    expect(listed.map((stencil) => stencil.icon)).toEqual([]);
  });
  it("keeps cache playback out of the prefetched AI panel", () => {
    const b = plain();
    const ai = b.chunks.find((chunk) =>
      Object.keys(chunk.modules).some((id) => /[/\\]src[/\\]ai[/\\]ui[/\\]AiPanel\.tsx$/.test(id)),
    );
    expect(ai).toBeDefined();
    expect(
      found(bundled(closure([ai!], b)), [["cache playback", /[/\\]src[/\\]sim[/\\]cache[/\\]cacheRuntime\.ts$/]]),
    ).toEqual([]);
  });
  it("initializes cache schema constants in the same native chunk as node properties", () => {
    const owner = (name: string) =>
      plain().chunks.find((chunk) =>
        Object.keys(chunk.modules).some((id) => id.replaceAll("\\", "/").endsWith(`/src/model/${name}.ts`)),
      );
    expect(owner("caching")).toBeDefined();
    expect(owner("caching")).toBe(owner("simProps"));
    expect(owner("cacheValidation")).toBe(owner("simProps"));
  });
  it("emits the generated self-host header policy as runtime data", () => {
    const manifest = assets.find((asset) => asset.fileName === "headers.json");
    expect(JSON.parse(String(manifest?.source))).toEqual(selfHostHeaderManifest());
  });
  it("without Edit together, omits collaboration, Yjs and tracker code from every chunk", () => {
    const collab = NOT_AT_STARTUP.filter(([what]) => ["collaboration", "Yjs"].includes(what));
    expect(found(bundled(chunks), collab)).toEqual([]);
    for (const c of chunks) {
      expect(c.code).not.toMatch(/tracker\.(?:webtorrent\.dev|openwebtorrent\.com|btorrent\.xyz)/);
      expect(c.code).not.toContain("stun:stun.cloudflare.com");
    }
  });

  it("ships the upstream MIT notice with the ported image exporter", () => {
    const image = chunks.find((c) =>
      Object.keys(c.modules).some((id) => /[/\\]src[/\\]interop[/\\]imageClone\.ts$/.test(id)),
    );
    if (!image) throw new Error("No image clone chunk");
    expect(image.code.includes("Copyright (c) 2017-2025 W.Y."), "upstream copyright notice").toBe(true);
    expect(image.code.includes("Permission is hereby granted, free of charge"), "upstream permission notice").toBe(
      true,
    );
    expect(image.code.includes('THE SOFTWARE IS PROVIDED "AS IS"'), "upstream warranty disclaimer").toBe(true);
  });

  it("keeps code that isn't needed for the first view out of the startup JavaScript", () => {
    expect(found(bundled(startup()), NOT_AT_STARTUP)).toEqual([]);
    expect(plain().chunks.some((chunk) => chunk.code.includes("A mobile app talks to an API"))).toBe(true);
  });

  it("serves every stencil glyph as a separate, byte-preserved cached asset", () => {
    const files = readdirSync("src/stencils/icons").filter((name) => name.endsWith(".svg"));
    const emitted = assets.filter((a) => /^assets\/[\w-]{4}\.svg$/.test(a.fileName));
    expect(emitted).toHaveLength(files.length);
    for (const name of files) {
      const source = readFileSync(`src/stencils/icons/${name}`);
      const hash = createHash("sha256").update(source).digest("base64url").slice(0, 4);
      const asset = emitted.find((a) => a.fileName === `assets/${hash}.svg`);
      expect(asset, name).toBeDefined();
      expect(Buffer.from(asset!.source)).toEqual(source);
    }
  });

  it("loads the diagram loader at startup, preloaded with the entry, never as a lazy chunk", () => {
    // Opening any diagram (a stored one, a share link, an example, an embed) reads and checks it first, so the
    // loader and what it imports must arrive with the entry, never one round trip later.
    const set = startup();
    const ids = bundled(set).map((id) => id.replaceAll("\\", "/"));
    for (const module of [
      "src/interop/native.ts",
      "src/stencils/catalog.ts",
      "src/interop/codec.ts",
      "src/model/annotations.ts",
      "src/model/resourceValidation.ts",
    ])
      expect(
        ids.some((id) => id.endsWith(module)),
        module,
      ).toBe(true);
    // The startup chunks, pinned: the bundler moving a module into the entry or out of it (as the password token
    // module once moved the loader into chunks of its own, still preloaded) changes this list, and has to be
    // looked at. The names are the bundler's; update the list deliberately, checking the network panel.
    expect([...set].map((c) => c.name).sort()).toEqual(STARTUP_CHUNKS);
  });

  it("loads the canvas without the live session, the converters or the dialogs", () => {
    const canvas = closure([canvasChunk()]);
    expect(found(bundled(canvas), NOT_WITH_CANVAS)).toEqual([]);
    // The canvas, React Flow included, and what it shares with code that loads without it: two chunks,
    // not a dozen small ones that the first view queues for.
    const loading = [...canvas].filter((c) => !startup().has(c));
    expect(loading.map((c) => c.name).sort()).toEqual(["CanvasView", "canvas-shared"]);
  });

  it("defers optional canvas surfaces and capacity analysis until requested", () => {
    const canvasFeatures: [string, RegExp][] = [
      ["room presence", /[/\\]src[/\\]canvas[/\\]PresenceLayer\.tsx$/],
      ["editing tooltips", /[/\\]src[/\\]canvas[/\\]NodeTooltip\.tsx$/],
      ["check markers", /[/\\]src[/\\]canvas[/\\]checks[/\\]ChecksMarkers\.tsx$/],
    ];
    const liveFeatures: [string, RegExp][] = [
      [
        "capacity analysis",
        /[/\\]src[/\\](?:live[/\\]capacityView|sim[/\\](?:capacity|capacityPlanning|waitingPlan|admissionPlanning|resourcePlanning))\.ts$/,
      ],
      // Only a diagram that scales plays with these; the fleet they decide for stays in the engine.
      ["scaling policies", /[/\\]src[/\\]sim[/\\](?:scalingRuntime|cloudScalers|keda|hpa)\.ts$/],
      ["Live overflow items", /[/\\]src[/\\]live[/\\]LiveMoreItems\.tsx$/],
      ["edit-mode capacity", /[/\\]src[/\\]live[/\\]session[/\\]EditCapacity\.tsx$/],
      // A run needs none of these: panels, menus, callouts and their edits bring them.
      ["panel icons", /[/\\]src[/\\]live[/\\]panelIcons\.tsx$/],
      ["edits of the inputs", /[/\\]src[/\\]live[/\\]inputEdits\.ts$/],
      ["preset evidence", /[/\\]src[/\\]stencils[/\\]presetEvidence\.ts$/],
      ["offers to send traffic", /[/\\]src[/\\]live[/\\](?:TrafficHint|TrafficOfferButtons|trafficOffers)\.tsx?$/],
    ];
    for (const build of [plain(), rooms]) {
      expect(found(bundled(closure([canvasChunk(build)], build)), canvasFeatures)).toEqual([]);
      const live = liveChunk(build)!;
      expect(found(bundled(closure([live], build)), liveFeatures)).toEqual([]);
      expect(found(bundled(build.chunks), [...canvasFeatures, ...liveFeatures])).toEqual(
        [...canvasFeatures, ...liveFeatures].map(([name]) => name),
      );
    }
  });

  it("keeps searchable menu and naming container code in the canvas first view", () => {
    for (const build of [plain(), rooms]) {
      const menuModules = bundled(build.chunks).filter((id) =>
        /[/\\]src[/\\](?:components[/\\](?:ContextMenu|MenuList)|canvas[/\\]inspector[/\\]NodePanel)\.tsx$/.test(id),
      );
      expect(menuModules.length).toBeGreaterThan(0);
      const canvasModules = bundled(closure([canvasChunk(build)], build));
      expect(menuModules.filter((id) => !canvasModules.includes(id))).toEqual([]);
    }
  });

  it("shares the lazy surface runtime without importing the canvas implementation", () => {
    for (const build of [plain(), rooms]) {
      const runtime = build.chunks.find((chunk) =>
        Object.keys(chunk.modules).some((id) => /[/\\]src[/\\]lib[/\\]lazySurface\.tsx$/.test(id)),
      );
      expect(runtime?.name).toBe("canvas-shared");
      expect([...closure([runtime!], build)].map((chunk) => chunk.name)).not.toContain("CanvasView");
    }
  });

  it("ships surface policies without Node test-driver module paths", () => {
    const canvas = [...closure([canvasChunk()])].map((chunk) => chunk.code).join("\n");
    expect(canvas).toContain("inspector.identity");
    expect(canvas).toContain("live.capacity-analysis");
    expect(canvas).not.toContain("canvas/inspector/NodeIdentity");
    expect(canvas).not.toContain("canvas/CanvasReadouts");
  });

  it("loads the Markdown parser with its view, without the editor or its keys", () => {
    const view = chunks.find((c) =>
      Object.keys(c.modules).some((id) => /[/\\]markdown[/\\]MarkdownView\.tsx$/.test(id)),
    );
    expect(view).toBeDefined();
    // In a file of its own: the review report reads descriptions with it too.
    expect(bundled(closure([view!])).some((id) => /[/\\]markdownParser\.ts$/.test(id))).toBe(true);
    const editing = NOT_AT_STARTUP.filter(([what]) =>
      ["inspector Markdown editing", "annotation editing", "Markdown formatting keys"].includes(what),
    );
    expect(found(bundled(closure([view!])), editing)).toEqual([]);
    expect(found(bundled(chunks), editing)).toEqual([
      "inspector Markdown editing",
      "annotation editing",
      "Markdown formatting keys",
    ]);
  });

  it("keeps the plain annotation editor in the canvas while its formatting downloads separately", () => {
    for (const build of [plain(), rooms]) {
      const ids = bundled(closure([canvasChunk(build)], build));
      expect(ids.some((id) => /[/\\]nodes[/\\]AnnotationEditor\.tsx$/.test(id))).toBe(true);
      expect(ids.some((id) => /[/\\]nodes[/\\]ShapeOutline\.tsx$/.test(id))).toBe(true);
      expect(ids.some((id) => /[/\\](AnnotationFormatting\.tsx|markdownKeys\.ts)$/.test(id))).toBe(false);
      expect(bundled(build.chunks).some((id) => /[/\\]nodes[/\\]AnnotationFormatting\.tsx$/.test(id))).toBe(true);
    }
  });

  it("opens Live without the simulation editor and drill preset controls", () => {
    const live = liveChunk();
    expect(live).toBeDefined();
    const editor: [string, RegExp][] = [
      ["event log", /[/\\]src[/\\]live[/\\]EventLog\.tsx$/],
      ["custom injection", /[/\\]src[/\\]live[/\\]InjectDialog\.tsx$/],
      ["simulation editor", /[/\\]src[/\\]live[/\\]SimPanel\.tsx$/],
      ["fault step editor", /[/\\]src[/\\]live[/\\]FaultStep\.tsx$/],
      ["drill presets", /[/\\]src[/\\]live[/\\]faults\.ts$/],
      ["simulation warnings", /[/\\]src[/\\]live[/\\]validate\.ts$/],
      ["trouble detection and messages", /[/\\]src[/\\]live[/\\](?:troubleTracker|observedTrouble)\.ts$/],
      ["breaker inspector", /[/\\]src[/\\]canvas[/\\]inspector[/\\]BreakerFields\.tsx$/],
      ["call pill formatting", /[/\\]src[/\\]live[/\\]CallPills\.tsx$/],
    ];
    expect(found(bundled(closure([live!])), editor)).toEqual([]);
    // Keep the editor available on demand, rather than deleting it to satisfy the split.
    expect(found(bundled(chunks), editor)).toEqual(editor.map(([what]) => what));
  });

  it("opens Live without optional callouts or simulation verification oracles", () => {
    const optional: [string, RegExp][] = [
      ["simulation expectation results", /[/\\]src[/\\]live[/\\]ExpectationSummary\.tsx$/],
      ["capacity callout", /[/\\]src[/\\]live[/\\]BottleneckCallout\.tsx$/],
      ["callout placement", /[/\\]src[/\\]live[/\\]useFloatingPlacement\.ts$/],
      ["narration callout", /[/\\]src[/\\]live[/\\]NoteCallout\.tsx$/],
    ];
    const oracles: [string, RegExp][] = [
      ["resource, ledger and CPU oracles", /[/\\]src[/\\]sim[/\\]resourceInvariants\.ts$/],
    ];
    const recovery: [string, RegExp] = ["download recovery", /[/\\]src[/\\]live[/\\]TroubleDownloadError\.tsx$/];
    for (const build of [plain(), rooms]) {
      const live = liveChunk(build);
      expect(live).toBeDefined();
      expect(found(bundled(closure([live!], build)), [...optional, ...oracles])).toEqual([]);
      expect(found(bundled(build.chunks), optional)).toEqual(optional.map(([what]) => what));
      // What recovers a failed optional download ships with Live itself: its Retry never needs another download.
      expect(found(bundled(closure([live!], build)), [recovery])).toEqual(["download recovery"]);
      expect(found(bundled(build.chunks), oracles)).toEqual([]);
      // R3 lives inside the engine: module boundaries alone cannot detect a missing test-only guard.
      expect(
        build.chunks.filter((chunk) => chunk.code.includes("verifyResilience")).map((chunk) => chunk.name),
      ).toEqual([]);
    }
  });

  it("loads fault playback and outage lookup with Live, and run results with narration", () => {
    const live = liveChunk();
    expect(live).toBeDefined();
    expect(
      found(
        bundled(closure([live!])),
        NOT_AT_STARTUP.filter(([what]) => what === "slow-motion scrubber"),
      ),
    ).toEqual([]);
    const playback = NOT_AT_STARTUP.filter(([what]) =>
      ["fault execution and outage indexes", "fault display messages"].includes(what),
    );
    expect(found(bundled(closure([live!])), playback)).toEqual(playback.map(([what]) => what));
    const results = NOT_AT_STARTUP.filter(([what]) => what === "run-end result messages");
    expect(found(bundled(closure([live!])), results)).toEqual([]);
    const narration = chunks.find((c) => c.name === "NoteCallout");
    expect(narration).toBeDefined();
    expect(found(bundled(closure([narration!])), results)).toEqual(["run-end result messages"]);
  });

  it("omits the development focus journal's formatting from production canvas chunks", () => {
    for (const build of [plain(), rooms]) {
      for (const chunk of closure([canvasChunk(build)], build)) {
        expect(chunk.code).not.toContain("focus.result");
        expect(chunk.code).not.toContain("selection.committed:");
      }
    }
  });

  it("loads the trace card on demand, apart from the Live session", () => {
    const card: [string, RegExp][] = [["trace card", /[/\\]src[/\\]live[/\\]TraceCard\.tsx$/]];
    for (const build of [plain(), rooms]) {
      const live = liveChunk(build);
      expect(live).toBeDefined();
      expect(found(bundled(closure([live!], build)), card)).toEqual([]);
      expect(found(bundled(build.chunks), card)).toEqual(["trace card"]);
    }
  });

  it("builds the Interactive HTML viewer apart: a file of its own, fetched only by the export", () => {
    const template = assets.filter((a) => /^export\/interactive-viewer-[0-9a-f]{10}\.html$/.test(a.fileName));
    expect(template).toHaveLength(1);
    // Only the export's own lazy chunk names the file; the startup JavaScript doesn't.
    const naming = chunks.filter((c) => c.code.includes(template[0].fileName));
    expect(naming).toHaveLength(1);
    expect(startup().has(naming[0])).toBe(false);
    expect(bundled([naming[0]]).some((id) => /[/\\]src[/\\]export[/\\]exportHtml\.ts$/.test(id))).toBe(true);
    // None of the viewer's own modules (its entry, its sandbox, its icon map) is in the app's chunks.
    const viewerOnly = /[/\\]src[/\\]export[/\\](viewerEntry|viewer[/\\])/;
    expect(bundled(chunks).filter((id) => viewerOnly.test(id))).toEqual([]);
  });

  it("opens the stencil library, the command palette and Your diagrams without the canvas", () => {
    for (const name of ["GalleryView", "PaletteDialog", "LibraryDialog"]) {
      const view = chunks.find((c) => c.name === name);
      expect(view, name).toBeDefined();
      expect(closure([view!]).has(canvasChunk()), name).toBe(false);
    }
  });
});

describe("production bundle split with Edit together on (VITE_ENABLE_COLLAB=1)", () => {
  const collab = NOT_AT_STARTUP.filter(([what]) => ["collaboration", "Yjs"].includes(what));
  const TRACKER_HOSTS = /\btracker\.(?:webtorrent\.dev|openwebtorrent\.com|btorrent\.xyz)\b/;

  it("bundle fixtures ignore ambient collaboration settings", () => {
    // Built while AMBIENT asked for rooms and named other endpoints: the default build has none, the rooms build
    // the approved ones (the endpoint test below).
    expect(found(bundled(chunks), collab)).toEqual([]);
    for (const c of [...chunks, ...rooms.chunks]) expect(c.code).not.toContain("tracker.intranet.example");
  });

  it("carries rooms and Yjs (so the checks below can fail)", () => {
    expect(found(bundled(rooms.chunks), collab)).toEqual(["collaboration", "Yjs"]);
  });

  it("keeps them, and everything else lazy, out of the startup JavaScript, pinned to the same chunks", () => {
    expect(found(bundled(startup(rooms)), NOT_AT_STARTUP)).toEqual([]);
    expect([...startup(rooms)].map((c) => c.name).sort()).toEqual(STARTUP_CHUNKS);
  });

  it("keeps them out of the canvas's first view", () => {
    const canvas = closure([canvasChunk(rooms)], rooms);
    expect(found(bundled(canvas), NOT_WITH_CANVAS)).toEqual([]);
    const loading = [...canvas].filter((c) => !startup(rooms).has(c));
    expect(loading.map((c) => c.name).sort()).toEqual(["CanvasView", "canvas-shared"]);
  });

  it("names the endpoints in the room's own chunk only: exactly the approved trackers and STUN, no TURN", () => {
    const naming = rooms.chunks.filter((c) => TRACKER_HOSTS.test(c.code) || c.code.includes("stun:"));
    expect(naming).toHaveLength(1);
    const [room] = naming;
    expect(startup(rooms).has(room)).toBe(false);
    expect(closure([canvasChunk(rooms)], rooms).has(room)).toBe(false);
    expect(bundled([room]).some((id) => /[/\\]src[/\\]collab[/\\]room[/\\]transport\.ts$/.test(id))).toBe(true);
    const sockets = [...new Set(room.code.match(/\bwss?:\/\/[A-Za-z0-9.-]+[^"'`\s,\]]*/g) ?? [])].sort();
    expect(sockets).toEqual([...APPROVED_TRACKERS].sort());
    expect([...new Set(room.code.match(/\bstuns?:[A-Za-z0-9.-]+(?::\d+)?/g) ?? [])]).toEqual([...APPROVED_STUN]);
    expect(room.code).not.toMatch(/\bturns?:[A-Za-z0-9.-]/);
  });
});
