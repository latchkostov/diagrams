export const catalogBuckets = {
  core: "toast rail workbench examples route node latency liveSession format cloud fileToast fileType library exportToast storage workspaceLive live common topbar view file status shared privacy export gallery present start language edge keys menu command canvas edit chrome shape camera runResult trouble workspaceValidation fault liveMenu hover health".split(
    " ",
  ),
  tutorials: ["tutorials"],
  tutorialTitles: [],
  // The challenges on the Tutorials page. Their titles are with the lessons' titles (scripts/i18n-plugin.ts).
  challenges: ["challenge"],
  // The patterns are listed with the stencils, and found by the same searches.
  stencils: ["stencil", "pattern"],
  // What the patterns are for and cost: the list of them, in the stencil drawer.
  patterns: ["patternAbout"],
  // Full "About" education text (headings, limits, fixes): loads only when About or a stencil drawer opens.
  stencilAbout: [],
  // Settings and readouts shared by the inspector, Live, planning and Checks.
  simulation: [
    "autoscaling",
    "admission",
    "threads",
    "broker",
    "planning",
    "cost",
    "cache",
    "cacheChecks",
    "workspaceChecks",
    "resilience",
    "fallback",
    "latencyBudget",
    "runStory",
    "trafficOffer",
  ],
  // The inspector's own panels and fields: its shell, tabs and names stay in core.
  inspector: ["inspector", "messageTypes", "workspaceInspector", "routing"],
  // Findings and their fixes: the Checks card and the canvas's markers.
  checks: ["resilienceChecks", "waitChecks", "messageLoop", "findings", "checksCard", "whatBreaks"],
  // What would help?, under an outage in What breaks first?.
  whatHelps: ["whatHelps"],
  // Drill sheet…, under the same outage: its dialog, and the sheet itself.
  drillSheet: ["drillSheet"],
  // Live's own chrome: the control bar, badges, menus, cards and announcements.
  liveView: ["liveView", "capacityView"],
  // Live's panels and dialogs, each its own download: simulations, capacity, a traced message, recording.
  livePanels: ["simPanel", "capacityPanel", "traceCard", "recorder", "trafficImport", "deploy"],
  // What Try it in the simulation measured, in Inputs & capacity.
  tryTraffic: ["tryTraffic"],
  // The File dialogs: share, embed, export, paste, passwords, Private diagram and Clear everything.
  exports: [
    "htmlExport",
    "report",
    "imageDialog",
    "storageDialog",
    "share",
    "fileDialog",
    "embedDialog",
    "password",
    "passwordLink",
    "privateDialog",
    "clear",
    "embed",
  ],
  // The k6 script of a simulation, and its results beside it.
  loadTest: ["loadTest"],
  // What an import read, guessed and left out: the import report.
  imports: ["importReport", "importDetail", "importReason", "importKind"],
  // What opening a Mermaid sequence diagram leaves out, and what it can't read.
  mermaid: ["mermaidImport"],
  shortcuts: ["shortcuts"],
  // Edit together: the room chip, its panels and prompts.
  collab: ["collab", "workspaceRoom"],
  // The canvas's small extras: the selection dialogs, and what a dependency's tooltip lists.
  selection: ["selection", "dependencyCard"],
  // Review comments: their markers, conversations and list. What opens them is in core.
  comments: ["comments"],
  ai: ["ai"],
  // Comparing two versions of a diagram, and its version history.
  compare: ["compare", "versions", "tracesUpdate"],
  // The one-time line about visitor counts (livediagrams.dev only). Its switch, in File ▸ Privacy, is in core.
  visits: ["visits"],
  // Never in the app's catalogs: pages and apps with their own bundles. The Confluence app is English-only.
  standalone: ["staticAuth", "staticSkill", "viewerForge"],
} as const;
export const surfaceBuckets = Object.keys(catalogBuckets).filter(
  (bucket): bucket is Exclude<CatalogBucket, "core" | "standalone"> => bucket !== "core" && bucket !== "standalone",
);
export type CatalogBucket = keyof typeof catalogBuckets;
export type SurfaceCatalog = (typeof surfaceBuckets)[number];
export const catalogSuffix = new RegExp(`^(.*)-(${["core", ...surfaceBuckets].join("|")})$`);

export const catalogFile = new RegExp(`(?:^|/)([^/]+?)-(?:${["core", ...surfaceBuckets].join("|")})-`);
