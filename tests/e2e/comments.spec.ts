import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { commentsFixture } from "../../src/lab/commentsFixture";
import type { DiagramFile } from "../../src/model/types";
import { emulateTracker } from "./collab-tracker";
import {
  test,
  expect,
  emptyCanvasPoint,
  expectNoErrors,
  gotoCanvas,
  openShareChooser,
  pageLoadTimeout,
  waitForStableViewport,
} from "./fixtures";

// Review comments (docs/research/review-comments.md): conversations on parts of a diagram that travel in its file.
// The shop is made up; every name in it too.

const MOD = "ControlOrMeta";
const marker = (page: Page, id: string) => page.getByTestId(`comment-marker-${id}`);
const thread = (page: Page) => page.getByTestId("comment-thread");
const list = (page: Page) => page.getByTestId("comments-list");

async function openShop(page: Page, diagram: DiagramFile = commentsFixture()) {
  await gotoCanvas(page, "kafka-order-pipeline");
  await page.getByTestId("import-input").setInputFiles({
    name: "shop.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(diagram)),
  });
  await expect(page.getByTestId("diagram-title")).toHaveText("Corner shop");
  await expect(page.getByTestId("node-orders")).toBeVisible();
  await page.getByTestId("toast-dismiss").click();
  await waitForStableViewport(page);
}
const plainShop = (): DiagramFile => {
  const d = commentsFixture();
  delete d.comments;
  return d;
};
/** Writes in the open conversation; the first time, a name too. */
async function send(page: Page, text: string, name?: string) {
  await thread(page).getByTestId("comment-input").last().fill(text);
  if (name) await thread(page).getByTestId("comment-name").last().fill(name);
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(thread(page).getByTestId("comment-text").last()).toHaveText(text);
}
async function download(page: Page, start: () => Promise<void>): Promise<DiagramFile> {
  const [file] = await Promise.all([page.waitForEvent("download"), start()]);
  return JSON.parse(await readFile(await file.path(), "utf8")) as DiagramFile;
}

test("a comment from the menu, M or Ctrl+K; answer, change, delete, resolve and reopen it", async ({
  page,
  consoleErrors,
}) => {
  await openShop(page, plainShop());
  // Nothing is there until someone comments.
  await expect(page.getByTestId("rail-comments")).toHaveCount(0);
  await expect(page.getByTestId("comment-markers")).toHaveCount(0);

  await page.getByTestId("node-orders").click({ button: "right" });
  await page.getByTestId("context-menu-item-item.comment").click();
  await expect(thread(page).getByTestId("comment-title")).toHaveText("Orders");
  await expect(thread(page).getByTestId("comment-input")).toBeFocused();
  // Sent without a name: it asks, once.
  await page.keyboard.type("Is there a timeout?");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(thread(page).getByTestId("comment-name")).toBeFocused();
  await expect(thread(page).getByTestId("comment-name-note")).toHaveRole("alert");
  await page.keyboard.type("Mira");
  await page.keyboard.press("Enter");
  await expect(thread(page).getByTestId("comment-author")).toHaveText("Mira");
  await expect(marker(page, "orders")).toHaveAttribute("aria-label", "Orders: 1 open comment");
  await expect(page.getByTestId("rail-comments")).toHaveAttribute("aria-label", "Comments, 1 open");

  await expect(thread(page).getByTestId("comment-name")).toHaveCount(0);
  await send(page, "I'd say 2 seconds.");
  await thread(page).getByTestId("comment-edit").last().click();
  await expect(thread(page).getByTestId("comment-input").first()).toBeFocused();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.type("I'd say 3 seconds.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(thread(page).getByTestId("comment-text").last()).toHaveText("I'd say 3 seconds.");
  await expect(thread(page).getByTestId("comment-edited")).toHaveCount(1);

  await thread(page).getByTestId("comment-delete").last().click();
  await expect(thread(page).getByTestId("comment-message-deleted")).toHaveCount(1);
  await page.getByTestId("comments-undo").click();
  await expect(thread(page).getByTestId("comment-text").last()).toHaveText("I'd say 3 seconds.");

  await thread(page).getByTestId("comment-resolve").click();
  await expect(thread(page)).toHaveCount(0);
  await expect(marker(page, "orders")).toHaveCount(0);
  await page.getByTestId("rail-comments").click();
  await list(page).getByTestId("comment-row").click();
  await expect(thread(page).getByTestId("comment-resolved-by")).toContainText("Resolved by Mira");
  await thread(page).getByTestId("comment-resolve").click();
  await expect(marker(page, "orders")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(thread(page)).toHaveCount(0);
  await page.getByTestId("comments-list-close").click();

  // M on what's selected; with nothing selected, a place.
  await page.getByTestId("node-stock").click();
  await page.keyboard.press("m");
  await expect(thread(page).getByTestId("comment-title")).toHaveText("Stock");
  await page.keyboard.press("Escape");
  await expect(thread(page)).toHaveCount(0);
  await page.getByTestId("canvas-wrap").click({ position: await emptyCanvasPoint(page) });
  await page.keyboard.press(`${MOD}+k`);
  await page.getByTestId("command-input").fill("comment");
  await page
    .getByTestId("command-palette")
    .getByTestId(/canvas\.comment$/)
    .click();
  await expect(thread(page).getByTestId("comment-title")).toHaveText("A place on the canvas");
  await send(page, "Payments go here.");
  await expect(page.getByTestId("rail-comments-badge")).toHaveText("2");
  expectNoErrors(consoleErrors);
});

test("what's typed stays when the click goes elsewhere, and waits where it was", async ({ page }) => {
  await openShop(page, plainShop());
  await page.getByTestId("node-orders").click();
  await page.keyboard.press("m");
  await expect(thread(page).getByTestId("comment-input")).toBeFocused();
  await page.keyboard.type("Half a thou");
  await page.getByTestId("canvas-wrap").click({ position: await emptyCanvasPoint(page) });
  await expect(thread(page)).toHaveCount(0);
  await expect(marker(page, "orders")).toHaveAttribute("aria-label", "Orders: a comment you haven't sent");
  await marker(page, "orders").click();
  await expect(thread(page).getByTestId("comment-input")).toHaveValue("Half a thou");
  // A Live view and back doesn't lose it either.
  await page.keyboard.press("Escape");
  await page.getByTestId("live-toggle").click();
  await expect(marker(page, "orders")).toHaveCount(0);
  await page.getByTestId("mode-edit").click();
  await page.getByTestId("node-orders").click();
  await page.keyboard.press("m");
  await expect(thread(page).getByTestId("comment-input")).toHaveValue("Half a thou");
});

test("a deleted thing's comments stay in the list, and Undo puts them back; a copy starts without any", async ({
  page,
}) => {
  await openShop(page);
  await expect(marker(page, "orders")).toHaveText("2");
  await page.getByTestId("node-orders").click();
  await page.keyboard.press("Delete");
  await expect(marker(page, "orders")).toHaveCount(0);
  await page.getByTestId("comments-kept-show").click();
  await expect(list(page).getByTestId("comment-row")).toHaveCount(3);
  await expect(list(page).getByTestId("comment-row").first()).toContainText("(deleted)");
  await page.getByTestId("comments-show-all").click();
  await expect(list(page)).toContainText("Orders (deleted)");
  await page.getByTestId("comments-list-close").click();
  await page.keyboard.press(`${MOD}+z`);
  await expect(marker(page, "orders")).toHaveText("2");

  await page.getByTestId("node-orders").click();
  await page.keyboard.press(`${MOD}+d`);
  await expect(page.getByTestId(/^node-orders-/)).toBeVisible();
  await expect(page.getByTestId("rail-comments-badge")).toHaveText("7");
});

test("comments written by anyone are only text, and only their web addresses are links", async ({
  page,
  consoleErrors,
}) => {
  await openShop(page);
  await page.getByTestId("rail-comments").click();
  await list(page).getByTestId("comment-row").filter({ hasText: "Eve" }).click();
  await expect(thread(page).getByTestId("comment-author")).toHaveText("<b>Eve</b>");
  await expect(thread(page).getByTestId("comment-text")).toContainText("<img src=x onerror=alert(1)>");
  await expect(thread(page).getByTestId("comment-link")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await list(page).getByTestId("comment-row").filter({ hasText: "timeout" }).click();
  const link = thread(page).getByTestId("comment-link");
  await expect(link).toHaveAttribute("href", "https://example.com/timeouts");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expectNoErrors(consoleErrors);
});

test("the file carries comments, or leaves them out; links ask, embeds and pages say no", async ({ page }) => {
  await openShop(page);
  await openShareChooser(page);
  const whole = await download(page, () => page.getByTestId("share-option-file").click());
  expect(whole.comments).toHaveLength(8);
  await expect(page.getByTestId("toast")).toContainText("The file includes 10 comments.");
  await openShareChooser(page);
  const without = await download(page, () => page.getByTestId("share-option-file-without-comments").click());
  expect(without).not.toHaveProperty("comments");
  await expect(page.getByTestId("toast")).toContainText("Comments on the diagram were left out.");

  await openShareChooser(page);
  await page.getByTestId("share-public-toggle").click();
  await page.getByTestId("share-option-link").click();
  await expect(page.getByTestId("share-include-comments")).toBeChecked();
  await expect(page.getByTestId("share-link-copy")).toBeEnabled();
  const full = await page.getByTestId("share-link-url").inputValue();
  await page.getByTestId("share-include-comments").uncheck();
  await expect(page.getByTestId("share-link-copy")).toBeEnabled();
  const bare = await page.getByTestId("share-link-url").inputValue();
  expect(bare.length).toBeLessThan(full.length);
  // The choice holds on the way to a password link, which then has nothing left to ask.
  await page.getByTestId("share-link-password").click();
  await expect(page.getByTestId("password-link-dialog")).toBeVisible();
  await expect(page.getByTestId("share-include-comments")).toHaveCount(0);
  await page.keyboard.press("Escape");

  for (const option of ["share-option-html", "share-option-embed"]) {
    await openShareChooser(page);
    await page.getByTestId(option).click();
    await expect(page.getByTestId("comments-left-out")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("comments-left-out")).toHaveCount(0);
  }

  // A picture has neither the markers nor a word of what was said.
  await page.getByTestId("canvas-wrap").click({ button: "right", position: await emptyCanvasPoint(page) });
  await page.getByTestId("context-menu-item-canvas.export").click();
  await page.getByTestId("context-menu-item-export:image").click();
  await page.getByTestId("image-options-toggle").click();
  await page.getByTestId("image-format-svg").click();
  const [picture] = await Promise.all([page.waitForEvent("download"), page.getByTestId("image-export").click()]);
  const svg = await readFile(await picture.path(), "utf8");
  expect(svg).toContain("Orders DB");
  expect(svg).not.toMatch(/comment-marker|open comment|Mira/);

  const other = await page.context().newPage();
  await other.goto(bare);
  await expect(other.getByTestId("node-orders")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(other.getByTestId("rail-comments")).toHaveCount(0);
  await other.goto("about:blank");
  await other.goto(full);
  await expect(marker(other, "orders")).toHaveText("2", { timeout: pageLoadTimeout() });
});

test("keyboard alone, with names for screen readers", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("rail-comments").focus();
  await page.keyboard.press("Enter");
  await expect(list(page)).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Comments" })).toBeVisible();
  await list(page).getByTestId("comment-row").first().focus();
  await page.keyboard.press("Enter");
  await expect(thread(page).getByTestId("comment-input")).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Orders DB" })).toBeVisible();
  for (const testId of ["comment-thread", "comments-list", "comment-markers"]) {
    const { violations } = await new AxeBuilder({ page }).include(`[data-testid="${testId}"]`).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`)).toEqual([]);
  }
  await page.keyboard.press("Escape");
  await expect(list(page).getByTestId("comment-row").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("rail-comments")).toBeFocused();
});

test("from the list, a conversation stands beside it and never over it", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("rail-comments").click();
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((d) => (document.documentElement.dir = d), dir);
    for (const words of ["on call", "queue", "payment provider"]) {
      await list(page).getByTestId("comment-row").filter({ hasText: words }).click();
      await expect(thread(page)).toContainText(words);
      await waitForStableViewport(page);
      const [a, b] = await Promise.all([list(page).boundingBox(), thread(page).boundingBox()]);
      if (!a || !b) throw new Error("Not on screen");
      expect(b.x >= a.x + a.width || b.x + b.width <= a.x, `${dir}: ${words}`).toBe(true);
    }
  }
});

test("on a phone the conversation leaves what it's about in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openShop(page);
  await page.getByTestId("rail-comments").click();
  await list(page).getByTestId("comment-row").filter({ hasText: "queue" }).click();
  await expect(list(page)).toHaveCount(0);
  await waitForStableViewport(page);
  const [sheet, at] = await Promise.all([thread(page).boundingBox(), marker(page, "place").boundingBox()]);
  if (!sheet || !at) throw new Error("Not on screen");
  expect(at.y).toBeGreaterThan(sheet.y + sheet.height - 1);
  expect(at.y + at.height).toBeLessThan(780);
  expect(at.x).toBeGreaterThan(0);
  expect(at.x).toBeLessThan(390);
});

test("two people in a room answer at once, each under their name there", async ({ browser, context, page }) => {
  test.slow();
  const other = await browser.newContext();
  try {
    await emulateTracker([context, other]);
    await openShop(page);
    await page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
    await page.getByTestId("room-start-confirm").click({ timeout: pageLoadTimeout() });
    const link = await page.getByTestId("room-link").inputValue();
    await page.getByTestId("room-started-done").click();
    const guest = await other.newPage();
    await guest.goto(link);
    await guest.getByTestId("room-join-accept").click({ timeout: pageLoadTimeout() });
    await page.getByTestId("room-knock-admit").first().click({ timeout: pageLoadTimeout() });
    await expect(marker(guest, "orders")).toHaveText("2", { timeout: pageLoadTimeout() });
    for (const p of [page, guest]) {
      await expect(p.getByTestId("room-chip")).toHaveAttribute("data-peers", "1");
      await p.bringToFront();
      await marker(p, "place").click();
      // The room knows their names: nobody is asked again.
      await expect(thread(p).getByTestId("comment-name")).toHaveCount(0);
      await expect(thread(p).getByTestId("comment-as")).toContainText("Commenting as");
    }
    await thread(page).getByTestId("comment-input").fill("Kafka?");
    await thread(guest).getByTestId("comment-input").fill("A plain queue will do.");
    await Promise.all([page, guest].map((p) => thread(p).getByTestId("comment-send").click()));
    for (const p of [page, guest]) {
      await expect(thread(p).getByTestId("comment-text")).toHaveCount(3);
      await expect(thread(p)).toContainText("Kafka?");
      await expect(thread(p)).toContainText("A plain queue will do.");
      // Only their own can be changed.
      await expect(thread(p).getByTestId("comment-edit")).toHaveCount(1);
    }
  } finally {
    await other.close();
  }
});
