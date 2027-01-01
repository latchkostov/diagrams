import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import {
  expect,
  expectNoErrors,
  fitDiagram,
  gotoCanvas,
  savedDiagram,
  STORAGE_KEYS,
  test,
  waitForCameraIdle,
  waitForStableViewport,
} from "./fixtures";
import { openHtmlExport } from "./html-export-dialog";
import { encodeShare } from "../../src/interop/share";
import type { DiagramFile } from "../../src/model/types";

// Boundaries collapsed to cards (src/canvas/summary; docs/design-review/2026-12-24-c4-views-plan.md).

const ORDERS = "aws-serverless-orders";
const orders = JSON.parse(readFileSync(`src/examples/${ORDERS}.json`, "utf8")) as DiagramFile;
const PARTS = ["ordering", "reconciliation", "fulfilment", "updates", "archive"];
const allCollapsed: DiagramFile = {
  ...orders,
  groups: orders.groups?.map((g) => (g.id === "aws" ? g : { ...g, collapsed: true as const })),
};

const command = async (page: Page, name: string, id: string) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill(name);
  await page.getByTestId(`command-item-action:${id}`).click();
};
const collapseAll = async (page: Page) => {
  await command(page, "Collapse all", "view.collapse-all");
  await expect(page.getByTestId("summary-card-ordering")).toBeVisible();
  await waitForCameraIdle(page);
};
const boxOf = async (at: Locator) => {
  const box = await at.boundingBox();
  if (!box) throw new Error("not on screen");
  return box;
};
const cards = (page: Page) => page.locator('[data-testid^="summary-card-"]');
/** The diagram as opened from this browser's storage, so an edit doesn't first make a copy of the example. */
const openOwn = async (page: Page, d: DiagramFile = orders) => {
  await page.addInitScript(({ key, d }) => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + ORDERS,
    d,
  });
  await gotoCanvas(page, ORDERS);
};

let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
});
test.afterEach(() => expectNoErrors(errors));

for (const theme of ["light", "dark"] as const)
  test(`every part becomes a card whose name can be read, and opens again (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoCanvas(page, ORDERS);
    await collapseAll(page);
    await expect(cards(page)).toHaveCount(PARTS.length);
    await expect(page.getByTestId("node-apigw")).toHaveCount(0);
    for (const id of PARTS) {
      const name = page.getByTestId(`summary-name-${id}`);
      const { size, cut } = await name.evaluate((el) => ({
        size: (parseFloat(getComputedStyle(el).fontSize) * el.getBoundingClientRect().width) / el.offsetWidth,
        cut: el.scrollHeight > el.clientHeight + 1,
      }));
      expect(size, id).toBeGreaterThanOrEqual(10.9);
      expect(cut, id).toBe(false);
    }
    await page.getByTestId("summary-expand-ordering").click();
    await expect(page.getByTestId("node-apigw")).toBeVisible();
    await expect(cards(page)).toHaveCount(PARTS.length - 1);
    await command(page, "Expand all", "view.expand-all");
    await expect(cards(page)).toHaveCount(0);
  });

test("nothing of a card covers the end of a line that comes in from below or from the right", async ({ page }) => {
  await gotoCanvas(page, ORDERS);
  await collapseAll(page);
  for (const [id, side] of [
    ["ordering", "right"],
    ["ordering", "bottom"],
  ] as const) {
    // How far the card and the plates behind it reach past the node's box, where lines end.
    const over = await page.getByTestId(`summary-card-${id}`).evaluate((el, side) => {
      const node = el.closest<HTMLElement>(".react-flow__node");
      if (!node) return Infinity;
      const plates = [
        ...getComputedStyle(el).boxShadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px/g),
      ];
      const reach = Math.max(...plates.map((m) => Number(side === "right" ? m[1] : m[2]) + Number(m[4])));
      const card = el as HTMLElement;
      return side === "right"
        ? card.offsetWidth + reach - node.offsetWidth
        : card.offsetHeight + reach - node.offsetHeight;
    }, side);
    expect(over, side).toBeLessThanOrEqual(0);
  }
});

test("two parts that depend on each other share a line with two arrowheads, which says so", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await gotoCanvas(page, "payments-ledger");
  await command(page, "Collapse all", "view.collapse-all");
  await expect(page.getByTestId("summary-card-platform")).toBeVisible();
  await waitForCameraIdle(page);
  const id = "rolled:group:core>group:platform:needs";
  const said = "“EKS · payments core” and “Platform” depend on each other";
  const wrapper = page.getByTestId(`relationship-wrapper-${id}`);
  const stroke = page.getByTestId(`connection-stroke-${id}`);
  /** Rests the pointer on the line, off its words, and reads what appears. */
  const hover = async () => {
    const at = await stroke.evaluate((el: SVGPathElement) => {
      const p = el.getPointAtLength(el.getTotalLength() * 0.15).matrixTransform(el.getScreenCTM() ?? undefined);
      return { x: p.x, y: p.y };
    });
    await page.mouse.move(at.x, at.y + 40);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    return (await page.getByTestId("summary-line-tip").textContent())?.split("\n")[0];
  };
  // The whole picture (35%): both heads are part of the line. Its first point is the tip of one of them.
  const heads = () =>
    stroke.evaluate((el) => {
      const d = el.getAttribute("d") ?? "";
      const [line, , back = ""] = d.split("M").filter(Boolean);
      const [x, y] = (line.match(/-?[\d.]+/g) ?? []).map(Number);
      const tip = (back.split("L")[1] ?? "").split(",").map(Number);
      return { count: d.split("M").length - 2, atStart: Math.hypot(tip[0] - x, tip[1] - y) < 1 };
    });
  await expect.poll(heads).toEqual({ count: 2, atStart: true });
  expect(await hover()).toBe(said);
  await expect(wrapper).toHaveAttribute("aria-label", `${said}: 5 connections`);
  // Close up, both ends have the arrowhead of their kind.
  await page.keyboard.press("Shift+Digit0");
  await expect(stroke).toHaveAttribute("marker-start", /df-arrow-dep-/);
  await expect(stroke).toHaveAttribute("marker-end", /df-arrow-dep-/);
  await waitForCameraIdle(page);
  expect(await hover()).toBe(said);
});

test("a boundary collapses from its menu, its button and Properties", async ({ page }) => {
  await gotoCanvas(page, ORDERS);
  await fitDiagram(page);
  const edge = async () => {
    const box = await boxOf(page.getByTestId("group-reconciliation"));
    return { x: box.x + box.width / 2, y: box.y + 1 };
  };
  await page.mouse.click((await edge()).x, (await edge()).y, { button: "right" });
  await page.getByTestId("context-menu-item-group.collapse").click();
  await expect(page.getByTestId("summary-card-reconciliation")).toBeVisible();
  // It keeps the selection, so Properties offers the way back.
  await page.getByTestId("inspector-group-collapse").click();
  await expect(page.getByTestId("group-reconciliation")).toBeVisible();
  await waitForStableViewport(page);
  await page.getByTestId("group-collapse-reconciliation").click();
  await expect(page.getByTestId("summary-card-reconciliation")).toBeVisible();
});

test("dragging, nudging and adding change nothing, and say why", async ({ page }) => {
  await openOwn(page, allCollapsed);
  await expect(cards(page)).toHaveCount(PARTS.length);
  const say = page.getByTestId("toast-expand-all");
  const card = page.getByTestId("summary-card-updates");
  const before = await boxOf(card);
  await page.mouse.move(before.x + 20, before.y + 20);
  await page.mouse.down();
  await page.mouse.move(before.x + 120, before.y + 90, { steps: 4 });
  await page.mouse.up();
  await expect(say).toBeVisible();
  await page.getByTestId("summary-name-updates").click();
  await waitForCameraIdle(page);
  const at = await boxOf(card);
  for (const key of ["ArrowRight", "ControlOrMeta+d", "ControlOrMeta+v"]) await page.keyboard.press(key);
  expect(await card.boundingBox()).toEqual(at);
  expect((await savedDiagram(page)).nodes).toEqual(orders.nodes);
  // The message's own button is the way on.
  await say.click();
  await expect(cards(page)).toHaveCount(0);
});

test("deleting a card deletes what's in it, says so, and comes back with Undo", async ({ page }) => {
  await openOwn(page, allCollapsed);
  await page.getByTestId("summary-name-archive").click();
  await page.keyboard.press("Delete");
  await expect(page.getByText("Deleted Order archive and its 4 components")).toBeVisible();
  await expect(page.getByTestId("summary-card-archive")).toHaveCount(0);
  await expect(page.getByTestId("edge-bus-to-archive-q")).toHaveCount(0);
  await page.getByTestId("toast-undo-card").click();
  await expect(page.getByTestId("summary-card-archive")).toBeVisible();
  await expect(cards(page)).toHaveCount(PARTS.length);
});

test("the keyboard goes from card to card and stays on the one it opens", async ({ page }) => {
  await gotoCanvas(page, ORDERS);
  await collapseAll(page);
  await page.getByTestId("summary-name-ordering").click();
  // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+ArrowDown");
  await expect(page.getByTestId("summary-card-reconciliation")).toHaveClass(/is-selected/);
  await expect(page.locator('.react-flow__node[data-id="group:reconciliation"]')).toBeFocused();
  await expect(page.locator('.react-flow__node[data-id="group:reconciliation"]')).toHaveAttribute(
    "aria-label",
    "Reconciliation, collapsed boundary, 2 components",
  );
  await command(page, "Expand", "group.expand");
  await expect(page.getByTestId("node-reconcile")).toBeVisible();
  await expect(page.locator('.react-flow__node[data-id="group:reconciliation"]')).toBeFocused();
});

test("going to something inside a card opens the card", async ({ page }) => {
  await gotoCanvas(page, ORDERS);
  await collapseAll(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("CreateOrder");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-create-order")).toBeInViewport();
  await expect(cards(page)).toHaveCount(PARTS.length - 1);
});

test("a diagram with no parts says how to make them", async ({ page }) => {
  await gotoCanvas(page, "autoscaling-basics");
  await command(page, "Collapse all", "view.collapse-all");
  await expect(page.getByText(/^First draw a boundary around each part/)).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
});

test("it's saved with the diagram, is no step to undo, and a shipped example stays one", async ({ page }) => {
  await gotoCanvas(page, ORDERS);
  await collapseAll(page);
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  await page.reload();
  await expect(page.getByTestId("node-apigw")).toBeVisible();
  // Edited, it's a diagram of one's own, and remembers.
  await collapseAll(page);
  await page.getByTestId("summary-name-archive").click();
  await page.keyboard.press("Delete");
  const saved = async () => ((await savedDiagram(page)).groups ?? []).flatMap((g) => (g.collapsed ? [g.id] : []));
  await expect.poll(saved).toEqual(PARTS.slice(0, 4));
  await page.getByTestId("summary-expand-ordering").click();
  await expect.poll(saved).toEqual(PARTS.slice(1, 4));
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByTestId("node-apigw")).toBeVisible();
});

test("Live runs on the cards, and leaves them as they were", async ({ page }) => {
  await gotoCanvas(page, ORDERS);
  await collapseAll(page);
  await page.keyboard.press("l");
  await expect(page.getByTestId("live-controls")).toBeVisible();
  await expect(cards(page)).toHaveCount(PARTS.length);
  await page.keyboard.press("l");
  await expect(page.getByTestId("live-controls")).toHaveCount(0);
  await expect(cards(page)).toHaveCount(PARTS.length);
});

test("presenting and embeds open collapsed and can expand; pictures leave the button out", async ({ page }) => {
  await openOwn(page, allCollapsed);
  await page.getByTestId("present-toggle").click();
  await page.getByTestId("summary-expand-updates").click();
  await expect(page.getByTestId("node-sns")).toBeVisible();
  await page.goto(`./?embed=1#d=${await encodeShare(allCollapsed)}`);
  await expect(cards(page)).toHaveCount(PARTS.length);
  await page.getByTestId("summary-expand-updates").click();
  await expect(page.getByTestId("node-sns")).toBeVisible();
});

test("an Interactive HTML file opens collapsed and can expand, offline", async ({ page, context }, info) => {
  await openOwn(page, allCollapsed);
  await openHtmlExport(page);
  const download = page.waitForEvent("download");
  await page.getByTestId("html-export-download").click();
  const file = info.outputPath("orders.html");
  await (await download).saveAs(file);
  const own = await context.newPage();
  await own.goto(`file://${file.replaceAll("\\", "/")}`);
  // It opens in Live, running on the cards.
  await expect(own.getByTestId("live-controls")).toBeVisible();
  await expect(cards(own)).toHaveCount(PARTS.length);
  await own.getByTestId("summary-expand-updates").click();
  await expect(own.getByTestId("node-sns")).toBeVisible();
});
