// Collecting the browser-test map only (E2E_MAP=1). playwright.config.ts is loaded in every worker process, so this
// attaches to the one Playwright instance there, whichever `test` a spec imports: every context's console messages
// (pages, frames, workers) and every repository file a spec reads count for the spec file that is running.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium, test } from "@playwright/test";
import { MARK } from "./mark.mjs";

const OUT = "tests/.output/e2e-map";
let installed = false;

export function collectE2eMap(root = process.cwd()) {
  // Only worker processes run tests; the runner process loads the config too.
  if (installed || process.env.TEST_WORKER_INDEX === undefined) return;
  installed = true;
  const specs = new Map();
  const current = () => {
    try {
      return relative(join(root, "tests/e2e"), test.info().file).replaceAll("\\", "/");
    } catch {
      return undefined;
    }
  };
  const entry = (spec) => {
    let found = specs.get(spec);
    if (!found) specs.set(spec, (found = { hits: {}, reads: new Set() }));
    return found;
  };
  const listen = (context) => {
    const opened = current();
    context.on("console", (message) => {
      const text = message.text();
      const at = text.indexOf(MARK);
      const spec = current() ?? opened;
      if (at < 0 || !spec) return;
      const { hits } = entry(spec);
      for (const [file, ids] of Object.entries(JSON.parse(text.slice(at + MARK.length)))) {
        const set = (hits[file] ??= new Set());
        for (const id of ids) set.add(id);
      }
    });
    return context;
  };
  const browsers = new WeakSet();
  const watch = (browser) => {
    if (!browser || browsers.has(browser)) return browser;
    browsers.add(browser);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...args) => listen(await newContext(...args));
    return browser;
  };
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (...args) => watch(await launch(...args));
  const persistent = chromium.launchPersistentContext.bind(chromium);
  chromium.launchPersistentContext = async (...args) => listen(await persistent(...args));

  const note = (path) => {
    const spec = current();
    if (!spec || (typeof path !== "string" && !(path instanceof globalThis.URL))) return;
    const file = relative(root, resolve(path instanceof globalThis.URL ? fileURLToPath(path) : path)).replaceAll(
      "\\",
      "/",
    );
    if (!file.startsWith("..") && !/^(?:node_modules|tests\/\.output|\.git)\b/.test(file)) entry(spec).reads.add(file);
  };
  for (const [owner, name] of [
    [fs, "readFileSync"],
    [fs, "readdirSync"],
    [fs, "readFile"],
    [fs, "createReadStream"],
    [fs.promises, "readFile"],
    [fs.promises, "readdir"],
  ]) {
    const original = owner[name];
    owner[name] = function (path, ...rest) {
      note(path);
      return original.call(this, path, ...rest);
    };
  }
  syncBuiltinESMExports();

  process.on("exit", () => {
    const dir = resolve(root, OUT);
    fs.mkdirSync(dir, { recursive: true });
    const data = Object.fromEntries(
      [...specs].map(([spec, { hits, reads }]) => [
        spec,
        { hits: Object.fromEntries(Object.entries(hits).map(([f, ids]) => [f, [...ids]])), reads: [...reads] },
      ]),
    );
    fs.writeFileSync(join(dir, `hits-${process.pid}-${Date.now()}.json`), JSON.stringify(data));
  });
}
