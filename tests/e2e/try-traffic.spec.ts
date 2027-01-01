import type { Page } from "@playwright/test";
import { encodeShare } from "../../src/interop/share";
import type { DiagramFile } from "../../src/model/types";
import { expectNoViolations } from "./a11y-helpers";
import { emulateTracker } from "./collab-tracker";
import { expect, expectNoErrors, gotoLive, pageLoadTimeout, STORAGE_KEYS, test } from "./fixtures";

// Inputs & capacity ▸ Try it in the simulation (docs/research/how-much-can-it-take.md): plays rising traffic in a worker
// and says at which setting it stopped holding. data-testid only.

/** Requests from a browser to an API that handles 100/s, unless `api` says otherwise. */
const shop = (ratePerSec: number, api: Record<string, unknown> = {}, collapsed?: true): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p3-w2" },
  title: "Known limit",
  groups: [{ id: "shop", label: "Shop", x: 340, y: 0, width: 420, height: 320, ...(collapsed && { collapsed }) }],
  nodes: [
    { id: "in", stencil: "client.browser", label: "Browser", x: 0, y: 100, props: { ratePerSec } },
    {
      id: "api",
      stencil: "service.go",
      label: "API",
      x: 400,
      y: 100,
      group: "shop",
      props: { replicas: 1, latencyMs: 100, jitter: 0, concurrency: 10, ...api },
    },
  ],
  edges: [{ id: "call", from: "in", to: "api" }],
});
/** At 45/s, 2× (90/s) fits and 2.5× (112.5/s) can't. */
const known = shop(45);
/** Any example's address: the known diagram takes its place, as an edit saved earlier would. */
const SLUG = "blocking-call";

const part = (page: Page, id: string) => page.getByTestId(`try-traffic-${id}`);
const start = (page: Page) => part(page, "start");
const status = (page: Page, value: string) =>
  expect(page.getByTestId("try-traffic")).toHaveAttribute("data-status", value, { timeout: pageLoadTimeout() });
/** Without the marks that keep a name in its own direction. */
const text = async (page: Page, id: string) => (await part(page, id).innerText()).replace(/[\u2068\u2069]/g, "");

async function openInputs(page: Page, diagram = known, query = "") {
  await page.addInitScript(({ key, d }) => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + SLUG,
    d: diagram,
  });
  await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&paused=1${query}`);
  await showInputs(page);
}
async function showInputs(page: Page) {
  const inputs = page.getByTestId("live-capacity");
  if (!(await inputs.isVisible())) await page.getByTestId("live-more").click();
  await inputs.click();
  await expect(start(page)).toBeVisible({ timeout: pageLoadTimeout() });
}
async function startRoom(page: Page): Promise<string> {
  await page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
  await expect(page.getByTestId("room-start-dialog")).toBeVisible({ timeout: pageLoadTimeout() });
  await page.getByTestId("room-start-confirm").click();
  const link = await page.getByTestId("room-link").inputValue();
  await page.getByTestId("room-started-done").click();
  return link;
}
/** Traffic so big that one setting takes a while: there's time to stop it. */
const slow: DiagramFile = {
  ...shop(4000, { replicas: 400, latencyMs: 90 }),
  simulations: [
    {
      id: "long",
      title: "A long day",
      scale: 1,
      durationMs: 60_000,
      traffic: [{ id: "t", node: "in", shape: { kind: "constant", ratePerSec: 4000, durationMs: 60_000 } }],
    },
  ],
};

test("measures the limit, says how it was seen, and plays it without changing the diagram", async ({
  page,
  consoleErrors,
}) => {
  await openInputs(page);
  await expect(page.getByTestId("try-traffic")).toHaveCount(0);
  await start(page).focus();
  await page.keyboard.press("Enter");
  await status(page, "done");
  // The one button, by another name: the keyboard stayed on it.
  await expect(start(page)).toBeFocused();
  await expect(start(page)).toHaveText("Try again");
  const result = await text(page, "result");
  expect(result).toContain("Measured: holds at 2×, not at 2.5×");
  expect(result).toContain("First to give way: API");
  expect(result).toContain("kept growing");
  expect(await text(page, "notes")).toContain("Nothing between 2× and 2.5× was played. Each run lasted 60 s");

  await page.keyboard.press("Tab");
  await expect(part(page, "play")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(part(page, "about")).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await text(page, "levels")).toMatch(/^1×: held\n2×: held twice\n2\.5×: didn't hold, twice\n4×: didn't hold$/);

  // Play opens that run as an unsaved simulation; the answer, still current, and the keyboard stay.
  await part(page, "play").press("Enter");
  await expect(page.getByTestId("live-sim-picker")).toHaveValue("traffic");
  await expect(page.getByTestId("live-sim-picker")).toContainText("(unsaved)");
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
  await expect(page.getByTestId("try-traffic")).toHaveAttribute("data-stale", "false");
  await expect(part(page, "result")).toContainText("Measured");
  await expect(part(page, "play")).toBeFocused();
  await page.getByTestId("capacity-close").click();
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-controls")).toHaveCount(0);
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  expectNoErrors(consoleErrors);
});

test("Stop and Esc end the runs and leave the panel open; closing it stops them too", async ({ page }) => {
  await openInputs(page, slow, "&sim=long");
  await start(page).click();
  await status(page, "running");
  await expect(part(page, "now")).toContainText("Now at", { timeout: pageLoadTimeout() });
  await expect(start(page)).toHaveText("Stop trying");
  await start(page).click();
  await expect(start(page)).toBeFocused();
  await expect(page.getByTestId("try-traffic")).not.toHaveAttribute("data-status", "running");
  await expect(part(page, "result")).not.toBeEmpty();

  await start(page).click();
  await status(page, "running");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("try-traffic")).not.toHaveAttribute("data-status", "running");
  await expect(page.getByTestId("capacity-panel")).toBeVisible();

  await start(page).click();
  await status(page, "running");
  await page.getByTestId("capacity-close").click();
  await showInputs(page);
  await expect(page.getByTestId("try-traffic")).not.toHaveAttribute("data-status", "running");
  // With nothing running, Esc closes the panel as before.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("capacity-panel")).toHaveCount(0);
});

test("a changed input marks the answer until it's changed back", async ({ page }) => {
  await openInputs(page);
  await start(page).click();
  await status(page, "done");
  const traffic = page.getByTestId("capacity-traffic-mult");
  await traffic.press("ArrowRight");
  await expect(part(page, "stale")).toBeVisible();
  await expect(part(page, "play")).toHaveAttribute("aria-disabled", "true");
  await part(page, "play").click({ force: true });
  await expect(page.getByTestId("live-sim-picker")).toHaveValue("");
  await traffic.press("ArrowLeft");
  await expect(part(page, "stale")).toHaveCount(0);
  await expect(part(page, "play")).toHaveAttribute("aria-disabled", "false");
});

test("names a component that can't be seen with its collapsed boundary, presenting too", async ({ page }) => {
  await openInputs(page, shop(45, {}, true));
  await start(page).click();
  await status(page, "done");
  expect(await text(page, "result")).toContain("First to give way: API, in Shop");
  await page.getByTestId("capacity-close").click();
  await page.getByTestId("present-toggle").click();
  await showInputs(page);
  expect(await text(page, "result")).toContain("First to give way: API, in Shop");
});

test("measures in a read-only view, where nothing unsaved can be played", async ({ page }) => {
  await gotoLive(page, `./?embed=1&live=1&paused=1#d=${await encodeShare(known)}`);
  await showInputs(page);
  await start(page).click();
  await status(page, "done");
  expect(await text(page, "result")).toContain("holds at 2×, not at 2.5×");
  await expect(part(page, "about")).toBeVisible();
  await expect(part(page, "play")).toHaveCount(0);
});

for (const [look, locale] of [
  ["light", "en"],
  ["dark", "ar"],
] as const)
  test(`fits a phone and passes axe (${look}, ${locale})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: look, reducedMotion: "reduce" });
    await page.addInitScript((code) => localStorage.setItem("diagrams.locale", code), locale);
    await page.setViewportSize({ width: 390, height: 800 });
    await openInputs(page);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await start(page).click();
    await status(page, "done");
    await part(page, "about").click();
    await part(page, "levels").scrollIntoViewIfNeeded();
    await expect(part(page, "levels")).toBeInViewport();
    const body = page.getByTestId("capacity-body");
    expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expectNoViolations(page, "capacity-panel");
  });

test("whoever follows someone's Live measures in their own browser, and hears who drives when they play it", async ({
  browser,
  context,
  page,
}) => {
  test.slow();
  const other = await browser.newContext();
  try {
    await emulateTracker([context, other]);
    await page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
      key: STORAGE_KEYS.autosavePrefix + SLUG,
      d: known,
    });
    await page.goto(`./?view=canvas&example=${SLUG}`);
    await expect(page.getByTestId("node-api")).toBeVisible({ timeout: pageLoadTimeout() });
    const link = await startRoom(page);
    const guest = await other.newPage();
    await guest.goto(link);
    await guest.getByTestId("room-join-accept").click();
    await page.getByTestId("room-knock-admit").first().click({ timeout: pageLoadTimeout() });
    await expect(guest.getByTestId("node-api")).toBeVisible({ timeout: pageLoadTimeout() });
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
    await guest.getByTestId("room-watch-offer").click({ timeout: pageLoadTimeout() });
    await expect(guest.getByTestId("room-chip")).toHaveAttribute("data-watch", "following", { timeout: 30_000 });
    await showInputs(guest);
    await start(guest).click();
    await status(guest, "done");
    expect(await text(guest, "result")).toContain("holds at 2×, not at 2.5×");
    await expect(guest.getByTestId("room-chip")).toHaveAttribute("data-watch", "following");
    // Like any other control that changes the shared run.
    await part(guest, "play").click();
    await expect(guest.getByTestId("room-driving")).toBeVisible();
    await expect(guest.getByTestId("live-sim-picker")).toHaveValue("");
    await expect(part(guest, "result")).toContainText("Measured");
    await expect(page.getByTestId("live-sim-picker")).toHaveValue("");
  } finally {
    await other.close();
  }
});
