import type { Page } from "@playwright/test";
import {
  test,
  expect,
  expectNoErrors,
  livePaint,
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

async function pasteMermaid(page: Page) {
  await page.goto("./?view=canvas&new=1");
  await page.getByTestId("start-paste").click();
  await page.getByTestId("paste-input").fill(MERMAID);
  await page.getByTestId("paste-submit").click();
  await expect(page.getByTestId("node-web")).toBeVisible({ timeout: pageLoadTimeout() });
  await waitForAutosave(page);
}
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
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByTestId("canvas-wrap")).toBeFocused();
  await expect.poll(() => livePaint(page, "base"), "messages move").toBeGreaterThan(20);
  await waitForAutosave(page);
  const after = await savedCurrentDiagram(page);
  const from = after.edges.find((e) => e.to === "web")?.from;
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
  await page.getByTestId("send-traffic-undo").click();
  await expect(offer(page)).toBeVisible();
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
  await page.keyboard.press(`${MOD}+k`);
  await expect(page.getByTestId("command-input")).toBeFocused({ timeout: pageLoadTimeout() });
  await page.keyboard.type("Check diagram");
  await page.getByTestId("command-item-action:canvas.check-diagram").click();
  const run = page.getByTestId("checks-breaks-run");
  await run.click({ timeout: pageLoadTimeout() });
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
  await waitForAutosave(page);
  expect((await savedCurrentDiagram(page)).nodes).toHaveLength(4);
  expectNoErrors(consoleErrors);
});
