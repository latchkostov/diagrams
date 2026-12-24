import type { Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import { autoscalingFixture } from "../../src/lab/autoscalingFixture";
import { holdChunk } from "./chunk";
import { openSurface, surfaceChunk } from "./lazy-surface-helpers";
import { test, expect, animationFrames, gotoCanvas, gotoLive, pauseClock, STORAGE_KEYS } from "./fixtures";

// The scaling policies (src/sim/scalingRuntime.ts) are a download of their own. Their loading, export and Retry when
// Live opens are lazy-surfaces.spec.ts's ("live.scaling"); here: when they load, and scaling turned on in Live.

const SLUG = "blocking-call";
const POLICIES = surfaceChunk("live.scaling");
const seed = (page: Page, diagram: DiagramFile) =>
  page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + SLUG,
    d: diagram,
  });
function fixedFixture() {
  const d = autoscalingFixture();
  d.nodes[1].props = { ...d.nodes[1].props, autoscaling: { mode: "off" } };
  return d;
}
const badge = async (page: Page, name: "processed" | "desired") =>
  Number(await page.getByTestId("node-badge-worker").getAttribute(`data-${name}`));
const ready = (page: Page) =>
  page.evaluate(() => window.__lazySurfaces?.states()["live.session"]?.state).then((state) => state === "loaded");

test("a run that scales waits for its policies before it starts, then starts instances", async ({ page }) => {
  await page.clock.install();
  const held = await holdChunk(page, POLICIES);
  try {
    await openSurface(page, "live.scaling");
    await expect.poll(held.requested).toBe(true);
    await expect(page.getByTestId("live.scaling-loading")).toHaveAttribute("aria-busy", "true");
    await animationFrames(page);
    await expect(page.getByTestId("live-controls")).toHaveCount(0);
    held.release();
    await expect(page.getByTestId("live-controls")).toBeVisible();
    await pauseClock(page);
    await page.getByTestId("live-play").click();
    await page.clock.runFor(45_000);
    await expect(page.getByTestId("node-fleet-worker")).toBeVisible();
    await expect.poll(() => badge(page, "desired")).toBeGreaterThan(1);
  } finally {
    held.release();
  }
});

test("the policies are here before Live opens on a diagram that scales", async ({ page }) => {
  await seed(page, autoscalingFixture());
  const arrived = page.waitForResponse((r) => POLICIES.test(r.url()));
  await gotoCanvas(page, SLUG);
  expect(await (await arrived).finished()).toBeNull();
  await expect.poll(() => ready(page)).toBe(true);
  // Offline from here: Live opens all the same.
  await page.route(POLICIES, (route) => route.abort("failed"));
  await page.keyboard.press("l");
  await expect(page.getByTestId("live-controls")).toBeVisible();
  await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
});

test("a diagram that doesn't scale never downloads them", async ({ page }) => {
  let requested = false;
  page.on("request", (r) => (requested ||= POLICIES.test(r.url())));
  await seed(page, fixedFixture());
  await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1`);
  await expect.poll(() => badge(page, "processed")).toBeGreaterThan(5);
  expect(requested).toBe(false);
});

test("scaling turned on in Live: the run goes on until the policies arrive, and Retry brings them", async ({
  page,
}) => {
  await seed(page, fixedFixture());
  const held = await holdChunk(page, POLICIES);
  try {
    await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&speed=8`);
    await page.getByTestId("node-worker").click();
    if ((await page.getByTestId("inspector").getAttribute("data-collapsed")) === "1")
      await page.getByTestId("inspector-toggle").click();
    await page.getByTestId("dock-edit-properties").click();
    await page.getByTestId("inspector-section-node-simulation").click();
    await expect(page.getByTestId("autoscaling-preset")).toBeVisible();
    held.fail = true;
    await page.getByTestId("autoscaling-preset").selectOption("hpa-service");
    await expect(page.getByTestId("lazy-load-retry")).toBeVisible();
    const before = await badge(page, "processed");
    await expect.poll(() => badge(page, "processed")).toBeGreaterThan(before);
    expect(await badge(page, "desired")).toBe(1);
    held.fail = false;
    held.release();
    await page.getByTestId("lazy-load-retry").click();
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    // The run took the change: the policy asks for more instances.
    await expect.poll(() => badge(page, "desired"), { timeout: 20_000 }).toBeGreaterThan(1);
  } finally {
    held.release();
  }
});
