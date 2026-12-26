import type { Page } from "@playwright/test";
import { shopTraces } from "../../src/lab/shopTraces";
import { lastWeek, thisWeek } from "../../src/lab/newerShop";
import { SHOP, systemTraces, type Call } from "../../src/lab/systemTraces";
import { expectNoViolations } from "./a11y-helpers";
import { MOD, must } from "./ai-helpers";
import { chunk, holdChunk, releaseAndEvaluate } from "./chunk";
import { expect, expectNoErrors, gotoCanvas, openExample, publicExamples, savedCurrentDiagram, test } from "./fixtures";

// Newer traces on the open diagram (docs/research/traces-update.md): the question, the comparison, taking changes over
// as one step, and everything a person made staying as it was. Selectors are data-testid only.

const LAST = lastWeek();
const THIS = thisWeek();
const file = (name: string, text: string) => ({ name, mimeType: "application/json", buffer: Buffer.from(text) });
const openFile = (page: Page, name: string, text: string) =>
  page.getByTestId("import-input").setInputFiles(file(name, text));

async function openShop(page: Page) {
  await gotoCanvas(page, "new");
  // Nothing to update on an empty canvas: no question.
  await openFile(page, "last-week.json", LAST);
  await expect(page.getByTestId("node-storefront")).toBeVisible();
  await expect(page.getByTestId("traces-update")).toHaveCount(0);
}

async function openNewer(page: Page) {
  await openFile(page, "this-week.json", THIS);
  await expect(page.getByTestId("traces-update")).toContainText("4 of the 5 services in");
  await page.getByTestId("traces-update-update").click();
  await expect(page.getByTestId("compare-view")).toBeVisible();
}

/** Traces of a few services, for the open diagram, by the menu. */
async function updateWith(page: Page, entry: Call) {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-import-from").click();
  await page.getByTestId("import-newer-traces").click();
  await page.getByTestId("traces-update-file").setInputFiles(file("some.json", systemTraces({ entry })));
  await expect(page.getByTestId("compare-view")).toBeVisible();
}

const propsOf = (d: Awaited<ReturnType<typeof savedCurrentDiagram>>, id: string) =>
  must(d.nodes.find((n) => n.id === id)?.props);
const places = async (page: Page) =>
  Object.fromEntries((await savedCurrentDiagram(page)).nodes.map((n) => [n.id, [n.x, n.y]]));

test("a delayed trace match cannot offer to update a different diagram", async ({ page }) => {
  await openShop(page);
  const matcher = chunk("match", "src/tracesUpdate/match.ts");
  const held = await holdChunk(page, matcher);
  try {
    await openFile(page, "this-week.json", THIS);
    await expect.poll(held.requested).toBe(true);
    const other = publicExamples[0];
    await openExample(page, other.slug);
    await expect(page.getByTestId("diagram-title")).toHaveText(other.title);
    await releaseAndEvaluate(page, matcher, held.release);
    await expect(page.getByTestId("traces-update")).toHaveCount(0);
    await expect(page.getByTestId("diagram-title")).toHaveText(other.title);
  } finally {
    held.release();
  }
});

test("a newer file is compared, and what's ticked is taken over as one step", async ({
  page,
  consoleErrors,
}, testInfo) => {
  await openShop(page);
  const before = await places(page);
  const logged: string[] = [];
  page.on("console", (m) => logged.push(m.text()));
  await openNewer(page);

  await expect(page.getByTestId("compare-newer")).toContainText("this-week.json");
  await expect(page.getByTestId("traces-update-covers")).toContainText("2,400 requests in 2,400 traces");
  await expect(page.getByTestId("compare-row-measured:nodes:catalog")).toContainText("Latency: 20.6 ms → 60 ms");
  await expect(page.getByTestId("compare-row-measured:nodes:catalog")).toContainText(
    "From 2,400 requests, 1,200 last time",
  );
  await expect(page.getByTestId("compare-mark-reviews")).toHaveAttribute("data-status", "added");
  await expect(page.getByTestId("compare-mark-stock")).toHaveAttribute("data-status", "unseen");
  // What chance explains is listed and not marked.
  await expect(page.getByTestId("compare-row-close:nodes:payments")).toBeAttached();
  await expect(page.getByTestId("compare-pick-close:nodes:payments")).not.toBeChecked();
  await expect(page.getByTestId("compare-pick-unseen:nodes:stock")).not.toBeChecked();
  await expect(page.getByTestId("compare-pick-measured:nodes:catalog")).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath("comparison.png") });

  // A new component's connections go with it.
  await page.getByTestId("compare-pick-new:nodes:reviews-database").uncheck();
  await expect(page.getByTestId("compare-pick-new:edges:reviews-reviews-database")).not.toBeChecked();
  await expect(page.getByTestId("compare-pick-group-new")).toHaveJSProperty("indeterminate", true);
  await page.getByTestId("compare-pick-measured:nodes:orders").uncheck();
  const apply = page.getByTestId("traces-update-apply");
  const count = Number(must(/\d+/.exec(await apply.innerText()))[0]);
  await apply.click();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText(`${count} changes taken over from`);
  await expect(page.getByTestId("node-reviews")).toBeVisible();
  await expect(page.getByTestId("node-reviews-database")).toHaveCount(0);

  const after = await savedCurrentDiagram(page);
  for (const [id, place] of Object.entries(before)) {
    const n = must(after.nodes.find((x) => x.id === id));
    expect([n.x, n.y]).toEqual(place);
  }
  expect(propsOf(after, "catalog").latencyMs).toBe(60);
  expect(propsOf(after, "orders").failureRate).toBe(0.019);
  expect(after.description).toMatch(/^Updated from 2,400 traces/);

  // One step back is all of it.
  await page.getByTestId("traces-update-undo").click();
  await expect(page.getByTestId("node-reviews")).toHaveCount(0);
  await expect.poll(async () => propsOf(await savedCurrentDiagram(page), "catalog").latencyMs).toBe(20.6);
  expect(logged.filter((text) => /reviews|storefront|this-week/.test(text))).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("New diagram draws the file on its own", async ({ page }) => {
  await openShop(page);
  await openFile(page, "this-week.json", THIS);
  await page.getByTestId("traces-update-new").click();
  await expect(page.getByTestId("traces-update")).toHaveCount(0);
  await expect(page.getByTestId("node-reviews")).toBeVisible();
  await expect(page.getByTestId("node-stock")).toHaveCount(0);
});

test("a file of another system opens as before, and the same file again has nothing to take over", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-import-from").click();
  await page.getByTestId("import-newer-traces").click();
  // Something else than traces is refused without a word of what's in it.
  await page.getByTestId("traces-update-file").setInputFiles(file("notes.json", '{"secret-name": 1}'));
  await expect(page.getByTestId("traces-update-error")).toContainText("holds no traces");
  await expect(page.getByTestId("traces-update-error")).not.toContainText("secret-name");
  await page.getByTestId("traces-update-file").setInputFiles(file("last-week.json", LAST));
  await expect(page.getByTestId("compare-same")).toContainText("Nothing to take over");
  await expect(page.getByTestId("traces-update-apply")).toHaveCount(0);
  await page.getByTestId("compare-close").click();

  await gotoCanvas(page, publicExamples[0].slug);
  await openFile(page, "traces.json", shopTraces());
  await expect(page.getByTestId("diagram-title")).toHaveText("storefront and 4 more services");
});

test("matches can be corrected, by keyboard too", async ({ page, consoleErrors }) => {
  await openShop(page);
  await page.keyboard.press(`${MOD}+k`);
  await page.getByTestId("command-input").fill("newer traces");
  await page.getByTestId("command-item-action:file.newer-traces").click();
  await page.getByTestId("traces-update-file").setInputFiles(file("this-week.json", THIS));
  await expect(page.getByTestId("compare-view")).toBeVisible();
  await page.getByTestId("traces-update-matches").focus();
  await page.keyboard.press("Enter");
  const list = page.getByTestId("traces-update-match-list");
  await expect(list).toBeVisible();
  // New names come first.
  const first = page.getByTestId("traces-update-match-0");
  await expect(first).toHaveValue("new");
  await first.selectOption("out");
  await expect(first).toHaveValue("out");
  await page.getByTestId("traces-update-changes").click();
  await expect(page.getByTestId("compare-row-measured:nodes:catalog")).toBeAttached();
  // Escape leaves the diagram as it was.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("node-reviews")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});

test("a renamed service is suggested, and keeps its place and name once a person says so", async ({ page }) => {
  await openShop(page);
  const entry = JSON.parse(JSON.stringify(SHOP).replace('"payments","ms":40', '"billing","ms":90')) as typeof SHOP;
  await openFile(page, "renamed.json", systemTraces({ entry, seed: 3 }));
  await page.getByTestId("traces-update-update").click();
  await expect(page.getByTestId("traces-update-hint")).toContainText(/Is \W*billing\W* in the traces your \W*payments/);
  await expect(page.getByTestId("compare-row-new:nodes:billing")).toBeAttached();
  await page.getByTestId("traces-update-same").click();
  await expect(page.getByTestId("traces-update-hint")).toHaveCount(0);
  await expect(page.getByTestId("compare-row-new:nodes:billing")).toHaveCount(0);
  await expect(page.getByTestId("compare-row-measured:nodes:payments")).toContainText("Latency: 40.3 ms → 90");
  await page.getByTestId("traces-update-apply").click();
  await expect(page.getByTestId("node-payments")).toBeVisible();
  await expect(page.getByTestId("node-billing")).toHaveCount(0);
});

test("a tick on a measurement never becomes a removal", async ({ page }) => {
  await openShop(page);
  await openNewer(page);
  const measured = page.getByTestId("compare-pick-measured:nodes:catalog");
  await measured.uncheck();
  await measured.check();
  await page.getByTestId("traces-update-matches").click();
  const index = await page
    .getByTestId(/^traces-update-match-\d+$/)
    .evaluateAll((all) => all.findIndex((x) => x.dataset.part === "catalog"));
  await page.getByTestId(`traces-update-match-${index}`).selectOption("out");
  await page.getByTestId("traces-update-changes").click();
  await expect(measured).toHaveCount(0);
  await expect(page.getByTestId("compare-pick-unseen:nodes:catalog")).not.toBeChecked();
  await page.getByTestId("traces-update-apply").click();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("node-catalog")).toBeVisible();
});

test("closes with the canvas its diagram is on", async ({ page, consoleErrors }) => {
  await openShop(page);
  await page.getByTestId("view-gallery").click();
  await expect(page.getByTestId("gallery-view")).toBeVisible();
  await page.getByTestId("view-canvas").click();
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-catalog")).toBeVisible();
  await openNewer(page);
  await page.goBack();
  await expect(page).toHaveURL(/view=gallery/);
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await page.goForward();
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-catalog")).toBeVisible();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});

test("a removal says what goes with it, and what something else needs can't be ticked", async ({ page }) => {
  await gotoCanvas(page, "api-route-table");
  await updateWith(page, { to: "Tracking", calls: [{ to: "Pricing" }] });
  await expect(page.getByTestId("compare-row-unseen:nodes:labels")).toContainText(
    /Also leaves the route table of \W*API gateway/,
  );
  await page.getByTestId("compare-pick-unseen:nodes:labels").check();
  await page.getByTestId("traces-update-apply").click();
  await expect(page.getByTestId("node-labels")).toHaveCount(0);
  const { edges, nodes } = await savedCurrentDiagram(page);
  expect(edges.some((e) => e.id === "to-labels")).toBe(false);
  expect(JSON.stringify(nodes)).not.toContain("to-labels");

  await gotoCanvas(page, "autoscaling-basics");
  await updateWith(page, { to: "Thumbnail workers" });
  const topic = page.getByTestId("compare-pick-unseen:nodes:render-requests");
  await expect(topic).toBeDisabled();
  await expect(page.getByTestId("compare-row-unseen:nodes:render-requests")).toContainText(
    /Can't be removed while the scaling of \W*Poster workers\W* depends on it/,
  );
  // With what scales by it, it can go.
  await page.getByTestId("compare-pick-unseen:nodes:render-workers").check();
  await expect(topic).toBeEnabled();
  await topic.check();
  await page.getByTestId("compare-pick-unseen:nodes:render-workers").uncheck();
  await expect(topic).not.toBeChecked();
  await expect(topic).toBeDisabled();
});

for (const theme of ["light", "dark"] as const)
  test.describe(theme, () => {
    test.use({ colorScheme: theme, reducedMotion: "reduce" });
    test("has no accessibility violations", async ({ page }) => {
      await openShop(page);
      await openFile(page, "this-week.json", THIS);
      await expect(page.getByTestId("traces-update-update")).toBeVisible();
      await expectNoViolations(page, "traces-update");
      await page.getByTestId("traces-update-update").click();
      await expect(page.getByTestId("compare-pin-reviews")).toBeVisible();
      // The drawing fades what stays the same, as Compare versions does.
      await expectNoViolations(page, "compare-side");
      await page.getByTestId("traces-update-matches").click();
      await expectNoViolations(page, "compare-side");
    });
  });

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("every button, box and menu is large enough to touch, and nothing is cut off", async ({ page }) => {
    await gotoCanvas(page, "new");
    await openFile(page, "last-week.json", LAST);
    await expect(page.getByTestId("diagram-title").first()).toContainText("last week");
    await openFile(page, "this-week.json", THIS);
    await page.getByTestId("traces-update-update").tap();
    const view = page.getByTestId("compare-view");
    const small = () =>
      view.evaluate((el) =>
        [...el.querySelectorAll<HTMLElement>("button, label:has(input), select")]
          .filter((x) => x.checkVisibility() && !x.dataset.testid?.startsWith("compare-pin-"))
          .map((x) => ({ x, box: x.getBoundingClientRect() }))
          .filter(({ box }) => box.width < 44 || box.height < 44)
          .map(({ x, box }) => `${x.dataset.testid ?? x.tagName} ${box.width}×${box.height}`),
      );
    await expect(page.getByTestId("compare-list")).toBeVisible();
    expect(await small()).toEqual([]);
    await page.getByTestId("traces-update-matches").tap();
    await expect(page.getByTestId("traces-update-match-list")).toBeVisible();
    expect(await small()).toEqual([]);
    expect(await view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });
});
