// What people read, in every language (docs/I18N.md): a fixed set of messages through the real runtime (the build's
// compiled English at each call site, each language's compiled catalog) covering plain text, plurals, selects,
// numbers and tags, and the Intl formatters, with fixed values. Dates are formatted in UTC: the machine's time
// zone isn't part of the output.
import { it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { catalogs } from "virtual:i18n/catalogs";
import { state, t, type Catalog } from "../../../src/i18n";
import { tRich } from "../../../src/i18n/rich";
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatImportList,
  formatList,
  formatNumber,
  formatPercent,
  formatRate,
} from "../../../src/i18n/format";
import en from "../../../src/i18n/en";
import { parse, type Part } from "../../../src/i18n/icu";
import { expectGolden } from "../lib/golden";
import { sha256 } from "../lib/hash";
import { stencilText } from "../../../scripts/i18n-plugin";

function render(): Record<string, unknown> {
  const counts = (fn: (n: number) => string) => Object.fromEntries([0, 1, 2, 5, 21, 1000].map((n) => [n, fn(n)]));
  return {
    "file.new": t("file.new"),
    "file.saveAs": t("file.saveAs"),
    "broker.noReader": t("broker.noReader"),
    "live.sourceRateLimit": t("live.sourceRateLimit"),
    "fileToast.files": counts((count) => t("fileToast.files", { count })),
    "password.useAtLeastCountPluralOneCharacter": counts((count) =>
      t("password.useAtLeastCountPluralOneCharacter", { count }),
    ),
    "library.firstlastOfCountPluralOneDiagramOther": t("library.firstlastOfCountPluralOneDiagramOther", {
      first: 21,
      last: 40,
      count: 1234,
    }),
    "broker.assigned": t("broker.assigned", { active: 3, configured: 12 }),
    "broker.fix": t("broker.fix", { name: "orders", kind: "Partitions", count: 24 }),
    "importReport.namedCount": t("importReport.namedCount", { name: "orders-api", count: 12500 }),
    "exportToast.drawio": {
      yes: t("exportToast.drawio", { private: "yes" }),
      no: t("exportToast.drawio", { private: "no" }),
    },
    "fileToast.exportedNodesPluralOneNodeOtherNodes": t("fileToast.exportedNodesPluralOneNodeOtherNodes", {
      nodes: 1,
      edges: 17,
    }),
    "fileDialog.longLink (rich)": renderToStaticMarkup(
      createElement(
        "p",
        null,
        tRich("fileDialog.longLink", { length: "12 kB", b: (c) => createElement("b", null, c) }),
      ),
    ),
    format: {
      number: formatNumber(1234567.891),
      percent: formatPercent(0.4237, 1),
      rate: [formatRate(1234.5), formatRate(2.25)],
      duration: [formatDuration(850), formatDuration(1250), formatDuration(180_000)],
      list: [formatList(["Kafka", "Postgres", "Redis"]), formatList(["Kafka", "Postgres"], "or")],
      importList: formatImportList(["a", "b", "c"]),
      bytes: formatBytes(1_536_000),
      date: formatDate(Date.UTC(2026, 9, 14, 12), { day: "numeric", month: "short", timeZone: "UTC" }),
    },
  };
}

it("messages in every language", async () => {
  const out: Record<string, unknown> = { en: render() };
  for (const code of Object.keys(catalogs).sort()) {
    if (code === "en") continue;
    state.l = code;
    state.c = (await catalogs[code]()).default as Catalog;
    out[code] = render();
  }
  expectGolden("i18n/messages.json", out);
});

/** Sample values for a message's arguments, from its English: numbers for counts, a select's first option. */
function samples(parts: Part[], out: Record<string, unknown> = {}): Record<string, unknown> {
  for (const p of parts) {
    if (p.type === "arg") out[p.name] ??= `‹${p.name}›`;
    else if (p.type === "number") out[p.name] = p.style === "percent" ? 0.25 : 1234;
    else if (p.type === "plural") {
      out[p.name] = 3;
      for (const branch of Object.values(p.options)) samples(branch, out);
    } else if (p.type === "select") {
      out[p.name] = Object.keys(p.options).find((k) => k !== "other") ?? "other";
      for (const branch of Object.values(p.options)) samples(branch, out);
    } else if (p.type === "tag") {
      out[p.name] = (chunks: unknown) => [`<${p.name}>`, chunks, `</${p.name}>`];
      samples(p.children, out);
    }
  }
  return out;
}

const flat = (value: unknown): string => (Array.isArray(value) ? value.map(flat).join("") : String(value));

/** Plural values that reach every category some language uses (zero, one, two, few, many, other) and the = forms. */
const COUNTS = [0, 1, 2, 3, 5, 11, 21, 22, 101, 1000, 1.5];

/**
 * Value sets that reach every branch: the sample values, then each select option and each count in turn for one
 * argument at a time (nested branches included, since every argument is found wherever it is).
 */
function variants(parts: Part[]): Record<string, unknown>[] {
  const base = samples(parts);
  const out = [base];
  const visit = (list: Part[]) => {
    for (const p of list) {
      if (p.type === "select") for (const option of Object.keys(p.options)) out.push({ ...base, [p.name]: option });
      if (p.type === "plural") for (const n of COUNTS) out.push({ ...base, [p.name]: n });
      if (p.type === "plural" || p.type === "select") for (const branch of Object.values(p.options)) visit(branch);
      if (p.type === "tag") visit(p.children);
    }
  };
  visit(parts);
  return out;
}

/** One character of a hash: enough to point at a language, not to prove anything (the line's full hash does). */
const mark = (text: string) => sha256(text).slice(0, 1);

/**
 * Every message of every language, as the runtime looks it up (by English text for plain messages, by position in
 * the sorted English keys otherwise: scripts/i18n-plugin.ts), with every branch of it rendered with sample values.
 *
 * One line per message, in key order, so branches that add different messages merge without a conflict: no totals and
 * no hash over several messages. A line is a hash of the message in every language, then a character per language in
 * the order of the first line: "-" where it falls back to English, else a mark that changes (15 times in 16) with that
 * language's text. So a changed line names its message, and nearly always its languages.
 */
it("every message in every language", async () => {
  const keys = Object.keys(en).sort() as (keyof typeof en)[];
  const codes = Object.keys(catalogs)
    .filter((code) => code !== "en")
    .sort();
  const loaded = await Promise.all(codes.map(async (code) => (await catalogs[code]()).default as Catalog));
  const lines: Record<string, string> = { "(languages)": codes.join(" ") };
  const shaped: Record<string, { messages: number; fallback: number; lines: string[] }> = Object.fromEntries(
    codes.map((code) => [code, { messages: 0, fallback: 0, lines: [] }]),
  );
  for (const [i, key] of keys.entries()) {
    const parts = parse(en[key]);
    const english = parts.every((p) => p.type === "text")
      ? parts.map((p) => (p.type === "text" ? p.value : "")).join("")
      : undefined;
    const lookup = english !== undefined && stencilText(key) ? `@${english}` : english;
    const values = variants(parts);
    const texts = loaded.map((catalog) => {
      const entry = catalog[i] ?? (lookup !== undefined ? catalog[lookup] : undefined);
      if (entry === undefined) return undefined;
      return typeof entry === "string" ? entry : values.map((v) => flat(entry(v))).join("\u0001");
    });
    if (key.startsWith("route."))
      for (const [n, text] of texts.entries()) {
        const language = shaped[codes[n]];
        language.messages++;
        if (text === undefined) language.fallback++;
        language.lines.push(`${key}\u0000${text ?? "(English)"}`);
      }
    else
      lines[key] =
        `${sha256(texts.map((text) => text ?? "\u0002").join("\u0000")).slice(0, 12)} ` +
        texts.map((text) => (text === undefined ? "-" : mark(text))).join("");
  }
  expectGolden("i18n/catalogs.json", lines);
  // The route area keeps the golden it was added with.
  expectGolden(
    "i18n/corpus-hand-shaped-lines.json",
    Object.fromEntries(
      Object.entries(shaped).map(([code, { messages, fallback, lines: area }]) => [
        code,
        { messages, fallback, areas: { route: sha256(area.join("\n")).slice(0, 12) } },
      ]),
    ),
  );
});
