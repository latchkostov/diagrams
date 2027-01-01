// Turns a nightly run's function reports into the browser-test map: for every line range of the app, which spec files
// run it. scripts/ci/e2e-select.mjs reads it. Runs on the commit the reports were collected on.
//   node scripts/e2e-map/build.mjs <downloaded reports dir> <map.json>
import { execFileSync } from "node:child_process";
import console from "node:console";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { analyse, isAppSource, readText, resolveImport, walk } from "./source.mjs";

/** Every report and every spec file with a test that did not pass, from the downloaded shard artifacts. */
export function readReports(dir) {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f));
  const hits = new Map();
  const reads = new Map();
  for (const file of files.filter((f) => /[\\/]hits-\d+-\d+\.json$/.test(f)))
    for (const [spec, data] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) {
      const mine = hits.get(spec) ?? new Map();
      hits.set(spec, mine);
      for (const [source, ids] of Object.entries(data.hits)) {
        const set = mine.get(source) ?? new Set();
        mine.set(source, set);
        for (const id of ids) set.add(id);
      }
      const read = reads.get(spec) ?? new Set();
      reads.set(spec, read);
      for (const path of data.reads) read.add(path);
    }
  const incomplete = new Set();
  const finished = new Set();
  const visit = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests ?? []) {
        finished.add(spec.file);
        if (test.status !== "expected" && test.status !== "skipped") incomplete.add(spec.file);
      }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const file of files.filter((f) => /[\\/]results\.json$/.test(f))) {
    const report = JSON.parse(readFileSync(file, "utf8"));
    for (const suite of report.suites ?? []) visit(suite);
  }
  return { hits, reads, incomplete, finished };
}

/** Class names and message keys: the strings a style sheet or a catalog shares with the code that uses them. */
function sharedWords(root) {
  const wanted = new Set();
  for (const file of walk(root, "src").filter((f) => f.endsWith(".css")))
    for (const [, name] of readText(root, file).matchAll(/\.([A-Za-z_][\w-]*)/g)) wanted.add(name);
  const keys = new Set();
  const en = join(root, "src/i18n/en.ts");
  if (existsSync(en)) for (const [, key] of readFileSync(en, "utf8").matchAll(/^\s*"([\w.-]+)":/gm)) keys.add(key);
  return { classes: wanted, keys };
}

export function buildMap({ root, commit, specs, hits, reads = new Map(), incomplete = new Set() }) {
  const bit = new Map(specs.map((spec, i) => [spec, 1n << BigInt(i)]));
  const all = (1n << BigInt(specs.length)) - 1n;
  const sources = walk(root, "src").filter(isAppSource);
  const has = new Set(sources);
  const files = new Map(sources.map((f) => [f, analyse(f, readText(root, f))]));
  const ran = new Map(sources.map((f) => [f, files.get(f).functions.map(() => 0n)]));
  for (const [spec, mine] of hits)
    for (const [file, ids] of mine) {
      const sets = ran.get(file);
      if (sets) for (const id of ids) if (id < sets.length) sets[id] |= bit.get(spec) ?? 0n;
    }

  // Who uses each file's exports.
  const users = new Map(sources.map((f) => [f, []]));
  const link = (from, importer, use) => {
    const target = resolveImport(from, importer, (f) => has.has(f));
    if (target) users.get(target).push({ importer, ...use });
  };
  for (const [file, info] of files) {
    for (const i of info.imports) link(i.from, file, { names: i.names, star: i.star, side: i.side });
    for (const r of info.reexports) link(r.from, file, { reexport: r.star ? true : r.names });
    for (const l of info.lazy) link(l.from, file, { owner: l.owner });
  }

  const loaded = new Map();
  const loadSet = (file, seen = new Set()) => {
    if (loaded.has(file)) return loaded.get(file);
    if (seen.has(file)) return 0n;
    seen.add(file);
    let set = ran.get(file).reduce((a, b) => a | b, 0n);
    if (!set) for (const use of users.get(file)) set |= loadSet(use.importer, seen);
    if (seen.size === 1 || set) loaded.set(file, set);
    return set;
  };

  /** Specs that run code using a top-level statement's names, through other top-level code and other files. */
  const statementSet = (file, index) => {
    const seen = new Set();
    let set = 0n;
    const queue = [];
    const push = (kind, f, x) => {
      const id = `${kind}\0${f}\0${x}`;
      if (seen.has(id)) return;
      seen.add(id);
      queue.push([kind, f, x]);
    };
    const owner = (f, who) => {
      if (who >= 0) set |= functionSets.get(f)[who] ?? 0n;
      else push("statement", f, -1 - who);
    };
    push("statement", file, index);
    while (queue.length && set !== all) {
      const [kind, f, x] = queue.pop();
      const info = files.get(f);
      if (kind === "statement") {
        const statement = info.statements[x];
        if (statement.kind === "run") set |= loadSet(f);
        for (const name of statement.names) {
          push("name", f, name);
          for (const [out, local] of info.exported) if (local === name) push("export", f, out);
        }
      } else if (kind === "name") {
        for (const who of info.mentions.get(x) ?? []) owner(f, who);
      } else
        for (const use of users.get(f)) {
          if (use.owner !== undefined) owner(use.importer, use.owner);
          for (const [imported, local] of use.names ?? []) if (imported === x) push("name", use.importer, local);
          if (use.star) push("name", use.importer, use.star);
          if (use.reexport === true) push("export", use.importer, x);
          else for (const [imported, out] of use.reexport ?? []) if (imported === x) push("export", use.importer, out);
        }
    }
    return set;
  };

  // A function no test runs answers for the code around it: first the function it is in, then whoever uses it.
  const functionSets = new Map(
    sources.map((f) => {
      const { functions } = files.get(f);
      const sets = ran.get(f);
      return [
        f,
        functions.map((fn, i) => {
          let at = i;
          while (at >= 0 && !sets[at]) at = functions[at].parent;
          return at < 0 ? 0n : sets[at];
        }),
      ];
    }),
  );

  const sets = [];
  const ids = new Map();
  const intern = (set) => {
    let id = ids.get(set);
    if (id === undefined) ids.set(set, (id = sets.push(set.toString(16)) - 1));
    return id;
  };
  const out = {};
  for (const [file, info] of files) {
    const top = info.statements.map((s, i) =>
      s.kind === "type" ? 0n : s.kind === "import" && !s.names.length ? loadSet(file) : statementSet(file, i),
    );
    const inside = (line) => info.statements.findIndex((s) => s.lines[0] <= line && line <= s.lines[1]);
    out[file] = {
      load: intern(loadSet(file)),
      functions: info.functions.map((fn, i) => {
        let set = functionSets.get(file)[i];
        if (!set) set = top[inside(fn.lines[0])] ?? 0n;
        return [...fn.lines, intern(set)];
      }),
      statements: info.statements.map((s, i) => [...s.lines, s.kind, intern(top[i])]),
    };
  }

  // Strings: exact ones, and the prefixes templates build names from.
  const using = new Map();
  const prefixes = new Map();
  for (const [file, info] of files)
    for (const [text, owners] of info.strings) {
      let set = 0n;
      for (const who of owners) set |= who >= 0 ? functionSets.get(file)[who] : statementSetOf(file, -1 - who);
      const into = text.endsWith("*") ? prefixes : using;
      const key = text.endsWith("*") ? text.slice(0, -1) : text;
      into.set(key, (into.get(key) ?? 0n) | set);
    }
  function statementSetOf(file, index) {
    return BigInt(`0x${sets[out[file].statements[index][3]]}`);
  }
  const lookup = (exact, name) => {
    let set = using.get(exact);
    for (const [prefix, more] of prefixes) if (name.startsWith(prefix)) set = (set ?? 0n) | more;
    return set;
  };
  const { classes, keys } = sharedWords(root);
  const table = (names, exact) =>
    Object.fromEntries(
      [...names].flatMap((name) => {
        const set = lookup(exact(name), name);
        return set === undefined ? [] : [[name, intern(set)]];
      }),
    );
  const readBy = {};
  for (const [spec, paths] of reads)
    for (const path of paths) if (!path.startsWith("tests/e2e/")) (readBy[path] ??= []).push(specs.indexOf(spec));

  return {
    about: "Which browser test files run which code, from a nightly run (scripts/e2e-map).",
    version: 1,
    commit,
    specs,
    incomplete: [...incomplete].sort(),
    sets,
    files: out,
    classes: table(classes, (name) => name),
    messages: table(keys, (name) => `=${name}`),
    reads: readBy,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, target] = process.argv.slice(2);
  const root = process.cwd();
  const { hits, reads, incomplete, finished } = readReports(dir);
  const specs = walk(root, "tests/e2e")
    .filter((f) => /\.spec\.ts$/.test(f))
    .map((f) => f.slice("tests/e2e/".length));
  // A spec nobody ran (a lost shard) would look like a spec that runs nothing, so it counts as incomplete.
  for (const spec of specs) if (!finished.has(spec)) incomplete.add(spec);
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const map = buildMap({ root, commit, specs, hits, reads, incomplete });
  writeFileSync(target, JSON.stringify(map));
  console.log(
    `${specs.length} specs (${incomplete.size} incomplete: ${[...incomplete].slice(0, 20).join(" ")}), ${Object.keys(map.files).length} files, ${map.sets.length} sets`,
  );
}
