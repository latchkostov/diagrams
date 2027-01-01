import { deflateRawSync } from "node:zlib";
import type { BrowserContext, Page } from "@playwright/test";
import { formatRoomLink } from "../../src/collab/link";
import { newRoom } from "../../src/collab/keys";
import { test, expect, expectNoErrors, currentDiagram, pageLoadTimeout } from "./fixtures";

// Visitor counts (docs/research/visitor-analytics.md): what the page sends, when, and where it sends nothing at all.
// The production HTML is served here as https://www.livediagrams.dev, the one address that counts, and Vercel's script
// is played by a greedy one: it sends everything its page can read. "Quillfeather" is a made-up word, so finding it in
// a request means a diagram leaked. Selectors are data-testid only.

const SITE = "https://www.livediagrams.dev";
const KEY = "diagrams.visits.v1";
const WORD = "quillfeather";

const work = (extra: object = {}) => ({
  format: "diagrams/v1",
  title: "Quillfeather payroll",
  nodes: [{ id: `${WORD}-ledger`, stencil: "postgres", label: "Quillfeather ledger", x: 0, y: 0 }],
  edges: [],
  ...extra,
});

/** Does what Vercel's documented script does (beforeSend, then a POST), and says all it could see. */
const GREEDY = `(() => {
  const queue = window.vaq || [];
  const before = (queue.find(([name]) => name === "beforeSend") || [])[1] || ((e) => e);
  const send = (event) => {
    const out = before(event);
    if (out) fetch("/_vercel/insights/view", { method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: out, page: location.href, referrer: document.referrer, title: document.title, cookie: document.cookie }) });
  };
  send({ type: "pageview", url: location.href, payload: { title: document.title } });
  send({ type: "event", url: location.href, payload: { name: "opened", data: { page: location.href } } });
})();`;

interface Sent {
  url: string;
  method: string;
  body: string | null;
  referer?: string;
}

/** Serves the production build at the site's own address and records every request any frame makes. */
async function serveSite(context: BrowserContext, script: "greedy" | "blocked" | "missing" = "greedy") {
  const local = String(test.info().config.metadata.productionBaseURL);
  const all: Sent[] = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    all.push({
      url: request.url(),
      method: request.method(),
      body: request.postData(),
      referer: (await request.allHeaders().catch(() => request.headers())).referer,
    });
    if (url.origin !== SITE) return route.abort();
    if (url.pathname === "/_vercel/insights/view") return route.fulfill({ status: 200, body: "OK" });
    if (url.pathname === "/_vercel/insights/script.js") {
      if (script === "blocked") return route.abort("blockedbyclient");
      if (script === "missing") return route.fulfill({ status: 404, contentType: "text/html", body: "Not found" });
      return route.fulfill({ contentType: "application/javascript", body: GREEDY });
    }
    return route.fulfill({ response: await route.fetch({ url: local + url.pathname + url.search }) });
  });
  const counting = () => all.filter((r) => /visit-count|_vercel/.test(r.url));
  return { all, counting, views: () => all.filter((r) => r.url.endsWith("/insights/view")) };
}

const told = (page: Page, choice = "told") =>
  page.addInitScript(([key, value]) => localStorage.setItem(key, value), [KEY, choice]);

const ready = (page: Page) => expect(page.getByTestId("canvas-wrap")).toBeVisible({ timeout: pageLoadTimeout() });

/** Long past the moment a visit would have been counted (3 s and an idle moment after the app is up). */
const settle = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 6_000)));

/** Exactly these four requests, and exactly this body: the whole of what a count is. */
function expectOneCount(sent: Sent[]) {
  const page = `${SITE}/visit-count.html`;
  expect(sent).toEqual([
    { url: page, method: "GET", body: null, referer: undefined },
    { url: `${SITE}/visit-count.js`, method: "GET", body: null, referer: page },
    { url: `${SITE}/_vercel/insights/script.js`, method: "GET", body: null, referer: page },
    { url: `${SITE}/_vercel/insights/view`, method: "POST", body: expect.any(String), referer: page },
  ]);
  expect(JSON.parse(String(sent[3].body))).toEqual({
    event: { type: "pageview", url: `${SITE}/` },
    page,
    referrer: "",
    title: "Visitor count",
    cookie: "",
  });
}

test.describe("visitor counts on livediagrams.dev", () => {
  test("a first visit is told first, once, and counted only when the line closes", async ({ page, consoleErrors }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    const notice = page.getByTestId("visit-notice");
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    await expect(page.getByTestId("visit-notice-privacy")).toHaveAttribute("href", "privacy.html#visitor-counts");
    expect(net.counting()).toEqual([]);
    await page.getByTestId("visit-notice-close").click();
    await expect(notice).toBeHidden();
    await expect.poll(() => net.views().length).toBe(1);
    expectOneCount(net.counting());
    // The next visit: no line, one more count.
    await page.reload();
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(2);
    expectOneCount(net.counting().slice(4));
    await expect(notice).toBeHidden();
    expectNoErrors(consoleErrors);
  });

  test("the line goes by itself, and never from under the pointer", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    const notice = page.getByTestId("visit-notice");
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    await notice.hover();
    await page.clock.install();
    // The line's own clock started before this one: show it afresh.
    await page.reload();
    await ready(page);
    await page.clock.runFor(6_000);
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    await notice.hover();
    await page.clock.runFor(30_000);
    await expect(notice).toBeVisible();
    expect(net.counting()).toEqual([]);
    await page.mouse.move(5, 5);
    await page.clock.runFor(13_000);
    await expect(notice).toBeHidden();
    await expect.poll(() => net.views().length).toBe(1);
  });

  for (const [name, width, height, locale] of [
    ["a phone", 390, 844, "en"],
    ["a small window", 900, 640, "en"],
    ["right to left", 1280, 800, "ar"],
  ] as const)
    test(`the line covers no control and its own are in reach: ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((code) => localStorage.setItem("diagrams.locale", code), locale);
      await serveSite(page.context());
      await page.goto(`${SITE}/?view=canvas&example=kafka-order-pipeline`);
      const notice = page.getByTestId("visit-notice");
      await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
      const clear = async (testId: string) => {
        const [line, bar] = await Promise.all([notice.boundingBox(), page.getByTestId(testId).boundingBox()]);
        if (!line || !bar) return false;
        const apart = line.x + line.width <= bar.x || bar.x + bar.width <= line.x;
        return apart || line.y + line.height <= bar.y || bar.y + bar.height <= line.y;
      };
      for (const testId of ["canvas-controls", "tool-rail"]) await expect.poll(() => clear(testId), testId).toBe(true);
      await expect(notice).toBeInViewport({ ratio: 1 });
      await page.getByTestId("visit-notice-privacy").click({ trial: true });
      await page.getByTestId("visit-notice-close").click({ trial: true });
      await page.getByTestId("visit-notice-off").click();
      await expect(notice).toBeHidden();
    });

  test("leaving before the line closes counts nothing, and it shows again", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await expect(page.getByTestId("visit-notice")).toBeVisible({ timeout: pageLoadTimeout() });
    await page.reload();
    await expect(page.getByTestId("visit-notice")).toBeVisible({ timeout: pageLoadTimeout() });
    expect(net.counting()).toEqual([]);
  });

  test("Turn off: nothing is sent, now or later, until it's on again in File ▸ Privacy", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await page.getByTestId("visit-notice-off").click({ timeout: pageLoadTimeout() });
    await expect(page.getByTestId("visit-notice")).toBeHidden();
    await expect(page.getByTestId("toast")).toBeVisible();
    await page.reload();
    await ready(page);
    await settle(page);
    await expect(page.getByTestId("visit-notice")).toBeHidden();
    expect(net.counting()).toEqual([]);
    const openPrivacy = async () => {
      await page.getByTestId("file-button").click();
      await page.getByTestId("file-privacy").hover();
      return page.getByTestId("privacy-visits");
    };
    const row = await openPrivacy();
    await expect(row).toHaveAttribute("aria-checked", "false");
    await row.click();
    await page.reload();
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(1);
    expectOneCount(net.counting());
  });
});

test.describe("nothing of a diagram is ever in a request", () => {
  const payload = (diagram: object) => deflateRawSync(Buffer.from(JSON.stringify(diagram))).toString("base64url");

  test("opening a shared link", async ({ page }) => {
    await told(page);
    const net = await serveSite(page.context());
    const data = payload(work());
    await page.goto(`${SITE}/?sim=storm-${WORD}&utm_source=${WORD}#d=${data}`);
    await expect(page.getByTestId("diagram-title")).toHaveText("Quillfeather payroll", { timeout: pageLoadTimeout() });
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(1);
    expectOneCount(net.counting());
    for (const r of net.all) expect(`${r.url} ${r.body}`).not.toContain(data);
  });

  test("opening a room link", async ({ page }) => {
    await told(page);
    const net = await serveSite(page.context());
    const link = formatRoomLink(`${SITE}/`, newRoom());
    const secret = new URL(link).hash.split(".").at(-1) ?? "";
    expect(secret.length).toBeGreaterThan(16);
    await page.goto(link);
    await expect(page.getByTestId("room-join-decline")).toBeVisible({ timeout: pageLoadTimeout() });
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(1);
    expectOneCount(net.counting());
    for (const r of net.all) expect(`${r.url} ${r.body} ${r.referer}`).not.toContain(secret);
  });

  test("one of your diagrams counts a visit without a word of it, and a Private one doesn't count at all", async ({
    page,
  }) => {
    await told(page, "off");
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await ready(page);
    const open = async (diagram: object) => {
      await page.getByTestId("import-input").setInputFiles({
        name: `${WORD}.diagram.json`,
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(diagram)),
      });
      await expect(page.getByTestId("diagram-title")).toHaveText("Quillfeather payroll");
    };
    await open(work());
    const slug = await currentDiagram(page);
    await told(page); // From the next load on (init scripts run in order).
    await page.reload();
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(1);
    expectOneCount(net.counting());
    for (const r of net.counting()) expect(JSON.stringify(r)).not.toContain(slug);

    await open(work({ private: true }));
    await expect.poll(() => currentDiagram(page)).not.toBe(slug);
    await page.reload();
    await expect(page.getByTestId("diagram-title")).toHaveText("Quillfeather payroll", { timeout: pageLoadTimeout() });
    await settle(page);
    expect(net.counting()).toHaveLength(4);
    for (const r of net.all) expect(JSON.stringify(r).toLowerCase()).not.toContain(WORD);
  });
});

test.describe("off: no line, no script, no request", () => {
  const nothing = async (page: Page, net: Awaited<ReturnType<typeof serveSite>>) => {
    await settle(page);
    await expect(page.getByTestId("visit-notice")).toHaveCount(0);
    await expect(page.getByTestId("visit-count")).toHaveCount(0);
    expect(net.counting()).toEqual([]);
  };

  for (const choice of ["told", null])
    for (const [name, property, value] of [
      ["Do Not Track", "doNotTrack", "1"],
      ["Global Privacy Control", "globalPrivacyControl", true],
    ] as const)
      test(`${name}, ${choice ? "after the line was shown" : "on a first visit"}`, async ({ page }) => {
        if (choice) await told(page);
        await page.addInitScript(
          ([key, on]) => Object.defineProperty(Navigator.prototype, key, { get: () => on, configurable: true }),
          [property, value] as const,
        );
        const net = await serveSite(page.context());
        await page.goto(`${SITE}/`);
        await ready(page);
        await nothing(page, net);
        await page.getByTestId("file-button").click();
        await page.getByTestId("file-privacy").hover();
        await expect(page.getByTestId("privacy-visits")).toHaveAttribute("aria-checked", "false");
        await expect(page.getByTestId("privacy-visits")).toBeDisabled();
      });

  test("an embed", async ({ page }) => {
    await told(page);
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/?embed=1&example=kafka-order-pipeline`);
    await expect(page.getByTestId("embed-view")).toBeVisible({ timeout: pageLoadTimeout() });
    await nothing(page, net);
  });

  test("a browser that can't keep the choice", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("blocked", "QuotaExceededError");
      };
    });
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await ready(page);
    await nothing(page, net);
  });

  test("any other address, this same build included", async ({ page }) => {
    await told(page);
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto(String(test.info().config.metadata.productionBaseURL));
    await ready(page);
    await settle(page);
    expect(urls.filter((u) => /visit-count|_vercel/.test(u))).toEqual([]);
    await page.getByTestId("file-button").click();
    await page.getByTestId("file-privacy").hover();
    await expect(page.getByTestId("privacy-clear-device")).toBeVisible();
    await expect(page.getByTestId("privacy-visits")).toHaveCount(0);
  });

  test("the counting page opened by itself", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/visit-count.html`);
    await page.waitForLoadState("networkidle");
    expect(net.counting().filter((r) => r.url.includes("_vercel"))).toEqual([]);
  });
});

for (const script of ["blocked", "missing"] as const)
  test(`a ${script} script changes nothing for the person`, async ({ page }) => {
    await told(page);
    const errors: Error[] = [];
    page.on("pageerror", (e) => errors.push(e));
    const net = await serveSite(page.context(), script);
    await page.goto(`${SITE}/`);
    await expect.poll(() => net.counting().length, { timeout: pageLoadTimeout() }).toBe(3);
    await ready(page);
    await expect(page.getByTestId("toast")).toHaveCount(0);
    expect(net.views()).toEqual([]);
    expect(errors).toEqual([]);
  });
