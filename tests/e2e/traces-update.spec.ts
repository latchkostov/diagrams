import type { Page } from "@playwright/test";
import { shopTraces } from "../../src/lab/shopTraces";
import { lastWeek, thisWeek } from "../../src/lab/newerShop";
import { MOD } from "./ai-helpers";
import { expect, expectNoErrors, gotoCanvas, publicExamples, savedCurrentDiagram, test } from "./fixtures";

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

const places = async (page: Page) =>
  Object.fromEntries((await savedCurrentDiagram(page)).nodes.map((n) => [n.id, [n.x, n.y]]));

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
  await expect(page.getByTestId("compare-row-nodes:catalog")).toContainText("Latency: 20.6 ms → 60 ms");
  await expect(page.getByTestId("compare-row-nodes:catalog")).toContainText("From 2,400 requests, 1,200 last time");
  await expect(page.getByTestId("compare-mark-reviews")).toHaveAttribute("data-status", "added");
  await expect(page.getByTestId("compare-mark-stock")).toHaveAttribute("data-status", "unseen");
  // What chance explains is listed and not marked.
  await expect(page.getByTestId("compare-row-close:nodes:payments")).toBeAttached();
  await expect(page.getByTestId("compare-pick-close:nodes:payments")).not.toBeChecked();
  await expect(page.getByTestId("compare-pick-nodes:stock")).not.toBeChecked();
  await expect(page.getByTestId("compare-pick-nodes:catalog")).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath("comparison.png") });

  // A new component's connections go with it.
  await page.getByTestId("compare-pick-nodes:reviews-database").uncheck();
  await expect(page.getByTestId("compare-pick-edges:reviews-reviews-database")).not.toBeChecked();
  await expect(page.getByTestId("compare-pick-group-new")).toHaveJSProperty("indeterminate", true);
  await page.getByTestId("compare-pick-nodes:orders").uncheck();
  const apply = page.getByTestId("traces-update-apply");
  const count = Number(/\d+/.exec(await apply.innerText())![0]);
  await apply.click();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText(`${count} changes taken over from`);
  await expect(page.getByTestId("node-reviews")).toBeVisible();
  await expect(page.getByTestId("node-reviews-database")).toHaveCount(0);

  const after = await savedCurrentDiagram(page);
  for (const [id, place] of Object.entries(before)) {
    const n = after.nodes.find((x) => x.id === id)!;
    expect([n.x, n.y]).toEqual(place);
  }
  expect(after.nodes.find((n) => n.id === "catalog")!.props!.latencyMs).toBe(60);
  expect(after.nodes.find((n) => n.id === "orders")!.props!.failureRate).toBe(0.019);
  expect(after.description).toMatch(/^Updated from 2,400 traces/);

  // One step back is all of it.
  await page.getByTestId("traces-update-undo").click();
  await expect(page.getByTestId("node-reviews")).toHaveCount(0);
  await expect
    .poll(async () => (await savedCurrentDiagram(page)).nodes.find((n) => n.id === "catalog")!.props!.latencyMs)
    .toBe(20.6);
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
  await expect(page.getByTestId("compare-row-nodes:catalog")).toBeAttached();
  // Escape leaves the diagram as it was.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("node-reviews")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});
