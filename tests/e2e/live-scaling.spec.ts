import type { Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import { autoscalingFixture } from "../../src/lab/autoscalingFixture";
import { cacheFixture } from "../../src/lab/cacheFixture";
import { holdChunk } from "./chunk";
import { openSurface, surfaceChunk } from "./lazy-surface-helpers";
import { test, expect, animationFrames, gotoCanvas, gotoLive, pauseClock, STORAGE_KEYS } from "./fixtures";

// The scaling policies (src/sim/scalingRuntime.ts) are a download of their own. Their loading, export and Retry when
// Live opens are lazy-surfaces.spec.ts's ("live.scaling"); here: when they load, and scaling turned on in Live.

// A download that fails is told with Retry, never left as an unhandled rejection.
let pageErrors: string[] = [];
test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
});
test.afterEach(() => expect(pageErrors).toEqual([]));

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
    // Only as far as the policy's first step up: every virtual second draws 60 frames, whatever the machine takes.
    for (let ran = 0; ran < 45_000 && (await badge(page, "desired")) <= 1; ran += 1000) await page.clock.runFor(1000);
    await expect(page.getByTestId("node-fleet-worker")).toBeVisible();
    await expect.poll(() => badge(page, "desired")).toBeGreaterThan(1);
  } finally {
    held.release();
  }
});

test("a download that fails as Live opens is told with Retry, and nothing else", async ({ page }) => {
  const held = await holdChunk(page, POLICIES);
  held.fail = true;
  held.release();
  await openSurface(page, "live.scaling");
  await expect(page.getByTestId("lazy-load-retry")).toHaveCount(1);
  await animationFrames(page);
  held.fail = false;
  await page.getByTestId("lazy-load-retry").click();
  await expect(page.getByTestId("live-controls")).toBeVisible();
  await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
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

test("a diagram that doesn't scale plays without waiting for them; an editor gets them in the background", async ({
  page,
}) => {
  await seed(page, fixedFixture());
  const held = await holdChunk(page, POLICIES);
  try {
    await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1`);
    await expect.poll(() => badge(page, "processed")).toBeGreaterThan(5);
    await expect.poll(held.requested).toBe(true);
    // Nothing waits for them, so a failure says nothing.
    held.fail = true;
    held.release();
    const before = await badge(page, "processed");
    await expect.poll(() => badge(page, "processed")).toBeGreaterThan(before);
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
  } finally {
    held.release();
  }
});

test("a read-only view of a diagram that doesn't scale never downloads them", async ({ page }) => {
  let requested = false;
  page.on("request", (r) => (requested ||= POLICIES.test(r.url())));
  await page.goto("./?embed=1&example=kafka-order-pipeline&live=1");
  await expect(page.getByTestId("live-controls")).toBeVisible();
  await expect
    .poll(async () => Number(await page.getByTestId("node-badge-gateway").getAttribute("data-processed")))
    .toBeGreaterThan(20);
  expect(requested).toBe(false);
});

async function turnScalingOn(page: Page) {
  await page.getByTestId("node-worker").click();
  if ((await page.getByTestId("inspector").getAttribute("data-collapsed")) === "1")
    await page.getByTestId("inspector-toggle").click();
  // By key: the live figures above move these as they come, even between a pointer's down and up.
  await page.getByTestId("dock-edit-properties").press("Enter");
  await page.getByTestId("inspector-section-node-simulation").press("Enter");
  await page.getByTestId("autoscaling-preset").selectOption("hpa-service");
}
const goesOn = async (page: Page) => {
  const before = await badge(page, "processed");
  await expect.poll(() => badge(page, "processed")).toBeGreaterThan(before);
  expect(await badge(page, "desired")).toBe(1);
};

test("scaling turned on in Live: the run goes on until the policies arrive, and Retry brings them", async ({
  page,
}) => {
  await seed(page, fixedFixture());
  const held = await holdChunk(page, POLICIES);
  try {
    await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&speed=8`);
    await turnScalingOn(page);
    await goesOn(page);
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    held.fail = true;
    held.release();
    await expect(page.getByTestId("lazy-load-retry")).toBeVisible();
    await goesOn(page);
    held.fail = false;
    await page.getByTestId("lazy-load-retry").click();
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    // The run took the change: the policy asks for more instances.
    await expect.poll(() => badge(page, "desired"), { timeout: 20_000 }).toBeGreaterThan(1);
  } finally {
    held.release();
  }
});

test("Undo brings a cache back in Live: the run goes on until the cache runtime arrives, and Retry brings it", async ({
  page,
}) => {
  const d = cacheFixture();
  d.nodes.push({ id: "worker", stencil: "generic.service", label: "Worker", x: 320, y: 300, props: {} });
  d.edges.push({ id: "work", from: "source", to: "worker", kind: "sync" });
  await seed(page, d);
  const held = await holdChunk(page, surfaceChunk("live.cache"));
  const processed = () => badge(page, "processed");
  const runs = async () => {
    const before = await processed();
    await expect.poll(processed).toBeGreaterThan(before);
  };
  try {
    await gotoCanvas(page, SLUG);
    await page.getByTestId("node-cache").click();
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("node-cache")).toHaveCount(0);
    await page.keyboard.press("l");
    await expect(page.getByTestId("live-controls")).toBeVisible();
    await runs();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("node-cache")).toBeVisible();
    await runs();
    held.fail = true;
    held.release();
    await expect(page.getByTestId("lazy-load-retry")).toBeVisible();
    await runs();
    held.fail = false;
    await page.getByTestId("lazy-load-retry").click();
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    // The run took the change (a new component restarts it), and the cache answers.
    await expect
      .poll(async () => Number(await page.getByTestId("node-badge-cache").getAttribute("data-processed")))
      .toBeGreaterThan(0);
    await runs();
  } finally {
    held.release();
  }
});

test("a simulation chosen before the policies are here: what runs goes on, and Retry starts the chosen one", async ({
  page,
}) => {
  const d = fixedFixture();
  const traffic = { node: "source", shape: { kind: "constant" as const, ratePerSec: 80, durationMs: 600_000 } };
  d.simulations = ["steady", "chosen"].map((id) => ({
    id,
    title: id,
    durationMs: 600_000,
    traffic: [{ id, ...traffic }],
  }));
  await seed(page, d);
  const held = await holdChunk(page, POLICIES);
  const picker = page.getByTestId("live-sim-picker");
  try {
    await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&sim=steady&speed=8`);
    await expect(picker).toHaveValue("steady");
    await turnScalingOn(page);
    await picker.selectOption("chosen");
    // Its run would scale: until it can, the picker shows what runs, which goes on as it was.
    await expect(picker).toHaveValue("steady");
    await goesOn(page);
    held.fail = true;
    held.release();
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(1);
    await expect(picker).toHaveValue("steady");
    await goesOn(page);
    held.fail = false;
    await page.getByTestId("lazy-load-retry").click();
    await expect(picker).toHaveValue("chosen");
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
    await expect.poll(() => badge(page, "desired"), { timeout: 20_000 }).toBeGreaterThan(1);
  } finally {
    held.release();
  }
});
