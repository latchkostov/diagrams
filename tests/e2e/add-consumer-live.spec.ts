import type { Page } from "@playwright/test";
import {
  test,
  expect,
  gotoCanvas,
  expectNoErrors,
  pageLoadTimeout,
  savedDiagram,
  STORAGE_KEYS,
  waitForStableViewport,
} from "./fixtures";

/** Add a consumer in Free play: the run goes on with it (docs/research/live-additions.md). Only data-testid. */

const SLUG = "kafka-order-pipeline";

async function open(page: Page, simulations?: object[]) {
  const start = {
    format: "diagrams/v1",
    title: "Orders",
    nodes: [
      { id: "in", stencil: "client.user", label: "Shops", x: 0, y: 200, props: { ratePerSec: 40 } },
      { id: "topic", stencil: "kafka.topic", label: "Orders", x: 300, y: 200 },
    ],
    edges: [{ id: "e1", from: "in", to: "topic", props: { travelMs: 50 } }],
    ...(simulations && { simulations }),
  };
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    [STORAGE_KEYS.autosavePrefix + SLUG, JSON.stringify(start)] as const,
  );
  await gotoCanvas(page, SLUG);
  await expect(page.getByTestId("node-topic")).toBeVisible();
  await waitForStableViewport(page);
  // The heat map's callout offers the consumer.
  await page.getByTestId("view-button").click();
  await page.getByTestId("capacity-overlay-toggle").click();
  await page.keyboard.press("Escape");
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
}

const count = async (page: Page, id: string, what: "processed" | "backlog") =>
  Number(await page.getByTestId(`node-badge-${id}`).getAttribute(`data-${what}`));
type Saved = { nodes: { id: string; label: string }[] };
const names = async (page: Page) => ((await savedDiagram(page)) as Saved).nodes.map((n) => n.label);

test("a consumer added in Free play works off what the topic kept, and its name doesn't start the run again", async ({
  page,
  consoleErrors,
}) => {
  test.setTimeout(90_000);
  await open(page);
  await expect.poll(() => count(page, "topic", "backlog"), { timeout: 30_000 }).toBeGreaterThan(120);
  // Every notice from here on: one stays on the screen for three seconds only.
  await page.evaluate(() => {
    const notices = ((window as unknown as { notices: string[] }).notices = []) as string[];
    new MutationObserver(() => {
      const said = document.querySelector('[data-testid="live-notice"]')?.textContent;
      if (said && notices.at(-1) !== said) notices.push(said);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const button = page.getByTestId("trouble-add-consumer");
  await expect(button).toBeVisible({ timeout: 15_000 });
  const before = await count(page, "topic", "processed");
  await button.click();
  await expect(page.getByTestId("toast").filter({ hasText: "Added a consumer of Orders." })).toBeVisible();

  const { nodes } = (await savedDiagram(page)) as Saved;
  const id = nodes.find((n) => n.label === "Orders consumer")?.id ?? "";
  expect(id).not.toBe("");
  await expect.poll(() => count(page, id, "processed"), { timeout: 20_000 }).toBeGreaterThan(0);
  // A run that started again would have published less than before by now, and lost what was kept.
  expect(await count(page, "topic", "processed")).toBeGreaterThan(before);

  // Its name, typed slowly: each letter is an edit of the diagram.
  await page.getByTestId(`node-${id}`).click();
  const field = page.getByTestId("inspector-field-label");
  await expect(page.getByTestId("dock-edit-properties").or(field).first()).toBeVisible();
  if (!(await field.isVisible())) await page.getByTestId("dock-edit-properties").click();
  await field.fill("");
  await field.pressSequentially("Order mailer", { delay: 260 });
  await field.press("Enter");
  await expect.poll(() => names(page)).toContain("Order mailer");
  const named = await count(page, "topic", "processed");
  expect(named).toBeGreaterThan(before);
  await expect.poll(() => count(page, "topic", "processed")).toBeGreaterThan(named);
  expect(await page.evaluate(() => (window as unknown as { notices: string[] }).notices)).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("Undo takes the run back to before the consumer", async ({ page, consoleErrors }) => {
  await open(page);
  await expect.poll(() => count(page, "topic", "backlog"), { timeout: 30_000 }).toBeGreaterThan(60);
  await page.getByTestId("trouble-add-consumer").click({ timeout: 15_000 });
  const kept = await count(page, "topic", "backlog");
  await expect.poll(() => count(page, "topic", "processed"), { timeout: 20_000 }).toBeGreaterThan(kept + 60);
  await page.getByTestId("add-consumer-undo").click();
  await expect(page.getByTestId("live-notice")).toContainText("The run is back where it was just before the addition.");
  await expect.poll(() => names(page)).toEqual(["Shops", "Orders"]);
  // What was kept is there again, and nobody reads it.
  const back = await count(page, "topic", "backlog");
  expect(back).toBeGreaterThan(60);
  await expect.poll(() => count(page, "topic", "backlog")).toBeGreaterThan(back);
  expectNoErrors(consoleErrors);
});

test("a consumer added in a simulation joins it, and the timeline goes to before and after", async ({
  page,
  consoleErrors,
}) => {
  test.setTimeout(90_000);
  await open(page, [
    {
      id: "rush",
      title: "Rush",
      durationMs: 60_000,
      scale: 1,
      traffic: [{ id: "a", node: "in", shape: { kind: "constant", ratePerSec: 20, durationMs: 60_000 } }],
    },
  ]);
  await page.getByTestId("live-sim-picker").selectOption("rush");
  const clock = async () => Number(await page.getByTestId("live-clock").getAttribute("data-ms"));
  await expect.poll(() => count(page, "topic", "backlog"), { timeout: 30_000 }).toBeGreaterThan(40);
  await page.getByTestId("trouble-add-consumer").click({ timeout: 15_000 });
  await expect(page.getByTestId("toast").filter({ hasText: "Added a consumer of Orders." })).toBeVisible();
  const id = ((await savedDiagram(page)) as Saved).nodes.find((n) => n.label === "Orders consumer")?.id ?? "";
  await expect.poll(() => count(page, id, "processed"), { timeout: 20_000 }).toBeGreaterThan(20);
  await expect(page.getByTestId("live-notice")).toHaveCount(0);

  const seek = async (fraction: number) => {
    const input = page.getByTestId("live-timeline-input");
    await input.evaluate(
      (el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, String(value));
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
      Math.round(Number(await input.getAttribute("max")) * fraction),
    );
    await input.dispatchEvent("pointerup");
    await expect.poll(clock).toBe(60_000 * fraction);
  };
  await page.getByTestId("live-play").click();
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "paused");
  await seek(0.5);
  const at30 = await count(page, id, "processed");
  expect(at30).toBeGreaterThan(20);
  // Selected, its details are in the panel.
  await page.locator(".react-flow__pane").click({ position: { x: 300, y: 560 } });
  await page.getByTestId(`node-${id}`).hover();
  await expect(page.getByTestId(`node-detail-${id}`)).toContainText(/Joined at \d+\.\d s/);
  await page.mouse.move(700, 200);
  await seek(0.01);
  await expect(page.getByTestId(`node-joins-${id}`)).toHaveText(/^Joins at \d+\.\d s$/);
  await expect(page.getByTestId(`node-badge-${id}`)).toHaveCount(0);
  await seek(0.5);
  await expect(page.getByTestId(`node-joins-${id}`)).toHaveCount(0);
  await expect.poll(() => count(page, id, "processed")).toBe(at30);

  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("live-notice")).toContainText("The run is back where it was just before the addition.");
  expect(await clock()).toBeLessThan(30_000);
  await expect.poll(() => names(page)).toEqual(["Shops", "Orders"]);
  expectNoErrors(consoleErrors);
});

test("what can't join says why the run started again", async ({ page, consoleErrors }) => {
  await open(page);
  await expect.poll(() => count(page, "topic", "backlog"), { timeout: 30_000 }).toBeGreaterThan(20);
  // A second Shops reads from no topic.
  await page.getByTestId("node-in").click();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.getByTestId("live-notice")).toContainText(
    "The diagram changed, so the simulation restarted. Only the first reader of a topic or queue can be added without a restart.",
  );
  expectNoErrors(consoleErrors);
});
