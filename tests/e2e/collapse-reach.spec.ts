import type { Page } from "@playwright/test";
import { expect, expectNoErrors, gotoCanvas, STORAGE_KEYS, test, waitForCameraIdle } from "./fixtures";
import { openHtmlExport } from "./html-export-dialog";
import { encodeShare } from "../../src/interop/share";
import type { DiagramFile } from "../../src/model/types";

// Getting to what's inside a collapsed boundary: from Checks, Ctrl+K, the keyboard and the pointer.

/** Orders holds a part of its own, with a queue that has no dead-letter queue. Everything is collapsed. */
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", tone: "aws", x: 300, y: 0, width: 1700, height: 500, collapsed: true },
    { id: "work", label: "Work", tone: "neutral", group: "orders", x: 800, y: 80, width: 1100, height: 300 },
    { id: "mail", label: "Mail", tone: "aws", x: 2300, y: 0, width: 700, height: 500, collapsed: true },
  ].map((g) => (g.id === "work" ? { ...g, collapsed: true } : g)) as DiagramFile["groups"],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200 },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 900, y: 200, group: "work" },
    { id: "worker", stencil: "service.node", label: "Worker", x: 1500, y: 200, group: "work" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "Log", x: 2400, y: 300, group: "mail" },
  ],
  edges: [
    { id: "w-a", from: "web", to: "api", kind: "sync" },
    { id: "a-j", from: "api", to: "jobs" },
    { id: "j-w", from: "jobs", to: "worker" },
    { id: "w-s", from: "worker", to: "sender", label: "Shipped" },
    { id: "w-l", from: "worker", to: "log" },
  ],
};
const FINDING = "dead-letter:jobs";
const cards = (page: Page) => page.locator('[data-testid^="summary-card-"]');
const open = async (page: Page, d = shop) => {
  await page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + "aws-serverless-orders",
    d,
  });
  await gotoCanvas(page, "aws-serverless-orders");
  await expect(cards(page)).toHaveCount(2);
  await waitForCameraIdle(page);
};
const flowNode = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
});
test.afterEach(() => expectNoErrors(errors));

for (const [from, testId] of [
  ["a finding", `check-select-${FINDING}`],
  ["a finding's component", `check-element-jobs`],
])
  test(`${from} in a card inside a card opens both, and selects it`, async ({ page }) => {
    await open(page);
    await page.getByTestId("checks-count").click();
    await page.getByTestId(testId).click();
    await expect(flowNode(page, "jobs")).toHaveClass(/selected/);
    await expect(page.getByTestId("node-jobs")).toBeInViewport();
    // The other card isn't in the way.
    await expect(page.getByTestId("summary-card-mail")).toBeAttached();
  });

test("Ctrl+K goes to a component in a card, and the keyboard goes on from it", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("Worker");
  await page.keyboard.press("Enter");
  await expect(flowNode(page, "worker")).toHaveClass(/selected/);
  await expect(page.getByTestId("node-worker")).toBeInViewport();
  await waitForCameraIdle(page);
  await expect(flowNode(page, "worker")).toBeFocused();
});

/** Tab to the card's button and press it, as someone without a pointer does. */
const expandByKeyboard = async (page: Page) => {
  const expand = page.getByTestId("summary-expand-mail");
  for (let i = 0; i < 40 && !(await expand.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(expand).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-sender")).toBeVisible();
};

test("the keyboard opens a card in an embed", async ({ page }) => {
  await page.goto(`./?embed=1#d=${await encodeShare(shop)}`);
  await expect(cards(page)).toHaveCount(2);
  await expandByKeyboard(page);
});

test("the keyboard opens a card while presenting", async ({ page }) => {
  await open(page);
  await page.getByTestId("present-toggle").click();
  await expect(cards(page)).toHaveCount(2);
  await expandByKeyboard(page);
});

test("the keyboard opens a card in an Interactive HTML file, offline", async ({ page, context }, info) => {
  await open(page);
  await openHtmlExport(page);
  const download = page.waitForEvent("download");
  await page.getByTestId("html-export-download").click();
  const file = info.outputPath("shop.html");
  await (await download).saveAs(file);
  await context.setOffline(true);
  const own = await context.newPage();
  await own.goto(`file://${file.replaceAll("\\", "/")}`);
  await expect(cards(own)).toHaveCount(2);
  await expandByKeyboard(own);
});

test("hovering a rolled-up line at the zoom of a whole picture says what it stands for", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 });
  await open(page);
  await page.keyboard.press("Shift+Digit1");
  await waitForCameraIdle(page);
  await expect(page.locator("[data-low-zoom]")).toHaveCount(1);
  const line = page.locator('[data-testid="connection-stroke-rolled:group:orders>group:mail:async"]');
  const at = await line.evaluate((el: SVGPathElement) => {
    const p = el.getPointAtLength(el.getTotalLength() * 0.3);
    const m = el.getScreenCTM();
    return m ? { x: p.x * m.a + m.e, y: p.y * m.d + m.f } : { x: 0, y: 0 };
  });
  await page.mouse.move(at.x, at.y);
  // The browser shows the title of the nearest thing under the pointer that has one.
  const said = await page.evaluate(({ x, y }) => {
    for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
      const title = [...el.children].find((c) => c.tagName === "title")?.textContent ?? el.getAttribute("title");
      if (title) return title;
    }
    return "";
  }, at);
  expect(said).toBe("2 connections\nShipped\nWorker → Log");
});

test("a card reads right to left in Hebrew, and the diagram isn't mirrored", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "he"));
  await open(page);
  const card = page.getByTestId("summary-card-orders");
  await expect(card).toHaveCSS("direction", "rtl");
  const [box, name, button, other] = await Promise.all(
    ["summary-card-orders", "summary-name-orders", "summary-expand-orders", "summary-card-mail"].map(async (id) => {
      const b = await page.getByTestId(id).boundingBox();
      if (!b) throw new Error(id);
      return b;
    }),
  );
  expect(Math.abs(button.x + button.width / 2 - box.x)).toBeLessThan(3);
  expect(name.x + name.width).toBeGreaterThan(box.x + box.width / 2);
  expect(other.x).toBeGreaterThan(box.x + box.width);
});
