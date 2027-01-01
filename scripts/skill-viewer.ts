// The offline HTML exporter uses generated injection, plain JS/CSS chunks, binary WOFF2 fonts,
// and partitioned icon JSON. The committed skill folder is a snapshot `pnpm skill:release` takes (scripts/skill-build.ts);
// git installations use it, and the site, the ZIP and the tests use a fresh build.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { build, minifySync, type PluginOption } from "vite";
import { catalog } from "../src/stencils/catalog";
import { FALLBACK_ICON } from "../src/export/inject";
import { i18n } from "./i18n-plugin";

/** The published skill folder: a snapshot, written only by `pnpm skill:release`. Its source is SKILL_SOURCE. */
export const SKILL_DIR = "skills/livediagrams-full";
/** What people write: the skill's prose, scripts and plugin listing. */
export const SKILL_SOURCE = "src/ai/skill/files";
/** Source files with regions filled in by scripts/skill-gen.ts (empty in the source). */
export const REGION_FILES = ["reference/format.md", "reference/simulation.md"];

/**
 * A script of SKILL_SOURCE as it ships: without the comments for whoever maintains it, which every download would pay
 * for. `keepTop`: what stands above the first statement stays, which in a command says how to use it. Licence notices
 * always stay. Nothing else of the code changes.
 */
export function withoutComments(code: string, keepTop = false): string {
  const source = ts.createSourceFile("script.mjs", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const top = keepTop ? (source.statements[0]?.getStart(source) ?? code.length) : 0;
  const comments = new Map<number, number>();
  // Comments are looked for only between tokens, so a string, template or regular expression that looks like one is safe.
  const visit = (node: ts.Node) => {
    const children = node.getChildren(source);
    if (children.length) return children.forEach(visit);
    for (const { pos, end } of [
      ...(ts.getLeadingCommentRanges(code, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(code, node.end) ?? []),
    ])
      if (pos >= top && !/licen[cs]e|copyright|^\/\*!|@preserve/i.test(code.slice(pos, end))) comments.set(pos, end);
  };
  visit(source);
  let out = "";
  let from = 0;
  for (const [pos, end] of [...comments].sort(([a], [b]) => a - b)) {
    const before = code.slice(from, pos).replace(/[ \t]+$/, "");
    const ownLine = /(?:^|\n)$/.test(out + before);
    const after = /^[ \t]*(?:\r?\n|$)/.exec(code.slice(end));
    // With a line to itself it takes the line along; after code, the spaces before it; between code, itself only.
    out += after ? before : code.slice(from, pos);
    from = after && ownLine ? end + after[0].length : end;
  }
  return out + code.slice(from);
}

/** A file of SKILL_SOURCE as the built skill has it; undefined for one only this repository needs (types). */
export const shippedFile = (name: string, data: Buffer): Buffer | undefined =>
  name.endsWith(".d.mts")
    ? undefined
    : name.endsWith(".mjs")
      ? Buffer.from(withoutComments(data.toString("utf8"), !name.startsWith("scripts/lib/")))
      : data;

/** The viewer's files, by path under the skill folder. */
export const RELEASED = {
  template: "scripts/lib/viewer-template.html",
  icons: "scripts/lib/icons.json",
} as const;
export const INJECT = "scripts/lib/inject.mjs";

/** One of the app's modules (`entry`, and what it imports) as one plain ES module, headed by `header` lines. */
export async function bundleModule(
  root: string,
  entry: string,
  header: string[],
  plugins: PluginOption[] = [],
): Promise<string> {
  const out = await build({
    root,
    configFile: false,
    logLevel: "error",
    publicDir: false,
    // These English-only modules must be identical for every selection of app languages.
    plugins: [i18n({ catalogs: false }), ...plugins],
    build: {
      write: false,
      minify: true,
      copyPublicDir: false,
      reportCompressedSize: false,
      lib: { entry: path.join(root, entry), formats: ["es"], fileName: path.basename(entry, ".ts") },
    },
  });
  const outputs = (Array.isArray(out) ? out : [out]) as { output: { type: string; code?: string }[] }[];
  const chunk = outputs[0].output.find((o) => o.type === "chunk");
  if (!chunk?.code) throw new Error(`skill: bundling ${entry} produced no code.`);
  // Vite preserves whitespace for ES library output. These installed scripts run
  // directly in Node, so compact that whitespace without another optimization
  // or identifier-mangling pass; keep the skill within its download budget.
  const compact = minifySync(path.basename(entry), chunk.code, {
    compress: false,
    mangle: false,
    codegen: { removeWhitespace: true },
  });
  if (compact.errors.length) throw new Error(`skill: compacting ${entry} failed: ${compact.errors.join(", ")}`);
  return `${header.map((line) => `// ${line}`).join("\n")}\n${compact.code}\n`;
}

/** scripts/lib/inject.mjs. */
export const injectModule = (root: string) =>
  bundleModule(root, "src/export/inject.ts", [
    "Generated by `pnpm schemas` (scripts/skill-viewer.ts). Don't edit by hand.",
    "The app's Interactive HTML injection (src/export/inject.ts), so export-html.mjs makes the app's own file.",
  ]);

/**
 * The stencil icons the catalog uses (and the fallback box), name → SVG text: what export-html.mjs subsets from,
 * offline. The same text the app fetches from its own icon files, so both exports carry the same data URIs.
 */
export function iconMap(root: string): Record<string, string> {
  const dir = path.join(root, "src", "stencils", "icons");
  const names = new Set([FALLBACK_ICON, ...catalog.map((s) => s.icon)]);
  const out: Record<string, string> = {};
  for (const name of [...names].sort()) {
    const file = path.join(dir, `${name}.svg`);
    if (existsSync(file)) out[name] = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  }
  return out;
}

/** Scan-readable assets; concatenation must reproduce the original template byte for byte. */
export type ReleaseFile = string | Buffer;
export const FILE_LIMIT = 262_144;
const marker = (name: string) => `/*__LIVEDIAGRAMS_${name}__*/`;
export const isReleased = (name: string) =>
  /^scripts\/lib\/(?:viewer(?:-template\.html|\.json|-\d+\.(?:js|css)|-font-\d+\.woff2)|icons(?:-\d+)?\.json)$/.test(
    name,
  );

export function releasedFiles(root: string, template: string): Record<string, ReleaseFile> {
  const files: Record<string, ReleaseFile> = {};
  const manifest: Record<string, { file: string; font?: true }[]> = {};
  const put = (name: string, data: ReleaseFile) => {
    if (Buffer.byteLength(data) > FILE_LIMIT) throw new Error(`skill: ${name} exceeds ${FILE_LIMIT} bytes`);
    files[`scripts/lib/${name}`] = data;
    return name;
  };
  let font = 0;
  // Fonts are binary on disk; only the final HTML encodes them.
  template = template.replace(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g, (_, base64: string) => {
    const key = marker(`FONT_${font}`);
    manifest[key] = [{ file: put(`viewer-font-${font++}.woff2`, Buffer.from(base64, "base64")), font: true }];
    return key;
  });
  template = template.replace(/<(script|style)>([\s\S]*?)<\/\1>/g, (_, tag: string, code: string) => {
    const key = marker(tag.toUpperCase());
    const ext = tag === "script" ? "js" : "css";
    let prefix = "",
      suffix = "";
    let pieces = [code];
    if (tag === "script") {
      const ast = ts.createSourceFile("viewer.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      let body: ts.Block | undefined;
      const visit = (node: ts.Node) => {
        if (!body && ts.isBlock(node)) body = node;
        if (!body) ts.forEachChild(node, visit);
      };
      visit(ast);
      if (!body?.statements.length) throw new Error("skill: expected the viewer's IIFE body");
      prefix = code.slice(0, body.statements[0].pos);
      suffix = code.slice(body.statements[body.statements.length - 1].end);
      pieces = body.statements.map((n) => code.slice(n.pos, n.end));
    }
    const chunks: string[] = [];
    let chunk = "";
    for (const piece of pieces) {
      if (Buffer.byteLength(chunk + piece) > FILE_LIMIT && chunk) {
        chunks.push(chunk);
        chunk = "";
      }
      chunk += piece;
    }
    if (chunk) chunks.push(chunk);
    manifest[key] = chunks.map((text, i) => ({ file: put(`viewer-${i}.${ext}`, text) }));
    return `<${tag}>${prefix}${key}${suffix}</${tag}>`;
  });
  // Insert script/style first, then font URLs that now live in the CSS.
  put("viewer.json", JSON.stringify(Object.fromEntries(Object.entries(manifest).reverse())) + "\n");
  put("viewer-template.html", template);
  const groups: Record<string, string>[] = [];
  let group: Record<string, string> = {};
  for (const [name, svg] of Object.entries(iconMap(root))) {
    if (Buffer.byteLength(JSON.stringify({ ...group, [name]: svg }) + "\n") > FILE_LIMIT) {
      groups.push(group);
      group = {};
    }
    group[name] = svg;
  }
  if (Object.keys(group).length) groups.push(group);
  put(
    "icons.json",
    JSON.stringify(groups.map((icons, i) => put(`icons-${i}.json`, JSON.stringify(icons) + "\n"))) + "\n",
  );
  return files;
}
