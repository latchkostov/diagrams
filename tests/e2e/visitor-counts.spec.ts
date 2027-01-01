import { readFileSync } from "node:fs";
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

const german = JSON.parse(readFileSync("src/i18n/locales/de.json", "utf8")) as Record<string, string>;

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
    // Retries: a busy server sometimes drops an idle connection just as it is used again.
    return route.fulfill({ response: await route.fetch({ url: local + url.pathname + url.search, maxRetries: 3 }) });
  });
  const counting = () => all.filter((r) => /visit-count|_vercel/.test(r.url));
  return { all, counting, views: () => all.filter((r) => r.url.endsWith("/insights/view")) };
}

// A request still being answered as a test ends isn't a failure.
test.afterEach(({ context }) => context.unrouteAll({ behavior: "ignoreErrors" }));

const told = (page: Page, choice = "told") =>
  page.addInitScript(([key, value]) => localStorage.setItem(key, value), [KEY, choice]);

const ready = (page: Page) => expect(page.getByTestId("canvas-wrap")).toBeVisible({ timeout: pageLoadTimeout() });

/** Long past the moment a visit would have been counted (3 s and an idle moment after the app is up). */
const settle = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 6_000)));

/** What only a visitor who can be counted may download: the line, its words, and the code that makes the frame. */
const COUNTING_CODE = /\/assets\/(?:VisitNotice|count)-|-visits-/;

const openPrivacy = async (page: Page) => {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-privacy").hover();
  return page.getByTestId("privacy-visits");
};

/** Exactly these four requests, and exactly this body: the whole of what a count is. */
function expectOneCount(sent: Sent[]) {
  const page = `${SITE}/visit-count.html`;
  expect(sent).toEqual([
    { url: page, method: "GET", body: null, referer: undefined },
    { url: `${SITE}/visit-count.js`, method: "GET", body: null, referer: undefined },
    { url: `${SITE}/_vercel/insights/script.js`, method: "GET", body: null, referer: undefined },
    { url: `${SITE}/_vercel/insights/view`, method: "POST", body: expect.any(String), referer: undefined },
  ]);
  expect(JSON.parse(String(sent[3].body))).toEqual({
    event: { type: "pageview", url: `${SITE}/` },
    page,
    referrer: "",
    title: "Visitor count",
    cookie: "",
  });
}

/** Covers the line; what it returns uncovers it. */
type Cover = (page: Page) => Promise<() => Promise<void>>;

const coverWithInspector: Cover = async (page) => {
  await page.getByTestId("node-shopper").click();
  await expect(page.getByTestId("inspector-body")).toBeVisible();
  return () => page.getByTestId("inspector-toggle").click();
};
const coverWithFlyout: Cover = async (page) => {
  await page.getByTestId("rail-add").click();
  await expect(page.getByTestId("palette")).toBeVisible();
  return () => page.getByTestId("rail-add").click();
};
const coverWithDrawer: Cover = async (page) => {
  await page
    .getByTestId(/^stencil-tile-/)
    .last()
    .click();
  await expect(page.getByTestId("stencil-drawer")).toBeVisible();
  return () => page.getByTestId("drawer-close").click();
};
const coverWithDialog: Cover = async (page) => {
  await page.keyboard.press("?");
  await expect(page.getByTestId("shortcuts-dialog")).toBeVisible();
  return () => page.keyboard.press("Escape");
};
const coverWithAnotherTab: Cover = async (page) => {
  const see = (state: string) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { get: () => value, configurable: true });
    }, state);
  await see("hidden");
  return () => see("visible");
};
/** No browser under test shows a phone's keyboard, so the part of the page it leaves is said for it. */
const coverWithKeyboard: Cover = async (page) => {
  const leave = (height: number | undefined) =>
    page.evaluate((value) => {
      const view = window.visualViewport;
      if (!view) return;
      if (value === undefined) Reflect.deleteProperty(view, "height");
      else Object.defineProperty(view, "height", { get: () => value, configurable: true });
    }, height);
  await leave(420);
  return () => leave(undefined);
};
const zoomPast: Cover = async (page) => {
  const browser = await page.context().newCDPSession(page);
  const zoom = async (pageScaleFactor: number) => {
    await browser.send("Emulation.setPageScaleFactor", { pageScaleFactor });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(pageScaleFactor);
  };
  // Into the top left corner, far from the line.
  await zoom(3);
  return () => zoom(1);
};
const goLive: Cover = async (page) => {
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("canvas-view")).toHaveClass(/is-live/);
  await expect(page.getByTestId("visit-notice")).toHaveCount(0);
  return () => page.getByTestId("mode-edit").click();
};
const showCapacity: Cover = async (page) => {
  await page.getByTestId("canvas-wrap").focus();
  await page.keyboard.press("c");
  await expect(page.getByTestId("visit-notice")).toHaveCount(0);
  return () => page.keyboard.press("c");
};
const openTutorials: Cover = async (page) => {
  await page.getByTestId("view-tutorials").click();
  await expect(page.getByTestId("visit-notice")).toHaveCount(0);
  return async () => void (await page.goBack());
};
const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
type Box = { x: number; y: number; width: number; height: number };
const boxes = async (page: Page, ...testIds: string[]) => {
  const all = await Promise.all(testIds.map((id) => page.getByTestId(id).boundingBox()));
  return all.every((box) => box !== null) ? all : null;
};
/** Storage that is full or read-only: what it holds stays readable. */
const fillStorage = (page: Page) =>
  page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });

test.describe("visitor counts on livediagrams.dev", () => {
  test("a first visit is told first, once, and counted when the line closes", async ({ page, consoleErrors }) => {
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
    // Sent, so the frame and Vercel's script are gone: not half a minute later.
    await expect(page.getByTestId("visit-count")).toHaveCount(0, { timeout: 5_000 });
    // The next visit: no line, and nothing of it downloaded; one more count.
    const before = net.all.length;
    await page.reload();
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(2);
    expectOneCount(net.counting().slice(4));
    await expect(notice).toBeHidden();
    expect(net.all.slice(before).filter((r) => /VisitNotice|-visits-/.test(r.url))).toEqual([]);
    expectNoErrors(consoleErrors);
  });

  /** The line, on a clock the test turns. */
  async function firstVisit(page: Page, at = "/?view=canvas&example=kafka-order-pipeline") {
    await page.clock.install();
    const net = await serveSite(page.context());
    await page.goto(SITE + at);
    const notice = page.getByTestId("visit-notice");
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    return { net, notice };
  }

  test("left alone, the line counts the visit after 20 seconds and stays until it's closed", async ({ page }) => {
    const { net, notice } = await firstVisit(page);
    await page.clock.runFor(15_000);
    expect(net.counting()).toEqual([]);
    await page.clock.runFor(6_000);
    await expect.poll(() => net.views().length).toBe(1);
    await page.clock.runFor(10 * 60_000);
    await expect(notice).toBeVisible();
    // Ten minutes later somebody still gets to it with the keyboard.
    await page.getByTestId("visit-notice-off").focus();
    await page.keyboard.press("Enter");
    await expect(notice).toBeHidden();
    await page.reload();
    await ready(page);
    await page.clock.runFor(30_000);
    await expect(notice).toBeHidden();
    expectOneCount(net.counting());
  });

  test("the line steps aside while presenting, and comes back", async ({ page }) => {
    const { net, notice } = await firstVisit(page);
    await page.clock.runFor(21_000);
    await expect.poll(() => net.views().length).toBe(1);
    await page.getByTestId("present-toggle").click();
    await expect(notice).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(notice).toBeVisible();
    await page.getByTestId("visit-notice-close").click();
    await expect(notice).toBeHidden();
    expectOneCount(net.counting());
  });

  const phone = { width: 390, height: 800 };
  const covers: [name: string, size: { width: number; height: number } | null, at: string, cover: Cover][] = [
    ["the phone's Inspector sheet", phone, "/?view=canvas&example=kafka-order-pipeline", coverWithInspector],
    ["the phone's stencil flyout", phone, "/?view=canvas&example=kafka-order-pipeline", coverWithFlyout],
    ["the stencil drawer", phone, "/?view=gallery", coverWithDrawer],
    ["the stencil drawer's shade", null, "/?view=gallery", coverWithDrawer],
    ["a dialog", null, "/?view=canvas&example=kafka-order-pipeline", coverWithDialog],
    ["another tab in front", null, "/?view=canvas&example=kafka-order-pipeline", coverWithAnotherTab],
    ["a phone's keyboard", phone, "/?view=canvas&example=kafka-order-pipeline", coverWithKeyboard],
    ["a zoomed-in view", phone, "/?view=canvas&example=kafka-order-pipeline", zoomPast],
    ["Live", null, "/?view=canvas&example=kafka-order-pipeline", goLive],
    ["Live on a phone", phone, "/?view=canvas&example=kafka-order-pipeline", goLive],
    ["the capacity colours", null, "/?view=canvas&example=kafka-order-pipeline", showCapacity],
    ["the tutorials", null, "/?view=canvas&example=kafka-order-pipeline", openTutorials],
  ];
  for (const [name, size, at, cover] of covers)
    test(`no time passes behind ${name}`, async ({ page }) => {
      if (size) await page.setViewportSize(size);
      const { net, notice } = await firstVisit(page, at);
      const uncover = await cover(page);
      // Longer than the line needs, and no more: in Live every frame of it is simulated.
      await page.clock.runFor(25_000);
      expect(net.counting()).toEqual([]);
      expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
      await uncover();
      await expect(notice).toBeVisible();
      await page.clock.runFor(21_000);
      await expect.poll(() => net.views().length).toBe(1);
    });

  test("behind a dialog the line isn't there yet; it's put in a waiting live region once that closes", async ({
    page,
  }) => {
    await page.clock.install();
    const net = await serveSite(page.context());
    await page.goto(formatRoomLink(`${SITE}/`, newRoom()));
    const leave = page.getByTestId("room-join-decline");
    await expect(leave).toBeVisible({ timeout: pageLoadTimeout() });
    const region = page.getByTestId("visit-notice-region");
    await expect(region).toBeAttached({ timeout: pageLoadTimeout() });
    await page.clock.runFor(60_000);
    await expect(region).toHaveAttribute("role", "status");
    await expect(page.getByTestId("visit-notice")).toHaveCount(0);
    expect(net.counting()).toEqual([]);
    const waiting = await region.elementHandle();
    await leave.click();
    await expect(page.getByTestId("visit-notice")).toBeVisible();
    // The same region, so a screen reader that knew it says what was added.
    expect(await region.evaluate((el, was) => el === was && !el.closest("[inert]"), waiting)).toBe(true);
  });

  for (const [name, width, height, locale] of [
    ["a phone", 390, 800, "en"],
    ["a phone, in German", 390, 800, "de"],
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
      // Small, as it stays.
      expect((await notice.boundingBox())?.height).toBeLessThan(height / 6);
      await page.getByTestId("visit-notice-privacy").click({ trial: true });
      await page.getByTestId("visit-notice-close").click({ trial: true });
      await page.getByTestId("visit-notice-off").click();
      await expect(notice).toBeHidden();
    });

  test("a toast stands clear of the line, however high that is", async ({ page }) => {
    await page.setViewportSize(phone);
    await serveSite(page.context());
    await page.goto(`${SITE}/?view=canvas&example=kafka-order-pipeline`);
    await expect(page.getByTestId("first-run-hint")).toBeVisible({ timeout: pageLoadTimeout() });
    const notice = page.getByTestId("visit-notice");
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    // Lifted past the bottom 200 px by the hint and the controls under it.
    await expect
      .poll(async () => {
        const box = await notice.boundingBox();
        return box ? phone.height - box.y - box.height : 0;
      })
      .toBeGreaterThan(200);
    await page.getByTestId("import-input").setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    });
    await expect(page.getByTestId("toast")).toBeVisible();
    await expect
      .poll(async () => {
        const found = await boxes(page, "toast", "visit-notice");
        return !!found && apart(found[0], found[1]);
      })
      .toBe(true);
  });

  test("the notice of an example's copy and the line don't push each other up", async ({ page }) => {
    await page.setViewportSize(phone);
    await serveSite(page.context());
    await page.goto(`${SITE}/?view=canvas&example=kafka-order-pipeline`);
    await expect(page.getByTestId("visit-notice")).toBeVisible({ timeout: pageLoadTimeout() });
    await page.getByTestId("node-shopper").click();
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("example-copy-notice")).toBeVisible();
    const seen = new Set<string>();
    await expect
      .poll(async () => {
        const found = await boxes(page, "example-copy-notice", "visit-notice");
        return !!found && apart(found[0], found[1]);
      })
      .toBe(true);
    for (let i = 0; i < 8; i++) {
      const found = await boxes(page, "example-copy-notice", "visit-notice");
      expect(found && apart(found[0], found[1])).toBe(true);
      seen.add(JSON.stringify(found));
      await page.evaluate(() => new Promise((done) => setTimeout(done, 250)));
    }
    expect([...seen]).toHaveLength(1);
  });

  test("between panels that leave no room for it on the canvas, the line keeps its width", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await serveSite(page.context());
    await page.goto(`${SITE}/?view=canvas&example=kafka-order-pipeline`);
    const notice = page.getByTestId("visit-notice");
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    await page.addStyleTag({ content: ".canvas-column { flex: 0 0 240px !important; width: 240px !important; }" });
    await expect.poll(async () => (await page.getByTestId("canvas-wrap").boundingBox())?.width).toBeLessThan(320);
    // Past the line's next look at its place.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1_000)));
    expect((await notice.boundingBox())?.width).toBeGreaterThan(320);
    await expect(notice).toBeInViewport({ ratio: 1 });
    await page.getByTestId("visit-notice-close").click({ trial: true });
  });

  test("leaving before 20 seconds, or before closing it, counts nothing, and it shows again", async ({ page }) => {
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
    const row = await openPrivacy(page);
    await expect(row).toHaveAttribute("aria-checked", "false");
    await row.click();
    await expect.poll(() => net.views().length, { timeout: pageLoadTimeout() }).toBe(1);
    expectOneCount(net.counting());
  });
});

test.describe("storage that fills up, or can only be read", () => {
  test("after the person was told, nothing is counted, and the switch says so", async ({ page }) => {
    await told(page);
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await ready(page);
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe("told");
    await settle(page);
    expect(net.counting()).toEqual([]);
    const row = await openPrivacy(page);
    await expect(row).toHaveAttribute("aria-checked", "false");
    await expect(row).toBeDisabled();
  });

  test("as the line closes: a choice that can't be kept counts nothing", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await expect(page.getByTestId("visit-notice")).toBeVisible({ timeout: pageLoadTimeout() });
    await fillStorage(page);
    await page.getByTestId("visit-notice-close").click();
    await expect(page.getByTestId("visit-notice")).toBeHidden();
    await settle(page);
    expect(net.counting()).toEqual([]);
  });

  test("turning it off still works on that page: the frame goes, and nothing is sent after", async ({ page }) => {
    const net = await serveSite(page.context());
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.context().route("**/_vercel/insights/script.js", async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto(`${SITE}/`);
    await page.getByTestId("visit-notice-close").click({ timeout: pageLoadTimeout() });
    await expect(page.getByTestId("visit-count")).toBeAttached();
    const row = await openPrivacy(page);
    await expect(row).toHaveAttribute("aria-checked", "true");
    await fillStorage(page);
    await row.click();
    await expect(page.getByTestId("visit-count")).toHaveCount(0);
    release();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
    expect(net.views()).toEqual([]);
    // The next visit asks again rather than count somebody who said no.
    await page.reload();
    await expect(page.getByTestId("visit-notice")).toBeVisible({ timeout: pageLoadTimeout() });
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

test.describe("the counting page answers only to the app", () => {
  const PAGE = `${SITE}/visit-count.html`;
  const vercel = (net: Awaited<ReturnType<typeof serveSite>>) => net.all.filter((r) => r.url.includes("_vercel"));

  test("its headers, as served, with and without ?embed", async ({ page }) => {
    const local = String(test.info().config.metadata.productionBaseURL);
    for (const query of ["", "?embed=1", "?embed=1&leaked=1", "?embed"]) {
      const headers = (await page.request.get(`${local}/visit-count.html${query}`)).headers();
      expect(headers["content-security-policy"], query).toBe(
        "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'",
      );
      expect(headers["referrer-policy"], query).toBe("no-referrer");
    }
  });

  for (const headers of ["with its headers", "even without them"])
    test(`another site that frames it gets nothing, ${headers}`, async ({ page }) => {
      await told(page);
      const net = await serveSite(page.context());
      if (headers !== "with its headers")
        await page.context().route(/\/visit-count\.html/, async (route) => {
          const response = await route.fetch({
            url: `${String(test.info().config.metadata.productionBaseURL)}/visit-count.html`,
            maxRetries: 3,
          });
          await route.fulfill({ contentType: "text/html", body: await response.text() });
        });
      await page.context().route("https://elsewhere.example/**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: ["", "?embed=1", "?embed=1&leaked=quillfeather"]
            .map(
              (query) =>
                `<iframe src="${PAGE}${query}"></iframe><iframe referrerpolicy="no-referrer" src="${PAGE}${query}"></iframe>`,
            )
            .join(""),
        }),
      );
      await page.goto("https://elsewhere.example/wiki/payroll");
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
      const scripts = net.all.filter((r) => r.url.endsWith("/visit-count.js")).length;
      if (headers === "with its headers") expect(scripts).toBe(0);
      else expect(scripts).toBeGreaterThan(0);
      expect(vercel(net)).toEqual([]);
    });

  test("nor does our own page count through a changed address, a referrer, a frame in a frame or an untold choice", async ({
    page,
  }) => {
    const net = await serveSite(page.context());
    // Turned off as the app starts, so that it makes no frame of its own here; each frame below then gets its own choice.
    await page.goto(`${SITE}/privacy.html`);
    await page.evaluate((key) => localStorage.setItem(key, "off"), KEY);
    await page.goto(`${SITE}/`);
    await ready(page);
    await settle(page);
    const frame = (src: string, choice: string | null, referrer = false) =>
      page.evaluate(
        async ([address, key, value, policy]) => {
          if (value) localStorage.setItem(String(key), value);
          else localStorage.removeItem(String(key));
          const el = document.createElement("iframe");
          if (!policy) el.referrerPolicy = "no-referrer";
          el.src = String(address);
          const loaded = new Promise((done) => el.addEventListener("load", done));
          document.body.append(el);
          await loaded;
          await new Promise((done) => setTimeout(done, 300));
          el.remove();
        },
        [src, KEY, choice, referrer ? "1" : ""] as const,
      );
    for (const [src, choice, referrer] of [
      [`${PAGE}?example=${WORD}`, "told"],
      [`${PAGE}#${WORD}`, "told"],
      [PAGE, "told", true],
      [PAGE, "off"],
      [PAGE, "off-untold"],
      [PAGE, null],
    ] as const) {
      await frame(src, choice, referrer);
      expect(vercel(net), `${src} ${choice}`).toEqual([]);
    }
    // The same frame as the app makes it does count, so the refusals above are about what differs.
    await frame(PAGE, "told");
    await expect.poll(() => net.views().length).toBe(1);
  });
});

test.describe("beside a Private diagram", () => {
  for (const how of ["becomes Private", "opens"])
    test(`the frame goes at once when one ${how}, and nothing is sent after`, async ({ page }) => {
      await told(page);
      const net = await serveSite(page.context());
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      await page.context().route("**/_vercel/insights/script.js", async (route) => {
        await held;
        await route.fallback();
      });
      await page.goto(`${SITE}/`);
      await ready(page);
      await expect(page.getByTestId("visit-count")).toBeAttached({ timeout: pageLoadTimeout() });
      if (how === "opens")
        await page.getByTestId("import-input").setInputFiles({
          name: `${WORD}.diagram.json`,
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(work({ private: true }))),
        });
      else {
        await openPrivacy(page);
        await page.getByTestId("privacy-diagram").click();
      }
      await expect(page.getByTestId("visit-count")).toHaveCount(0, { timeout: 5_000 });
      release();
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
      expect(net.views()).toEqual([]);
    });

  test("the line goes too, and comes back with another diagram", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    const notice = page.getByTestId("visit-notice");
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
    await openPrivacy(page);
    await page.getByTestId("privacy-diagram").click();
    await expect(notice).toHaveCount(0);
    await settle(page);
    expect(net.counting()).toEqual([]);
    await page.getByTestId("import-input").setInputFiles({
      name: `${WORD}.diagram.json`,
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(work())),
    });
    await expect(notice).toBeVisible({ timeout: pageLoadTimeout() });
  });
});

test.describe("off: no line, no script, no request", () => {
  const nothing = async (page: Page, net: Awaited<ReturnType<typeof serveSite>>) => {
    await settle(page);
    await expect(page.getByTestId("visit-notice")).toHaveCount(0);
    await expect(page.getByTestId("visit-count")).toHaveCount(0);
    expect(net.counting()).toEqual([]);
    expect(net.all.filter((r) => COUNTING_CODE.test(r.url))).toEqual([]);
  };
  // A language whose words for the line are a file of their own, so loading them would show.
  test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("diagrams.locale", "de")));

  test("the check above sees what a visitor who can be counted downloads", async ({ page }) => {
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await page.getByTestId("visit-notice-close").click({ timeout: pageLoadTimeout() });
    const names = net.all.filter((r) => COUNTING_CODE.test(r.url)).map((r) => r.url);
    for (const part of ["/VisitNotice-", "/count-", "/de-visits-"]) expect(names.join()).toContain(part);
  });

  test("turned off", async ({ page }) => {
    await told(page, "off");
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await ready(page);
    await nothing(page, net);
  });

  test("a Private diagram", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("diagrams.newDiagramsPrivate.v1", "1"));
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await ready(page);
    await nothing(page, net);
    await openPrivacy(page);
    await expect(page.getByTestId("privacy-diagram")).toHaveAttribute("aria-checked", "true");
  });

  test("off and on again before the line was shown isn't having been told", async ({ page }) => {
    await page.clock.install();
    const net = await serveSite(page.context());
    await page.goto(`${SITE}/`);
    await ready(page);
    await (await openPrivacy(page)).click();
    await (await openPrivacy(page)).click();
    await page.reload();
    await expect(page.getByTestId("visit-notice")).toBeVisible({ timeout: pageLoadTimeout() });
    expect(net.counting()).toEqual([]);
  });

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
        const row = await openPrivacy(page);
        await expect(row).toHaveAttribute("aria-checked", "false");
        await expect(row).toBeDisabled();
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
    const row = await openPrivacy(page);
    await expect(row).toHaveAttribute("aria-checked", "false");
    await expect(row).toBeDisabled();
    await expect(row).toContainText(german["privacy.visitsStorage"]);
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
