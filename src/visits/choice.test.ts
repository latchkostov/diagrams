import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The one decision on counting a visit (visitState), and the choice behind it.

const KEY = "diagrams.visits.v1";
const stored = new Map<string, string>();
let writable = true;
let doNotTrack: string | null = null;

beforeEach(() => {
  stored.clear();
  writable = true;
  doNotTrack = null;
  vi.resetModules(); // A new page: what was turned off on the last one only is forgotten.
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!writable) throw new DOMException("full", "QuotaExceededError");
      stored.set(key, value);
    },
    removeItem: (key: string) => void stored.delete(key),
  });
  const page = { addEventListener: () => {}, removeEventListener: () => {} };
  vi.stubGlobal("window", page);
  vi.stubGlobal("navigator", {
    get doNotTrack() {
      return doNotTrack;
    },
  });
  return () => vi.unstubAllGlobals();
});
const load = () => import("./choice");

describe("whether a visit may be counted", () => {
  it("asks first, counts once told, and remembers off", async () => {
    const { visitChoice, visitState } = await load();
    expect(visitState()).toEqual({ state: "ask" });
    visitChoice.tell();
    expect(visitState()).toEqual({ state: "told" });
    visitChoice.turnOff();
    expect(visitState()).toEqual({ state: "off" });
    visitChoice.turnOn();
    expect(visitState()).toEqual({ state: "told" });
  });

  it("storage that fills up after the person was told stops the count, and says why", async () => {
    stored.set(KEY, "told");
    const { visitState } = await load();
    writable = false;
    expect(visitState()).toEqual({ state: "off", because: "storage" });
    writable = true;
    expect(visitState()).toEqual({ state: "told" });
  });

  it("storage that drops what it's given without saying so can't keep a choice either", async () => {
    const { visitState } = await load();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    expect(visitState()).toEqual({ state: "off", because: "storage" });
  });

  it("the browser's own signal comes first", async () => {
    stored.set(KEY, "told");
    const { visitState } = await load();
    doNotTrack = "1";
    writable = false;
    expect(visitState()).toEqual({ state: "off", because: "signal" });
  });
});

describe("turning it off", () => {
  it("holds on this page though it can't be stored, and the next visit asks again", async () => {
    stored.set(KEY, "told");
    const { visitChoice, visitState } = await load();
    const heard = vi.fn();
    visitChoice.subscribe(heard);
    writable = false;
    visitChoice.turnOff();
    writable = true;
    expect(visitChoice.isOff()).toBe(true);
    expect(visitState()).toEqual({ state: "off" });
    expect(heard).toHaveBeenCalledOnce();
    vi.resetModules();
    expect((await load()).visitState()).toEqual({ state: "ask" });
  });

  it("and on again before the line was read isn't having been told", async () => {
    const { visitChoice, visitState } = await load();
    visitChoice.turnOff();
    expect(visitState().state).toBe("off");
    visitChoice.turnOn();
    expect(visitState().state).toBe("ask");
  });

  it("with the line's own button, and on again, counts: it was read", async () => {
    const { visitChoice, visitState } = await load();
    visitChoice.turnOff(true);
    visitChoice.turnOn();
    expect(visitState().state).toBe("told");
  });

  it("isn't undone by being told", async () => {
    const { visitChoice, visitState } = await load();
    visitChoice.turnOff();
    visitChoice.tell();
    expect(visitState().state).toBe("off");
  });
});

it("the line says what closing it does, and after how long it counts anyway, in every language", () => {
  const texts = readdirSync("src/i18n/locales")
    .filter((name) => /^[\w-]+\.json$/.test(name))
    .map((name) => [
      name,
      (JSON.parse(readFileSync(`src/i18n/locales/${name}`, "utf8")) as Record<string, string>)["visits.notice"],
    ]);
  const english = /"visits\.notice":\s*"([^"]+)"/.exec(readFileSync("src/i18n/en.ts", "utf8"))?.[1] ?? "";
  expect(texts.length).toBeGreaterThan(30);
  expect(english).toContain("operating system");
  expect(english).toContain("when you close this, or after 20 seconds");
  for (const [name, text] of texts) expect(text, name).toMatch(/\b20|20(?=秒)/);
});
