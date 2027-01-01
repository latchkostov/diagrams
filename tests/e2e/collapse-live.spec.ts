import type { Page } from "@playwright/test";
import {
  cameraJournalMark,
  cameraMoves,
  clickFitView,
  expect,
  expectNoErrors,
  gotoLive,
  livePaint,
  STORAGE_KEYS,
  test,
  viewportTransform,
  waitForCameraIdle,
  waitForDetail,
  waitForStableViewport,
} from "./fixtures";
import { encodeShare } from "../../src/interop/share";
import type { DiagramFile } from "../../src/model/types";

// Live while boundaries are collapsed: the same run, drawn on the cards and their lines. What each part of Live does
// with a component inside a card is listed in src/canvas/summary/liveDecisions.test.ts.

/** Web → Orders (API → Jobs → Worker) → Mail (Sender, Log), with a run whose note is about Worker. */
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", tone: "aws", x: 300, y: 0, width: 1700, height: 500, collapsed: true },
    { id: "mail", label: "Mail", tone: "aws", x: 2300, y: 0, width: 700, height: 500, collapsed: true },
  ],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200 },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 900, y: 200, group: "orders" },
    { id: "worker", stencil: "service.node", label: "Worker", x: 1500, y: 200, group: "orders" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "Log", x: 2400, y: 300, group: "mail" },
  ],
  edges: [
    { id: "w-a", from: "web", to: "api", kind: "sync" },
    { id: "a-j", from: "api", to: "jobs", kind: "async" },
    { id: "j-w", from: "jobs", to: "worker", kind: "async" },
    { id: "w-s", from: "worker", to: "sender", kind: "async", label: "Shipped" },
    { id: "w-l", from: "worker", to: "log", kind: "async" },
  ],
  simulations: [
    {
      id: "busy",
      title: "A busy minute",
      seed: 7,
      traffic: [
        { id: "t", node: "web", messageType: "Order", shape: { kind: "constant", ratePerSec: 5, durationMs: 60_000 } },
      ],
      timeline: [{ atMs: 1500, action: { do: "note", text: "Worker ships each order.", focus: ["worker"] } }],
    },
  ],
};
const EXAMPLE = "aws-serverless-orders";
const ROLLED = "rolled:group:orders>group:mail:async";
const cards = (page: Page) => page.locator('[data-testid^="summary-card-"]');
const card = (page: Page, id: string) => page.getByTestId(`summary-card-${id}`);
const trouble = (page: Page, id: string) => page.getByTestId(`summary-trouble-${id}`);
const flowNode = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const item = (page: Page, id: string) => page.getByTestId(`context-menu-item-${id}`);
const clock = async (page: Page) => Number(await page.getByTestId("live-clock").getAttribute("data-ms"));
const reaches = (page: Page, ms: number) => expect.poll(() => clock(page), { timeout: 20_000 }).toBeGreaterThan(ms);
const pause = async (page: Page) => {
  await page.getByTestId("live-play").click();
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "paused");
};
/** Live on the shop, both boundaries collapsed. */
const watch = async (page: Page, query = "") => {
  await page.addInitScript(({ key, d }) => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + EXAMPLE,
    d: shop,
  });
  await gotoLive(page, `./?view=canvas&example=${EXAMPLE}&live=1&sim=busy${query}`);
  await expect(cards(page)).toHaveCount(2);
  await waitForCameraIdle(page);
};
const collapseAll = async (page: Page) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("Collapse all");
  await page.getByTestId("command-item-action:view.collapse-all").click();
  await expect(cards(page)).toHaveCount(2);
  await waitForCameraIdle(page);
};
/** Takes a boundary down from its card's menu, or puts it back. */
const fault = async (page: Page, id: string) => {
  await card(page, id).click({ button: "right", position: { x: 20, y: 20 } });
  await item(page, "sim.fault").click();
  await item(page, "sim.boundary-down").click();
};

let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
});
test.afterEach(() => expectNoErrors(errors));

test("the run goes on through collapsing and expanding, playing and paused", async ({ page }) => {
  await watch(page);
  await reaches(page, 2500);
  // Messages are drawn, on the lines between the cards.
  await expect.poll(() => livePaint(page, "base")).toBeGreaterThan(50);
  await page.getByTestId("summary-expand-orders").click();
  await expect(page.getByTestId("node-worker")).toBeVisible();
  expect(await clock(page)).toBeGreaterThan(2500);
  // The note is about Worker, open now: the other card steps back.
  await expect(flowNode(page, "group:mail")).toHaveAttribute("data-live-dim", "1");
  await pause(page);
  const at = await clock(page);
  const sent = await page.getByTestId("live-in-system").getAttribute("data-count");
  await collapseAll(page);
  // Paused where it was, and what was between components is drawn between the cards.
  expect(await clock(page)).toBe(at);
  await expect(page.getByTestId("live-in-system")).toHaveAttribute("data-count", sent ?? "");
  await expect.poll(() => livePaint(page, "base")).toBeGreaterThan(50);
  await page.getByTestId("live-play").click();
  await reaches(page, at);
});

test("a card says what is in trouble inside, in words and to a screen reader, and stops once it's well", async ({
  page,
}) => {
  // Wide enough for the whole shop with its boundary's name to click.
  await page.setViewportSize({ width: 2400, height: 1000 });
  await watch(page);
  await expect(trouble(page, "orders")).toHaveCount(0);
  await expect(card(page, "orders")).not.toHaveAttribute("data-trouble", /.*/);
  await fault(page, "orders");
  await expect(card(page, "orders")).toHaveAttribute("data-trouble", "bad");
  await expect(trouble(page, "orders")).toContainText("Orders is down");
  await expect(flowNode(page, "group:orders")).toHaveAccessibleDescription(/Orders is down/);
  // Only what is wrong says so.
  await expect(trouble(page, "mail")).toHaveCount(0);
  await fault(page, "orders");
  await expect(card(page, "orders")).toHaveAttribute("data-trouble", "warn");
  await expect(trouble(page, "orders")).toContainText("Orders is recovering");
  // A look inside and back doesn't forget the outage: what it lost isn't being lost now. Both ways are on the canvas.
  await expect(page.getByTestId("summary-expand-orders")).toHaveAttribute("tabindex", "-1");
  await page.getByTestId("summary-expand-orders").click();
  await expect(page.getByTestId("node-worker")).toBeVisible();
  await waitForCameraIdle(page);
  await clickFitView(page);
  await waitForCameraIdle(page);
  await page.getByTestId("group-label-orders").click();
  await page.getByTestId("group-collapse-orders").click();
  await expect(trouble(page, "orders")).toContainText("Orders is recovering");
  await expect(trouble(page, "orders")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("summary-name-orders")).toHaveText("Orders");
});

test("a component taken down inside is named on the card once it's collapsed, and the tile counts it", async ({
  page,
}) => {
  await watch(page);
  await page.getByTestId("summary-expand-mail").click();
  await waitForCameraIdle(page);
  await page.getByTestId("node-sender").click({ button: "right" });
  await item(page, "sim.fault").click();
  await item(page, "sim.kill").click();
  await collapseAll(page);
  await expect(trouble(page, "mail")).toContainText("Sender is down");
  await expect(page.getByTestId("summary-name-mail")).toBeVisible();
  // Far out there's no room for a sentence: how many, beside the mark.
  await page.mouse.move(600, 600);
  await page.keyboard.down("Control");
  await expect(async () => {
    await page.mouse.wheel(0, 200);
    await expect(trouble(page, "mail")).toContainText(/^×1 failing/, { timeout: 300 });
  }).toPass();
  await page.keyboard.up("Control");
  await expect(card(page, "mail")).toHaveAttribute("data-trouble", "bad");
  await expect(flowNode(page, "group:mail")).toHaveAccessibleDescription(/Sender is down/);
});

test("the narration lights the card and leaves the picture where it is; Details opens the boundary", async ({
  page,
}) => {
  await watch(page, "&paused=1");
  const mark = await cameraJournalMark(page);
  await page.getByTestId("live-play").click();
  await expect(page.getByTestId("live-note-text")).toHaveText("Worker ships each order.");
  await expect(flowNode(page, "group:mail")).toHaveAttribute("data-live-dim", "1");
  await expect(flowNode(page, "group:orders")).not.toHaveAttribute("data-live-dim", /.*/);
  await expect(cards(page)).toHaveCount(2);
  await waitForCameraIdle(page);
  const zoomed = await viewportTransform(page);
  expect((await cameraMoves(page, mark)).filter((m) => /reveal|expand/.test(m))).toEqual([]);
  // Followed or not, both cards are still in the picture.
  for (const id of ["orders", "mail"]) await expect(card(page, id)).toBeInViewport();
  await pause(page);
  expect(await viewportTransform(page)).toBe(zoomed);
  // Asked for, Worker is shown: its boundary opens.
  await page.getByTestId("live-note-details").click();
  await expect(page.getByTestId("node-worker")).toBeVisible();
  await expect(flowNode(page, "worker")).toHaveClass(/selected/);
  await expect(cards(page)).toHaveCount(1);
});

test("a rolled-up line says how many messages a second go over its connections", async ({ page }) => {
  await watch(page);
  await reaches(page, 4000);
  /** Rests the pointer on the line, off its words. */
  const rest = async () => {
    const at = await page.getByTestId(`connection-stroke-${ROLLED}`).evaluate((el: SVGPathElement) => {
      const p = el.getPointAtLength(el.getTotalLength() * 0.05).matrixTransform(el.getScreenCTM() ?? undefined);
      return { x: p.x, y: p.y };
    });
    await page.mouse.move(at.x, at.y + 60);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await expect(page.getByTestId("summary-line-tip")).toContainText("2 connections");
  };
  await rest();
  await expect(page.getByTestId("summary-line-rate")).toHaveText(
    /^[\d.]+\/s on these connections, every attempt counted$/,
  );
  // Out of Live there is nothing to count.
  await page.keyboard.press("l");
  await expect(page.getByTestId("live-controls")).toHaveCount(0);
  await waitForCameraIdle(page);
  await rest();
  await expect(page.getByTestId("summary-line-rate")).toHaveCount(0);
});

test("the keyboard on a rolled-up line shows the same, and it describes the line", async ({ page }) => {
  await watch(page);
  await reaches(page, 3000);
  await page.getByTestId("summary-name-orders").click();
  // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+]");
  const line = page.locator(`.react-flow__edge[data-id="${ROLLED}"]`);
  await expect(line).toBeFocused();
  await expect(page.getByTestId("summary-line-rate")).toBeVisible();
  await expect(line).toHaveAccessibleDescription(/\/s on these connections, every attempt counted/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("summary-line-tip")).toHaveCount(0);
});

test("following one message in slow motion goes through the cards without opening them", async ({ page }) => {
  await watch(page);
  await reaches(page, 500);
  await page.getByTestId("node-web").click({ button: "right" });
  await item(page, "sim.slowmo-from").click();
  await expect(page.getByTestId("live-canvas")).toHaveAttribute("data-slowmo", "playing");
  await expect(page.getByTestId("trace-card")).toBeVisible();
  // The whole journey is told, the hops inside Orders too.
  await expect
    .poll(() => page.getByTestId(/^trace-hop-/).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.node)))
    .toEqual(expect.arrayContaining(["api", "jobs", "worker"]));
  await expect.poll(() => livePaint(page, "over")).toBeGreaterThan(20);
  await expect(cards(page)).toHaveCount(2);
});

test("a message can be clicked to follow it, zoomed out too", async ({ page }) => {
  await watch(page);
  await reaches(page, 2500);
  await pause(page);
  const wrap = page.getByTestId("canvas-wrap");
  await page.mouse.move(600, 600);
  await page.keyboard.down("Control");
  await expect(async () => {
    await page.mouse.wheel(0, 100);
    await expect(wrap).toHaveAttribute("data-low-zoom", /.*/, { timeout: 300 });
  }).toPass();
  await page.keyboard.up("Control");
  // A wheel zoom is manual. Its final transform and detail pass can lag camera idle.
  await waitForStableViewport(page);
  await expect(wrap).not.toHaveAttribute("data-viewport-moving");
  await waitForDetail(page);
  // Any drawn message, clear of the cards.
  const dots = await page.evaluate(async () => {
    const canvas = document.querySelector('[data-testid="live-canvas"]');
    if (!canvas || !window.__liveProbe) throw new Error("Live isn't on");
    const { x, y, width, height } = canvas.getBoundingClientRect();
    const { data } = await window.__liveProbe("base", { x, y, width, height });
    const taken = [...document.querySelectorAll(".react-flow__node")].map((n) => n.getBoundingClientRect());
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < data.length / 4; i += 3) {
      const at = { x: x + (i % Math.round(width)), y: y + Math.floor(i / Math.round(width)) };
      const clear = taken.every(
        (r) => at.x < r.left - 4 || at.x > r.right + 4 || at.y < r.top - 4 || at.y > r.bottom + 4,
      );
      if (data[i * 4 + 3] > 200 && clear) out.push(at);
    }
    return out;
  });
  expect(dots.length).toBeGreaterThan(0);
  const at = dots[Math.floor(dots.length / 2)];
  await page.mouse.move(at.x, at.y);
  await expect(wrap.locator("[data-live-particle]")).toHaveCount(1);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId("trace-card")).toBeVisible();
  await expect(cards(page)).toHaveCount(2);
});

test("the simulation editor picks a component from inside a card by opening it", async ({ page }) => {
  await watch(page, "&paused=1");
  await page.getByTestId("live-more").click();
  await page.getByTestId("live-edit-sims").click();
  await page.getByTestId("sim-panel-traffic-0-node-pick").click();
  await card(page, "orders").click();
  await expect(page.getByTestId("node-api")).toBeVisible();
  await waitForCameraIdle(page);
  await page.getByTestId("node-api").click();
  await expect(page.getByTestId("sim-panel-traffic-0-node")).toHaveValue("api");
});

test("presenting and embeds run on the cards, and a card opens there", async ({ page }) => {
  await watch(page);
  await page.getByTestId("present-toggle").click();
  await expect(cards(page)).toHaveCount(2);
  await expect.poll(() => livePaint(page, "base")).toBeGreaterThan(50);
  // With no menu and no Properties here, the button is the keyboard's way in.
  await page.getByTestId("summary-expand-orders").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-worker")).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
  await page.goto(`./?embed=1&live=1&sim=busy#d=${await encodeShare(shop)}`);
  await expect(cards(page)).toHaveCount(2);
  await expect.poll(() => livePaint(page, "base")).toBeGreaterThan(50);
  await page.getByTestId("summary-expand-orders").click();
  await expect(page.getByTestId("node-worker")).toBeVisible();
});

test("a recording leaves the buttons out of the picture and keeps the trouble", async ({ page }) => {
  await watch(page);
  await fault(page, "orders");
  await expect(trouble(page, "orders")).toBeVisible();
  // What recording puts on the pane (src/live/record/framing.ts).
  await page.getByTestId("canvas-wrap").evaluate((el) => el.setAttribute("data-lv-recording", ""));
  await expect(page.getByTestId("summary-expand-orders")).toBeHidden();
  await expect(trouble(page, "orders")).toBeVisible();
});
