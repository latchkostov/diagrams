import ts from "typescript";

/**
 * `regions` is always empty and no longer read here: a branch from before the skill release loads its own, older sync,
 * which reads the rebased policy and needs the list to be there.
 */
export type GeneratedPolicy = { files: string[]; regions?: string[] };

/** The published skill folders: only `pnpm skill:release` writes them (scripts/skill-build.ts). */
export const RELEASED_DIR = "skills/";
export const RELEASE_RECORD = "skills/released.json";
const SKILL_DIR = "skills/livediagrams-full/";
/** The one golden that holds a line per message, so entries from two branches can be put together by key. */
export const MESSAGES_GOLDEN = "tests/parity/goldens/node/i18n/catalogs.json";

/** Where a published skill file is written by hand, if it is: the caller checks that the source exists. */
export const skillSource = (file: string): string | undefined =>
  file.startsWith(SKILL_DIR) ? `src/ai/skill/files/${file.slice(SKILL_DIR.length)}` : undefined;

/**
 * Published files the release build generates, so sync may drop a branch's copy of one. Everything else in `skills/`
 * could be somebody's work. An explicit list: skill.heavy.test.ts compares it with a fresh build.
 */
export const isGeneratedSkillFile = (file: string): boolean =>
  file === RELEASE_RECORD ||
  /^skills\/livediagrams\/(?:\.claude-plugin\/plugin\.json|(?:SKILL|README|LICENSE)\.md|reference\/(?:format|simulation)\.md)$/.test(
    file,
  ) ||
  /^skills\/livediagrams-full\/(?:reference\/stencils\.md|scripts\/lib\/(?:app\.mjs|inject\.mjs|spec\.json|viewer(?:-template\.html|\.json|-\d+\.(?:js|css)|-font-\d+\.woff2)|icons(?:-\d+)?\.json))$/.test(
    file,
  );

export function classifyConflict(
  file: string,
  generated: GeneratedPolicy,
): "golden" | "messages" | "released" | "generated" | "english" | "manual" {
  if (file === MESSAGES_GOLDEN) return "messages";
  if (file.startsWith("tests/parity/goldens/")) return "golden";
  if (generated.files.includes(file)) return "generated";
  if (file.startsWith(RELEASED_DIR)) return "released";
  if (file === "src/i18n/en.ts") return "english";
  return "manual";
}

/** The skill's reference prose with its generated regions empty, as the sources keep them. */
export function withoutGeneratedRegions(text: string): string {
  return text
    .replaceAll("\r\n", "\n")
    .replace(/(<!-- BEGIN GENERATED ([\w-]+) -->\n)[\s\S]*?(<!-- END GENERATED \2 -->)/g, "$1\n$3");
}

/** Parse data, never execute either side of a conflicted catalog. Reject syntax we cannot merge safely. */
function catalog(text: string) {
  const file = ts.createSourceFile("en.ts", text, ts.ScriptTarget.Latest, true);
  if ((file as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics.length)
    throw new Error("English catalog has syntax errors");
  let object: ts.ObjectLiteralExpression | undefined;
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "en") continue;
      let value = declaration.initializer;
      if (value && ts.isAsExpression(value)) value = value.expression;
      if (value && ts.isObjectLiteralExpression(value)) object = value;
    }
  }
  if (!object) throw new Error("Expected const en = { ... } as const");
  const entries = new Map<string, { value: string; source: string }>();
  for (const property of object.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      !ts.isStringLiteral(property.name) ||
      !ts.isStringLiteral(property.initializer)
    )
      throw new Error("English catalog merge supports string keys and string values only");
    const key = property.name.text;
    if (entries.has(key)) throw new Error(`Duplicate English key: ${key}`);
    const text = property.getFullText(file);
    // With its comments, and the blank line that sets a group apart.
    const gap = /^\s*\n\s*\n/.test(text) ? "\n" : "";
    entries.set(key, { value: property.initializer.text, source: gap + text.trim() });
  }
  return { entries, prefix: text.slice(0, object.getStart(file) + 1), suffix: text.slice(object.end - 1) };
}

/** Three-way union by key: additions, deletions and identical edits are safe; competing edits throw. */
function union<T extends { value: string }>(
  what: string,
  base: ReadonlyMap<string, T>,
  upstream: ReadonlyMap<string, T>,
  branch: ReadonlyMap<string, T>,
): [string, T][] {
  const result: [string, T][] = [];
  // Upstream's order, with each key only the branch has after the key it follows there: an addition stays in its area.
  const order = [...upstream.keys()];
  let previous: string | undefined;
  for (const key of branch.keys()) {
    if (!upstream.has(key)) order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, key);
    previous = key;
  }
  for (const key of base.keys()) if (!upstream.has(key) && !branch.has(key)) order.push(key);
  for (const key of order) {
    const before = base.get(key);
    const left = upstream.get(key);
    const right = branch.get(key);
    let chosen;
    if (left?.value === right?.value || right?.value === before?.value) chosen = left;
    else if (left?.value === before?.value) chosen = right;
    else throw new Error(`Competing ${what}: ${key}`);
    if (chosen) result.push([key, chosen]);
  }
  return result;
}

export function mergeEnglish(baseText: string, upstreamText: string, branchText: string): string {
  const base = catalog(baseText);
  const upstream = catalog(upstreamText);
  const branch = catalog(branchText);
  // Also preserve edits to surrounding source rather than silently dropping them.
  const surrounding = (field: "prefix" | "suffix") => {
    if (upstream[field] === branch[field] || branch[field] === base[field]) return upstream[field];
    if (upstream[field] === base[field]) return branch[field];
    throw new Error(`Competing English catalog ${field} edits`);
  };
  const result = union("English key", base.entries, upstream.entries, branch.entries).map(
    ([, entry]) => `${entry.source},`,
  );
  return `${surrounding("prefix")}\n${result.join("\n")}\n${surrounding("suffix")}`;
}

/**
 * The messages golden (one line per key): each side's recorded lines, in key order. It never records anything new,
 * so parity still compares every line with what the merged app really says.
 */
export function mergeMessages(baseText: string, upstreamText: string, branchText: string): string {
  const read = (text: string) => {
    // JSON.parse for strict syntax; the tree for what it hides: a repeated key, or an array or string read as entries.
    JSON.parse(text);
    const [statement] = ts.parseJsonText("catalogs.json", text).statements;
    const object = statement?.expression;
    if (!object || !ts.isObjectLiteralExpression(object))
      throw new Error("Expected one object of messages in the messages golden");
    const entries = new Map<string, { value: string }>();
    for (const property of object.properties) {
      if (
        !ts.isPropertyAssignment(property) ||
        !ts.isStringLiteral(property.name) ||
        !ts.isStringLiteral(property.initializer)
      )
        throw new Error("Expected one line per message in the messages golden");
      const key = property.name.text;
      if (entries.has(key)) throw new Error(`Duplicate message in the messages golden: ${key}`);
      entries.set(key, { value: property.initializer.text });
    }
    return entries;
  };
  const merged = union("message", read(baseText), read(upstreamText), read(branchText));
  merged.sort(([a], [b]) => (a < b ? -1 : 1));
  return `${JSON.stringify(Object.fromEntries(merged.map(([key, { value }]) => [key, value])), null, 2)}\n`;
}
