import type { Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import {
  STORAGE_KEYS,
  expect,
  expectNoErrors,
  gotoLive,
  openInspectorLiveDetails,
  openLiveNodeDetails,
  pauseClock,
  test,
  waitForStableViewport,
} from "./fixtures";

/** The example's run with a pause between tries: from 4 s to 19 s the archive is down, and failed orders wait. */
async function outage(page: Page) {
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=one-bad-order&live=1&sim=with-a-pause&paused=1");
  await waitForStableViewport(page);
  await pauseClock(page);
  await page.getByTestId("live-play").click();
  await page.clock.runFor(8_000);
}

test("a queue shows how many failed messages wait for their next try", async ({ page, consoleErrors }) => {
  await outage(page);
  const waiting = page.getByTestId("node-retry-sqs");
  await expect(waiting).toHaveText(/[1-4] waiting to retry$/);
  await expect(waiting).toHaveAttribute("title", /delivered again/);
  // Kafka's reader keeps a failed order in hand, so nothing waits in the topic for another try.
  await expect(page.getByTestId("node-badge-kafka")).toBeVisible();
  await expect(page.getByTestId("node-retry-kafka")).toHaveCount(0);

  await page.getByTestId("live-play").click();
  // The card has room for four numbers: what waits to be retried is one of them, whole and readable.
  await openLiveNodeDetails(page, "sqs", "outcomes");
  const vitals = page.getByTestId("node-detail-sqs").getByTestId("hover-vitals");
  await expect(vitals).toContainText(/[1-4]\s*To retry$/);
  const box = await vitals.evaluate((el) => ({
    count: el.childElementCount,
    cut: [el, ...el.querySelectorAll("*")].filter(
      (e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1,
    ).length,
  }));
  expect(box).toEqual({ count: 4, cut: 0 });
  await page.keyboard.press("Escape");

  await page.getByTestId("node-sqs").click();
  await openInspectorLiveDetails(page, "outcomes");
  await expect(page.getByTestId("inspector-live-outcome-redelivering")).toHaveText(/Waiting to retry\s*[1-4]$/);
  expectNoErrors(consoleErrors);
});

/** One queue whose only reader always fails: each order waits five seconds there between tries. */
const failing: DiagramFile = {
  format: "diagrams/v2",
  title: "A queue whose reader fails",
  planning: { revision: "p4-w4" },
  nodes: [
    { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0, props: { ratePerSec: 1 } },
    { id: "orders", stencil: "aws.sqs", label: "Orders", x: 300, y: 0, props: { redeliveryMs: 5000 } },
    { id: "packing", stencil: "generic.service", label: "Packing", x: 600, y: 0, props: { failureRate: 1 } },
  ],
  edges: [
    { id: "publish", from: "shop", to: "orders", kind: "async" },
    { id: "consume", from: "orders", to: "packing", kind: "async" },
  ],
};

test("a traced order says that it waits at its queue, and for how long", async ({ page, consoleErrors }) => {
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    value: JSON.stringify(failing),
  });
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&traffic=0");
  await waitForStableViewport(page);
  await page.getByTestId("node-shop").click({ button: "right" });
  await page.getByTestId("context-menu-item-sim.trace-next").click();
  await expect(page.getByTestId("trace-card")).toHaveAttribute("data-state", "waiting");
  await pauseClock(page);
  await page.getByTestId("trace-send-one").click();
  await expect
    .poll(async () => {
      await page.clock.runFor(500);
      return page.getByTestId("trace-card").innerText();
    })
    .toContain("waits 5.00 s at Orders");
  expectNoErrors(consoleErrors);
});
