import { describe, expect, it } from "vitest";
import {
  oneIsOne,
  pluralForms,
  sourceHash,
  termsIn,
  validateLocale,
  type LocaleGlossary,
  type TermGlossary,
} from "./validate";

// The catalog validator (./validate.ts): what `pnpm i18n check` and catalogs.test.ts hold every language to.

const GLOSSARY: TermGlossary = {
  doNotTranslate: ["Live Diagrams", "Kafka", "Google Drive"],
  terms: {
    topic: { en: ["topics?"] },
    diagram: { en: ["diagrams?"] },
    live: { en: ["live view", "go live"] },
  },
};
const BG: LocaleGlossary = {
  language: "bg",
  terms: {
    topic: { use: "topic", keepEnglish: true, avoid: ["тема"] },
    diagram: { use: "диаграма", match: ["диаграм"] },
  },
};

const check = (english: Record<string, string>, messages: Record<string, string>, locale = "bg") =>
  validateLocale({ locale, english, messages, glossary: GLOSSARY, localeGlossary: BG });
const kinds = (r: ReturnType<typeof check>) => r.errors.map((e) => `${e.kind} ${e.key}`);

describe("errors", () => {
  it("broken ICU", () => {
    expect(kinds(check({ a: "{n, plural, other {#}}" }, { a: "{n, plural, other {#}" }))).toEqual(["syntax a"]);
  });

  it("placeholders and tags must match English's", () => {
    const en = { a: "To {name}", b: "<b>Public:</b> anyone", c: "{n, plural, other {# x}}" };
    const r = check(en, { a: "Към {nmae}", b: "Публична: всеки", c: "{n} x" });
    expect(kinds(r)).toEqual(["placeholders a", "tags b", "placeholders c"]);
  });

  it("a number English writes plainly can choose a plural", () => {
    for (const a of ["Up to {n, number} selected", "Up to {n} selected"]) {
      const pl = (m: string) =>
        validateLocale({ locale: "pl", english: { a }, messages: { a: m }, glossary: GLOSSARY });
      expect(pl("{n, plural, one {#} few {#} many {#} other {#}}").errors).toEqual([]);
      const number = "{n, number}";
      expect(pl(`{n, plural, one {${number}} few {${number}} many {${number}} other {${number}}}`).errors).toEqual([]);
      expect(pl("{n, plural, one {#} other {#}}").errors[0].message).toMatch(/needs few, many in pl/);
    }
    // And the other way round: a plural that writes its number out is still a plural.
    const en = { a: "{n, plural, one {# diagram} other {# diagrams}}" };
    expect(kinds(check(en, { a: "{n, plural, one {{n, number} диаграма} other {{n, number} диаграми}}" }))).toEqual([]);
  });

  it("plurals need every form the language uses, and none it doesn't", () => {
    const en = { a: "{n, plural, one {# diagram} other {# diagrams}}" };
    const pl = (m: string) => validateLocale({ locale: "pl", english: en, messages: { a: m }, glossary: GLOSSARY });
    expect(pl("{n, plural, one {# diagram} other {# diagramy}}").errors[0].message).toMatch(/needs few, many in pl/);
    expect(pl("{n, plural, one {#} few {#} many {#} other {#}}").errors).toEqual([]);
    const ja = validateLocale({
      locale: "ja",
      english: en,
      messages: { a: "{n, plural, one {#} other {#}}" },
      glossary: GLOSSARY,
    });
    expect(ja.errors[0].message).toMatch(/has one, which ja doesn't use/);
    const bg = check(en, { a: "{n, plural, one {# диаграма} other {# диаграми} wat {#}}" });
    expect(bg.errors[0].message).toMatch(/unknown forms wat/);
  });

  /** One message in one language: what's wrong with it. */
  const wrong = (locale: string, english: string, message: string, stale = false) =>
    validateLocale({
      locale,
      english: { a: english },
      messages: { a: message },
      glossary: GLOSSARY,
      ...(stale ? { meta: { sources: { a: sourceHash("Before") } } } : {}),
    }).errors.map((e) => e.message);

  it("a language with one plural form writes a plural's number any way it likes", () => {
    const en = "{count, plural, one {Waits with # other} other {Waits with # others}}";
    for (const locale of ["ja", "zh-CN", "ko"])
      for (const m of ["{count}件", "{count, number}件", "{count, plural, other {#件}}"])
        expect(wrong(locale, en, m)).toEqual([]);
    expect(wrong("de", en, "{count, number} warten")[0]).toMatch(/is number here, plural in English/);
  });

  it("a percentage stays a percentage: as a number, or choosing a plural, 25% would read 0.25", () => {
    const en = "{share, number, percent} busy";
    expect(wrong("de", en, "zu {share, number, percent} ausgelastet")).toEqual([]);
    for (const m of ["{share}", "{share, number}", "{share, plural, one {#} other {#}}"])
      expect(wrong("de", en, m)[0]).toMatch(/percent in English/);
    expect(wrong("de", en, "{share, plural, one {{share, number, percent}} other {{share, number, percent}}}")).toEqual(
      [],
    );
    expect(wrong("de", "{share} busy", "{share, number, percent}")[0]).toMatch(/is percent here, arg in English/);
    expect(wrong("de", "{n, plural, one {#} other {#}}", "{n, plural, one {#} other {{n, number, percent}}}")).toEqual([
      "{n} is percent here, plural in English",
    ]);
  });

  it("English's text for exactly one is required where `one` is 21 too", () => {
    const en = "{count, plural, =1 {Your edits to {title}} other {Your edits to {count} examples}}";
    const rest = "few {{count} {title}} many {{count}} other {{count}}";
    expect(wrong("ru", en, `{count, plural, one {{title}} ${rest}}`)).toEqual([
      "{count} needs =1, the text for exactly one, as in English",
    ]);
    expect(wrong("ru", en, `{count, plural, =1 {{title}} one {{count}} ${rest}}`)).toEqual([]);
    // The number is read, so every form is needed as well.
    expect(wrong("ru", en, "{count, plural, =1 {{title}} other {{count}}}")[0]).toMatch(/needs few, many, one in ru/);
    // Where `one` is only 1, either says the same; Japanese has no `one`.
    expect(wrong("de", en, "{count, plural, one {{title}} other {{count}}}")).toEqual([]);
    expect(wrong("de", en, "{count, plural, =1 {{title}} other {{count}}}")).toEqual([]);
    expect(wrong("ja", en, "{count, plural, =1 {{title}} other {{count}}}")).toEqual([]);
    expect(wrong("ja", en, "{count, plural, other {{count} {title}}}")[0]).toMatch(/needs =1/);
    // A stale one may be older than English's =1.
    expect(wrong("ru", en, `{count, plural, one {{title}} ${rest}}`, true)).toEqual([]);
    // English with one, =1 and other: French's `one` is 0 as well.
    const both = "{n, plural, =1 {it} one {{n} of it} other {{n} of them}}";
    expect(wrong("fr", both, "{n, plural, one {{n} x} other {{n} x}}")[0]).toMatch(/needs =1/);
    expect(wrong("fr", both, "{n, plural, =1 {x} other {{n} x}}")[0]).toMatch(/needs one in fr/);
  });

  it("a word that agrees with a count nobody reads needs only English's two texts", () => {
    const en = "{names} {count, plural, =1 {calls} other {call}} {service}";
    const six = "zero {b} one {b} two {b} few {b} many {b} other {b}";
    for (const locale of ["ar", "ru", "pl", "de"]) {
      expect(wrong(locale, en, "{names} {count, plural, =1 {a} other {b}} {service}")).toEqual([]);
      // Without =1 only where "one" is no more than 1.
      expect(wrong(locale, en, "{names} {count, plural, one {a} other {b}} {service}")).toHaveLength(
        locale === "ru" ? 1 : 0,
      );
    }
    expect(wrong("ar", en, `{names} {count, plural, =1 {a} ${six}} {service}`)).toEqual([]);
    // A translation that writes the number has to be right for every number.
    expect(wrong("ar", en, "{names} {count, plural, =1 {a} other {# b}} {service}")[0]).toMatch(/needs few, many/);
    // Japanese verbs don't agree: the count may go.
    expect(wrong("ja", en, "{names}が{service}を呼び出す")).toEqual([]);
    expect(wrong("ja", en, "{names}が{service}を{count, plural, other {呼び出す}}")).toEqual([]);
    expect(wrong("de", en, "{names} → {service}")[0]).toMatch(/English has \{count, names, service\}/);
    // Two of them on one count: a plural for each, or one for both.
    const two = "{names} {count, plural, =1 {reads} other {read}} it, and {count, plural, =1 {gets} other {get}} in";
    expect(wrong("ru", two, "{names} {count, plural, =1 {a} other {b}}")).toEqual([]);
    expect(wrong("ru", two, `{names} {count, plural, =1 {a} other {b}} {count, plural, one {a} other {b}}`)).toEqual([
      "{count} needs =1, the text for exactly one, as in English",
    ]);
  });

  it("protected names stay exactly as they are", () => {
    expect(kinds(check({ a: "Kafka and Google Drive" }, { a: "Кафка и Google Drive" }))).toEqual(["protected a"]);
  });

  it("the glossary: a term rendered against it, or a form to avoid", () => {
    const en = { a: "Delete the topic", b: "Open a diagram", c: "Your diagrams" };
    const r = check(en, { a: "Изтрийте темата", b: "Отворете схема", c: "Вашите диаграми" });
    expect(kinds(r)).toEqual(["glossary a", "glossary a", "glossary b"]);
    expect(r.errors[0].message).toMatch(/"тема" is avoided for "topic"/);
  });

  it("protected names hide what's inside them from the glossary (Live Diagrams isn't live view)", () => {
    expect(termsIn("Live Diagrams is free", GLOSSARY)).toEqual([]);
    expect(termsIn("Then leave live view", GLOSSARY)).toEqual(["live"]);
    expect(termsIn("Two topics and a diagram", GLOSSARY)).toEqual(["topic", "diagram"]);
  });

  it("a glossary exception lets a natural translation leave a term out", () => {
    const g = { ...BG, terms: { ...BG.terms, diagram: { ...BG.terms.diagram, except: ["b"] } } };
    const r = validateLocale({
      locale: "bg",
      english: { b: "Open a diagram" },
      messages: { b: "Отворете файл" },
      glossary: GLOSSARY,
      localeGlossary: g,
    });
    expect(r.errors).toEqual([]);
  });
});

describe("reported, never failing", () => {
  it("missing, stale, untranslated, long", () => {
    const en = { a: "Save a copy", b: "Open", c: "Keep", d: "Done" };
    const r = validateLocale({
      locale: "bg",
      english: en,
      messages: { a: "Save a copy", c: "Запазете", d: "Готово, затворете този прозорец сега" },
      glossary: GLOSSARY,
      meta: { sources: { c: sourceHash("Keep it"), d: sourceHash("Done") } },
    });
    expect(r.errors).toEqual([]);
    expect(r.missing).toEqual(["b"]);
    expect(r.stale).toEqual(["c"]);
    expect(r.warnings.map((w) => `${w.kind} ${w.key}`)).toEqual(["untranslated a", "long d"]);
  });

  it("French spacing before : ; ? !", () => {
    const fr = (m: string) =>
      validateLocale({ locale: "fr", english: { a: "Public: anyone" }, messages: { a: m }, glossary: GLOSSARY });
    expect(fr("Public : tout le monde").warnings.map((w) => w.kind)).toEqual(["typography"]);
    expect(fr("Public : tout le monde").warnings).toEqual([]);
  });
});

describe("helpers", () => {
  it("the plural forms a language needs for whole counts", () => {
    expect(pluralForms("en")).toEqual(["one", "other"]);
    expect(pluralForms("bg")).toEqual(["one", "other"]);
    expect(pluralForms("fr")).toEqual(["one", "other"]);
    expect(pluralForms("pl")).toEqual(["few", "many", "one"]);
    expect(pluralForms("ar")).toEqual(["few", "many", "one", "other", "two", "zero"]);
    expect(pluralForms("ja")).toEqual(["other"]);
  });

  it("which languages' `one` is only 1", () => {
    expect(["en", "de", "es", "bg", "pl", "ar"].filter((l) => !oneIsOne(l))).toEqual([]);
    expect(["ru", "uk", "fr", "hr", "lt", "hi", "ja"].filter(oneIsOne)).toEqual([]);
  });

  it("source hashes are short and stable", () => {
    expect(sourceHash("New diagram")).toMatch(/^[0-9a-f]{8}$/);
    expect(sourceHash("New diagram")).toBe(sourceHash("New diagram"));
    expect(sourceHash("New diagram")).not.toBe(sourceHash("New diagrams"));
  });
});
