import {
  test,
  expect,
  gotoLive,
  gotoCanvas,
  pauseClock,
  savedDiagram,
  waitForSelectionSettled,
  waitForStableViewport,
  edgePoint,
  STORAGE_KEYS,
} from "./fixtures";
import stampede from "../../src/examples/cache-stampede.json" with { type: "json" };
import { installThreadVerification, waitForThreadVerification } from "./thread-verification";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { CacheTable } from "../../src/model/caching";
import type { DiagramFile } from "../../src/model/types";
import { staleCalloutFixture } from "../../src/lab/cachePurgeFixture";

async function originMenu(page: Page) {
  const at = await edgePoint(page, "fetch");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await page.getByTestId("context-menu-item-edge.simulation").hover();
}

for (const step of ["coalesce", "stale"] as const)
  test(`a confirmed ${step} action edits only its saved simulation; keyboard Undo restores it`, async ({ page }) => {
    await installThreadVerification(page);
    const diagram = step === "stale" ? staleCalloutFixture() : (structuredClone(stampede) as DiagramFile);
    await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
      key: STORAGE_KEYS.autosavePrefix + "cache-stampede",
      diagram,
    });
    await page.clock.install();
    await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1&sim=ttl-only");
    await pauseClock(page);
    const before = await savedDiagram(page);
    await page.getByTestId("live-play").click();
    const callout = page.getByTestId("trouble-callout"),
      action = page.getByTestId("trouble-action");
    for (let sample = 0; sample < 60; sample++) {
      await page.clock.runFor(500);
      if (!(await callout.count()) || (await callout.getAttribute("data-kind")) !== "cache-stampede") continue;
      await page.getByTestId("live-play").click();
      await waitForThreadVerification(page);
      if ((await action.getAttribute("data-action")) === "cache") break;
      await page.getByTestId("live-play").click();
    }
    await expect(callout).toHaveAttribute("data-kind", "cache-stampede");
    await expect(action).toHaveAttribute("data-action", "cache");
    const label = step === "coalesce" ? "One fetch per item" : "Serve stale while refreshing";
    await expect(action).toHaveText(label);
    // What the replay measured is beside the button, and a screen reader hears it with the button.
    const proof = page.getByTestId("trouble-proof");
    await expect(proof).toBeVisible();
    await expect(proof).toHaveText(/^Replaying this run with it: 1 fetch for the item at once, not \d+\.$/);
    await expect(action).toHaveAccessibleDescription(/^Replaying this run with it: 1 fetch for the item at once/);
    if (step === "stale") {
      const warning = page.getByTestId("trouble-stale-tradeoff");
      await expect(warning).toBeVisible();
      await expect(warning).toContainText("Readers may receive old data");
      // Compact placement keeps Apply, so its trade-off must retain visible text too.
      expect(await warning.evaluate((el) => getComputedStyle(el).clipPath)).toBe("none");
    }
    await expect(page.getByTestId("node-cache-cdn")).toContainText("Stampede");
    await expect(page.getByTestId("call-pill-fetch")).toContainText("fetches for one item");
    if (process.env.CDN_SHOTS) {
      mkdirSync(process.env.CDN_SHOTS, { recursive: true });
      await page.screenshot({ path: join(process.env.CDN_SHOTS, `${step}-callout.png`) });
    }
    await action.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("toast")).toContainText(`${label} in “TTL only”`);
    await page.clock.runFor(400);
    await expect
      .poll(async () => (await savedDiagram(page)).simulations?.[0].setup?.props?.cdn.cache)
      .toMatchObject({ rules: [{ id: "launch", policy: { coalesce: true } }, { id: "products" }] });
    if (step === "stale")
      expect(
        ((await savedDiagram(page)).simulations?.[0].setup?.props?.cdn.cache as CacheTable).rules[0].policy
          .staleWhileRevalidateMs,
      ).toBeGreaterThan(0);
    expect((await savedDiagram(page)).nodes).toEqual(before.nodes);
    await page.getByTestId("thread-fix-undo").focus();
    await page.keyboard.press("Enter");
    await page.clock.runFor(400);
    await expect.poll(async () => (await savedDiagram(page)).simulations?.[0].setup).toBeUndefined();
  });

/** The example's first run, cut to 20 s as in the lesson, paused at its start with the first check held back. */
async function openHeld(page: Page) {
  await installThreadVerification(page, true);
  const diagram = structuredClone(stampede) as DiagramFile;
  const run = diagram.simulations?.[0];
  if (!run) throw new Error("Expected the example's first run");
  run.durationMs = 20000;
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "cache-stampede",
    diagram,
  });
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1&sim=ttl-only");
  await pauseClock(page);
  await page.getByTestId("live-play").click();
}

async function playTo(page: Page, second: number) {
  const clock = page.getByTestId("live-clock");
  await expect(async () => {
    await page.clock.runFor(250);
    expect(parseFloat((await clock.textContent()) ?? "")).toBeGreaterThanOrEqual(second);
  }).toPass({ intervals: [0], timeout: 60_000 });
}

// A slow machine answers late. The check asked for at the warm-up's herd (1 s) holds the only slot, and the second herd
// (5.4 to 6.9 s) comes and goes meanwhile: the lesson then never offered its fix (CI run 51737919098).
test("an answer that comes after its herd still offers the fix, and it can be pressed when the run has ended", async ({
  page,
}) => {
  test.slow();
  await openHeld(page);
  const callout = page.getByTestId("trouble-callout"),
    action = page.getByTestId("trouble-action");
  await playTo(page, 5.6);
  await expect(callout).toHaveAttribute("data-kind", "cache-stampede");
  await expect(action).toHaveAttribute("data-action", "events");
  await playTo(page, 8);
  await expect(callout).not.toHaveAttribute("data-kind", "cache-stampede");
  await page.evaluate(() => window.__threadVerification?.release?.());
  await waitForThreadVerification(page);
  // The next herd asks again.
  await playTo(page, 11);
  await waitForThreadVerification(page);
  await expect(callout).toHaveAttribute("data-kind", "cache-stampede");
  await expect(action).toHaveAttribute("data-action", "cache");
  // The last one is still on when the run ends.
  await expect(async () => {
    await page.clock.runFor(1000);
    expect(await page.getByTestId("live-play").getAttribute("data-state")).toBe("done");
  }).toPass({ intervals: [0], timeout: 60_000 });
  await expect(action).toHaveAttribute("data-action", "cache");
  await action.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("toast")).toContainText("One fetch per item in “TTL only”");
});

test("verification settles only when the question that waited for the slot has its answer", async ({ page }) => {
  await openHeld(page);
  await playTo(page, 5.6);
  await page.getByTestId("live-play").click();
  // The warm-up's answer, then the one for the herd on screen. Read in the page: a round trip would hide the gap.
  const requested = await page.evaluate(async () => {
    const probe = window.__threadVerification;
    probe?.release?.();
    await probe?.whenSettled();
    return probe?.requested;
  });
  expect(requested).toBe(2);
  await expect(page.getByTestId("trouble-action")).toHaveAttribute("data-action", "cache");
});

test("the origin Simulation menu toggles its single storing rule in the saved run and supports Undo", async ({
  page,
}) => {
  const diagram = structuredClone(stampede);
  const cdn = diagram.nodes.find((n) => n.id === "cdn");
  if (!cdn?.props?.cache) throw new Error("Expected the public example's cache rules");
  cdn.props.cache.rules.splice(1);
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "cache-stampede",
    diagram,
  });
  await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1&sim=ttl-only");
  await waitForStableViewport(page);
  const before = await savedDiagram(page);
  await originMenu(page);
  await page.getByTestId("context-menu-item-edge.coalesce").click();
  await expect
    .poll(async () => (await savedDiagram(page)).simulations?.[0].setup?.props?.cdn.cache)
    .toMatchObject({ rules: [{ id: "launch", policy: { ttlMs: 5000, coalesce: true } }] });
  expect((await savedDiagram(page)).nodes).toEqual(before.nodes);
  await originMenu(page);
  await expect(page.getByTestId("context-menu-item-edge.coalesce")).toHaveText("Fetch per request");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await savedDiagram(page)).simulations?.[0].setup).toBeUndefined();
});

test("an origin with several storing rules opens the cache inspector instead of guessing a rule", async ({ page }) => {
  await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1");
  await waitForStableViewport(page);
  await originMenu(page);
  await expect(page.getByTestId("context-menu-item-edge.coalesce")).toHaveCount(0);
  await page.getByTestId("context-menu-item-edge.cache-rules").click();
  await expect(page.getByTestId("cache-add-rule")).toBeFocused();
  await expect(page.getByTestId("cache-rule-launch")).toBeVisible();
  await expect(page.getByTestId("cache-rule-products")).toBeVisible();
  await page.getByTestId("node-origin").click();
  await waitForSelectionSettled(page);
  await expect(page.getByTestId("dock-edit-properties")).toHaveAttribute("aria-expanded", "false");
});

test("One fetch per item is off by default, behind the expiry fold, and undoable", async ({ page }) => {
  await gotoCanvas(page, "cache-stampede");
  await page.getByTestId("node-cdn").click();
  await waitForSelectionSettled(page);
  await page.getByTestId("inspector-section-node-cache").click();
  await page.getByTestId("cache-rule-launch").click();
  await expect(page.getByTestId("cache-rule-launch-coalesce")).toBeHidden();
  await page.getByTestId("cache-rule-launch-expires-toggle").click();
  const toggle = page.getByTestId("cache-rule-launch-coalesce");
  await expect(toggle).not.toBeChecked();
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked();
  await expect
    .poll(async () => (await savedDiagram(page)).nodes.find((n) => n.id === "cdn")?.props?.cache)
    .toMatchObject({ rules: [{ policy: { ttlMs: 5000, coalesce: true } }, { id: "products" }] });
  await page.getByTestId("undo-button").click();
  await expect(toggle).not.toBeChecked();
  if (process.env.CDN_SHOTS)
    await page
      .getByTestId("inspector-cache")
      .screenshot({ path: join(process.env.CDN_SHOTS, "stampede-inspector.png") });
});

test("coalescing shows one real fetch with waiting shoppers during the herd", async ({ page }) => {
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1&sim=one-fetch");
  await pauseClock(page);
  await page.getByTestId("live-play").click();
  const pill = page.getByTestId("call-pill-fetch");
  for (let frame = 0; frame < 600; frame++) {
    await page.clock.runFor(16);
    if ((await pill.count()) && (await pill.textContent())?.includes("waiting")) break;
  }
  await expect(pill).toContainText(/1 fetch · \d+ waiting/);
  await expect(page.getByTestId("node-cache-cdn")).not.toContainText("Stampede");
  await page.getByTestId("live-play").click();
  if (process.env.CDN_SHOTS) {
    mkdirSync(process.env.CDN_SHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.CDN_SHOTS, "coalesced-waiters.png") });
  }
});

test("the inspector reads the running One fetch per item policy and toggles only that simulation", async ({ page }) => {
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "cache-stampede",
    diagram: stampede,
  });
  await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1&sim=one-fetch");
  await waitForStableViewport(page);
  const before = await savedDiagram(page);
  const cache = before.simulations?.[1].setup?.props?.cdn.cache as CacheTable | undefined;
  if (!cache) throw new Error("Expected the saved comparison's cache policy");
  const expected = structuredClone(cache);
  const launch = expected.rules.find((rule) => rule.id === "launch");
  if (!launch) throw new Error("Expected the launch rule in the saved comparison");
  launch.policy.coalesce = false;
  await originMenu(page);
  await page.getByTestId("context-menu-item-edge.cache-rules").click();
  await expect(page.getByTestId("cache-add-rule")).toBeFocused();
  await page.getByTestId("cache-rule-launch-expires-toggle").click();
  const toggle = page.getByTestId("cache-rule-launch-coalesce");
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  await expect.poll(async () => (await savedDiagram(page)).simulations?.[1].setup?.props?.cdn.cache).toEqual(expected);
  const after = await savedDiagram(page);
  expect(after.nodes).toEqual(before.nodes);
  expect(after.simulations?.[0]).toEqual(before.simulations?.[0]);
  const undo = page.getByTestId("undo-button");
  await expect(undo).toBeEnabled();
  await undo.focus();
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toBeChecked();
});
