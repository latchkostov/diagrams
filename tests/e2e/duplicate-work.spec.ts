import type { Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import {
  STORAGE_KEYS,
  expect,
  expectNoErrors,
  gotoCanvas,
  gotoLive,
  openLiveNodeDetails,
  pauseClock,
  savedDiagram,
  test,
  waitForStableViewport,
} from "./fixtures";

const open = (page: Page, d: DiagramFile) =>
  page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    value: JSON.stringify(d),
  });

/** Orders waits 300 ms for a payment that takes 400, and tries twice. */
const shop = (revision: "p4-w5" | "p4-w6", idempotent?: true): DiagramFile => ({
  format: "diagrams/v2",
  title: "Two charges",
  planning: { revision },
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0, props: { ratePerSec: 2 } },
    { id: "app", stencil: "service.node", label: "Orders", x: 300, y: 0, props: { latencyMs: 5, jitter: 0 } },
    {
      id: "pay",
      stencil: "service.node",
      label: "Payments",
      x: 600,
      y: 0,
      props: { latencyMs: 5, jitter: 0, ...(idempotent && { idempotent }) },
    },
    { id: "bank", stencil: "generic.service", label: "Bank", x: 900, y: 0, props: { latencyMs: 400, jitter: 0 } },
  ],
  edges: [
    { id: "in", from: "web", to: "app", kind: "sync", props: { travelMs: 10 } },
    {
      id: "order",
      from: "app",
      to: "pay",
      kind: "sync",
      props: {
        travelMs: 10,
        caller: { deadlineMs: 300, retry: { maxAttempts: 2, backoffMs: 50, strategy: "fixed", retryOn: ["timeout"] } },
      },
    },
    { id: "charge", from: "pay", to: "bank", kind: "sync", props: { travelMs: 10 } },
  ],
});

test("a component is made idempotent in Properties, and one undo takes it back", async ({ page, consoleErrors }) => {
  await open(page, shop("p4-w5"));
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("node-pay").click();
  const simulation = page.getByTestId("inspector-section-node-simulation");
  if ((await simulation.getAttribute("aria-expanded")) !== "true") await simulation.click();
  const box = page.getByTestId("inspector-field-idempotent");
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  const saved = async () => {
    const d = await savedDiagram(page);
    return [d.planning?.revision, d.nodes.find((n) => n.id === "pay")?.props?.idempotent];
  };
  await expect.poll(saved).toEqual(["p4-w6", true]);
  await box.blur();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(saved).toEqual(["p4-w5", undefined]);
  await expect(box).not.toBeChecked();
  expectNoErrors(consoleErrors);
});

test("Live says what was done again, on the canvas and in the card", async ({ page, consoleErrors }) => {
  await open(page, shop("p4-w6"));
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&traffic=1");
  await waitForStableViewport(page);
  await pauseClock(page);
  await page.clock.runFor(10_000);
  for (const id of ["pay", "bank"]) await expect(page.getByTestId(`node-again-${id}`)).toHaveText(/\d+ done again/);
  await expect(page.getByTestId("node-again-app")).toHaveCount(0);
  await openLiveNodeDetails(page, "bank", "outcomes");
  await page.clock.runFor(500);
  await expect(page.getByTestId("node-detail-bank").getByTestId("node-repeated-total")).toContainText("Done again");
  expectNoErrors(consoleErrors);
});

test("Live says what an idempotent component skipped, and nothing behind it was done again", async ({
  page,
  consoleErrors,
}) => {
  await open(page, shop("p4-w6", true));
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&traffic=1");
  await waitForStableViewport(page);
  await pauseClock(page);
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("node-again-pay")).toHaveText(/\d+ copies skipped/);
  await expect(page.getByTestId("node-again-bank")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});
