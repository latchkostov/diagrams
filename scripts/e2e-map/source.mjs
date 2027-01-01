// Reads the app's sources for the browser-test map (docs/QUALITY.md, "Which tests a pull request runs"): every
// function in a stable order (the instrumented build reports them by position), and what top-level code is used by.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import ts from "typescript";

/** App code the map covers: everything under src except tests and local-only diagrams. */
export const isAppSource = (file) =>
  /^src\/.*\.tsx?$/.test(file) &&
  !/\.(?:test|bench|d)\.tsx?$/.test(file) &&
  !/^src\/(?:test|examples\/private)\//.test(file);

export function parseSource(file, code) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, kind);
}

/** Every function with a body, in source order. The position in this list is the function's id. */
export function functionsOf(tree) {
  const found = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node) && "body" in node && node.body) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

const unwrap = (node) =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ? unwrap(node.expression) : node;
/** `() => import("./panel")`: build steps look for exactly this shape, so it stays as written. */
export const isLazyImport = (fn) => {
  if (ts.isBlock(fn.body)) return false;
  const body = unwrap(fn.body);
  return ts.isCallExpression(body) && body.expression.kind === ts.SyntaxKind.ImportKeyword;
};

const lineOf = (tree, at) => tree.getLineAndCharacterOfPosition(at).line + 1;
const words = (text) => text.split(/[^\w-]+/).filter(Boolean);

function bindingNames(name, into = []) {
  if (ts.isIdentifier(name)) into.push(name.text);
  else for (const e of name.elements) if (!ts.isOmittedExpression(e)) bindingNames(e.name, into);
  return into;
}

/** One file's top-level statements and functions, with the names, strings and imports each of them mentions. */
export function analyse(file, code) {
  const tree = parseSource(file, code);
  const fns = functionsOf(tree);
  const index = new Map(fns.map((fn, i) => [fn, i]));
  const range = (node) => [lineOf(tree, node.getStart(tree)), lineOf(tree, node.end)];
  const functions = fns.map((fn) => {
    let up = fn.parent;
    while (up && !index.has(up)) up = up.parent;
    return { lines: range(fn), parent: up ? index.get(up) : -1 };
  });
  /** Who mentions a name or a string: a function (its id) or a top-level statement (its position, negative). */
  const mentions = new Map();
  const strings = new Map();
  const note = (map, key, owner) => {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(owner);
  };
  const imports = []; // { from, names: [[imported, local]], star?: local }
  const reexports = []; // { from, names: [[imported, exported]] } or { from, star: true }
  const lazy = []; // { from, owner }
  const exported = new Map(); // exported name -> local name
  const statements = tree.statements.map((node, s) => {
    const owner = -1 - s;
    const scan = (n, who) => {
      const me = index.has(n) ? index.get(n) : who;
      if (ts.isIdentifier(n)) note(mentions, n.text, me);
      else if (ts.isStringLiteralLike(n)) {
        note(strings, `=${n.text}`, me);
        for (const w of words(n.text)) note(strings, w, me);
      } else if (ts.isTemplateExpression(n)) {
        // `checks-${id}` can make any name that starts with "checks-": kept as a prefix.
        const parts = [n.head, ...n.templateSpans.map((span) => span.literal)];
        for (const [i, part] of parts.entries()) {
          const last = i < parts.length - 1 && /[\w.-]$/.test(part.text) ? /[\w.-]+$/.exec(part.text)[0] : "";
          for (const w of words(last ? part.text.slice(0, -last.length) : part.text)) note(strings, w, me);
          if (last.length > 2) note(strings, `${last}*`, me);
        }
      } else if (ts.isJsxText(n)) return;
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const from = n.arguments[0];
        if (from && ts.isStringLiteralLike(from)) lazy.push({ from: from.text, owner: me });
      }
      ts.forEachChild(n, (child) => scan(child, me));
    };
    const lines = range(node);
    const isExported = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (ts.isImportDeclaration(node)) {
      const from = node.moduleSpecifier.text;
      const clause = node.importClause;
      const names = [];
      let star;
      if (clause?.name) names.push(["default", clause.name.text]);
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) star = clause.namedBindings.name.text;
      else
        for (const e of clause?.namedBindings?.elements ?? [])
          names.push([(e.propertyName ?? e.name).text, e.name.text]);
      imports.push({ from, names, star, side: !clause });
      return { kind: "import", lines, names: [...names.map(([, l]) => l), ...(star ? [star] : [])], from };
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return { kind: "type", lines, names: [] };
    if (ts.isExportDeclaration(node)) {
      const from = node.moduleSpecifier?.text;
      const names = (node.exportClause?.elements ?? []).map((e) => [(e.propertyName ?? e.name).text, e.name.text]);
      if (from)
        reexports.push(
          node.exportClause && !names.length ? { from, star: true } : { from, names, star: !node.exportClause },
        );
      else for (const [local, out] of names) exported.set(out, local);
      return { kind: "import", lines, names: [], from: from ?? "" };
    }
    scan(node, owner);
    let names = [];
    if (ts.isVariableStatement(node)) names = node.declarationList.declarations.flatMap((d) => bindingNames(d.name));
    else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node))
      names = node.name ? [node.name.text] : [];
    else if (ts.isExportAssignment(node))
      names = ts.isIdentifier(node.expression) ? [node.expression.text] : ["default"];
    else return { kind: "run", lines, names: [] };
    if (isExported) for (const n of names) exported.set(n, n);
    if (isDefault || ts.isExportAssignment(node)) exported.set("default", names[0] ?? "default");
    return { kind: "value", lines, names };
  });
  return {
    file,
    functions,
    statements,
    mentions,
    strings,
    imports,
    reexports,
    lazy,
    exported,
    count: tree.getLineStarts().length,
  };
}

export function walk(root, dir) {
  const at = join(root, dir);
  if (!existsSync(at)) return [];
  return readdirSync(at, { recursive: true, encoding: "utf8" })
    .map((f) => `${dir}/${f.replaceAll("\\", "/")}`)
    .filter((f) => !f.startsWith("src/examples/private/") && statSync(join(root, f)).isFile())
    .sort();
}

const TRY = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"];
/** A relative import's file in the repository, or undefined for a package. */
export function resolveImport(from, importer, exists) {
  const clean = from.replace(/\?.*$/, "");
  if (!clean.startsWith(".") && !clean.startsWith("/src/")) return undefined;
  const base = clean.startsWith("/") ? clean.slice(1) : posix.normalize(posix.join(dirname(importer), clean));
  for (const ext of TRY) if (exists(base + ext)) return base + ext;
  const swapped = base.replace(/\.js$/, ".ts");
  return exists(swapped) ? swapped : undefined;
}

export const readText = (root, file) => readFileSync(join(root, file), "utf8");
