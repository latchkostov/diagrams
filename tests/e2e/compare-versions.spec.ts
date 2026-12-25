import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { diagramToMermaid } from "../../src/interop/mermaid/write";
import { shopAfter, shopBefore } from "../../src/lab/compareFixture";
import { MOD, must, openAdvanced } from "./ai-helpers";
import { expect, expectNoErrors, gotoCanvas, savedCurrentDiagram, test, viewportTransform } from "./fixtures";

// File ▸ Versions ▸ Compare versions… (src/compare): choosing the other version, reading and stepping through the changes, and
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

/** On a phone the canvas hides what's outside its frame, so this waits for the title instead of a component. */
async function openShopOnPhone(page: Page) {
  await gotoCanvas(page, "new");
  await page.getByTestId("import-input").setInputFiles(file("shop.diagram.json", JSON.stringify(shopAfter)));
  await expect(page.getByTestId("diagram-title").first()).toContainText("Online shop");
  await page.getByTestId("topbar-more").click();
  await compareWithFile(page);
}

async function openChooser(page: Page) {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-versions").click();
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
  // Mermaid numbers the connections anew. Paired by what they join, only the new one is added.
  await expect(page.getByTestId("compare-guess")).toBeChecked();
  const place = page.getByTestId("compare-row-edges:e-web-orders");
  await expect(place).toContainText("Changed");
  await expect(place).toContainText("matched by name");
  await expect(page.getByTestId("compare-row-edges:e-orders-invoices")).toContainText("Added");
  await expect(page.getByTestId("compare-row-edges:e-queue-email")).toHaveCount(0);

  // Without the guess no connection is the same one.
  await page.getByTestId("compare-guess").uncheck();
  await expect(place).toContainText("Added");
  await expect(page.getByTestId("compare-row-edges:e-queue-email")).toContainText("Added");
  await expect(page.getByTestId("compare-list")).not.toContainText("matched by name");
});

/** The compared diagram, one card replaced by another at the same place. */
const replaced = (id: string, stencil: string, label: string) => ({
  format: "diagrams/v1",
  title: "Shop storage",
  nodes: [
    { id: "orders", stencil: "azure.functions", label: "Orders API", x: 0, y: 0 },
    { id, stencil, label, x: 400, y: 0 },
  ],
  edges: [],
});
/** The test id of what a click in the middle of this element would hit. */
const onTop = (at: Locator) =>
  at.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return document
      .elementFromPoint(x + width / 2, y + height / 2)
      ?.closest("[data-testid]")
      ?.getAttribute("data-testid");
  });

/** How far forward the canvas draws this: a boundary lets clicks through, so what they hit says nothing. */
const layer = (at: Locator) =>
  at.evaluate((el) => {
    let up: Element | null = el;
    while (up && getComputedStyle(up).zIndex === "auto") up = up.parentElement;
    return up ? Number(getComputedStyle(up).zIndex) : NaN;
  });

test("draws the swapped versions, even when both have the same name", async ({ page }) => {
  await openShop(page);
  await compareWithFile(page, file("Online shop (now)", JSON.stringify(shopBefore)));
  await expect(page.getByTestId("compare-older")).toContainText("Online shop (now)");
  await expect(page.getByTestId("compare-newer")).toContainText("Online shop (now)");
  const boundary = page.getByTestId("compare-canvas").getByTestId("group-backend");
  await expect(boundary).toHaveText("Shop backend");
  await page.getByTestId("compare-swap").click();
  await expect(boundary).toHaveText("Backend");
  await expect(page.getByTestId("compare-mark-cache")).toHaveAttribute("data-status", "added");
});

test("a removed thing stays behind what took its place, and comes forward when stepped to", async ({ page }) => {
  await gotoCanvas(page, "new");
  const now = replaced("db", "postgres", "Order store");
  await page.getByTestId("import-input").setInputFiles(file("now.diagram.json", JSON.stringify(now)));
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-db")).toBeVisible();
  const before = replaced("old", "redis.cache", "Old cache");
  await compareWithFile(page, file("before.diagram.json", JSON.stringify(before)));
  const canvas = page.getByTestId("compare-canvas");
  await expect(canvas.getByTestId("node-old")).toBeVisible();
  expect(await onTop(page.getByTestId("compare-pin-db"))).toBe("compare-pin-db");
  expect(await onTop(canvas.getByTestId("node-db"))).toBe("node-db");

  await page.getByTestId("compare-row-nodes:old").click();
  await expect.poll(() => onTop(canvas.getByTestId("node-old"))).toBe("node-old");
  await page.getByTestId("compare-row-nodes:db").click();
  await expect.poll(() => onTop(canvas.getByTestId("node-db"))).toBe("node-db");
});

test("a removed boundary or zone stays behind what it holds when stepped to", async ({ page }) => {
  await gotoCanvas(page, "new");
  const orders = { id: "orders", stencil: "azure.functions", label: "Orders API", x: 100, y: 100 };
  const now = { format: "diagrams/v1", title: "Shop", nodes: [orders], edges: [] };
  await page.getByTestId("import-input").setInputFiles(file("now.diagram.json", JSON.stringify(now)));
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-orders")).toBeVisible();
  const around = { x: 0, y: 0, width: 460, height: 320 };
  const before = {
    ...now,
    groups: [{ id: "backend", label: "Backend", ...around }],
    annotations: [{ id: "zone", kind: "zone", text: "Checkout", ...around }],
  };
  await compareWithFile(page, file("before.diagram.json", JSON.stringify(before)));
  const canvas = page.getByTestId("compare-canvas");
  for (const [row, id] of [
    ["groups:backend", "group-backend"],
    ["annotations:zone", "annotation-zone"],
  ]) {
    await page.getByTestId(`compare-row-${row}`).click();
    await expect(page.getByTestId(`compare-row-${row}`)).toHaveAttribute("aria-current", "true");
    expect(await layer(canvas.getByTestId(id)), id).toBeLessThan(await layer(canvas.getByTestId("node-orders")));
  }
});

test("closes with the diagram when Back leaves the canvas", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("view-gallery").click();
  await expect(page.getByTestId("gallery-view")).toBeVisible();
  await page.getByTestId("view-canvas").click();
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-invoices")).toBeVisible();
  for (const open of [openChooser, compareWithFile]) {
    await open(page);
    await page.goBack();
    await expect(page).toHaveURL(/view=gallery/);
    await expect(page.getByTestId("compare-chooser")).toHaveCount(0);
    await expect(page.getByTestId("compare-view")).toHaveCount(0);
    await page.goForward();
    await expect(page.getByTestId("canvas-wrap").getByTestId("node-invoices")).toBeVisible();
    await expect(page.getByTestId("compare-view")).toHaveCount(0);
  }
});

test("an error in it closes it with a message, and the diagram keeps its undo", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("canvas-wrap").getByTestId("node-email").click();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-email")).toHaveCount(0);
  await compareWithFile(page);
  // Stepping to a removed component asks for its id, while React is drawing. The canvas behind has no such component.
  await page.evaluate(() => {
    const escape = CSS.escape;
    CSS.escape = (id) => {
      if (id === "cache") throw new Error("made to fail");
      return escape(id);
    };
  });
  await page.getByTestId("compare-row-nodes:cache").click();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("The comparison stopped working");
  await page.keyboard.press(`${MOD}+z`);
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-email")).toBeVisible();
});

test("compares settings named like what every object has", async ({ page }) => {
  await gotoCanvas(page, "new");
  const shop = (props: object) => ({
    format: "diagrams/v1",
    title: "Shop",
    nodes: [{ id: "orders", stencil: "azure.functions", label: "Orders API", x: 0, y: 0, props }],
    edges: [],
  });
  const now = JSON.stringify(shop({ toString: "x", constructor: "y" }));
  await page.getByTestId("import-input").setInputFiles(file("now.diagram.json", now));
  await expect(page.getByTestId("canvas-wrap").getByTestId("node-orders")).toBeVisible();
  await compareWithFile(page, file("before.diagram.json", JSON.stringify(shop({ valueOf: "z" }))));
  await expect(page.getByTestId("compare-row-nodes:orders")).toContainText("toString");
});

test("draws a collapsed boundary expanded, and doesn't call it a change", async ({ page }) => {
  await openShop(page);
  const collapsed = { ...shopAfter, groups: shopAfter.groups?.map((g) => ({ ...g, collapsed: true })) };
  await compareWithFile(page, file("collapsed.diagram.json", JSON.stringify(collapsed)));
  await expect(page.getByTestId("compare-same")).toContainText("No differences");
  await expect(page.getByTestId("compare-canvas").getByTestId("node-orders")).toBeVisible();
});

test("reads from the older value to the newer one in Arabic", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "ar"));
  await openShop(page);
  await compareWithFile(page);
  // Where each value and the arrow are on the screen: "3 → 5" read from the right would say 5 became 3.
  const at = await page.getByTestId("compare-row-nodes:queue").evaluate((row) => {
    const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const text = node.nodeValue ?? "";
      const arrow = text.indexOf("←");
      if (arrow < 0) continue;
      const x = (i: number) => {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        return range.getBoundingClientRect().x;
      };
      return { before: x(text.search(/[3٣]/)), arrow: x(arrow), after: x(text.search(/[5٥]/)) };
    }
  });
  expect(must(at).before).toBeGreaterThan(must(at).arrow);
  expect(must(at).arrow).toBeGreaterThan(must(at).after);
});

test("a changed connection has a pattern of its own, for when its sign gives way", async ({ page }) => {
  await openShop(page);
  await compareWithFile(page);
  const pattern = (id: string) =>
    page.getByTestId(`compare-line-${id}`).evaluate((el) => getComputedStyle(el).strokeDasharray);
  const patterns = [await pattern("e-orders-invoices"), await pattern("e-orders-cache"), await pattern("e-web-orders")];
  expect(new Set(patterns).size).toBe(3);
});

test("offers no picture when neither version has anything on the canvas", async ({ page }) => {
  await gotoCanvas(page, "new");
  await openChooser(page);
  const empty = { format: "diagrams/v1", title: "Nothing yet", nodes: [], edges: [] };
  await page.getByTestId("compare-file-input").setInputFiles(file("empty.diagram.json", JSON.stringify(empty)));
  await expect(page.getByTestId("compare-list")).toContainText("Title");
  await expect(page.getByTestId("compare-copy-text")).toBeVisible();
  await expect(page.getByTestId("compare-export-png")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the choice of a version closes with a finger", async ({ page }) => {
    await openShopOnPhone(page);
    await page.getByTestId("compare-another").click();
    // It grows to its size as it opens.
    await expect
      .poll(async () => {
        const box = await page.getByTestId("compare-chooser-close").boundingBox();
        return box && Math.min(box.width, box.height);
      })
      .toBeGreaterThanOrEqual(44);
    await page.getByTestId("compare-chooser-close").tap();
    await expect(page.getByTestId("compare-chooser")).toHaveCount(0);
  });

  test("every button and row is large enough to touch", async ({ page }) => {
    await openShopOnPhone(page);
    const small = await page.getByTestId("compare-view").evaluate((view) =>
      [...view.querySelectorAll<HTMLElement>("button, label")]
        .filter((el) => el.checkVisibility() && !el.dataset.testid?.startsWith("compare-pin-"))
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width < 44 || box.height < 44)
        .map(({ el, box }) => `${el.dataset.testid} ${box.width}×${box.height}`),
    );
    expect(small).toEqual([]);
  });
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
