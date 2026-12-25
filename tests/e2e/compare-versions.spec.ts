import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { diagramToMermaid } from "../../src/interop/mermaid/write";
import { shopAfter, shopBefore } from "../../src/lab/compareFixture";
import { MOD, must, openAdvanced } from "./ai-helpers";
import { expect, expectNoErrors, gotoCanvas, savedCurrentDiagram, test, viewportTransform } from "./fixtures";

// File ▸ Compare versions… (src/compare): choosing the other version, reading and stepping through the changes, and
// leaving everything as it was.

const file = (name: string, text: string) => ({ name, mimeType: "application/json", buffer: Buffer.from(text) });
const OLDER = file("shop-last-week.diagram.json", JSON.stringify(shopBefore));

async function openShop(page: Page) {
  await page.addInitScript(() =>
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: undefined }),
  );
  await gotoCanvas(page, "new");
  await page.getByTestId("import-input").setInputFiles(file("shop.diagram.json", JSON.stringify(shopAfter)));
  await expect(page.getByTestId("node-invoices")).toBeVisible();
}

async function openChooser(page: Page) {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-compare").click();
  await expect(page.getByTestId("compare-chooser")).toBeVisible();
}

async function compareWithFile(page: Page, other = OLDER) {
  await openChooser(page);
  await page.getByTestId("compare-file-input").setInputFiles(other);
  await expect(page.getByTestId("compare-view")).toBeVisible();
}

test("shows what differs from a file, on the canvas and as a list, and can be swapped", async ({
  page,
  consoleErrors,
}) => {
  await openShop(page);
  await compareWithFile(page);
  await expect(page.getByTestId("compare-older")).toContainText("shop-last-week.diagram.json");
  await expect(page.getByTestId("compare-newer")).toContainText("Online shop (now)");
  await expect(page.getByTestId("compare-count-added")).toHaveText("2 added");
  await expect(page.getByTestId("compare-count-removed")).toHaveText("2 removed");
  await expect(page.getByTestId("compare-row-nodes:queue")).toContainText("Max deliveries: 3 → 5");
  // The removed cache is a ghost where it was; the added store and the changed connection are marked.
  const canvas = page.getByTestId("compare-canvas");
  await expect(canvas.getByTestId("node-cache")).toBeVisible();
  await expect(page.getByTestId("compare-mark-cache")).toHaveAttribute("data-status", "removed");
  await expect(page.getByTestId("compare-mark-invoices")).toHaveAttribute("data-status", "added");
  await expect(page.getByTestId("compare-mark-e-web-orders")).toHaveAttribute("data-status", "changed");

  // A move isn't a change until asked for.
  await expect(page.getByTestId("compare-row-nodes:web")).toHaveCount(0);
  await page.getByTestId("compare-moves").check();
  await expect(page.getByTestId("compare-row-nodes:web")).toBeVisible();
  await expect(page.getByTestId("compare-mark-web")).toHaveAttribute("data-status", "moved");

  await page.getByTestId("compare-swap").click();
  await expect(page.getByTestId("compare-newer")).toContainText("shop-last-week.diagram.json");
  await expect(page.getByTestId("compare-mark-cache")).toHaveAttribute("data-status", "added");
  await expect(page.getByTestId("compare-row-nodes:queue")).toContainText("Max deliveries: 5 → 3");
  expectNoErrors(consoleErrors);
});

test("steps through the changes by keyboard, and a mark on the canvas finds its row", async ({ page }) => {
  await openShop(page);
  await compareWithFile(page);
  const place = page.getByTestId("compare-place");
  await expect(place).toHaveText("10 changes");
  await page.keyboard.press("n");
  await expect(place).toHaveText("1 of 10");
  await expect(page.getByTestId("compare-row-nodes:invoices")).toHaveAttribute("aria-current", "true");
  await expect(page.getByTestId("compare-status")).toContainText("Invoices");
  await page.keyboard.press("n");
  await expect(page.getByTestId("compare-row-nodes:cache")).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("p");
  await page.keyboard.press("p");
  // Round to the last one, which isn't drawn: a simulation.
  await expect(page.getByTestId("compare-row-simulations:friday")).toHaveAttribute("aria-current", "true");
  await page.getByTestId("compare-pin-email").click();
  await expect(page.getByTestId("compare-row-nodes:email")).toHaveAttribute("aria-current", "true");
});

test("leaves the diagram, its history and the view exactly as they were", async ({ page, consoleErrors }) => {
  await openShop(page);
  await page.getByTestId("canvas-wrap").getByTestId("node-email").click();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-email")).toHaveCount(0);
  const before = await savedCurrentDiagram(page);
  const view = await viewportTransform(page);

  await compareWithFile(page);
  // Keys that edit the canvas, and a drag, do nothing here.
  await page.getByTestId("compare-canvas").getByTestId("node-orders").click();
  await page.keyboard.press("Delete");
  await page.keyboard.press(`${MOD}+z`);
  const box = must(await page.getByTestId("compare-canvas").getByTestId("node-orders").boundingBox(), "node");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 90, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("compare-canvas").getByTestId("node-orders")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("compare-view")).toHaveCount(0);

  expect(await savedCurrentDiagram(page)).toEqual(before);
  expect(await viewportTransform(page)).toBe(view);
  // One undo brings back what was deleted before the comparison: nothing came in between.
  await page.keyboard.press(`${MOD}+z`);
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-email")).toBeVisible();
  expectNoErrors(consoleErrors);
});

test("matches a Mermaid copy by name and says it's a guess", async ({ page }) => {
  await openShop(page);
  await openChooser(page);
  await page.getByTestId("compare-file-input").setInputFiles(file("broken.diagram.json", "{ not json"));
  await expect(page.getByTestId("compare-error")).toContainText("broken.diagram.json");
  const renamed = diagramToMermaid(shopBefore, { metadata: false });
  await page.getByTestId("compare-file-input").setInputFiles(file("shop.mmd", renamed));
  await expect(page.getByTestId("compare-view")).toBeVisible();
  await expect(page.getByTestId("compare-row-nodes:invoices")).toContainText("Invoices");
  await expect(page.getByTestId("compare-list")).toContainText("Basket cache");
});

test("offers the diagram as first opened and says when nothing differs", async ({ page }) => {
  await openShop(page);
  await openChooser(page);
  // Nothing was edited yet, so there's no earlier version to offer.
  await expect(page.getByTestId("compare-with-opened")).toHaveCount(0);
  await page.getByTestId("compare-file-input").setInputFiles(file("same.diagram.json", JSON.stringify(shopAfter)));
  await expect(page.getByTestId("compare-same")).toContainText("No differences");
  await page.getByTestId("compare-close").click();

  await page.getByTestId("canvas-wrap").getByTestId("node-email").click();
  await page.keyboard.press("Delete");
  await savedCurrentDiagram(page);
  await openChooser(page);
  await page.getByTestId("compare-with-opened").click();
  await expect(page.getByTestId("compare-older")).toContainText("as first opened");
  await expect(page.getByTestId("compare-mark-email")).toHaveAttribute("data-status", "removed");
});

test("copies the list as Markdown and saves the picture", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openShop(page);
  await compareWithFile(page);
  await page.getByTestId("compare-copy-markdown").click();
  await expect(page.getByTestId("toast")).toContainText("copied");
  // Windows' clipboard hands lines back with \r\n.
  const text = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
  expect(text).toContain("- Changed: **Paid orders** (Service Bus Queue)\n  - Max deliveries: 3 → 5");
  const download = page.waitForEvent("download");
  await page.getByTestId("compare-export-png").click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("online-shop-changes.png");
  expect(
    readFileSync(await saved.path())
      .subarray(1, 4)
      .toString(),
  ).toBe("PNG");
});

test("shows what one AI change did, from the conversation", async ({ page }) => {
  await openShop(page);
  await openAdvanced(page);
  await page.getByTestId("ai-request").fill("Add a refunds queue");
  await page
    .getByTestId("ai-reply")
    .fill(JSON.stringify([{ op: "add_node", kind: "Service Bus queue", label: "refunds", key: "q" }]));
  await page.getByTestId("ai-apply").click();
  await page.getByTestId("ai-turn-0-compare").click();
  await expect(page.getByTestId("compare-older")).toContainText("before this change");
  await expect(page.getByTestId("compare-count-added")).toHaveText("1 added");
  await expect(page.getByTestId("compare-list")).toContainText("refunds");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ai-turn-0-compare")).toBeFocused();

  // The same change, from the File menu.
  await openChooser(page);
  await page.getByTestId("compare-with-ai").click();
  await expect(page.getByTestId("compare-older")).toContainText("before the last AI edit");
  await expect(page.getByTestId("compare-count-added")).toHaveText("1 added");
});

test("compares with one of Your diagrams, the one edited last as the newer", async ({ page }) => {
  await openShop(page);
  const later = { ...shopBefore, title: "Shop, simpler" };
  await page.getByTestId("import-input").setInputFiles(file("simpler.diagram.json", JSON.stringify(later)));
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-cache")).toBeVisible();
  await openChooser(page);
  await page
    .getByTestId(/^compare-diagram-/)
    .first()
    .click();
  await expect(page.getByTestId("compare-older")).toContainText("Online shop");
  await expect(page.getByTestId("compare-newer")).toContainText("Shop, simpler (now)");
  await expect(page.getByTestId("compare-mark-cache")).toHaveAttribute("data-status", "added");
  await page.getByTestId("compare-another").click();
  await expect(page.getByTestId("compare-chooser")).toBeVisible();
});

test("compares with the file as last saved, read again from the device", async ({ page }) => {
  await page.addInitScript((text) => {
    const handle = {
      kind: "file",
      name: "shop.diagram.json",
      getFile: () => Promise.resolve(new File([text], "shop.diagram.json", { type: "application/json" })),
      queryPermission: () => Promise.resolve("granted"),
    };
    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: () => Promise.resolve([handle]),
    });
  }, JSON.stringify(shopAfter));
  await gotoCanvas(page, "new");
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-open").click();
  await page.getByTestId("canvas-wrap").getByTestId("node-email").click();
  await page.keyboard.press("Delete");
  await savedCurrentDiagram(page);
  await openChooser(page);
  await page.getByTestId("compare-with-saved").click();
  await expect(page.getByTestId("compare-older")).toContainText("as last saved");
  await expect(page.getByTestId("compare-mark-email")).toHaveAttribute("data-status", "removed");
});
