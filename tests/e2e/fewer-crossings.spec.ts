import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { countCrossings } from "../../src/canvas/geometry/crossings";
import type { DiagramFile } from "../../src/model/types";
import {
  expect,
  expectNoErrors,
  fitDiagram,
  gotoCanvas,
  savedDiagram,
  STORAGE_KEYS,
  test,
  waitForCameraIdle,
  waitForLayout,
  waitForStableViewport,
} from "./fixtures";

// Lines cross less after Auto-layout, Tidy up and collapsing boundaries, and only then does anything move
// (docs/research/fewer-crossings.md).

const read = (slug: string) => JSON.parse(readFileSync(`src/examples/${slug}.json`, "utf8")) as DiagramFile;

const command = async (page: Page, name: string, id: string) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill(name);
  await page.getByTestId(`command-item-action:${id}`).click();
  await waitForLayout(page);
  await waitForCameraIdle(page);
  await waitForStableViewport(page);
};

/** The lines as they are drawn, by id: the path of each. */
const drawn = async (page: Page): Promise<Record<string, string>> =>
  Object.fromEntries(
    await page
      .getByTestId(/^connection-stroke-/)
      .evaluateAll((all) => all.map((p) => [p.getAttribute("data-testid") ?? "", p.getAttribute("d") ?? ""])),
  );
/** How often the drawn lines cross: the corners of each path, whose curves are too small to matter, without its arrow. */
const crossings = async (page: Page) =>
  countCrossings(
    Object.values(await drawn(page)).map((d) =>
      [...d.split("M")[1].matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) })),
    ),
  );

// Wide enough that a whole diagram fits as cards: zoomed far out they are chips, and lines are drawn to those.
test.use({ viewport: { width: 3200, height: 1800 } });

/** The diagram as opened from this browser's storage, so an edit doesn't first make a copy of the example. */
const openOwn = async (page: Page, slug: string, d = read(slug)) => {
  await page.addInitScript(({ key, d }) => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + slug,
    d,
  });
  await gotoCanvas(page, slug);
  await settled(page, d);
};
const settled = async (page: Page, d: DiagramFile) => {
  await fitDiagram(page);
  await expect(page.getByTestId(/^connection-stroke-/)).toHaveCount(d.edges.length);
  await waitForLayout(page);
};
const places = (d: DiagramFile) => Object.fromEntries(d.nodes.map((n) => [n.id, [n.x, n.y]]));

test("Auto-layout untangles a diagram, and one Undo puts every place and line back", async ({
  page,
  consoleErrors,
}) => {
  // 16 crossings by the layout it had before, 3 now (src/test/crossings).
  const slug = "aws-serverless-orders";
  await openOwn(page, slug);
  const before = await drawn(page);
  await command(page, "Auto-layout", "canvas.auto-layout");
  await expect.poll(async () => places(await savedDiagram(page))).not.toEqual(places(read(slug)));
  expect(await crossings(page)).toBeLessThan(12);
  await page.getByTestId("undo-button").click();
  await expect.poll(async () => places(await savedDiagram(page))).toEqual(places(read(slug)));
  await expect.poll(() => drawn(page)).toEqual(before);
  expectNoErrors(consoleErrors);
});

test("Auto-layout a second time keeps what the first time made better", async ({ page, consoleErrors }) => {
  // The second time brought back 103 components in boundaries they aren't in, before it knew its own layouts.
  const slug = "payments-ledger";
  await openOwn(page, slug);
  await command(page, "Auto-layout", "canvas.auto-layout");
  await expect.poll(async () => places(await savedDiagram(page))).not.toEqual(places(read(slug)));
  const cards = () =>
    page.getByTestId(/^rf__node-/).evaluateAll((all) => all.map((n) => [n.dataset.testid, n.style.transform]));
  const once = await cards();
  expect(once.length).toBeGreaterThan(20);
  await command(page, "Auto-layout", "canvas.auto-layout");
  expect(await cards()).toEqual(once);
  expectNoErrors(consoleErrors);
});

test("Tidy up of everything crosses no more than before", async ({ page, consoleErrors }) => {
  // Without its boundaries, which couldn't grow to hold everything where it goes.
  const slug = "event-driven-data-platform";
  const d = { ...read(slug), groups: [], nodes: read(slug).nodes.map((n) => ({ ...n, group: undefined })) };
  await openOwn(page, slug, d);
  await page.getByTestId("canvas-wrap").focus();
  await command(page, "Select all", "canvas.select-all");
  await command(page, "Tidy up", "selection.tidy");
  await expect.poll(async () => places(await savedDiagram(page))).not.toEqual(places(read(slug)));
  // 7 before orders were searched.
  expect(await crossings(page)).toBeLessThan(4);
  expectNoErrors(consoleErrors);
});

test("collapsing chooses the sides of lines at cards, and expanding draws every line as it was", async ({
  page,
  consoleErrors,
}) => {
  // At about 100%: the zoom at which lines change to their plainer look differs between going in and coming back.
  await page.setViewportSize({ width: 4800, height: 2400 });
  const slug = "payments-ledger";
  await openOwn(page, slug);
  const before = await drawn(page);
  await command(page, "Collapse all", "view.collapse-all");
  await expect(page.getByTestId(/^summary-card-/).first()).toBeVisible();
  // 7 with the router's own sides.
  await expect.poll(() => crossings(page)).toBeLessThan(6);
  await command(page, "Expand all", "view.expand-all");
  await settled(page, read(slug));
  await expect.poll(() => drawn(page)).toEqual(before);
  const saved = await savedDiagram(page);
  expect(places(saved)).toEqual(places(read(slug)));
  expect(saved.edges).toEqual(read(slug).edges);
  expectNoErrors(consoleErrors);
});

test("a saved diagram opens where it was left, tangled or not", async ({ page, consoleErrors }) => {
  // Two lines that cross for no reason, one of them with bends somebody made.
  const card = (id: string, x: number, y: number) => ({ id, stencil: "generic.service", label: id, x, y });
  const d: DiagramFile = {
    format: "diagrams/v1",
    title: "Crossed on purpose",
    nodes: [card("a", 0, 0), card("b", 0, 300), card("c", 700, 0), card("d", 700, 300)],
    edges: [
      { id: "a-d", from: "a", to: "d", kind: "sync" },
      {
        id: "b-c",
        from: "b",
        to: "c",
        kind: "sync",
        waypoints: [
          { x: 420, y: 186 },
          { x: 600, y: 186 },
        ],
      },
    ],
  };
  await openOwn(page, "notification-fanout", d);
  expect(await crossings(page)).toBe(1);
  const lines = await drawn(page);
  expect((await savedDiagram(page)).nodes.map((n) => [n.x, n.y])).toEqual(d.nodes.map((n) => [n.x, n.y]));
  await page.reload();
  await settled(page, d);
  await expect.poll(() => drawn(page)).toEqual(lines);
  // Asked to, it untangles them.
  await command(page, "Auto-layout", "canvas.auto-layout");
  await expect.poll(() => crossings(page)).toBe(0);
  expectNoErrors(consoleErrors);
});
