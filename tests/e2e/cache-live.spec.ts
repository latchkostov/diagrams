import {
  test,
  expect,
  gotoCanvas,
  gotoLive,
  pauseClock,
  STORAGE_KEYS,
  openLiveNodeDetails,
  waitForSelectionSettled,
} from "./fixtures";
import { cacheFixture } from "../../src/lab/cacheFixture";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

test("Live shows the hit chip, cache hover, split latency and Inputs derivation", async ({ page }) => {
  const d = cacheFixture();
  d.nodes[1].props = {
    ...d.nodes[1].props,
    cache: {
      rules: [
        { id: "pages", label: "Pages", match: { types: ["*"] }, policy: { ttlMs: 1000, keys: 20, popularity: "even" } },
      ],
    },
  };
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    diagram: d,
  });
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&paused=1");
  await pauseClock(page);
  await page.getByTestId("live-play").click();
  await page.clock.runFor(3000);
  const chip = page.getByTestId("node-cache-cache");
  await expect(chip).toContainText("% hits");
  await expect(chip).toHaveAttribute("aria-label", /cacheable requests answered from the cache/);
  await page.getByTestId("live-play").click();
  await page.clock.resume();
  await openLiveNodeDetails(page, "cache", "cache");

  await expect(page.getByTestId("cache-readout")).toContainText("Requests kept away from \u2068Origin\u2069");
  await expect(page.getByTestId("cache-readout")).not.toContainText("hits over 10 s");
  await expect(page.getByTestId("cache-latency")).toContainText("At this cache");
  await expect(page.getByTestId("cache-latency")).toContainText("0 ms modelled lookup");
  const summary = page.getByTestId("hover-summary-cache");
  await expect(summary).toHaveText(/\d+% hits · \d+% offload · recent ≤10s/);
  await expect.poll(() => summary.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await expect(page.getByTestId("cache-readout")).not.toContainText("Recent window (up to 10 s)");
  await expect(page.getByTestId("cache-readout")).not.toContainText("recent ≤10s");
  await expect(page.getByTestId("cache-latency")).toContainText("since restart");
  await expect(page.getByTestId("cache-latency")).toContainText("Misses p95");
  await expect(page.getByTestId("cache-live-rule-pages")).toContainText(
    "answered here since restart (hit ratio) (expected \u206886%\u2069)",
  );
  if (process.env.CDN_SHOTS) {
    mkdirSync(process.env.CDN_SHOTS, { recursive: true });
    await chip.screenshot({ path: join(process.env.CDN_SHOTS, "chip.png") });
    await page.getByTestId("node-detail-cache").screenshot({ path: join(process.env.CDN_SHOTS, "hover.png") });
  }
  await page.keyboard.press("Escape");
  await page.getByTestId("live-capacity").click();
  await expect(page.getByTestId("cache-derivation-cache-pages")).toHaveText(
    "Pages: 200 requests/s, kept 1 s, over 20 items (Even) → 86% hits. 28/s reach Origin.",
  );
  await page.getByTestId("capacity-rate-source").fill("40");
  await page.getByTestId("capacity-rate-source").press("Enter");
  await expect(page.getByTestId("cache-derivation-cache-pages")).toHaveText(
    "Pages: 40 requests/s, kept 1 s, over 20 items (Even) → 64% hits. 14/s reach Origin.",
  );
});

test("in the inspector, how the hit ratio is worked out lines up with the sections around it", async ({ page }) => {
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    diagram: cacheFixture(),
  });
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("node-cache").click();
  await waitForSelectionSettled(page);
  const line = page.getByTestId("cache-derivation-cache").locator("p").first();
  await line.scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  const panel = (await page.getByTestId("inspector").boundingBox())!;
  const text = (await line.boundingBox())!;
  expect(text.x - panel.x).toBeGreaterThanOrEqual(12);
  expect(panel.x + panel.width - text.x - text.width).toBeGreaterThanOrEqual(12);
});
