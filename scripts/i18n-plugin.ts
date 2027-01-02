import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst, type ViteDevServer } from "vite";
import type { Plugin } from "vitest/config";
import en from "../src/i18n/en";
import { compile, parse } from "../src/i18n/icu";
import { pseudoLocalize, PSEUDO_LOCALE } from "../src/i18n/pseudo";
import { readDeployment, resolveDeploymentEnv } from "./deployment-env";

// The i18n build step (docs/I18N.md). Two jobs:
//
// 1. Call sites. Each `t("file.new")`, `msg(…)` and `tRich(…)` gets its English inline, in the chunk that uses it
//    (so English costs nothing extra at startup, and the runtime, src/i18n/index.ts, needs no parser):
//      t("file.new")                   → t`New diagram`               plain text: the English is the lookup key
//      t("file.libraryCount", {count}) → t(41,v=>…,{count})           placeholders: a number, English compiled
//    A plain message whose English is shared by another key that some language translates differently ("View" the
//    tab list and "View" the menu) gets a number so each keeps its own translation. Long messages can also
//    use numbers to avoid sending English twice. Calls are found in the module's syntax tree, after TypeScript
//    and JSX are compiled away, by the bindings imported from src/i18n.
// 2. Catalogs. `virtual:i18n/catalogs` maps each language this build offers to a lazy import of
//    `virtual:i18n/catalog/<code>`: src/i18n/locales/<code>.json compiled the same way, keyed by English text or by
//    number. A core chunk per language and optional surface chunks, loaded only when needed. The pseudo-locale (en-XA) is made from
//    English here, in the dev server, Vitest and the e2e build only.
//
// Numbers are positions in the sorted English keys, so they only hold within one build: catalogs and call sites are
// always compiled together.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const LOCALES_DIR = path.join(ROOT, "src/i18n/locales");
const HELPERS = path.join(ROOT, "src/i18n/helpers.ts").replaceAll("\\", "/");
const CATALOGS = "virtual:i18n/catalogs";
const CATALOG = "virtual:i18n/catalog/";
const LOAD_STUB = "\0i18n-load-stub";

type Key = keyof typeof en;
const keys = Object.keys(en).sort() as Key[];
const ids = new Map(keys.map((k, i) => [k, i]));
/** Each message's English, compiled: a JSON string literal when it's plain text, else a function's source. */
const english = new Map(keys.map((k) => [k, compile(en[k], true)]));
const plain = (key: Key) => (english.get(key) ?? "").startsWith('"');

/** Prefix ownership is explicit: adding a namespace requires choosing its loading boundary. */
export { catalogBuckets } from "../src/i18n/bucketManifest";
import { catalogBuckets, catalogSuffix, surfaceBuckets, type CatalogBucket } from "../src/i18n/bucketManifest";
import { APP_ENTRIES, earlyKeyViolations, formatViolations, readSources, surfaceKeyViolations } from "./i18n-surfaces";
// Shell copy and stencil names are needed before the optional surfaces arrive.
const coreMessages = new Set<Key>([
  // The node menu offers cache authoring before the optional Inspector downloads.
  "cache.addRules",
  // Fault markers can also be produced by headless Checks and tutorial matching.
  "cache.coldCache",
  "cache.purge",
  "htmlExport.simulations",
  "htmlExport.theme",
  "htmlExport.light",
  "htmlExport.dark",
  "ai.aI",
  "ai.undo",
  "ai.panelKeys",
  "ai.unseen",
  "share.title",
  "tutorials.learnRetries",
  "tutorials.learnWaiting",
  "tutorials.section",
  "tutorials.loading",
  "tutorials.exit",
  "tutorials.startCard",
  "tutorials.shortcuts",
  "ai.selected",
  "ai.aIPanel",
  "ai.copyForAI",
  "ai.private",
  "ai.buildWithAI",
  "ai.loadFailed",
  "ai.close",
  "ai.retry",
  "threads.simulation",
  "threads.freeAction",
  "threads.holdAction",
  "autoscaling.modelRequired",
  "autoscaling.upgrade",
  "planning.loading",
  "planning.loadFailed",
  "planning.retry",
  "htmlExport.interactiveHTML",
  // Shared by surfaces that wait for different catalogs, or shown from startup modules: the build's surface check
  // (scripts/i18n-surfaces.ts) lists what a module can render before its catalogs are ready.
  // Planning, inspector and Live controls all use "Advanced"; only planning waits for the simulation catalog.
  "ai.advanced",
  // Opening a file (startup can): its validation errors, and the engine's replica budget.
  "admission.endpointInvalid",
  "admission.unknown",
  "autoscaling.bindingInvalid",
  "autoscaling.checkInvalid",
  "autoscaling.budget",
  "planning.delayInvalid",
  "planning.formatRequired",
  "planning.unsupportedPreset",
  "planning.unsupportedRevision",
  "threads.modelRequired",
  // The stencil search's name, "+2 more", the report's own title and why a scaling rule is off: shown without an import.
  "importDetail.scalingReason",
  "importReport.importReport",
  "importReport.more",
  "importReport.searchStencils",
  // The example browser's tutorial links.
  "tutorials.examplesLink",
  "tutorials.openTutorials",
  "tutorials.exampleChip",
  // The inspector's shell: its tabs, resize handle, selection summary and stencil picker, and the canvas's own menus.
  "inspector.about",
  "inspector.boundary",
  "inspector.changeStencil",
  "inspector.diagram",
  "inspector.edge",
  "inspector.hideInspector",
  "inspector.inspector",
  "inspector.node",
  "inspector.nodes",
  "inspector.resize",
  "inspector.resizeHint",
  "inspector.searchStencils",
  "inspector.selectedCount",
  "inspector.showInspector",
  "inspector.simulation",
  "inspector.widthValue",
  "resilience.addBreaker",
  "resilience.removeBreaker",
  "routing.addMix",
  "routing.addRoutes",
  // The command palette names the outage ranking before the Checks catalog loads.
  "whatBreaks.open",
  // The node's name, subtitle and stencil: the field that takes the first key after a pick never waits for a catalog.
  "inspector.addDescription",
  "inspector.auto",
  "inspector.connection",
  // A note's or a zone's text, written on the canvas itself.
  "inspector.zoneName",
  "inspector.writeSomething",
  "inspector.copied",
  "inspector.copyId",
  "inspector.copyIdValue",
  "inspector.description",
  "inspector.eGReserveStock",
  "inspector.label",
  "inspector.none",
  "inspector.remove",
  "inspector.sideBottom",
  "inspector.sideLeft",
  "inspector.sideRight",
  "inspector.sideTop",
  "inspector.stencil",
  "inspector.stencilValue",
  "inspector.subtitle",
  "inspector.writeSomething",
  // What the canvas says itself: an edge's message tip, and edits that touch routes.
  "messageTypes.hover",
  "messageTypes.noMessages",
  "routing.removeTargets",
  "routing.tableNotCopied",
  "routing.targetsGone",
  // Tutorials show these words too, in the many languages that haven't translated the tutorials' own copies.
  "resilience.on",
  "shortcuts.mouse.rightClick",
  // Edit together in the command palette, and what the canvas says when someone else removes what you're editing.
  "collab.controlRemoved",
  "collab.palette",
  "collab.paletteKeywords",
  "collab.targetRemoved",
  // An example's feature chip.
  "resilience.gallery",
  // Commands named after their shortcut, in menus, tooltips and toasts, and the sheet's title while it downloads.
  "shortcuts.copy",
  "shortcuts.cut",
  "shortcuts.duplicate",
  "shortcuts.group.edit",
  "shortcuts.mouse.altDrag.does",
  "shortcuts.paste",
  "shortcuts.redo",
  "shortcuts.selectAll",
  "shortcuts.selectEdgeIn",
  "shortcuts.selectEdgeOut",
  "shortcuts.selectNext",
  "shortcuts.selectPrev",
  "shortcuts.title",
  "shortcuts.undo",
  "shortcuts.zoom100",
  "shortcuts.zoomSelection",
  // The File dialogs' titles, and what stands in for a surface that is loading or failed to.
  "clear.loadingTitle",
  "fileDialog.chooseAPage",
  "fileDialog.embedCode",
  "fileDialog.exportImage",
  "fileDialog.loadFailed",
  "fileDialog.openAShareLink",
  "fileDialog.pasteADiagram",
  "fileDialog.shareLink",
  "passwordLink.linkWithPassword",
  "passwordLink.thisDiagramIsPasswordprotected",
  "privateDialog.title",
  // File and view controls outside the dialogs, dropping a file, and errors a link or a saved file can open with.
  "fileDialog.alwaysPrivate",
  "fileDialog.dropHint",
  "fileDialog.dropToOpen",
  "fileDialog.live",
  "fileDialog.makeNotPrivate",
  "fileDialog.makePrivate",
  "fileDialog.open",
  "fileDialog.permissionToSaveValue0WasntGranted",
  "fileDialog.pngOrSvg",
  "fileDialog.private",
  "fileDialog.savedFileUnavailable",
  "password.show",
  "passwordLink.damaged",
  "passwordLink.newer",
  "passwordLink.tooLong",
]);
/** The About guides whose first line also shows on library tiles and tooltips (src/stencils/educationSummary.ts). */
const stencilSummaries = new Set(
  [
    "genericService",
    "awsApiGateway",
    "f5Bigip",
    "awsSqs",
    "kafkaTopic",
    "postgres",
    "redisCache",
    "awsLambda",
    "clientBrowser",
    "genericExternalApi",
  ].map((guide) => `stencil.education.${guide}.does`),
);
/** Keys that a surface other than their namespace's renders: they follow it. */
const elsewhere: Partial<Record<Key, CatalogBucket>> = {
  "cache.conditionNotCopied": "selection",
  // The sheet's row for reordering routes.
  "routing.shortcutReorder": "shortcuts",
  // Live's traces name the route a request took, and its run comparison counts what protections did.
  "routing.default": "simulation",
  "routing.noTarget": "simulation",
  "routing.notFound": "simulation",
  "routing.ruleNamed": "simulation",
  "routing.ruleNumber": "simulation",
  "routing.splitShare": "simulation",
  "routing.unaddressed": "simulation",
  // The frame Live shows while the recorder downloads, or after that failed.
  "recorder.title": "liveView",
  "resilienceChecks.shedMetric": "simulation",
  "resilienceChecks.shortCircuitedMetric": "simulation",
  // Both the inspector and Checks say when the message types can't all be known.
  "messageTypes.incomplete": "simulation",
  "messageTypes.timelineIncomplete": "simulation",
};
// Tutorial discovery outside the tutorials: command titles and their search words.
const tutorialTitleMessages = new Set<string>(["tutorials.command", "tutorials.paletteKeywords"]);
// Simulation-only inspector copy follows the fields; identity and dock chrome remain in core.
const simulationPrefixes = [
  "inspector.rate",
  "inspector.latency",
  "inspector.processingTime",
  "inspector.concurrency",
  "inspector.messagesProcessed",
  "inspector.messagesPerSecond",
  "inspector.replicas",
  "inspector.randomSpread",
  "inspector.failureRate",
  "inspector.probabilityAMessage",
  "inspector.maxDeliveries",
  "inspector.attemptsBefore",
  "inspector.partitions",
  "inspector.maxInFlight",
  "inspector.howManyConsumers",
];
export function catalogBucket(key: string): CatalogBucket {
  const namespace = key.split(".")[0];
  const matches = Object.entries(catalogBuckets).filter(([, prefixes]) =>
    (prefixes as readonly string[]).includes(namespace),
  );
  if (matches.length !== 1)
    throw new Error(`Catalog key must belong to exactly one bucket: ${key} (${matches.length})`);
  if (coreMessages.has(key as Key) || (namespace === "stencil" && /(?:Name$|^stencil\.(?:subtitle|vendor))/.test(key)))
    return "core";
  if (key.startsWith("stencil.education.")) return stencilSummaries.has(key) ? "stencils" : "stencilAbout";
  const other = elsewhere[key as Key];
  if (other) return other;
  if (/^(tutorials|challenge)\.[^.]+\.title$/.test(key) || tutorialTitleMessages.has(key)) return "tutorialTitles";
  if (simulationPrefixes.some((prefix) => key.startsWith(prefix))) return "simulation";
  return matches[0][0] as CatalogBucket;
}
export function lintCatalogBuckets(messageKeys: string[] = keys): void {
  for (const key of messageKeys) catalogBucket(key);
}

/** Every key a module can render is in core or a catalog its surface declares (scripts/i18n-surfaces.ts). */
export function lintSurfaceCatalogs(root = ROOT): void {
  const modules = readSources(root);
  const bucketOf = (key: string) => (ids.has(key as Key) ? catalogBucket(key) : undefined);
  const early = earlyKeyViolations(modules, bucketOf);
  if (early.length)
    throw new Error(`Read these when they render, in a function, a getter or msg():
${early.join("\n")}`);
  const violations = surfaceKeyViolations(modules, APP_ENTRIES, bucketOf);
  if (violations.length)
    throw new Error(`A surface can render keys before their catalog is ready:
${formatViolations(violations)}`);
}

/**
 * Stencil names and subtitles, under their English marked with "@": src/i18n/stencils.ts has a stencil, not a message key.
 * Marked, a product's name that stays as it is ("Square") never picks up another message with the same English.
 */
export const stencilText = (key: string) => /^stencil\.(?:subtitle\w+|\w+Name)$/.test(key);
const stencilEntry = (key: Key) => JSON.stringify(`@${en[key]}`);

const byText = (key: Key, numbered: Set<Key>) => plain(key) && !numbered.has(key) && !stencilText(key);

/** The languages with a catalog in src/i18n/locales (`de.json`; not the `.meta.json` beside it). */
export function catalogLocales(dir = LOCALES_DIR): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.endsWith(".meta.json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
}

/** A language's translations, as its file has them (only keys English still has). */
export function readCatalog(code: string, dir = LOCALES_DIR): Partial<Record<Key, string>> {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), "utf8")) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(raw).filter(([k, v]) => ids.has(k as Key) && typeof v === "string" && v),
  ) as Partial<Record<Key, string>>;
}

/**
 * Plain messages looked up by number: gallery and long messages avoid repeating English in each locale chunk;
 * shared English that a language translates differently keeps a separate lookup for each message.
 */
export function numberedKeys(catalogs: Partial<Record<Key, string>>[]): Set<Key> {
  const byEnglish = new Map<string, Key[]>();
  for (const k of keys) if (plain(k) && !stencilText(k)) byEnglish.set(en[k], [...(byEnglish.get(en[k]) ?? []), k]);
  // This action is shared by the core menu and the lazy cache editor. A numeric lookup avoids
  // repeating its English label in every core locale while both callers keep the same translation.
  const out = new Set<Key>(["cache.addRules"]);
  for (const key of keys)
    if (
      plain(key) &&
      // The gallery includes the caching promise on the start card. Numeric
      // lookups keep its English keys out of each locale without changing readiness.
      // Cache and resilience Checks use numeric lookups too: their optional diagnostics
      // must not repeat English lookup strings in every translated catalog.
      (key.startsWith("examples.") ||
        key.startsWith("cache.") ||
        key.startsWith("cacheChecks.") ||
        key.startsWith("resilienceChecks.") ||
        key.startsWith("waitChecks.") ||
        key.startsWith("workspaceChecks.") ||
        (["tutorials", "tutorialTitles", "ai", "exports", "stencilAbout"].includes(catalogBucket(key)) &&
          en[key].length >= 64))
    )
      out.add(key);
  for (const [text, group] of byEnglish) {
    if (group.length === 1) {
      // Keep English inline for fallback, but avoid sending long sentences again as lookup keys.
      // Only pay for an extra ID at the call site if an offered language uses it.
      const [key] = group;
      if (text.length >= 64 && catalogBucket(key) !== "standalone" && catalogs.some((catalog) => catalog[key]))
        out.add(key);
      continue;
    }
    // A key a language hasn't translated reads its sibling's translation: better than English.
    const differ = catalogs.some((c) => new Set(group.map((k) => c[k]).filter(Boolean)).size > 1);
    if (differ) for (const k of group) out.add(k);
  }
  return out;
}

/** A tagged template literal of a text: t`…`. */
const template = (text: string) => `\`${text.replace(/[\\`]|\$\{/g, (c) => `\\${c}`)}\``;

/** A language's catalog module: by English text for plain messages, else by number. */
export function compileCatalog(
  code: string,
  numbered: Set<Key>,
  dir = LOCALES_DIR,
  prefix = "",
  excludeStandalone = false,
  bucket?: CatalogBucket,
): string {
  const messages: Partial<Record<Key, string>> = code === PSEUDO_LOCALE ? {} : readCatalog(code, dir);
  const entries: string[] = [];
  for (const key of keys) {
    if (!key.startsWith(prefix) || (excludeStandalone && catalogBucket(key) === "standalone")) continue;
    if (bucket && catalogBucket(key) !== bucket) continue;
    let compiled: string;
    try {
      if (code === PSEUDO_LOCALE) compiled = compile(pseudoLocalize(parse(en[key])));
      else if (messages[key] !== undefined) compiled = compile(messages[key] ?? "");
      else continue;
    } catch (error) {
      throw new Error(`${code}.json, "${key}": ${(error as Error).message}`, { cause: error });
    }
    const textKey = byText(key, numbered);
    // A plain English message stays plain in every language (the validator checks); if not, number it.
    const entry =
      textKey && compiled.startsWith('"')
        ? JSON.stringify(en[key])
        : stencilText(key)
          ? stencilEntry(key)
          : ids.get(key);
    entries.push(`${entry}:${compiled}`);
  }
  return [
    `import { helpersFor } from ${JSON.stringify(HELPERS)};`,
    `const h = helpersFor(${JSON.stringify(code)});`,
    // Group related emitted lookup keys for compression, independently of the authored key namespaces.
    // Duplicate text keys have identical translations (numberedKeys separates any that differ).
    `export default {${entries.sort().join(",")}};`,
  ].join("\n");
}

/** Which languages a meta file marks as reviewed by a person (the rest say they're machine-translated). */
function reviewed(dir: string, codes: string[]): string[] {
  return codes.filter((code) => {
    const meta = path.join(dir, `${code}.meta.json`);
    return fs.existsSync(meta) && JSON.parse(fs.readFileSync(meta, "utf8")).reviewed === true;
  });
}

/** The i18n API's module, as an import names it: src/i18n (or ./index, ./rich from inside src/i18n). */
const API_MODULE = /(?:^|\/)i18n(?:\/(?:index|core|rich))?$/;
const API_MODULE_INSIDE = /^\.\/(?:index|core|rich)$/;
const API = new Set(["t", "msg", "tRich"]);

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && typeof (v as Node).type === "string";

/** The names a binding pattern declares (`x`, `{ a, b: c }`, `[d, ...e]`, `f = 1`). */
function patternNames(node: unknown, out: string[] = []): string[] {
  if (!isNode(node)) return out;
  if (node.type === "Identifier") out.push(node.name as string);
  else if (node.type === "ObjectPattern")
    for (const p of node.properties as Node[]) patternNames(p.type === "RestElement" ? p.argument : p.value, out);
  else if (node.type === "ArrayPattern") for (const e of node.elements as unknown[]) patternNames(e, out);
  else if (node.type === "RestElement") patternNames(node.argument, out);
  else if (node.type === "AssignmentPattern") patternNames(node.left, out);
  return out;
}

/** The names declared directly in a scope's statements: let, const, var, functions and classes. */
function declaredIn(statements: unknown): string[] {
  const out: string[] = [];
  for (const s of Array.isArray(statements) ? statements : []) {
    if (!isNode(s)) continue;
    const decl = s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration" ? s.declaration : s;
    if (!isNode(decl)) continue;
    if (decl.type === "VariableDeclaration") for (const d of decl.declarations as Node[]) patternNames(d.id, out);
    else if ((decl.type === "FunctionDeclaration" || decl.type === "ClassDeclaration") && isNode(decl.id))
      out.push(decl.id.name as string);
  }
  return out;
}

/** The names a node declares for its own scope (a function's parameters, a block's declarations…), if it has one. */
function scopeOf(node: Node): string[] | undefined {
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return [
        ...(node.params as Node[]).flatMap((p) => patternNames(p)),
        ...(node.type === "FunctionExpression" && isNode(node.id) ? [node.id.name as string] : []),
      ];
    case "BlockStatement":
    case "StaticBlock":
      return declaredIn(node.body);
    case "SwitchStatement":
      return (node.cases as Node[]).flatMap((c) => declaredIn(c.consequent));
    case "ForStatement":
      return isNode(node.init) && node.init.type === "VariableDeclaration" ? declaredIn([node.init]) : [];
    case "ForInStatement":
    case "ForOfStatement":
      return isNode(node.left) && node.left.type === "VariableDeclaration" ? declaredIn([node.left]) : [];
    case "CatchClause":
      return patternNames(node.param);
    case "ClassExpression":
      return isNode(node.id) ? [node.id.name as string] : [];
    default:
      return undefined;
  }
}

/**
 * Every node, with its parent, the property that holds it, and whether a name is shadowed there: declared in a scope
 * between the node and the module's top (a local `t` isn't the imported one). `var` counts as block-scoped here,
 * which only errs towards treating a name as shadowed.
 */
function walk(
  node: Node,
  visit: (node: Node, parent: Node | undefined, key: string, shadowed: (name: string) => boolean) => void,
  parent?: Node,
  key = "",
  scopes: string[][] = [],
) {
  const own = node.type === "Program" ? undefined : scopeOf(node);
  const inner = own?.length ? [...scopes, own] : scopes;
  visit(node, parent, key, (name) => inner.some((s) => s.includes(name)));
  for (const [k, value] of Object.entries(node)) {
    if (k === "parent") continue;
    if (Array.isArray(value)) {
      for (const child of value) if (isNode(child)) walk(child, visit, node, k, inner);
    } else if (isNode(value)) walk(value, visit, node, k, inner);
  }
}

/** Where an identifier is a name, not a reference: `a.t`, `{ t: 1 }`, an import's own name. */
function isNameOnly(parent: Node | undefined, key: string): boolean {
  if (!parent) return false;
  if (parent.type === "MemberExpression" && key === "property" && !parent.computed) return true;
  if (
    (parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") &&
    key === "key" &&
    !parent.computed &&
    !parent.shorthand
  )
    return true;
  return parent.type === "ImportSpecifier" || parent.type === "ExportSpecifier";
}

/**
 * Rewrites the i18n calls in one module's JavaScript (after TypeScript and JSX are compiled away; `id`: its path).
 * Only calls of the bindings imported from src/i18n count, under whatever local name (`import { t as tr }`); a
 * method `other.t("x")`, a string or a comment never does. What the build can't rewrite is an error, reported through
 * `onError` (the build fails): a key that isn't a string literal, a key English hasn't, a message with tags passed to
 * t or msg, or t passed around as a value. Undefined when the module has nothing to rewrite. `englishOnly` (bundles
 * without catalogs) leaves the English itself where t() was: there's no language to look up.
 */
export function rewriteCalls(
  code: string,
  numbered: Set<Key>,
  onError: (message: string) => void,
  id = "",
  englishOnly = false,
): string | undefined {
  if (!/i18n|\.\/(?:index|core|rich)/.test(code)) return undefined;
  const inside = /[/\\]src[/\\]i18n[/\\]/.test(id);
  let ast: Node;
  try {
    ast = parseAst(code) as unknown as Node;
  } catch {
    return undefined; // not JavaScript this step reads (the transform pipeline reports real syntax errors)
  }
  // The local names of t, msg and tRich in this module.
  const local = new Map<string, string>();
  for (const statement of ast.body as Node[]) {
    if (statement.type !== "ImportDeclaration") continue;
    const source = String((statement.source as Node).value);
    if (!API_MODULE.test(source) && !(inside && API_MODULE_INSIDE.test(source))) continue;
    for (const spec of statement.specifiers as Node[]) {
      if (spec.type === "ImportNamespaceSpecifier")
        onError(`Import t, msg and tRich by name from "${source}": the build rewrites their calls`);
      if (spec.type !== "ImportSpecifier") continue;
      const imported = (spec.imported as Node).name as string;
      if (API.has(imported) || (englishOnly && imported === "getLocale"))
        local.set((spec.local as Node).name as string, imported);
    }
  }
  if (!local.size) return undefined;
  // rich.ts wraps t itself; everywhere else t, msg and tRich are only ever called.
  const valuesAllowed = /[/\\]src[/\\]i18n[/\\]rich\.ts$/.test(id.split("?")[0]);
  const edits: { start: number; end: number; text: string }[] = [];
  const callees = new Set<Node>();
  walk(ast, (node, parent, key, shadowed) => {
    if (node.type === "CallExpression" && isNode(node.callee) && node.callee.type === "Identifier") {
      const name = node.callee.name as string;
      const fn = local.get(name);
      if (!fn || shadowed(name)) return;
      callees.add(node.callee);
      if (fn === "getLocale") {
        edits.push({ start: node.start, end: node.end, text: '"en"' });
        return;
      }
      const args = node.arguments as Node[];
      const first = args[0];
      if (!first || first.type !== "Literal" || typeof first.value !== "string") {
        onError(`${name}() needs a message key as a string literal (${id})`);
        return;
      }
      const k = first.value as Key;
      const n = stencilText(k) && ids.has(k) ? stencilEntry(k) : ids.get(k);
      if (n === undefined) {
        onError(`Unknown message "${first.value}" (add it to src/i18n/en.ts)`);
        return;
      }
      const rich = /<[a-z][a-z0-9]*>/.test(en[k]);
      if (rich && fn !== "tRich") {
        onError(`"${k}" has tags: render it with tRich, not ${fn} (${id})`);
        return;
      }
      if (englishOnly && fn === "t") {
        const compiled = english.get(k) ?? "";
        if (compiled.startsWith('"')) edits.push({ start: node.start, end: node.end, text: compiled });
        else if (args.length === 1) edits.push({ start: node.start, end: node.end, text: `(${compiled})({})` });
        else {
          edits.push({ start: node.start, end: args[1].start, text: `(${compiled})(` });
        }
      } else if (args.length === 1 && fn !== "tRich" && byText(k, numbered))
        edits.push({ start: node.start, end: node.end, text: `${name}${template(en[k])}` });
      else if (args.length === 1)
        edits.push({ start: node.start, end: node.end, text: `${name}(${n},${english.get(k)})` });
      else edits.push({ start: node.start, end: first.end, text: `${name}(${n},${english.get(k)}` });
      return;
    }
    if (
      node.type === "Identifier" &&
      local.has(node.name as string) &&
      local.get(node.name as string) !== "getLocale" &&
      !valuesAllowed &&
      !shadowed(node.name as string)
    ) {
      if (isNameOnly(parent, key) || (parent?.type === "CallExpression" && key === "callee")) return;
      onError(`${node.name as string} is only ever called, with a string key: the build rewrites the calls (${id})`);
    }
  });
  if (!edits.length) return undefined;
  let out = code;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

export interface I18nOptions {
  /** Offer catalogs at all (false for English-only viewers and bundles). Default true. */
  catalogs?: boolean;
  /** Explicit scope: a standalone area, or "" for complete validation/parity catalogs. Omitted: app messages. */
  prefix?: string;
  /** Include the layout-testing language in a standalone dev script. */
  pseudo?: boolean;
}

export function i18n(options: I18nOptions = {}): Plugin {
  let pseudo = false;
  /** VITE_LOCALES (scripts/deployment-env.ts): the languages this copy offers; "" for all. */
  let limit = "";
  let numbered = new Set<Key>();
  let numberedHash = "";
  let refreshed = false;
  let server: ViteDevServer | undefined;
  let building = false;
  const offered = () => {
    if (options.catalogs === false) return [];
    const wanted = limit ? limit.split(",") : null;
    const codes = catalogLocales().filter((c) => !wanted || wanted.includes(c));
    return pseudo && !wanted ? [...codes, PSEUDO_LOCALE] : codes;
  };
  const refresh = () => {
    numbered = numberedKeys(
      offered()
        .filter((c) => c !== PSEUDO_LOCALE)
        .map((c) => readCatalog(c)),
    );
    numberedHash = createHash("sha1")
      .update([...numbered].sort().join(","))
      .digest("hex");
    refreshed = true;
  };
  return {
    name: "i18n",
    config(config, { command, mode }) {
      // The pseudo-locale is for spotting untranslated and overflowing UI: the dev server, Vitest and the e2e build.
      pseudo = options.pseudo === true || command === "serve" || process.env.VITE_E2E === "1";
      building = command === "build";
      if (options.catalogs === false) return;
      limit = readDeployment(resolveDeploymentEnv(mode, config.envDir || config.root || process.cwd())).locales;
      const have = new Set(["en", ...catalogLocales()]);
      const missing = limit.split(",").filter((c) => c && !have.has(c));
      if (missing.length)
        throw new Error(`VITE_LOCALES: no catalog for ${missing.join(", ")} (src/i18n/locales; docs/I18N.md)`);
    },
    configureServer(s) {
      server = s;
    },
    configureVitest({ defineCacheKeyGenerator }) {
      if (!refreshed) refresh();
      // Whether t() compiles to a text key or a numeric id depends on every offered catalog (numberedKeys).
      // Include that digest in Vitest's fsModuleCache key so stale transforms never survive a locale edit.
      defineCacheKeyGenerator(({ id, sourceCode }) => {
        if (id.startsWith("\0") || id.includes("node_modules") || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return;
        if (!/i18n|\.\/(?:index|core|rich)/.test(sourceCode)) return;
        return options.catalogs === false ? "i18n:en" : `i18n:${numberedHash}`;
      });
    },
    buildStart() {
      lintCatalogBuckets();
      // The app's builds (not the English-only viewer or the standalone pages, which bundle complete catalogs).
      if (building && options.catalogs !== false && options.prefix === undefined) lintSurfaceCatalogs();
      refresh();
    },
    // Resolve the viewer stub before Vite can resolve the real file. Keep the transform
    // after TypeScript and JSX compilation so the normal message rewriting still works.
    resolveId: {
      order: options.catalogs === false ? "pre" : null,
      handler(id, importer) {
        if (id === CATALOGS || id.startsWith(CATALOG)) return `\0${id}`;
        // Without catalogs (English-only viewers) there's nothing to switch to: the lazy half is a stub.
        if (
          options.catalogs === false &&
          id === "./load" &&
          importer &&
          /[/\\]src[/\\]i18n[/\\](?:start|surfaces)\.ts$/.test(importer.split("?")[0])
        )
          return LOAD_STUB;
      },
    },
    load(id) {
      if (id === LOAD_STUB)
        return [
          "export const start = async () => {};",
          "export const openLanguageDialog = async () => {};",
          "export const loadSurfaceCatalogs = async () => {};",
        ].join("\n");
      if (id === `\0${CATALOGS}`) {
        const codes = offered();
        const loaders = codes.map((c) => `${JSON.stringify(c)}:()=>import(${JSON.stringify(CATALOG + c)})`);
        return [
          `export const catalogs = {${loaders.join(",")}};`,
          options.prefix !== undefined
            ? "export const coreCatalogs = catalogs; export const surfaceCatalogs = {};"
            : `export const coreCatalogs = {${codes.map((c) => `${JSON.stringify(c)}:()=>import(${JSON.stringify(CATALOG + c + "-core")})`).join(",")}};\nexport const surfaceCatalogs = {${codes
                .map(
                  (c) =>
                    `${JSON.stringify(c)}:{${surfaceBuckets
                      .map((b) => `${b}:()=>import(${JSON.stringify(CATALOG + c + "-" + b)})`)
                      .join(",")}}`,
                )
                .join(",")}};`,
          `export const reviewed = ${JSON.stringify(reviewed(LOCALES_DIR, codes))};`,
        ].join("\n");
      }
      if (id.startsWith(`\0${CATALOG}`)) {
        const suffix = id.slice(`\0${CATALOG}`.length);
        const split = catalogSuffix.exec(suffix);
        const code = split?.[1] ?? suffix;
        const bucket = split?.[2];
        if (code !== PSEUDO_LOCALE) this.addWatchFile(path.join(LOCALES_DIR, `${code}.json`));
        return compileCatalog(
          code,
          numbered,
          LOCALES_DIR,
          options.prefix,
          options.prefix === undefined,
          bucket as CatalogBucket | undefined,
        );
      }
    },
    transform(code, id) {
      if (id.startsWith("\0") || id.includes("node_modules") || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return;
      // After TypeScript and JSX are compiled away (no enforce: "pre"): the calls are read from the module's syntax tree.
      const out = rewriteCalls(code, numbered, (message) => this.error(message), id, options.catalogs === false);
      return out === undefined ? undefined : { code: out, map: null };
    },
    // A catalog edited in the dev server: if it changes which messages are numbered, every call site changes too.
    handleHotUpdate({ file }) {
      if (!file.startsWith(LOCALES_DIR.replaceAll("\\", "/")) && !file.startsWith(LOCALES_DIR)) return;
      const before = [...numbered].join();
      refresh();
      if ([...numbered].join() !== before) void server?.restart();
    },
  };
}
