import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { commentsFixture } from "../../src/lab/commentsFixture";
import { decodeShare, SHARE_PARAM } from "../../src/interop/share";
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
  waitForAutosave,
  waitForStableViewport,
} from "./fixtures";
import { everythingStored } from "./stored";

// Review comments (docs/research/review-comments.md): conversations on parts of a diagram that travel in its file.
// The shop is made up; every name in it too.

const MOD = "ControlOrMeta";
const marker = (page: Page, id: string) => page.getByTestId(`comment-marker-${id}`);
const thread = (page: Page) => page.getByTestId("comment-thread");
const list = (page: Page) => page.getByTestId("comments-list");
/** A name as sentences have it: kept apart, so that no name can turn the rest around. */
const named = (name: string) => `\u2068${name}\u2069`;
const boxOf = async (at: Locator) => {
  const box = await at.boundingBox();
  if (!box) throw new Error("Not on screen");
  return box;
};
const apart = async (a: Locator, b: Locator) => {
  const [p, q] = [await boxOf(a), await boxOf(b)];
  return p.x >= q.x + q.width || q.x >= p.x + p.width || p.y >= q.y + q.height || q.y >= p.y + p.height;
};

async function openShop(
  page: Page,
  diagram: DiagramFile = commentsFixture(),
  shows?: string,
  said: (toast: Locator) => Promise<void> = async () => {},
) {
  await gotoCanvas(page, "kafka-order-pipeline");
  await page.getByTestId("import-input").setInputFiles({
    name: "shop.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(diagram)),
  });
  await expect(page.getByTestId("diagram-title")).toHaveText("Corner shop");
  await expect(page.getByTestId(shows ?? "node-orders")).toBeVisible();
  await said(page.getByTestId("toast"));
  await page.getByTestId("toast-dismiss").click();
  await waitForStableViewport(page);
}
const plainShop = (): DiagramFile => {
  const d = commentsFixture();
  delete d.comments;
  return d;
};
async function startRoom(page: Page): Promise<string> {
  await page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
  await page.getByTestId("room-start-confirm").click({ timeout: pageLoadTimeout() });
  const link = await page.getByTestId("room-link").inputValue();
  await page.getByTestId("room-started-done").click();
  return link;
}
async function joinRoom(host: Page, guest: Page, link: string): Promise<Page> {
  await guest.goto(link);
  await guest.getByTestId("room-join-accept").click({ timeout: pageLoadTimeout() });
  await host.getByTestId("room-knock-admit").first().click({ timeout: pageLoadTimeout() });
  await expect(marker(guest, "orders")).toHaveText("2", { timeout: pageLoadTimeout() });
  return guest;
}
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
  // Characters nobody sees are nothing to send.
  for (const nothing of ["\u200b", "\u202e", "\u2800"]) {
    await thread(page).getByTestId("comment-input").fill(nothing);
    await expect(thread(page).getByTestId("comment-send")).toBeDisabled();
    await page.keyboard.press(`${MOD}+Enter`);
    await expect(thread(page).getByTestId("comment-name-note")).not.toHaveRole("alert");
    await expect(thread(page).getByTestId("comment-message")).toHaveCount(0);
  }
  await thread(page).getByTestId("comment-input").fill("");
  await page.keyboard.type("Is there a timeout?");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(thread(page).getByTestId("comment-name")).toBeFocused();
  await expect(thread(page).getByTestId("comment-name-note")).toHaveRole("alert");
  await page.keyboard.type("Mira");
  await page.keyboard.press("Enter");
  await expect(thread(page).getByTestId("comment-author")).toHaveText("Mira");
  await expect(marker(page, "orders")).toHaveAttribute("aria-label", `${named("Orders")}: 1 open comment`);
  await expect(page.getByTestId("rail-comments")).toHaveAttribute("aria-label", "Comments, 1 open");

  await expect(thread(page).getByTestId("comment-name")).toHaveCount(0);
  await send(page, "I'd say 2 seconds.");
  await thread(page).getByTestId("comment-edit").last().click();
  await expect(thread(page).getByTestId("comment-input").first()).toBeFocused();
  await thread(page).getByTestId("comment-input").first().fill("\u200b");
  await expect(thread(page).getByTestId("comment-send").first()).toBeDisabled();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.type("I'd say 3 seconds.");
  await page.keyboard.press(`${MOD}+Enter`);
  await expect(thread(page).getByTestId("comment-text").last()).toHaveText("I'd say 3 seconds.");
  await expect(thread(page).getByTestId("comment-edited")).toHaveCount(1);

  await thread(page).getByTestId("comment-delete").last().click();
  await expect(thread(page).getByTestId("comment-message-deleted")).toHaveCount(1);
  await page.getByTestId("comments-undo").click();
  await expect(thread(page).getByTestId("comment-text").last()).toHaveText("I'd say 3 seconds.");

  // A button that gives way to a field gives it the keyboard.
  await thread(page).getByTestId("comment-rename").click();
  await expect(thread(page).getByTestId("comment-name")).toBeFocused();
  await expect(thread(page).getByTestId("comment-name")).toHaveValue("Mira");
  await thread(page).getByTestId("comment-another").click();
  await expect(thread(page).getByTestId("comment-input").last()).toBeFocused();
  await expect(thread(page).getByTestId("comment-input")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await marker(page, "orders").click();

  await thread(page).getByTestId("comment-resolve").click();
  await expect(thread(page)).toHaveCount(0);
  await expect(marker(page, "orders")).toHaveCount(0);
  await page.getByTestId("rail-comments").click();
  await list(page).getByTestId("comment-row").click();
  await expect(thread(page).getByTestId("comment-resolved-by")).toContainText(`Resolved by ${named("Mira")}`);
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
  await expect(marker(page, "orders")).toHaveAttribute("aria-label", `${named("Orders")}: a comment you haven't sent`);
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
  await expect(list(page)).toContainText(`${named("Orders")} (deleted)`);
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
    const guest = await joinRoom(page, await other.newPage(), await startRoom(page));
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

test("a marker covers neither the description's sign nor what Checks found, in both directions", async ({ page }) => {
  const shop = JSON.parse(
    await readFile("tests/fixtures/checks/checkout-shortcuts.diagram.json", "utf8"),
  ) as DiagramFile;
  shop.title = "Corner shop";
  shop.nodes = shop.nodes.map((n) => (n.id === "billing" ? { ...n, description: "Sends the invoices." } : n));
  shop.comments = [
    { id: "t-1", target: "billing", messages: [{ id: "m-1", time: "2026-11-02T09:00:00.000Z", text: "Whose is it?" }] },
    {
      id: "t-2",
      target: "billing-db",
      messages: [{ id: "m-2", time: "2026-11-02T10:00:00.000Z", text: "Why not ask?" }],
    },
  ];
  await openShop(page, shop);
  await page.getByTestId("checks-count").click();
  await expect(page.getByTestId("check-marker-billing")).toBeVisible();
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((d) => (document.documentElement.dir = d), dir);
    // Drawn again with the direction.
    await page.getByTestId("zoom-out-button").click();
    await waitForStableViewport(page);
    for (const at of ["billing", "billing-db"]) {
      for (const other of ["check-marker-billing", "check-marker-billing-db"])
        if (await page.getByTestId(other).isVisible())
          expect(await apart(marker(page, at), page.getByTestId(other)), `${dir}: ${at} and ${other}`).toBe(true);
    }
    expect(await apart(marker(page, "billing"), page.getByTestId("node-billing")), dir).toBe(true);
  }
});

test("far out, markers are dots; the list leaves the zoom controls free", async ({ page }) => {
  await openShop(page);
  const before = await boxOf(marker(page, "db"));
  expect(before.width).toBeGreaterThanOrEqual(26);
  await page.getByTestId("rail-comments").click();
  await expect(list(page)).toBeVisible();
  expect(await apart(list(page), page.getByTestId("zoom-out-button"))).toBe(true);
  const at = await emptyCanvasPoint(page);
  const pane = await boxOf(page.getByTestId("canvas-wrap"));
  await page.mouse.move(pane.x + at.x, pane.y + at.y);
  await page.keyboard.down("Control");
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, 120);
        return (await boxOf(marker(page, "db"))).width;
      },
      { intervals: [50] },
    )
    .toBeLessThan(14);
  await page.keyboard.up("Control");
  await waitForStableViewport(page);
  await marker(page, "db").click();
  await expect(thread(page).getByTestId("comment-title")).toHaveText("Orders DB");
});

test("a comment whose component was deleted before it was sent isn't lost", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openShop(page, plainShop());
  const write = async (id: string, text: string) => {
    await page.getByTestId(`node-${id}`).click();
    await page.keyboard.press("m");
    await expect(thread(page).getByTestId("comment-input")).toBeFocused();
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
    await page.getByTestId(`node-${id}`).click();
    await page.keyboard.press("Delete");
    await expect(page.getByTestId(`node-${id}`)).toHaveCount(0);
    await expect(marker(page, id)).toHaveCount(0);
    await page.getByTestId("rail-comments").click();
    await list(page).getByTestId("comment-row-draft").click();
    await expect(thread(page).getByTestId("comment-lost")).toBeVisible();
    await expect(thread(page).getByTestId("comment-input")).toHaveValue(text);
  };
  await write("stock", "Which warehouse?");
  await expect(thread(page).getByTestId("comment-title")).toHaveText(`${named("Stock")} (deleted)`);
  await thread(page).getByTestId("comment-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Which warehouse?");
  await thread(page).getByTestId("comment-name").fill("Mira");
  await thread(page).getByTestId("comment-send").click();
  await expect(thread(page).getByTestId("comment-title")).toHaveText("The whole diagram");
  await expect(thread(page).getByTestId("comment-text")).toHaveText("Which warehouse?");
  await page.keyboard.press("Escape");
  await page.getByTestId("comments-list-close").click();

  await write("db", "How big?");
  await thread(page).getByTestId("comment-discard").click();
  await expect(thread(page)).toHaveCount(0);
  await expect(list(page).getByTestId("comment-row-draft")).toHaveCount(0);
  await expect(list(page).getByTestId("comment-row")).toHaveCount(1);
});

for (const duringCopy of [false, true])
  test(
    duringCopy
      ? "a comment draft survives an import that finishes during the first edit of an example"
      : "a comment being written stays with a diagram when it becomes a copy, and when others are opened",
    async ({ page }) => {
      await gotoCanvas(page, "kafka-order-pipeline");
      await page.getByTestId("node-gateway").click();
      await page.keyboard.press("m");
      await expect(thread(page).getByTestId("comment-input")).toBeFocused();
      await page.keyboard.type("Half a thou");
      await page.keyboard.press("Escape");
      await expect(marker(page, "gateway")).toBeVisible();
      // The first change makes the example the person's own copy.
      await page.getByTestId("node-orders").click();
      const openShopFile = () =>
        page.getByTestId("import-input").setInputFiles({
          name: "shop.diagram.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(plainShop())),
        });
      // Keep the read in flight while the example becomes a library entry on the same canvas.
      const pending = duringCopy
        ? await page.evaluateHandle(() => {
            const read = File.prototype.text;
            const { promise, resolve } = Promise.withResolvers<undefined>();
            File.prototype.text = async function () {
              File.prototype.text = read;
              await promise;
              return read.call(this);
            };
            return () => resolve(undefined);
          })
        : undefined;
      if (pending) await openShopFile();
      await page.keyboard.press("Delete");
      await expect(page.getByTestId("node-orders")).toHaveCount(0);
      await expect(marker(page, "gateway")).toBeVisible();
      const copy = "Kafka order pipeline (copy)";
      await expect(page.getByTestId("diagram-title")).toHaveText(copy);

      if (pending) await pending.evaluate((release) => release());
      else await openShopFile();
      await expect(page.getByTestId("diagram-title")).toHaveText("Corner shop");
      await expect(page.getByTestId("comment-markers")).toHaveCount(0);
      await page.goBack();
      await expect(page.getByTestId("diagram-title")).toHaveText(copy);
      await marker(page, "gateway").click();
      await expect(thread(page).getByTestId("comment-input")).toHaveValue("Half a thou");
    },
  );

test("comments on what a collapsed boundary holds are counted on its card", async ({ page }) => {
  const shop = commentsFixture();
  shop.groups = shop.groups?.map((g) => ({ ...g, collapsed: true as const }));
  await openShop(page, shop, "summary-card-backend");
  // Two on Orders, one on Orders DB, one on the boundary. The connection into it is still drawn, a place isn't.
  await expect(marker(page, "group:backend")).toHaveText("4");
  await expect(marker(page, "group:backend")).toHaveAttribute("aria-label", "4 open comments here");
  // The card's own way in stays free, whichever corner it's on.
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((d) => (document.documentElement.dir = d), dir);
    await page.getByTestId("zoom-out-button").click();
    await waitForStableViewport(page);
    expect(await apart(marker(page, "group:backend"), page.getByTestId("summary-expand-backend")), dir).toBe(true);
  }
  await marker(page, "group:backend").click();
  await expect(list(page).getByTestId("comment-row")).toHaveCount(4);
  await list(page).getByTestId("comment-row").filter({ hasText: "on call" }).click();
  await expect(thread(page).getByTestId("comment-title")).toHaveText("Backend");
});

test("comments that were deleted leave nothing to ask about when sharing", async ({ page }) => {
  const shop = plainShop();
  shop.comments = [
    { id: "t-1", messages: [{ id: "m-1", time: "2026-11-02T09:00:00.000Z", deleted: "2026-11-02T09:01:00.000Z" }] },
  ];
  await openShop(page, shop, undefined, (toast) => expect(toast).not.toContainText("ignored"));
  await openShareChooser(page);
  // The file still says that something was there, for whoever merges it with an older copy.
  expect((await download(page, () => page.getByTestId("share-option-file").click())).comments).toEqual(shop.comments);
  await expect(page.getByTestId("rail-comments")).toHaveCount(0);
  await openShareChooser(page);
  await expect(page.getByTestId("share-option-file")).toBeVisible();
  await expect(page.getByTestId("share-option-file-without-comments")).toHaveCount(0);
  await page.getByTestId("share-public-toggle").click();
  await page.getByTestId("share-option-link").click();
  await expect(page.getByTestId("share-link-copy")).toBeEnabled();
  await expect(page.getByTestId("share-include-comments")).toHaveCount(0);
  const link = await page.getByTestId("share-link-url").inputValue();
  const sent = await decodeShare(new URLSearchParams(new URL(link).hash.slice(1)).get(SHARE_PARAM) ?? "");
  expect(sent.title).toBe("Corner shop");
  expect(sent).not.toHaveProperty("comments");
});

test("comments aren't in the version history: not in a version, a copy of one, or what a restore puts back", async ({
  page,
}) => {
  await openShop(page);
  await marker(page, "place").click();
  await send(page, "Yes, a queue. zebra-crossing", "Ade");
  await page.keyboard.press("Escape");
  await waitForAutosave(page);
  const history = async () => {
    await page.getByTestId("file-button").click();
    await page.getByTestId("file-versions").click();
    await page.getByTestId("file-version-history").click();
    await expect(page.getByTestId("versions")).toBeVisible();
  };
  const versions = page.getByTestId(/^version-open-/);
  await history();
  await expect(page.getByTestId("versions-none")).toBeVisible();
  await page.keyboard.press("Escape");

  // Now a change to the diagram, and an answer after it.
  await page.getByTestId("node-stock").click();
  await page.keyboard.press("Delete");
  await waitForAutosave(page);
  await page.getByTestId("node-shop").click();
  await page.keyboard.press("m");
  await send(page, "Today's remark");
  await page.keyboard.press("Escape");
  await waitForAutosave(page);
  await history();
  await expect(versions).toHaveCount(1);
  const kept = (await everythingStored(page)).split("\n").filter((line) => line.startsWith("livediagrams-versions"));
  expect(kept.join()).toContain("Orders DB");
  expect(kept.join()).not.toMatch(/zebra-crossing|Mira|t-retry/);

  await versions.click();
  await page.getByTestId("versions-restore").click();
  await expect(page.getByTestId("node-stock")).toBeVisible();
  await expect(marker(page, "place")).toBeVisible();
  await marker(page, "shop").click();
  await expect(thread(page)).toContainText("Today's remark");
  await page.keyboard.press("Escape");

  await history();
  await versions.last().click();
  await page.getByTestId("versions-copy").click();
  await expect(page.getByTestId("diagram-title").first()).toContainText("(copy)");
  await expect(page.getByTestId("node-stock")).toBeVisible();
  await expect(page.getByTestId("rail-comments")).toHaveCount(0);
});

test("who may only view a room reads the comments and has nothing to write with", async ({
  browser,
  context,
  page,
}) => {
  test.slow();
  const other = await browser.newContext();
  try {
    await emulateTracker([context, other]);
    await openShop(page);
    const link = await startRoom(page);
    await page.getByTestId("room-chip").click();
    await page.getByTestId("room-new-view-only").click();
    await expect(page.getByTestId("room-menu")).toHaveCount(0);
    const guest = await joinRoom(page, await other.newPage(), link);
    await expect(guest.getByTestId("room-chip")).toHaveAttribute("data-can-edit", "false");
    await marker(guest, "place").click();
    await expect(thread(guest).getByTestId("comment-text")).toHaveText("Could this be a queue?");
    for (const control of ["comment-composer", "comment-resolve", "comment-reply", "comment-another"])
      await expect(thread(guest).getByTestId(control)).toHaveCount(0);
    await guest.keyboard.press("Escape");
    await guest.getByTestId("rail-comments").click();
    await expect(list(guest).getByTestId("comment-row")).toHaveCount(8);
    await expect(list(guest).getByTestId("comments-remove-all")).toHaveCount(0);
    await guest.getByTestId("comments-list-close").click();
    await guest.getByTestId("node-stock").click();
    await guest.keyboard.press("m");
    await guest.getByTestId("node-stock").click({ button: "right" });
    await expect(guest.getByTestId("context-menu")).toBeVisible();
    await expect(guest.getByTestId("context-menu-item-item.comment")).toHaveCount(0);
    await expect(thread(guest)).toHaveCount(0);
    await guest.keyboard.press("Escape");

    // Once the host lets them edit, they can answer.
    await page.getByTestId("room-chip").click();
    await page.getByTestId("room-person-row").last().click();
    await page.getByTestId("room-let-edit").click();
    await expect(guest.getByTestId("room-chip")).toHaveAttribute("data-can-edit", "true");
    await marker(guest, "place").click();
    await expect(thread(guest).getByTestId("comment-composer")).toBeVisible();
  } finally {
    await other.close();
  }
});
