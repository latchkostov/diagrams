import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { catalogs } from "virtual:i18n/catalogs";
import { catalog } from "../stencils/catalog";
import { FALLBACK_STENCIL } from "../stencils/registry";
import en from "./en";
import { msg, t } from "./index";
import { argsOf, parse, textOf } from "./icu";
import { sourceHash, validateLocale, type LocaleGlossary, type LocaleMeta, type TermGlossary } from "./validate";
import {
  catalogLocales,
  compileCatalog,
  i18n,
  LOCALES_DIR,
  numberedKeys,
  readCatalog,
  rewriteCalls,
  stencilText,
} from "../../scripts/i18n-plugin";

// Every committed catalog, as CI sees it (`pnpm i18n check` prints the same report): no errors in any language,
// every launch language present with its glossary, and the build step's rules. Missing and stale messages are
// reported by `pnpm i18n check`, never failed here: English shows until they're translated (docs/I18N.md).

const DIR = path.resolve("src/i18n");
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8")) as T;
const terms = read<TermGlossary>("glossary/terms.json");

/**
 * A language's errors, and its glossary terms without a rendering, from `root` (src/i18n, or a test's copy): what
 * every discovered catalog is held to, launch language or not.
 */
function check(code: string, root = DIR) {
  const json = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(root, file), "utf8")) as T;
  const glossary = json<LocaleGlossary>(`glossary/${code}.json`);
  const report = validateLocale({
    locale: code,
    english: en,
    messages: json<Record<string, string>>(`locales/${code}.json`),
    glossary: terms,
    localeGlossary: glossary,
    meta: json<LocaleMeta>(`locales/${code}.meta.json`),
  });
  return { errors: report.errors, undecided: Object.keys(terms.terms).filter((id) => !glossary.terms[id]?.use) };
}

/** Tier 1 (docs/research/i18n.md): the Windows base languages, plus Indonesian, Vietnamese and Hindi. */
const LAUNCH = [
  "ar",
  "bg",
  "cs",
  "da",
  "de",
  "el",
  "es",
  "et",
  "fi",
  "fr",
  "he",
  "hi",
  "hr",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "lt",
  "lv",
  "nb",
  "nl",
  "pl",
  "pt-BR",
  "pt-PT",
  "ro",
  "ru",
  "sk",
  "sl",
  "sr-Latn",
  "sv",
  "th",
  "tr",
  "uk",
  "vi",
  "zh-CN",
  "zh-TW",
];

describe("the English source", () => {
  it("parses, every message", () => {
    for (const [key, message] of Object.entries(en)) expect(() => parse(message), key).not.toThrow();
  });

  it("keys are area.name, lower camel case", () => {
    for (const key of Object.keys(en)) expect(key).toMatch(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/);
  });
});

describe("the catalogs", () => {
  const codes = catalogLocales();

  it.each(codes)("%s translates and source-stamps every dedicated rail label", (code) => {
    const messages = read<Record<string, string>>(`locales/${code}.json`);
    const meta = read<LocaleMeta>(`locales/${code}.meta.json`);
    for (const key of Object.keys(en).filter((key) => key.startsWith("rail."))) {
      expect(messages[key], key).toBeTruthy();
      expect(meta.sources?.[key], key).toBe(sourceHash(en[key as keyof typeof en]));
    }
  });

  it("every launch language has a catalog, a meta file and a glossary", () => {
    expect(codes).toEqual(expect.arrayContaining(LAUNCH));
    for (const code of codes) {
      expect(fs.existsSync(path.join(DIR, "locales", `${code}.meta.json`)), code).toBe(true);
      expect(fs.existsSync(path.join(DIR, "glossary", `${code}.json`)), code).toBe(true);
    }
  });

  // Every catalog the build would offer, not only the launch languages: a language added later is checked the same way.
  it.each(codes)("%s source-stamps every retained tutorial translation, including quarantined lessons", (code) => {
    const messages = read<Record<string, string>>(`locales/${code}.json`);
    const meta = read<LocaleMeta>(`locales/${code}.meta.json`);
    for (const [key, source] of Object.entries(en).filter(([key]) => key.startsWith("tutorials."))) {
      // Missing translations deliberately use English when translated instructions misname sandbox contents.
      // The localized tutorial sweep checks the displayed names through the compiled fallback catalog.
      if (messages[key] === undefined) continue;
      expect(messages[key], `${code}: ${key}`).toBeTruthy();
      expect(meta.sources?.[key], `${code}: ${key}`).toBe(sourceHash(source));
    }
  });

  it.each(codes)("%s preserves English technical tokens in every translated message", (code) => {
    const messages = read<Record<string, string>>(`locales/${code}.json`);
    for (const [key, source] of Object.entries(en)) {
      if (!messages[key]) continue;
      for (const token of terms.technicalTokens!) {
        // A token may touch a number or CJK text, but cannot be part of another Latin word.
        const pattern = new RegExp(`(?<![A-Za-z])${token}(?![A-Za-z])`);
        if (pattern.test(textOf(parse(source), "all")))
          expect.soft(textOf(parse(messages[key]), "all"), `${code}/${key}: ${token}`).toMatch(pattern);
      }
    }
  });

  it.each(codes)("%s: no errors, and its glossary decides every term", (code) => {
    const { errors, undecided } = check(code);
    expect(errors).toEqual([]);
    expect(undecided, `${code}: glossary terms without a rendering`).toEqual([]);
  });

  it.each(codes)("%s translates the custom colour controls without an English fallback", (code) => {
    const messages = read<Record<string, string>>(`locales/${code}.json`);
    const meta = read<LocaleMeta>(`locales/${code}.meta.json`);
    const keys = [
      "chrome.white",
      "chrome.customColour",
      "chrome.hexColour",
      "chrome.resetColour",
      "chrome.canvasBackgroundTint",
    ] as const;
    for (const key of keys) {
      expect(messages[key], `${code}: ${key}`).toBeTruthy();
      expect(meta.sources?.[key], `${code}: ${key} matches the current English`).toBe(sourceHash(en[key]));
    }
  });

  it("a newly discovered language is validated in full: a renamed plural argument fails", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-catalogs-"));
    try {
      fs.mkdirSync(path.join(root, "locales"));
      fs.mkdirSync(path.join(root, "glossary"));
      const glossary = {
        language: "ca",
        terms: Object.fromEntries(Object.keys(terms.terms).map((id) => [id, { use: "x" }])),
      };
      fs.writeFileSync(path.join(root, "glossary", "ca.json"), JSON.stringify(glossary));
      fs.writeFileSync(path.join(root, "locales", "ca.meta.json"), JSON.stringify({ reviewed: false, sources: {} }));
      fs.writeFileSync(
        path.join(root, "locales", "ca.json"),
        JSON.stringify({ "file.libraryCount": "{n, plural, one {# desat} other {# desats}}" }),
      );
      expect(catalogLocales(path.join(root, "locales"))).toEqual(["ca"]);
      expect(check("ca", root).errors.map((e) => e.kind)).toEqual(["placeholders"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it.each(codes)("%s compiles: every message, by English text or number", (code) => {
    const source = compileCatalog(code, numberedKeys(codes.map((c) => readCatalog(c))));
    expect(source).toMatch(/^import \{ helpersFor \} from /);
    expect(source.split("\n").at(-1)).toMatch(/^export default \{.*\};$/);
  });
});

describe("the build step (scripts/i18n-plugin.ts)", () => {
  const none = new Set<never>();
  const fail = (key: string) => {
    throw new Error(key);
  };
  const ids = Object.keys(en).sort();
  // Module code to rewrite, spelled so this file's own transform (the same plugin) doesn't rewrite it first.
  const uses = `import { t } from "../i18n";${"\n"}`;
  const NL = String.fromCharCode(10);
  const call = (fn: string, key: string, rest = "") => `${fn}(${JSON.stringify(key)}${rest})`;

  it("a plain message becomes t`English`; one with arguments t(number, English, values)", () => {
    const code = `${uses}const a = ${call("t", "file.new")};${"\n"}const b = ${call("t", "file.libraryCount", ", { count }")};`;
    const out = rewriteCalls(code, none, fail)!;
    expect(out).toContain("const a = t`New diagram`;");
    expect(out).toContain(`const b = t(${ids.indexOf("file.libraryCount")},v=>`);
    expect(out).toContain(", { count });");
  });

  it("leaves modules that don't use the i18n API alone, and their own t() calls", () => {
    expect(rewriteCalls(`const t = (x) => x;${"\n"}${call("t", "file.new")};`, none, fail)).toBeUndefined();
    expect(rewriteCalls(`${uses}${call("msg", "db", ', "billing"')};`, none, fail)).toBeUndefined();
  });

  it("recognizes the rich-text wrapper when coverage appends a module query", () => {
    const code = `import { t } from "./index";${NL}const raw = t;`;
    const id = "/repo/src/i18n/rich.ts?cache=1&vitest-uncovered-coverage=true";
    expect(rewriteCalls(code, none, fail, id)).toBeUndefined();
    expect(() => rewriteCalls(code, none, fail, id.replace("rich.ts", "other.ts"))).toThrow("only ever called");
  });

  it("follows the imported binding: an alias is rewritten; a method, a string or a comment never is", () => {
    const alias = `import { t as tr, msg as m } from "../../i18n";${NL}// é… ${call("t", "file.new")}${NL}const a = ${call("tr", "file.new")}, b = ${call("m", "shortcuts.undo")};`;
    const out = rewriteCalls(alias, none, fail)!;
    expect(out).toContain("const a = tr`New diagram`, b = m`Undo`;");
    expect(out).toContain(`// é… ${call("t", "file.new")}`);
    const lookalikes = `${uses}const s = '${call("t", "file.new")}';${NL}other.${call("t", "file.new")};`;
    expect(rewriteCalls(lookalikes, none, fail)).toBeUndefined();
  });

  it("rejects what it can't rewrite: a computed key, t passed around, a message with tags through t", () => {
    const errors: string[] = [];
    const collect = (m: string) => void errors.push(m);
    rewriteCalls(`${uses}const k = "file.new";${NL}t(k);`, none, collect);
    rewriteCalls(`${uses}const rows = ["a"].map(t);`, none, collect);
    rewriteCalls(`${uses}${call("t", "share.linkDesc")};`, none, collect);
    rewriteCalls(`import * as i18n from "../i18n";${NL}i18n.${call("t", "file.new")};`, none, collect);
    expect(errors).toEqual([
      expect.stringMatching(/needs a message key as a string literal/),
      expect.stringMatching(/only ever called/),
      expect.stringMatching(/has tags: render it with tRich/),
      expect.stringMatching(/Import t, msg and tRich by name/),
    ]);
    // A local t (a timer id, a parameter) is not the imported one: left alone, no error.
    const local = `${uses}function f(t) { return t(${JSON.stringify("x")}); }${NL}function g() { const t = 1; clearTimeout(t); }`;
    expect(rewriteCalls(local, none, fail)).toBeUndefined();
    const rich = `import { tRich } from "../i18n/rich";${NL}${call("tRich", "share.linkDesc", ", { b }")};`;
    expect(rewriteCalls(rich, none, fail)).toContain(`tRich(${ids.indexOf("share.linkDesc")},v=>`);
  });

  it("leaves plain English where t() was in a bundle without catalogs", () => {
    const code = `import { getLocale, t } from "../i18n/core";${NL}const a = ${call("t", "file.new")};${NL}const b = ${call("t", "file.libraryCount", ", { count }")};${NL}const c = getLocale() === "en";`;
    const out = rewriteCalls(code, none, fail, "", true)!;
    expect(out).toContain('const a = "New diagram";');
    expect(out).toMatch(/const b = \(v=>.*\)\(\{ count \}\);/);
    expect(out).toContain('const c = "en" === "en";');
  });

  it("fails on a dotted key English hasn't", () => {
    expect(() => rewriteCalls(`${uses}${call("t", "file.nope")};`, none, fail)).toThrow("file.nope");
  });

  it("a plain message's English is the template's text", () => {
    expect(rewriteCalls(`${uses}${call("t", "start.privacy")};`, none, fail)).toContain("t`Privacy`");
  });

  it("numbers plain messages whose shared English some language translates differently", () => {
    // "Privacy" is start.privacy, shortcuts.privacy and file.privacy: one language translating them differently
    // gives each its own number, so each keeps its translation.
    const same = numberedKeys([{ "start.privacy": "Datenschutz", "shortcuts.privacy": "Datenschutz" }]);
    expect(same.has("start.privacy")).toBe(false);
    expect(rewriteCalls(`${uses}${call("t", "file.privacy")};`, same, fail)).toContain("t`Privacy`");
    // One not translated yet reads its sibling's translation.
    const optional = numberedKeys([]);
    expect(numberedKeys([{ "start.privacy": "Datenschutz" }])).toEqual(optional);
    const differ = numberedKeys([{ "start.privacy": "Datenschutz", "file.privacy": "Privatsphäre" }]);
    expect([...differ].sort()).toEqual([...optional, "file.privacy", "shortcuts.privacy", "start.privacy"].sort());
    const out = rewriteCalls(`${uses}${call("t", "file.privacy")};`, differ, fail)!;
    expect(out).toContain(`t(${ids.indexOf("file.privacy")},"Privacy")`);
  });

  it("files stencil names and subtitles apart from other messages with the same English", async () => {
    const named = (Object.keys(en) as (keyof typeof en)[]).filter(stencilText);
    const texts = named.map((key) => en[key] as string);
    expect(new Set(texts).size, "two of them with one English would share one translation").toBe(texts.length);
    expect(rewriteCalls(`${uses}${call("t", "stencil.subtitleQueue")};`, none, fail)).toContain('t("@queue","queue")');
    // Another message's own translation of that English neither numbers them nor reaches them.
    const shared = (Object.keys(en) as (keyof typeof en)[]).find((k) => !stencilText(k) && texts.includes(en[k]))!;
    const name = named.find((key) => en[key] === en[shared])!;
    expect(numberedKeys([{ [name]: "eins", [shared]: "zwei" }])).toEqual(numberedKeys([]));
    const compiled = (await catalogs.de()).default as Record<string, unknown>;
    for (const key of named) expect(compiled[`@${en[key]}`], key).toBe(readCatalog("de")[key]);
  });

  it("includes long optional plain messages in the numbered lookup keys", () => {
    const numbered = numberedKeys([]);
    for (const key of ["tutorials.apiGateway.addHint", "ai.agentRequestHint", "share.embedDesc"] as const) {
      expect(numbered.has(key), key).toBe(true);
      expect(rewriteCalls(`${uses}${call("t", key)};`, numbered, fail)).toContain(
        `t(${ids.indexOf(key)},${JSON.stringify(en[key])})`,
      );
    }
    expect(numbered.has("ai.aI")).toBe(false);
    expect(numbered.has("tutorials.loading")).toBe(false);
    expect(numbered.has("stencil.genericDatabaseName")).toBe(false);
  });

  const longMessages = [
    "fileDialog.loadFailed",
    "stencil.adyenDescription",
    "autoscaling.baselineRisk",
    "selection.fallback",
    "stencil.auth0Description", // Exactly 64 characters.
  ] as const;

  it("numbers long plain app messages when at least one catalog translates them", () => {
    const translations = Object.fromEntries(longMessages.map((key) => [key, "Übersetzung"]));
    const numbered = numberedKeys([{}, translations]);
    const englishOnly = numberedKeys([]);
    for (const key of longMessages) {
      expect(englishOnly.has(key), key).toBe(false);
      expect(numbered.has(key), key).toBe(true);
      expect(rewriteCalls(`${uses}${call("t", key)};`, numbered, fail)).toContain(
        `t(${ids.indexOf(key)},${JSON.stringify(en[key])})`,
      );
    }
  });

  it("keeps short, standalone and untranslated text lookups and leaves ICU arguments to the compiler", () => {
    const numbered = numberedKeys([
      {
        "stencil.camundaDescription": "BPMN-Prozesssteuerung", // 63 characters in English.
        "staticSkill.description": "Den Skill installieren",
        "fileDialog.pagesSubtitle": "„{name}“ hat {count} Seiten.",
      },
    ]);
    // Deliberately omit collab.cantFollow from this catalog to exercise the untranslated case.
    for (const key of ["stencil.camundaDescription", "staticSkill.description", "collab.cantFollow"] as const) {
      expect(numbered.has(key), key).toBe(false);
      expect(rewriteCalls(`${uses}${call("t", key)};`, numbered, fail)).toContain(`t\`${en[key]}\``);
    }
    expect(numbered.has("fileDialog.pagesSubtitle")).toBe(false);
  });

  it("keeps the compiled translations under the same numbers as the rewritten calls", async () => {
    const compiled = (await catalogs.de()).default;
    const translations = readCatalog("de");
    for (const key of longMessages) {
      expect(compiled[ids.indexOf(key)], key).toBe(translations[key]);
      expect(Object.hasOwn(compiled, en[key]), key).toBe(false);
    }
  });

  it("falls back to the inline English for direct and deferred calls without a loaded catalog", () => {
    expect(t("fileDialog.loadFailed")).toBe(en["fileDialog.loadFailed"]);
    expect(msg("stencil.adyenDescription")()).toBe(en["stencil.adyenDescription"]);
  });

  it("restarts only when an offered translation changes the lookup form", () => {
    const key = "fileDialog.loadFailed";
    const source = `${uses}${call("t", key)};`;
    const inline = `t\`${en[key]}\``;
    const numbered = `t(${ids.indexOf(key)},${JSON.stringify(en[key])})`;
    const restart = vi.fn();
    function setup(locales: string) {
      vi.stubEnv("VITE_LOCALES", locales);
      // Only the hook arguments used by this plugin are needed without a running Vite server.
      const plugin = i18n() as unknown as {
        config(options: object, env: { command: string; mode: string }): void;
        configureServer(server: { restart: () => void }): void;
        buildStart(): void;
        transform(code: string, file: string): { code: string };
        handleHotUpdate(context: { file: string }): void;
      };
      plugin.config({}, { command: "serve", mode: "test" });
      plugin.configureServer({ restart });
      plugin.buildStart();
      return plugin;
    }
    try {
      expect(setup("en").transform(source, "test.ts").code).toContain(inline);
      const plugin = setup("en,de");
      const render = () => plugin.transform(source, "test.ts").code;
      expect(render()).toContain(numbered);
      const german = readCatalog("de");
      const file = path.join(LOCALES_DIR, "de.json");
      // Serve edited German text to the real update hook without writing to the checkout.
      const read = vi.spyOn(fs, "readFileSync");
      try {
        read.mockReturnValueOnce(JSON.stringify({ ...german, [key]: "Geändert" }));
        plugin.handleHotUpdate({ file });
        expect(restart).not.toHaveBeenCalled();
        read.mockReturnValueOnce(JSON.stringify({ ...german, [key]: undefined }));
        plugin.handleHotUpdate({ file });
        expect(restart).toHaveBeenCalledTimes(1);
        expect(render()).toContain(inline);
        plugin.handleHotUpdate({ file });
        expect(restart).toHaveBeenCalledTimes(2);
        expect(render()).toContain(numbered);
      } finally {
        read.mockRestore();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("includes the offered catalogs' numbered keys in Vitest's module cache key", () => {
    const key = "fileDialog.loadFailed";
    const source = `${uses}${call("t", key)};`;
    const cacheKeyFor = (locales: string, mutate?: (german: Record<string, string>) => Record<string, unknown>) => {
      vi.stubEnv("VITE_LOCALES", locales);
      const read = mutate ? vi.spyOn(fs, "readFileSync") : undefined;
      try {
        if (read && mutate) {
          const german = readCatalog("de") as Record<string, string>;
          read.mockReturnValueOnce(JSON.stringify(mutate(german)));
        }
        const plugin = i18n() as unknown as {
          config(options: object, env: { command: string; mode: string }): void;
          configureVitest(ctx: {
            defineCacheKeyGenerator(
              fn: (ctx: { id: string; sourceCode: string }) => string | undefined | null | false,
            ): void;
          }): void;
        };
        plugin.config({}, { command: "serve", mode: "test" });
        let generator!: (ctx: { id: string; sourceCode: string }) => string | undefined | null | false;
        plugin.configureVitest({ defineCacheKeyGenerator: (fn) => (generator = fn) });
        return {
          i18nModule: generator({ id: "/repo/src/i18n/index.test.ts", sourceCode: source }),
          unrelated: generator({ id: "/repo/src/model/ids.ts", sourceCode: "export const id = 1;" }),
        };
      } finally {
        read?.mockRestore();
        vi.unstubAllEnvs();
      }
    };
    const withGerman = cacheKeyFor("en,de");
    const editedSameForm = cacheKeyFor("en,de", (german) => ({ ...german, [key]: "Geändert" }));
    const withoutKey = cacheKeyFor("en,de", (german) => ({ ...german, [key]: undefined }));
    expect(withGerman.unrelated).toBeUndefined();
    expect(withGerman.i18nModule).toBeTruthy();
    expect(editedSameForm.i18nModule).toBe(withGerman.i18nModule);
    expect(withoutKey.i18nModule).not.toBe(withGerman.i18nModule);
  });

  it("keeps cache and Checks words compact without changing their translations", () => {
    const numbered = numberedKeys([]);
    const keys = [
      "cache.rulesHint",
      "cache.dormant",
      "cache.noOrigin",
      "cache.coalesceHint",
      "cacheChecks.stampedeName",
      "resilienceChecks.backoffName",
      "workspaceChecks.incompleteTitle",
      "workspaceChecks.targetIncomplete",
    ] as const;
    for (const key of keys) {
      const id = ids.indexOf(key);
      expect(rewriteCalls(`${uses}${call("t", key)};`, numbered, fail)).toContain(
        `t(${id},${JSON.stringify(en[key])})`,
      );
    }
    for (const code of catalogLocales()) {
      const source = compileCatalog(code, numbered);
      const translations = readCatalog(code);
      for (const key of keys) {
        const translated = translations[key];
        if (translated !== undefined)
          expect(source, `${code} ${key}`).toContain(`${ids.indexOf(key)}:${JSON.stringify(translated)}`);
        expect(source, `${code} ${key}`).not.toContain(`${JSON.stringify(en[key])}:`);
      }
    }
  });

  it("keeps the shared cache-authoring action compact in every core catalog", () => {
    const numbered = numberedKeys([]);
    const id = ids.indexOf("cache.addRules");
    expect(rewriteCalls(`${uses}${call("t", "cache.addRules")};`, numbered, fail)).toContain(
      `t(${id},${JSON.stringify(en["cache.addRules"])})`,
    );
    for (const code of catalogLocales()) {
      const source = compileCatalog(code, numbered, undefined, "", false, "core");
      expect(source).toContain(`${id}:${JSON.stringify(readCatalog(code)["cache.addRules"])}`);
      expect(source).not.toContain(`${JSON.stringify(en["cache.addRules"])}:`);
    }
  });

  it("English and every catalog agree on each message's placeholders", () => {
    // What the runtime relies on: a plain English message is plain in every language (by text), one with arguments
    // is a function in every language (by number).
    for (const code of catalogLocales()) {
      const messages = readCatalog(code);
      for (const [key, message] of Object.entries(messages)) {
        const plainEnglish = argsOf(parse(en[key as keyof typeof en])).size === 0;
        const plainHere = argsOf(parse(message!)).size === 0;
        if (plainEnglish) expect(plainHere, `${code} ${key}`).toBe(true);
      }
    }
  });

  it("stubs ./load for both start.ts and surfaces.ts only when catalogs are disabled", () => {
    const hooks = (options?: Parameters<typeof i18n>[0]) =>
      i18n(options) as unknown as {
        resolveId: { order: "pre" | null; handler(id: string, importer?: string): string | undefined };
        load(id: string): string | undefined;
      };
    const disabled = hooks({ catalogs: false });
    const enabled = hooks();
    expect(disabled.resolveId.order).toBe("pre");
    expect(enabled.resolveId.order).toBeNull();
    const startStub = disabled.resolveId.handler("./load", "/repo/src/i18n/start.ts");
    const surfacesStub = disabled.resolveId.handler("./load", "C:\\repo\\src\\i18n\\surfaces.ts?v=1");
    expect(startStub).toBeTruthy();
    expect(surfacesStub).toBe(startStub);
    expect(disabled.resolveId.handler("./load", "/repo/src/i18n/other.ts")).toBeUndefined();
    expect(enabled.resolveId.handler("./load", "/repo/src/i18n/start.ts")).toBeUndefined();
    expect(enabled.resolveId.handler("./load", "/repo/src/i18n/surfaces.ts")).toBeUndefined();
    expect(disabled.load(startStub!)).toContain("loadSurfaceCatalogs");
  });
});

it("has no message that nothing shows", () => {
  // Every language translates, checks and downloads each message, so one left behind by a rewrite costs 38 times.
  const named = new Set<string>();
  for (const file of fs.globSync("{src,integrations,scripts,services}/**/*.{ts,tsx,mjs}", {
    exclude: ["**/node_modules/**", "**/dist*/**", "**/private/**", "**/*.{test,spec}.*", "src/i18n/en.ts"],
  }))
    for (const [, key] of fs.readFileSync(file, "utf8").matchAll(/["'`]([\w.]+)["'`]/g)) named.add(key);
  // Stencils show theirs by the English of the stencil itself (stencils.ts).
  const stencils = new Set([...catalog, FALLBACK_STENCIL].flatMap((s) => [s.label, s.defaultSublabel]));
  const shown = (key: string) => named.has(key) || (stencilText(key) && stencils.has(en[key as keyof typeof en]));
  expect(Object.keys(en).filter((key) => !shown(key))).toEqual([]);
});
