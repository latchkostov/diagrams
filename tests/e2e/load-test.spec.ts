import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { runFakeK6, type FakeAnswer } from "../../src/loadtest/fakeK6";
import type { DiagramFile } from "../../src/model/types";
import { expect, gotoCanvas, gotoLab, gotoLive, pageLoadTimeout, savedDiagram, test } from "./fixtures";

// Load test with k6 (src/loadtest, docs/research/load-test.md): the script from the menu and the simulation editor, a
// results file played against, and settings taken over. The script itself is run by the unit tests, against a stand-in.

const EXAMPLE = "retry-storm";
const dialog = (page: Page) => page.getByTestId("load-test-dialog");
const ready = (page: Page) =>
  expect(page.getByTestId("load-test-status")).toHaveAttribute("data-ready", "true", { timeout: 40_000 });

async function openFromMenu(page: Page) {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-more-formats").click();
  await page.getByTestId("export-loadtest").click();
  await expect(dialog(page)).toBeVisible({ timeout: pageLoadTimeout() });
}

/** The results file of the script the dialog shows, with this answer to each request. */
async function resultsOf(page: Page, answer: FakeAnswer): Promise<string> {
  const shown = page.getByTestId("load-test-script");
  await expect(shown).toContainText("handleSummary", { timeout: pageLoadTimeout() });
  const env = new Proxy({} as Record<string, string>, {
    get: (_, name) => (String(name).startsWith("BASE_URL") ? "http://127.0.0.1:1" : "x"),
  });
  const { files } = runFakeK6((await shown.textContent()) ?? "", env, () => answer);
  return Object.entries(files).find(([name]) => name.endsWith(".json"))?.[1] ?? "";
}
async function chooseResults(page: Page, content: string) {
  await page.getByTestId("load-test-view-results").click();
  await page
    .getByTestId("load-test-file")
    .setInputFiles({ name: "x-results.json", mimeType: "application/json", buffer: Buffer.from(content) });
}

test("a simulation's script, previewed, copied and saved", async ({ page, context }, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await gotoCanvas(page, EXAMPLE);
  await openFromMenu(page);
  await expect(page.getByTestId("load-test-permission")).toBeVisible();
  await expect(page.getByTestId("load-test-size")).toContainText("300/s");
  const script = page.getByTestId("load-test-script");
  await expect(script).toContainText('import http from "k6/http";');
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("load-test-save").click()]);
  expect(file.suggestedFilename()).toBe(`${EXAMPLE}-load-test.js`);
  await file.saveAs(info.outputPath("script.js"));
  const saved = readFileSync(info.outputPath("script.js"), "utf8");
  expect(saved).toBe(await script.textContent());
  await page.getByTestId("load-test-copy").click();
  await expect
    // Windows gives the clipboard's line ends as its own.
    .poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n"))
    .toBe(saved);
  // Another simulation, another script.
  await page.getByTestId("load-test-simulation").selectOption({ index: 1 });
  await expect(script).not.toHaveText(saved);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("the simulation editor opens it for the simulation it shows", async ({ page }) => {
  await gotoLive(page, `./?view=canvas&example=${EXAMPLE}&live=1&paused=1`);
  await page.getByTestId("live-more").click();
  await page.getByTestId("live-edit-sims").click();
  await page.getByTestId("sim-panel-edit-three-quick-retries").click();
  await page.getByTestId("sim-panel-section-details-toggle").click();
  await page.getByTestId("sim-panel-load-test").click();
  await expect(page.getByTestId("load-test-script")).toBeVisible({ timeout: pageLoadTimeout() });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("sim-panel")).toBeVisible();
});

test("results are played against, and what they support is taken over in one step", async ({ page }) => {
  await gotoLab(page, "load-test", { state: "results" });
  await ready(page);
  await expect(page.getByTestId("load-test-s2-p50")).toHaveAttribute("data-difference", "higher");
  await expect(page.getByTestId("load-test-s2-rate")).toHaveAttribute("data-difference", "same");
  await expect(page.getByTestId("load-test-finding-slower")).toBeVisible();
  await expect(page.getByTestId("load-test-check-1")).toHaveAttribute("data-planned", "pass");
  await expect(page.getByTestId("load-test-check-1")).toHaveAttribute("data-measured", "fail");
  await expect(page.getByTestId("load-test-check-3")).toHaveAttribute("data-measured", "none");
  await expect(page.getByTestId("load-test-not-adopted-behind")).toBeVisible();
  await page.getByTestId("load-test-faults").check();
  await ready(page);
  await expect(page.getByTestId("load-test-check-1")).toHaveAttribute("data-planned", "fail");
});

// The worker loads what a cache, autoscaling and a fault need by itself: unit tests have it all loaded already.
test("a diagram with a cache is played and compared", async ({ page }) => {
  await gotoCanvas(page, "cache-stampede");
  await openFromMenu(page);
  await chooseResults(page, await resultsOf(page, { status: 200, ms: 30 }));
  await ready(page);
  await expect(page.getByTestId("load-test-s1-rate")).toHaveAttribute("data-difference", "same");
  await expect(page.getByTestId("load-test-play-failed")).toHaveCount(0);
});

test("faults in the timeline are played when they happened in the test too", async ({ page }) => {
  await gotoCanvas(page, EXAMPLE);
  await openFromMenu(page);
  await page.getByTestId("load-test-simulation").selectOption("three-quick-retries");
  await chooseResults(page, await resultsOf(page, { status: 503, ms: 30 }));
  await ready(page);
  const planned = page.getByTestId("load-test-s1-p95");
  const before = (await planned.textContent()) ?? "";
  await page.getByTestId("load-test-faults").check();
  await expect(planned).not.toHaveText(before, { timeout: 40_000 });
  await ready(page);
  await expect(page.getByTestId("load-test-play-failed")).toHaveCount(0);
});

/** A client and one service. */
const small: DiagramFile = {
  format: "diagrams/v2",
  title: "Small shop",
  planning: { revision: "p3-w1" },
  nodes: [
    { id: "web", stencil: "client.browser", label: "Shoppers", x: 0, y: 0 },
    { id: "api", stencil: "service.node", label: "Shop API", x: 320, y: 0, props: { concurrency: 20, latencyMs: 40 } },
  ],
  edges: [{ id: "e", from: "web", to: "api", kind: "sync", label: "GET /products" }],
  simulations: [
    {
      id: "day",
      title: "A day",
      traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 20, durationMs: 5000 } }],
    },
  ],
};
test("a results file dropped on the app is compared, and Undo takes the change back", async ({ page }) => {
  await gotoCanvas(page, EXAMPLE);
  await page.getByTestId("import-input").setInputFiles({
    name: "small.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(small)),
  });
  await expect(page.getByTestId("diagram-title")).toHaveText(small.title);
  await openFromMenu(page);
  const measured = await resultsOf(page, { status: 200, ms: 150 });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate((content) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([content], "small-results.json", { type: "application/json" }));
    const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2) ?? document.body;
    for (const type of ["dragenter", "dragover", "drop"])
      at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  }, measured);
  await expect(dialog(page)).toBeVisible({ timeout: pageLoadTimeout() });
  await ready(page);
  await expect(page.getByTestId("load-test-match")).toHaveCount(0);
  await expect(page.getByTestId("load-test-s1-p50")).toHaveAttribute("data-difference", "higher");
  await page.getByTestId("load-test-adopt-apply").click();
  // Played again with the new times: now they agree.
  await expect(page.getByTestId("load-test-s1-p50")).toHaveAttribute("data-difference", "same", { timeout: 40_000 });
  await expect(page.getByTestId("load-test-adopt-apply")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const latency = async () => (await savedDiagram(page)).nodes.find((n) => n.id === "api")?.props?.latencyMs;
  await expect.poll(latency).toBe(150);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(latency).toBe(40);
});

test("a file that isn't results says what it is", async ({ page }) => {
  await gotoLab(page, "load-test");
  await page.getByTestId("load-test-view-results").click();
  const choose = (text: string) =>
    page
      .getByTestId("load-test-file")
      .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await choose('{"metrics":{"secret":{"count":1}}}');
  await expect(page.getByTestId("load-test-problem")).toBeVisible();
  await expect(page.getByTestId("load-test-problem")).not.toContainText("secret");
  const head = { format: "livediagrams-load-test/1", simulation: { id: "day", title: "A day" } };
  await choose(JSON.stringify({ ...head, metrics: { http_reqs: { count: 100 } } }));
  await expect(page.getByTestId("load-test-other-simulation")).toContainText("A day");
});

for (const locale of ["en", "ar", "en-XA"])
  test.describe(`on a phone (${locale})`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 } });
    for (const state of ["script", "results"])
      test(`${state}: fits, with controls a finger can hit`, async ({ page }) => {
        await page.addInitScript((l) => localStorage.setItem("diagrams.locale", l), locale);
        await gotoLab(page, "load-test", { state });
        if (state === "results") await ready(page);
        else await expect(page.getByTestId("load-test-script")).toBeVisible();
        const wide = await dialog(page).evaluate((el) =>
          [el, ...el.querySelectorAll("*")]
            .filter((e) => e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1)
            .filter((e) => getComputedStyle(e).overflowX === "visible")
            .map((e) => e.outerHTML.slice(0, 120)),
        );
        expect(wide).toEqual([]);
        const controls = dialog(page).getByTestId(
          /^load-test-(simulation|view-|copy|save|another|adopt-apply|faults|dialog-close)/,
        );
        // Polled: the dialog grows a little while it opens.
        const small = () =>
          controls.evaluateAll((all) =>
            all
              .map((el) => ((el as HTMLInputElement).type === "checkbox" && el.closest("label")) || el)
              .filter((el) => el.getBoundingClientRect().height < 43.9)
              .map((el) => `${el.getBoundingClientRect().height} ${el.outerHTML.slice(0, 80)}`),
          );
        await expect.poll(small, { timeout: 5_000 }).toEqual([]);
      });
  });
