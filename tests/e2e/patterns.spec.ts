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
import { chunk, holdChunk } from "./chunk";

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

const call = { id: "charge", from: "checkout", to: "billing", kind: "sync", label: "Charge" } as const;

test("a circuit breaker on a call changes only its settings, and shows them", async ({ page, consoleErrors }) => {
  await open(page, shop({ edges: [call] }));
  const at = await edgePoint(page, "charge");
  await page.mouse.click(at.x, at.y);
  await openPatterns(page);
  await expect(page.getByTestId("pattern-joins-circuit-breaker")).toContainText("as settings");
  await expect(page.getByTestId("pattern-joins-load-levelling")).toContainText("into the connection");
  await expect(page.getByTestId("pattern-joins-cqrs")).toContainText("by itself");

  await page.getByTestId("pattern-add-circuit-breaker").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Checkout now stops calling Billing" })).toBeVisible();
  const d = await savedCurrentDiagram(page);
  expect(d.nodes).toEqual(shop().nodes);
  expect(d.edges).toEqual([
    { ...call, props: { caller: { breaker: expect.any(Object), fallback: expect.any(Object) } } },
  ]);
  // Still selected, with Properties open at what it got.
  await expect(page.getByTestId("inspector-field-breaker-on")).toBeFocused();
  await expect(page.getByTestId("inspector-field-fallback")).toBeVisible();

  await openPatterns(page);
  await expect(page.getByTestId("pattern-joins-circuit-breaker")).toContainText("already");
  await page.getByTestId("toast-pattern-undo").click();
  await expect.poll(async () => (await savedCurrentDiagram(page)).edges).toEqual([call]);
  expectNoErrors(consoleErrors);
});

test("a cache goes beside the database of the service that has one", async ({ page, consoleErrors }) => {
  const nodes = [shop().nodes[0], { ...shop().nodes[1], stencil: "generic.database", label: "Orders database" }];
  await open(page, shop({ nodes, edges: [call] }));
  const at = await edgePoint(page, "charge");
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("slow database");
  await expect(page.getByTestId("command-item-pattern:cache-aside")).toContainText("to the connection");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("toast-pattern-undo")).toBeVisible();
  const d = await savedCurrentDiagram(page);
  expect(d.nodes.map((n) => n.label)).toEqual(["Checkout", "Orders database", "Cache"]);
  expect(d.edges).toHaveLength(2);
  expect(d.edges[0]).toMatchObject({ ...call, props: { caller: { onMiss: d.edges[1].id } } });
  await expect(page.getByTestId(`node-${d.nodes[2].id}`)).toBeInViewport({ ratio: 0.99 });
  expectNoErrors(consoleErrors);
});

test("in live view a pattern is added by itself, and the pinned drawer promises nothing else", async ({
  page,
  consoleErrors,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, shop());
  await openPatterns(page);
  await page.getByTestId("palette-toggle").click();
  await page.getByTestId("node-checkout").click();
  await expect(page.getByTestId("pattern-joins-outbox")).toContainText("to Checkout itself");
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-play")).toBeVisible();
  await expect(page.getByTestId("pattern-add-outbox")).toBeVisible();
  await expect(page.getByTestId("pattern-joins-outbox")).toHaveCount(0);
  await page.getByTestId("pattern-add-outbox").click();
  await expect(page.getByTestId("toast-pattern-undo")).toBeEnabled();
  const d = await savedCurrentDiagram(page);
  expect(d.nodes).toHaveLength(9);
  expect(d.edges.filter((e) => e.from === "checkout" || e.to === "checkout")).toEqual(shop().edges);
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

test("while presenting, Ctrl+K finds what shows the diagram and nothing that changes it", async ({
  page,
  consoleErrors,
}) => {
  await open(page, shop());
  const search = async (query: string) => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill(query);
  };
  await search("outbox");
  await expect(page.getByTestId("command-item-pattern:outbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("present-toggle").click();
  await expect(page.getByTestId("canvas-view")).toHaveClass(/is-presenting/);
  await search("fit view");
  await expect(page.getByTestId("command-item-action:canvas.fit")).toBeVisible();
  for (const [query, id] of [
    ["outbox", "pattern:outbox"],
    ["add rate limiter", "stencil:generic.rate-limiter"],
    ["add shape", "action:canvas.add-shape"],
    ["auto-layout", "action:canvas.auto-layout"],
  ]) {
    await page.getByTestId("command-input").fill(query);
    await expect(page.getByTestId(`command-item-${id}`)).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas-view")).not.toHaveClass(/is-presenting/);
  // The same searches find them again.
  for (const [query, id] of [
    ["add rate limiter", "stencil:generic.rate-limiter"],
    ["add shape", "action:canvas.add-shape"],
    ["auto-layout", "action:canvas.auto-layout"],
  ]) {
    await search(query);
    await expect(page.getByTestId(`command-item-${id}`)).toBeVisible();
    await page.keyboard.press("Escape");
  }
  expect((await savedCurrentDiagram(page)).nodes).toHaveLength(2);
  expectNoErrors(consoleErrors);
});

test("a download that fails says so, and its Retry goes with the canvas it was for", async ({ page }) => {
  const list = await holdChunk(page, chunk("PatternList", "src/patterns/PatternList.tsx"));
  const insert = await holdChunk(page, chunk("insert", "src/patterns/insert.ts"));
  list.fail = true;
  insert.fail = true;
  list.release();
  insert.release();
  await open(page, shop());
  await openLibrary(page);
  await page.getByTestId("palette-section-patterns").click();
  await expect(page.getByTestId("patterns-loading")).toContainText("couldn't be downloaded");
  list.fail = false;
  await page.getByTestId("patterns-retry").click();
  await page.getByTestId("pattern-add-outbox").click();
  await expect(page.getByTestId("lazy-load-retry")).toBeVisible();
  await page.getByTestId("present-toggle").click();
  await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas-view")).not.toHaveClass(/is-presenting/);
  expect((await savedCurrentDiagram(page)).nodes).toHaveLength(2);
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
