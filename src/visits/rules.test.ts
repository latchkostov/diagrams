import { beforeEach, describe, expect, it, vi } from "vitest";
import { visitChoice } from "./choice";
import {
  asksNotToTrack,
  COUNT_PATH,
  COUNT_SCRIPT,
  COUNTED_URL,
  isCountedPath,
  isCountSent,
  onlyTheVisit,
  openedByTheApp,
  SITE_HOSTS,
} from "./rules";
import { countsHere, VISITOR_COUNTS } from "./site";

// The browser half (what is requested, and when) is tests/e2e/visitor-counts.spec.ts.

describe("what a count may say", () => {
  it("only the app's own address is counted; every other path isn't", () => {
    expect(["/", "/index.html"].every(isCountedPath)).toBe(true);
    for (const path of [
      "",
      "/privacy.html",
      "/visit-count.html",
      "/payroll",
      "//",
      "/index.html/secret",
      "/?d=1",
      "/#d=x",
    ])
      expect(isCountedPath(path), path).toBe(false);
  });

  it("whatever address the script offers, one fixed address goes out, with nothing added", () => {
    for (const url of [
      "https://www.livediagrams.dev/?view=canvas&example=my-payroll&sim=storm-payroll#d=payload",
      "https://www.livediagrams.dev/#room=v1.0.secret",
      "https://elsewhere.example/Payroll.diagram.json",
      "not a url",
    ]) {
      const offered = { type: "pageview", url, payload: { title: "Payroll" }, referrer: url };
      expect(onlyTheVisit(offered)).toEqual({ type: "pageview", url: "https://www.livediagrams.dev/" });
    }
    const { search, hash, pathname } = new URL(COUNTED_URL);
    expect([pathname, search, hash]).toEqual(["/", "", ""]);
  });

  it("custom events never go out", () => {
    for (const type of ["event", "identify", "group", "flags", ""])
      expect(onlyTheVisit({ type, url: COUNTED_URL })).toBeNull();
  });

  it("the script comes from this site's own origin", () => {
    expect(new URL(COUNT_SCRIPT, COUNTED_URL).origin).toBe(new URL(COUNTED_URL).origin);
    expect(SITE_HOSTS).toContain(new URL(COUNTED_URL).hostname);
  });
});

describe("who may open the counting page", () => {
  const SITE = "https://www.livediagrams.dev";
  const ours = { href: SITE + COUNT_PATH, referrer: "", parent: `${SITE}/?view=canvas&example=x#d=abc` };

  it("the app itself, at either address, with nothing added", () => {
    expect(openedByTheApp(ours)).toBe(true);
    const bare = "https://livediagrams.dev";
    expect(openedByTheApp({ href: bare + COUNT_PATH, referrer: "", parent: `${bare}/index.html` })).toBe(true);
  });

  it.each([
    ["a query", { href: `${ours.href}?embed=1&leaked=1` }],
    ["an empty query", { href: `${ours.href}?` }],
    ["a fragment", { href: `${ours.href}#x` }],
    ["another spelling of the address", { href: `${SITE}/visit-count%2Ehtml` }],
    ["a referrer", { referrer: "https://elsewhere.example/wiki/payroll" }],
    ["another site's page, no page, or a framed one", { parent: null }],
    ["an embed", { parent: `${SITE}/?embed=1&example=x` }],
    ["another page of this site", { parent: `${SITE}/privacy.html` }],
    ["a copy somewhere else", { href: `https://copy.example${COUNT_PATH}`, parent: "https://copy.example/" }],
    ["no encryption", { href: `http://www.livediagrams.dev${COUNT_PATH}`, parent: "http://www.livediagrams.dev/" }],
  ])("never with %s", (_, change) => {
    expect(openedByTheApp({ ...ours, ...change })).toBe(false);
  });

  it("knows the count from the script that sends it", () => {
    expect(isCountSent(`${SITE}/_vercel/insights/view`)).toBe(true);
    for (const path of [COUNT_SCRIPT, COUNT_PATH, "/visit-count.js", "/_vercel/insights/"])
      expect(isCountSent(SITE + path), path).toBe(false);
  });
});

describe("the stored choice", () => {
  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
    return () => vi.unstubAllGlobals();
  });

  it("off and on again before the line was read isn't having been told", () => {
    visitChoice.turnOff();
    expect(visitChoice.get()).toBe("off");
    visitChoice.turnOn();
    expect(visitChoice.get()).toBeNull();
  });

  it("off and on again after it was read counts on", () => {
    for (const read of [() => visitChoice.tell(), () => visitChoice.turnOff(true)]) {
      stored.clear();
      read();
      if (visitChoice.get() === "told") visitChoice.turnOff();
      expect(visitChoice.get()).toBe("off");
      visitChoice.turnOn();
      expect(visitChoice.get()).toBe("told");
    }
  });

  it("being told never undoes a choice to turn it off", () => {
    visitChoice.turnOff();
    visitChoice.tell();
    expect(visitChoice.get()).toBe("off");
  });
});

describe("where nothing is counted", () => {
  it("under Do Not Track or Global Privacy Control, in every form browsers send them", () => {
    const none = { doNotTrack: null };
    expect(asksNotToTrack(none, none)).toBe(false);
    expect(asksNotToTrack({ doNotTrack: "0" }, none)).toBe(false);
    expect(asksNotToTrack({ doNotTrack: "unspecified" }, none)).toBe(false);
    expect(asksNotToTrack({ globalPrivacyControl: false }, none)).toBe(false);
    expect(asksNotToTrack({ doNotTrack: "1" }, none)).toBe(true);
    expect(asksNotToTrack({ doNotTrack: "yes" }, none)).toBe(true);
    expect(asksNotToTrack({}, { doNotTrack: "1" })).toBe(true); // Safari's old place
    expect(asksNotToTrack({ doNotTrack: null, globalPrivacyControl: true }, none)).toBe(true);
  });

  it("in unit tests, even at the site's own address", () => {
    expect(VISITOR_COUNTS).toBe(false);
    expect(countsHere(new URL(COUNTED_URL) as unknown as Location, false)).toBe(false);
  });
});
