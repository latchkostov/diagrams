import type { Page } from "@playwright/test";
import type { DiagramFile, DiagramNode } from "../../src/model/types";
import {
  test,
  expect,
  expectNoErrors,
  livePaint,
  openLiveInputs,
  pageLoadTimeout,
  savedCurrentDiagram,
  waitForAutosave,
  waitForLiveSession,
} from "./fixtures";

// "Nothing is sending traffic yet. [Send traffic into Web app]" (docs/design-review/2026-12-31-send-traffic.md): a
// diagram that was pasted or drawn has nobody who sends, so Live and What breaks first? offer to add one.
// data-testid only.

const MOD = "ControlOrMeta";
const MERMAID = `flowchart LR
  web[Web app] --> api[Orders API]
  api --> db[(Orders)]
`;

async function paste(page: Page, text: string) {
  await page.goto("./?view=canvas&new=1");
  await page.getByTestId("start-paste").click();
  await page.getByTestId("paste-input").fill(text);
  await page.getByTestId("paste-submit").click();
  await expect(page.getByTestId("paste-input")).toHaveCount(0, { timeout: pageLoadTimeout() });
  await expect(page.getByTestId("start-card")).toHaveCount(0);
  await waitForAutosave(page);
}
const pasteMermaid = (page: Page) => paste(page, MERMAID);
const drawn = (page: Page, d: Partial<DiagramFile>) =>
  paste(page, JSON.stringify({ format: "diagrams/v1", title: "Drawn", edges: [], ...d }));
async function goLive(page: Page) {
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
}
async function askWhatBreaks(page: Page) {
  await page.keyboard.press(`${MOD}+k`);
  await expect(page.getByTestId("command-input")).toBeFocused({ timeout: pageLoadTimeout() });
  await page.keyboard.type("Check diagram");
  await page.getByTestId("command-item-action:canvas.check-diagram").click();
  await page.getByTestId("checks-breaks-run").click({ timeout: pageLoadTimeout() });
}
const saved = async (page: Page) => {
  await waitForAutosave(page);
  return savedCurrentDiagram(page);
};
const anyOffer = (page: Page) => page.getByTestId(/^send-traffic-(?!undo)/);
const moving = (page: Page) => expect.poll(() => livePaint(page, "base"), "messages move").toBeGreaterThan(20);
const web: DiagramNode = { id: "web", stencil: "service.node", label: "Web app", x: 0, y: 0 };
const api: DiagramNode = { id: "api", stencil: "service.node", label: "API", x: 400, y: 0 };
/** Somebody who is there, connected, and sends nothing. */
const shopper: DiagramNode = {
  id: "shopper",
  stencil: "client.user",
  label: "Shopper",
  x: -400,
  y: 0,
  props: { ratePerSec: 0 },
};
const shop: Partial<DiagramFile> = {
  nodes: [shopper, web, api],
  edges: [
    { id: "s-w", from: "shopper", to: "web", kind: "sync" },
    { id: "w-a", from: "web", to: "api", kind: "sync" },
  ],
};
const notice = (page: Page) => page.getByTestId("live-notice");
const offer = (page: Page) => page.getByTestId("send-traffic-web");

test("pasted Mermaid moves in Live after one press, and one Undo takes it back", async ({ page, consoleErrors }) => {
  await pasteMermaid(page);
  const before = await savedCurrentDiagram(page);
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
  await expect(notice(page)).toContainText("Nothing is sending traffic yet.");
  await expect(offer(page)).toHaveText(/Send traffic into .?Web app/);
  await expect(page.getByTestId(/^send-traffic-/)).toHaveCount(1);
  expect(await livePaint(page, "base")).toBe(0);

  // By keyboard: the focus goes on to the canvas when the offer goes.
  await offer(page).focus();
  await page.keyboard.press("Enter");
  await moving(page);
  // At once, not when a passing notice has gone: nothing ran before, so nothing "restarted".
  expect(await notice(page).count()).toBe(0);
  await expect(page.getByTestId("canvas-wrap")).toBeFocused();
  const after = await saved(page);
  const line = after.edges.find((e) => e.to === "web");
  // A person's request, which waits for its answer, as one drawn by hand would be.
  expect(line?.kind).toBe("sync");
  const from = line?.from;
  const source = after.nodes.find((n) => n.id === from);
  expect(source).toMatchObject({ label: "Incoming traffic", sublabel: "Example rate", props: { ratePerSec: 2 } });
  await expect(page.getByTestId(`node-${from}`)).toBeInViewport();

  await page.keyboard.press(`${MOD}+z`);
  await expect(page.getByTestId(`node-${from}`)).toHaveCount(0);
  await expect(offer(page)).toBeVisible();
  await waitForAutosave(page);
  const undone = await savedCurrentDiagram(page);
  expect([undone.nodes, undone.edges]).toEqual([before.nodes, before.edges]);
  expectNoErrors(consoleErrors);
});

test("the toast's Undo takes it back as well", async ({ page }) => {
  await pasteMermaid(page);
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
  await offer(page).click();
  await expect(notice(page)).toHaveCount(0);
  expect((await saved(page)).nodes).toHaveLength(4);
  await page.getByTestId("send-traffic-undo").click();
  await expect(offer(page)).toBeVisible();
  const { nodes, edges } = await saved(page);
  expect([nodes.length, edges.length]).toEqual([3, 2]);
});

test("on a phone the sender and its messages are in view, and nothing covers Undo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await pasteMermaid(page);
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
  await offer(page).click();
  await waitForAutosave(page);
  const { nodes } = await savedCurrentDiagram(page);
  const source = nodes.find((n) => n.label === "Incoming traffic");
  const card = page.getByTestId(`node-${source?.id}`);
  await expect(card).toBeInViewport({ ratio: 0.99 });
  // Not the whole diagram at a quarter of its size, where nothing is seen to move.
  await expect.poll(async () => (await card.boundingBox())?.width).toBeGreaterThan(180);
  await expect.poll(() => livePaint(page, "base")).toBeGreaterThan(20);
  // Properties stays closed: on a phone it's a sheet over the messages.
  await expect(page.getByTestId("inspector")).toHaveAttribute("data-collapsed", "1");
  // A plain click: Playwright refuses one that something covers.
  await page.getByTestId("send-traffic-undo").click();
  await expect(offer(page)).toBeVisible();
});

test("What breaks first? offers the same, then ranks the outages", async ({ page, consoleErrors }) => {
  await pasteMermaid(page);
  await askWhatBreaks(page);
  const run = page.getByTestId("checks-breaks-run");
  await expect(page.getByTestId("checks-breaks-status")).toHaveText(
    "No messages to lose yet: nothing is sending traffic.",
  );
  await offer(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-status", "done", {
    timeout: pageLoadTimeout(),
  });
  await expect(page.getByTestId("traffic-offers")).toHaveCount(0);
  await expect(page.getByTestId("checks-breaks-rows")).toContainText("Orders API");
  await expect(run).toBeFocused();
  const { nodes } = await saved(page);
  expect(nodes).toHaveLength(4);
  await expect(page.getByTestId(`node-${nodes.find((n) => n.label === "Incoming traffic")?.id}`)).toBeInViewport();
  expectNoErrors(consoleErrors);
});

test("offers only what a message can reach", async ({ page }) => {
  await drawn(page, { nodes: [{ id: "prom", stencil: "prometheus", label: "Prometheus", x: 0, y: 0 }] });
  await goLive(page);
  await expect(notice(page)).toContainText("Add a component that takes messages first.");
  await expect(anyOffer(page)).toHaveCount(0);
});

test("a component that takes no messages doesn't hide the entrance behind it", async ({ page }) => {
  await drawn(page, {
    nodes: [
      { id: "vault", stencil: "azure.key-vault", label: "Keys", x: -400, y: 0 },
      web,
      { ...api, id: "jobs", y: 300 },
      { ...api, id: "db", stencil: "db.postgres", x: 800, y: 300 },
    ],
    edges: [
      { id: "v-w", from: "vault", to: "web", kind: "sync" },
      { id: "w-d", from: "web", to: "db", kind: "sync" },
      { id: "j-d", from: "jobs", to: "db", kind: "sync" },
    ],
  });
  await goLive(page);
  await expect(offer(page)).toBeVisible();
});

test("starts a source that the Inputs hold at zero", async ({ page }) => {
  await drawn(page, shop);
  await goLive(page);
  await openLiveInputs(page);
  const rate = page.getByTestId("capacity-rate-shopper");
  for (const value of ["5", "0"]) {
    await rate.fill(value);
    await rate.press("Enter");
  }
  await page.getByTestId("send-traffic-shopper").click();
  await expect(notice(page)).toHaveCount(0);
  await moving(page);
});

test("the sender stands clear of every boundary, note and card", async ({ page }) => {
  await drawn(page, {
    nodes: [
      web,
      // A card that grew with its words, and one in a boundary of its own.
      { id: "other", stencil: "service.node", label: "Other", x: -1000, y: 20, group: "vpc" },
    ],
    groups: [{ id: "vpc", label: "Other VPC", tone: "neutral", x: -1050, y: -150, width: 900, height: 400 }],
    annotations: [{ id: "note", kind: "note", text: "Read me", x: -420, y: 290, width: 300, height: 200 }],
  });
  await goLive(page);
  await offer(page).click();
  await expect(notice(page)).toHaveCount(0);
  const { nodes, groups = [], annotations = [] } = await saved(page);
  const source = nodes.find((n) => n.label === "Incoming traffic");
  if (!source) throw new Error("no source was added");
  expect(source.group).toBeUndefined();
  const clear = (b: { x: number; y: number; width?: number; height?: number }) =>
    source.x + 220 <= b.x ||
    source.y + 72 <= b.y ||
    b.x + (b.width ?? 220) <= source.x ||
    b.y + (b.height ?? 72) <= source.y;
  for (const box of [...groups, ...annotations, ...nodes.filter((n) => n !== source)])
    expect(clear(box), box.id).toBe(true);
});

test("Undo leaves the edit from just before the press", async ({ page }) => {
  await drawn(page, { ...shop, nodes: [shopper, web, api, { ...api, id: "extra", label: "Extra", y: 300 }] });
  await goLive(page);
  await expect(page.getByTestId("send-traffic-shopper")).toBeVisible();
  await page.getByTestId("node-extra").click();
  // Both within the time in which edits would join one step.
  await page.keyboard.press("Delete");
  await page.getByTestId("send-traffic-shopper").evaluate((el: HTMLElement) => el.click());
  await expect(notice(page)).toHaveCount(0);
  await page.getByTestId("send-traffic-undo").click();
  await expect(page.getByTestId("send-traffic-shopper")).toBeVisible();
  await expect(page.getByTestId("node-extra")).toHaveCount(0);
});

test("a press while Live is paused plays it", async ({ page }) => {
  await pasteMermaid(page);
  await goLive(page);
  await page.getByTestId("live-play").click();
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "paused");
  await offer(page).click();
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
  await moving(page);
});

test("the offer's words for everyone: its rate is described, and no button is in a live region", async ({ page }) => {
  await pasteMermaid(page);
  await goLive(page);
  await expect(offer(page)).toHaveAccessibleDescription("At an example rate.");
  await expect(notice(page).getByText("At an example rate.")).toBeVisible();
  await expect(notice(page).getByRole("status")).toHaveText("Nothing is sending traffic yet.");
  expect(await offer(page).evaluate((el) => el.closest("[role=status], [aria-live]"))).toBeNull();
});

test("a refusal leaves the focus on the offer while a boundary is collapsed", async ({ page }) => {
  const group = { id: "eu", label: "Europe", tone: "neutral" as const, x: 360, y: -60, width: 320, height: 200 };
  await drawn(page, { nodes: [web, { ...api, group: "eu" }], groups: [{ ...group, collapsed: true }] });
  await askWhatBreaks(page);
  await offer(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("toast-expand-all")).toBeVisible();
  await expect(offer(page)).toBeFocused();
});

test.describe("by touch on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test("the offers are big enough to tap", async ({ page }) => {
    await pasteMermaid(page);
    await goLive(page);
    await expect.poll(async () => (await offer(page).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await offer(page).tap();
    await expect(notice(page)).toHaveCount(0);
  });

  test("a sender in a collapsed boundary: its card comes into view", async ({ page }) => {
    const people = {
      id: "people",
      label: "People",
      tone: "neutral" as const,
      x: -3060,
      y: -60,
      width: 320,
      height: 200,
    };
    await drawn(page, {
      ...shop,
      nodes: [{ ...shopper, x: -3000, group: "people" }, web, api],
      groups: [{ ...people, collapsed: true }],
    });
    await goLive(page);
    await page.getByTestId("send-traffic-shopper").tap();
    await expect(notice(page)).toHaveCount(0);
    await expect(page.getByTestId("summary-card-people")).toBeInViewport({ ratio: 0.99 });
  });
});
