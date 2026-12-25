import type { Locator, Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import {
  edgePoint,
  expect,
  expectNoErrors,
  goToNode,
  gotoCanvas,
  openLibrary,
  savedCurrentDiagram,
  test,
  waitForCameraIdle,
} from "./fixtures";

// Patterns (src/patterns): small, working pieces of architecture from the stencil drawer and Ctrl+K, joined to what is
// already drawn. What each one does in Live is played in src/patterns/patterns.play.test.ts.

const shop = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v2",
  planning: { revision: "p4-w3", requestRoutes: [] },
  title: "Small shop",
  nodes: [
    { id: "checkout", stencil: "generic.service", label: "Checkout", x: 0, y: 0 },
    { id: "billing", stencil: "generic.service", label: "Billing", x: 440, y: 0 },
  ],
  edges: [{ id: "tell", from: "checkout", to: "billing", kind: "async", label: "Order placed" }],
  ...over,
});

async function open(page: Page, diagram: DiagramFile) {
  await gotoCanvas(page, "new");
  await page.getByTestId("import-input").setInputFiles({
    name: "shop.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(diagram)),
  });
  await expect(page.getByTestId("diagram-title").first()).toContainText(diagram.title);
  await waitForCameraIdle(page);
}

async function openPatterns(page: Page) {
  await openLibrary(page);
  await page.getByTestId("palette-section-patterns").click();
  await expect(page.getByTestId("pattern-list")).toBeVisible();
}

const byLabel = (d: DiagramFile, label: string) => d.nodes.filter((n) => n.label === label)[0];
/** Where it is on the screen. */
async function box(locator: Locator) {
  const at = await locator.boundingBox();
  if (!at) throw new Error("Not on the page");
  return at;
}

test("a pattern from the drawer works in an empty diagram, says what it costs, and is one Undo", async ({
  page,
  consoleErrors,
}) => {
  await open(page, shop({ nodes: [], edges: [] }));
  await openPatterns(page);
  await expect(page.getByTestId("pattern-details-outbox")).toBeHidden();
  await page.getByTestId("pattern-more-outbox").click();
  await expect(page.getByTestId("pattern-details-outbox")).toContainText("relay");
  await expect(page.getByTestId("pattern-source-outbox")).toHaveAttribute("href", /^https:/);

  await page.getByTestId("pattern-add-outbox").click();
  await expect(page.getByTestId("toast-pattern-undo")).toBeEnabled();
  const added = await savedCurrentDiagram(page);
  expect(added.nodes).toHaveLength(7);
  // All of it is on screen, whatever its size.
  for (const n of added.nodes) await expect(page.getByTestId(`node-${n.id}`)).toBeInViewport({ ratio: 0.99 });

  await page.getByTestId("toast-pattern-undo").click();
  await expect(page.getByTestId(`node-${added.nodes[0].id}`)).toHaveCount(0);
  expect((await savedCurrentDiagram(page)).nodes).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("Ctrl+K finds one by the problem and adds it after the selected component", async ({ page, consoleErrors }) => {
  await open(page, shop());
  await goToNode(page, "billing");
  await page.getByTestId("node-billing").click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("poison message");
  await expect(page.getByTestId("command-item-pattern:dead-letter-queue")).toContainText("after Billing");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("toast-pattern-undo")).toBeVisible();
  const d = await savedCurrentDiagram(page);
  const queue = byLabel(d, "Emails to send");
  expect(d.edges).toContainEqual(expect.objectContaining({ from: "billing", to: queue.id }));
  expect(d.nodes.some((n) => n.label === "Shop")).toBe(false);
  // Whoever is on the keyboard goes on from the pattern's first part.
  await expect(page.getByTestId(`node-${queue.id}`)).toBeInViewport();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId(`node-${queue.id}`)).toHaveCount(0);
  expect((await savedCurrentDiagram(page)).edges).toEqual(shop().edges);
  expectNoErrors(consoleErrors);
});

test("dropped on a connection, a pattern goes between its two ends", async ({ page, consoleErrors }) => {
  await open(page, shop());
  await openPatterns(page);
  const at = await edgePoint(page, "tell");
  const from = await box(page.getByTestId("pattern-add-load-levelling"));
  await page.mouse.move(from.x + 40, from.y + 30);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 60, { steps: 6 });
  await page.mouse.move(at.x + 2, at.y, { steps: 3 });
  await page.mouse.move(at.x, at.y, { steps: 2 });
  // As for a stencil: held over it, the connection lights up and takes what is dropped.
  await expect(page.getByTestId("edge-tell")).toHaveAttribute("data-insert", "1");
  await page.mouse.up();
  await expect(page.getByTestId("toast-pattern-undo")).toBeVisible();
  const d = await savedCurrentDiagram(page);
  const [queue, sender] = [byLabel(d, "Orders to send"), byLabel(d, "Sender")];
  expect(d.nodes).toHaveLength(4);
  expect(d.edges.find((e) => e.id === "tell")).toMatchObject({ from: "checkout", to: queue.id, label: "Order placed" });
  expect(d.edges).toContainEqual(expect.objectContaining({ from: sender.id, to: "billing" }));
  expectNoErrors(consoleErrors);
});

test("an older diagram is told what a pattern needs, and stays as it is", async ({ page, consoleErrors }) => {
  const old = shop({ format: "diagrams/v1", planning: undefined });
  await open(page, old);
  await openPatterns(page);
  await page.getByTestId("pattern-add-outbox").click();
  await expect(page.getByTestId("toast-pattern-model")).toBeVisible();
  expect((await savedCurrentDiagram(page)).nodes).toEqual(old.nodes);
  await page.getByTestId("toast-pattern-model").click();
  await expect(page.getByTestId("planning-model")).toBeVisible();
  expectNoErrors(consoleErrors);
});

test.describe("by touch, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap adds a pattern, and every control is large enough for a finger", async ({ page, consoleErrors }) => {
    await open(page, shop({ nodes: [], edges: [] }));
    await page.getByTestId("rail-add").tap();
    await page.getByTestId("palette-section-patterns").tap();
    for (const id of ["pattern-add-cache-aside", "pattern-more-cache-aside"])
      expect((await box(page.getByTestId(id))).height).toBeGreaterThanOrEqual(44);
    await page.getByTestId("pattern-add-cache-aside").tap();
    await expect.poll(async () => (await savedCurrentDiagram(page)).nodes.length).toBeGreaterThan(2);
    expectNoErrors(consoleErrors);
  });
});
