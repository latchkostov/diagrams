// Chooses the browser tests a pull request runs (docs/QUALITY.md, "Which tests a pull request runs"). Only Node and
// git are needed, so CI decides before installing anything, and `pnpm gate quick` decides the same way.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

const E2E = "tests/e2e/";
export const isSpec = (file) => /^tests\/e2e\/.*\.spec\.ts$/.test(file);

/** One file's changed lines on the map's side, from `git diff -U0`: [first line, line count, added lines]. */
export function parseDiff(text) {
  const files = [];
  let file;
  let hunk;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      files.push((file = { path: "", before: true, after: true, hunks: [] }));
      hunk = undefined;
    } else if (!file) continue;
    else if (!hunk && line.startsWith("--- ")) {
      if (line === "--- /dev/null") file.before = false;
      else file.path = line.slice(6).replace(/\t$/, "");
    } else if (!hunk && line.startsWith("+++ ")) {
      if (line === "+++ /dev/null") file.after = false;
      else file.path = line.slice(6).replace(/\t$/, "");
    } else if (line.startsWith("@@ ")) {
      const [, start, count, now] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)/.exec(line);
      hunk = {
        start: Number(start),
        count: count === undefined ? 1 : Number(count),
        now: Number(now),
        removed: [],
        added: [],
      };
      file.hunks.push(hunk);
    } else if (hunk && line.startsWith("+")) hunk.added.push(line.slice(1));
    else if (hunk && line.startsWith("-")) hunk.removed.push(line.slice(1));
  }
  return files;
}

const blank = (line) => /^\s*(?:\/\/.*|\/\*.*\*\/|\/?\*.*|)$/.test(line);
const fromOf = (lines) => lines.flatMap((l) => [...l.matchAll(/\bfrom\s+"([^"]+)"/g)].map((m) => m[1])).join();

/** The sets (indexes into map.sets) a change to one mapped source file touches. */
export function touchedSets(entry, file) {
  const found = new Set();
  for (const { start, count, removed, added } of file.hunks) {
    if ([...removed, ...added].every(blank)) continue;
    // An insertion sits between two lines: what spans both of them contains it.
    const first = count ? start : start + 0.5;
    const last = count ? start + count - 1 : start + 0.5;
    for (const [from, to, kind, set] of entry.statements) {
      if (to < first || from > last) continue;
      if (kind === "type") continue;
      // Names added to or dropped from an import follow the code that uses them, which changes too.
      if (kind === "import" && fromOf(removed) === fromOf(added)) continue;
      const inside = new Set();
      for (let line = first; line <= last; line++) {
        if (line < from || line > to) continue;
        if (count && blank(removed[line - start] ?? "")) continue;
        let strict;
        let edge = false;
        for (const [a, b, s] of entry.functions) {
          if (a > line || b < line) continue;
          if (a < line && line < b) {
            // Functions come in source order, so the last one spanning the line is the innermost.
            strict = s;
          } else {
            inside.add(s);
            edge = true;
          }
        }
        if (strict !== undefined) inside.add(strict);
        else if (!edge || line !== from) inside.add(set);
      }
      for (const s of inside) found.add(s);
    }
  }
  return found;
}

/** A change to these can alter any test, or how the tests are built, served and chosen. */
const EVERYTHING =
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.nvmrc|index\.html|tsconfig[^/]*\.json|(?:vite|playwright)\.config\.ts|\.github\/workflows\/ci\.yml|\.github\/actions\/.*|tests\/e2e\/fixtures\.ts|scripts\/e2e-.*|scripts\/ci\/e2e-.*|scripts\/gate\/reporter\.mjs)$/;
/** Nothing in a browser test loads these, unless a spec imports or reads one (checked first). */
const ELSEWHERE =
  /^(?:docs\/|.*\.md$|LICENSE$|src\/(?:test|bench)\/|src\/.*\.(?:test|bench)\.tsx?$|src\/.*\.d\.ts$|src\/.*\/__snapshots__\/|tests\/(?!e2e\/)|scripts\/|services\/|integrations\/|deploy\/|eslint|\.github\/|\.git|\.prettier|\.editorconfig|\.claude|vitest\.config\.ts$|vercel\.json$)/;

/** Prose and licence text can't break the app. */
export const docsOnly = (files) => files.length > 0 && files.every((f) => /^docs\/|\.md$|^LICENSE$/.test(f));

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s*)?"([^"]+)"|\bimport\(\s*"([^"]+)"/g;
const TRY = ["", ".ts", ".tsx", ".mjs", "/index.ts", "/index.tsx"];

/** Every repository file a file imports, directly or through others. */
export function importClosure(root, entry, cache = new Map()) {
  const direct = (file) => {
    if (cache.has(file)) return cache.get(file);
    const out = [];
    cache.set(file, out);
    if (!/\.[cm]?[jt]sx?$/.test(file)) return out;
    for (const [, a, b] of readFileSync(join(root, file), "utf8").matchAll(IMPORT)) {
      const from = (a ?? b).replace(/\?.*$/, "");
      if (!from.startsWith(".")) continue;
      const base = posix.normalize(posix.join(dirname(file), from));
      const found = TRY.map((ext) => base + ext).find((f) => /\.\w+$/.test(f) && existsSync(join(root, f)));
      if (found) out.push(found);
    }
    return out;
  };
  const seen = new Set([entry]);
  for (const file of seen) for (const next of direct(file)) seen.add(next);
  return seen;
}

export const specFiles = (root) =>
  readdirSync(join(root, E2E), { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".spec.ts"))
    .sort();

const MESSAGES = /^src\/i18n\/(?:en\.ts|locales\/[\w-]+\.json)$/;

/** The changed line numbers on each side of a diff, with that side's text. */
function sides(change, before, after) {
  const numbers = (start, lines) => lines.map((_, i) => start + i);
  return [
    [before, change.hunks.flatMap((h) => numbers(h.start, h.removed))],
    [after, change.hunks.flatMap((h) => numbers(h.now, h.added))],
  ];
}

/** The message keys whose text is on the given lines (a long message continues below its key). */
export function messageKeysAt(text, lines) {
  const all = text.split("\n");
  const keys = new Set();
  for (const line of lines)
    for (let at = line - 1; at >= 0; at--) {
      const key = /^\s*"([\w.-]+)":/.exec(all[at] ?? "")?.[1];
      if (key) keys.add(key);
      if (key || /^\S/.test(all[at] ?? "")) break;
    }
  return keys;
}

/** The selectors of every style rule with a line in `lines`, nested rules joined with their parents. */
export function selectorsAt(text, lines) {
  const wanted = new Set(lines);
  const found = new Set();
  const stack = [];
  let line = 1;
  let head = "";
  let headLine = 1;
  const clean = text.replace(/\/\*[^]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  for (const c of clean) {
    if (c === "{") {
      const own = head.trim();
      const at = own.startsWith("@") && !/^@keyframes|^@font-face|^@property/.test(own);
      stack.push({ selector: at ? "" : own, from: headLine });
      head = "";
    } else if (c === "}" || c === ";") {
      if (c === ";" || head.trim())
        for (let l = headLine; l <= line; l++)
          if (wanted.has(l))
            found.add(
              stack
                .map((s) => s.selector)
                .join(" ")
                .trim(),
            );
      head = "";
      if (c === "}") {
        const rule = stack.pop();
        // The selector's own lines, and the closing one.
        if (rule)
          for (const l of wanted)
            if (l >= rule.from && l <= rule.from + rule.selector.split("\n").length - 1)
              found.add([...stack.map((s) => s.selector), rule.selector].join(" ").trim());
      }
    } else {
      if (!head.trim() && !/\s/.test(c)) {
        head = "";
        headLine = line;
      }
      head += c;
    }
    if (c === "\n") line++;
  }
  return found;
}

/**
 * What the changed files reach. `diff` compares the map's commit with the code under test and with its base: a pull
 * request that takes a change back can match the map exactly and still differ from its base. Returns `all` with a reason when everything has to run, else every reached spec with
 * the smallest group of specs any of its changed code is shared with: 1 means no other spec runs that code.
 */
export function reach({ root, map, changed, diff, before, added = new Set() }) {
  const specs = specFiles(root);
  const reached = new Map();
  const add = (spec, size, why) => {
    const old = reached.get(spec);
    if (!old || size < old.size) reached.set(spec, { size, why });
  };
  const cache = new Map();
  const setup = new Set(
    ["vite.config.ts", "playwright.config.ts"]
      .filter((f) => existsSync(join(root, f)))
      .flatMap((f) => [...importClosure(root, f, cache)])
      .filter((f) => !f.startsWith("src/")),
  );
  const closures = new Map(specs.map((s) => [s, importClosure(root, E2E + s, cache)]));
  const known = new Set(specs);
  const members = new Map();
  const specsOf = (id) => {
    if (!members.has(id)) {
      const bits = BigInt(`0x${map.sets[id]}`);
      members.set(
        id,
        map.specs.filter((s, i) => (bits >> BigInt(i)) & 1n && known.has(s)),
      );
    }
    return members.get(id);
  };
  const addSet = (id, why) => {
    const group = specsOf(id);
    for (const spec of group) add(spec, group.length, why);
  };
  /** A rule applies where every class it names is on the page: the class the fewest specs use decides. */
  const addSelector = (selector, file) => {
    for (const part of selector.split(",")) {
      const names = [...part.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]);
      const ids = names.map((n) => map.classes[n]).filter((id) => id !== undefined);
      const rarest = ids.sort((a, b) => specsOf(a).length - specsOf(b).length)[0];
      if (rarest !== undefined) addSet(rarest, `the style ${part.trim().replace(/\s+/g, " ").slice(0, 60)}`);
      // A rule for a class the map doesn't know styles code this pull request adds; one without any is app-wide.
      else if (!names.length) for (const spec of specs) add(spec, specs.length, `an app-wide style in ${file}`);
    }
  };
  for (const file of changed)
    if (EVERYTHING.test(file) || setup.has(file)) return { all: `${file} is part of the build or the test setup` };

  const sources = Map.groupBy(diff, (f) => f.path);
  for (const file of changed) {
    if (isSpec(file)) {
      if (known.has(file.slice(E2E.length))) add(file.slice(E2E.length), 0, "changed in this pull request");
      continue;
    }
    let used = false;
    if (!MESSAGES.test(file))
      for (const [spec, closure] of closures)
        if (closure.has(file)) {
          used = true;
          add(spec, 1, `imports ${file}`);
        }
    for (const path of [file, dirname(file)])
      for (const i of map.reads[path] ?? [])
        if (known.has(map.specs[i])) {
          used = true;
          add(map.specs[i], 1, `reads ${file}`);
        }
    if (file.startsWith("skills/")) {
      for (const spec of specs)
        if (/skill/i.test(readFileSync(join(root, E2E, spec), "utf8"))) add(spec, 1, `uses the agent skill (${file})`);
      continue;
    }
    const changes = sources.get(file) ?? [];
    if (MESSAGES.test(file)) {
      for (const [text, lines] of changes.flatMap((c) => sides(c, before(file), c.text)))
        for (const key of messageKeysAt(text, lines))
          if (map.messages[key] !== undefined) addSet(map.messages[key], `the message ${key}`);
      continue;
    }
    if (/^src\/.*\.css$/.test(file)) {
      for (const [text, lines] of changes.flatMap((c) => sides(c, before(file), c.text)))
        for (const selector of selectorsAt(text, lines)) addSelector(selector, file);
      continue;
    }
    if (map.files[file]) {
      for (const change of changes) for (const id of touchedSets(map.files[file], change)) addSet(id, file);
      continue;
    }
    if (ELSEWHERE.test(file) || used) continue;
    // Code this pull request adds is reached through the code that now uses it, which it changes as well.
    if (/^src\/.*\.tsx?$/.test(file) && added.has(file)) continue;
    return { all: `nothing is known about ${file}` };
  }
  // The map can't speak for a spec file it never saw, or saw fail part of the way.
  if (changed.some((f) => f.startsWith("src/") && (map.files[f] || !ELSEWHERE.test(f)))) {
    const seen = new Set(map.specs.filter((s) => !map.incomplete.includes(s)));
    for (const spec of specs) if (!seen.has(spec)) add(spec, 1, "the map doesn't fully know this spec file");
  }
  return { reached };
}

/**
 * One pass over each main surface, whatever changed: about five minutes of test time. The start page, drawing, the
 * library, Ctrl+K, checks and agents, Live, tutorials, languages and sharing; csp.spec.ts goes through AI, exports,
 * recording, presenting, embeds, imports and Edit together.
 */
export const CORE = [
  "brand.spec.ts",
  "cache-live.spec.ts",
  "checks-agent.spec.ts",
  "csp.spec.ts",
  "i18n-live-switch.spec.ts",
  "library.spec.ts",
  "palette-command.spec.ts",
  "sharing-privacy.spec.ts",
  "smoke.spec.ts",
  "tutorials-runtime.spec.ts",
];

/** Test seconds a shard should hold: three workers for about three minutes. */
const SHARD_SECONDS = 3 * 180;
/**
 * A pull request's whole suite takes about six minutes of testing on this many machines. With the other jobs it stays
 * under the account's forty at once. Nobody waits for master, so it leaves room for pull requests.
 */
export const MAX_SHARDS = 18;
export const MASTER_SHARDS = 8;
/** A map older than this no longer describes the app. */
export const MAX_AGE_DAYS = 4;

export const shardCount = (seconds, files) =>
  Math.max(1, Math.min(MAX_SHARDS, files, Math.ceil(seconds / SHARD_SECONDS)));

/**
 * The decision. `scope` is what the workflow's gate checks:
 *   none     documentation only
 *   full     every spec file, with the reason
 *   partial  `specs`: every spec file the change reaches, each with why
 */
export function choose({ root, changed, full, map, mapProblem, seconds, ...evidence }) {
  if (full) return { scope: "full", reason: full };
  if (!changed.length) return { scope: "full", reason: "the changed files are unknown" };
  if (docsOnly(changed)) return { scope: "none", reason: "documentation only" };
  if (!map) return { scope: "full", reason: mapProblem || "there is no map of which test runs which code" };
  const result = reach({ root, map, changed, ...evidence });
  if (result.all) return { scope: "full", reason: result.all };
  const all = specFiles(root);
  const { reached } = result;
  for (const spec of CORE)
    if (all.includes(spec) && !reached.has(spec)) reached.set(spec, { size: all.length, why: "always runs" });
  if (reached.size === all.length) return { scope: "full", reason: "the change reaches every spec file" };
  // The closest first: those whose changed code the fewest other spec files run.
  const specs = [...reached]
    .sort(([a, x], [b, y]) => x.size - y.size || (a < b ? -1 : 1))
    .map(([spec, { why }]) => ({ spec, why }));
  return { scope: "partial", specs, seconds: seconds(specs.map(({ spec }) => spec)), of: all.length };
}
