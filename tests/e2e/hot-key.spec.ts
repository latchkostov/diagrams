import type { DiagramFile } from "../../src/model/types";
import {
  STORAGE_KEYS,
  expect,
  expectNoErrors,
  gotoCanvas,
  gotoLive,
  openCheckFinding,
  openEditProperties,
  openInspectorLiveDetails,
  openLiveNodeDetails,
  pauseClock,
  test,
  waitForStableViewport,
} from "./fixtures";

/** Three readers that could take 30 orders a second, and 24 come in. */
const shop: DiagramFile = {
  format: "diagrams/v2",
  title: "Orders by shop",
  planning: { revision: "p4-w4" },
  nodes: [
    { id: "shops", stencil: "client.browser", label: "Shops", x: 0, y: 0, props: { ratePerSec: 24 } },
    { id: "orders", stencil: "kafka.topic", label: "Orders", x: 300, y: 0, props: { partitions: 6 } },
    {
      id: "packing",
      stencil: "service.dotnet",
      label: "Order fulfillment",
      x: 600,
      y: 0,
      props: { replicas: 3, latencyMs: 100, concurrency: 1, jitter: 0 },
    },
    { id: "billing", stencil: "service.dotnet", label: "Billing", x: 600, y: 200, props: { latencyMs: 5 } },
  ],
  edges: [
    { id: "publish", from: "shops", to: "orders", kind: "async" },
    { id: "read", from: "orders", to: "packing", kind: "async", props: { group: "packing" } },
    { id: "bill", from: "orders", to: "billing", kind: "async", props: { group: "billing" } },
  ],
};

test("a hot key is set in Properties, and Live says which partition its messages wait in", async ({
  page,
  consoleErrors,
}) => {
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    value: JSON.stringify(shop),
  });
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&traffic=1");
  await waitForStableViewport(page);
  await pauseClock(page);

  await page.getByTestId("node-orders").click();
  await openEditProperties(page);
  const simulation = page.getByTestId("inspector-section-node-simulation");
  if ((await simulation.getAttribute("aria-expanded")) !== "true") await simulation.click();
  await expect(page.getByTestId("inspector-summary-hot-key")).toHaveText("Spread evenly");
  await page.getByTestId("inspector-section-hot-key").click();
  await page.getByTestId("inspector-field-hotKeyShare").fill("40");
  await expect(page.getByTestId("inspector-hot-key-note")).toContainText("partition 1 gets about 50%");
  // The setting has its control, so it isn't listed a second time.
  await expect(page.getByTestId("inspector-section-node-properties")).toHaveText("Custom properties");

  await page.clock.runFor(8_000);
  await openInspectorLiveDetails(page, "readers");
  // What was just opened is counted with the next numbers that are shown.
  await page.clock.runFor(500);
  const text = /Order fulfillment.? · Partition 1: \d+ waiting\. The other 5: \d+\./;
  await expect(page.getByTestId("planning-live-partition")).toHaveText(text);

  await openLiveNodeDetails(page, "orders", "outcomes");
  await page.clock.runFor(500);
  const card = page.getByTestId("node-detail-orders");
  await expect(card.getByTestId("hover-attention-partition")).toHaveText(text);
  const line = card.getByTestId("hover-attention-partition").locator("span").nth(1);
  expect(await line.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([
    0, 0,
  ]);
  // Both numbers are of the same moment as the lag above them.
  const words = await card.innerText();
  const waiting = [...words.matchAll(/(?:Partition 1|The other 5): (\d+)/g)].map(([, count]) => Number(count));
  expect(waiting).toHaveLength(2);
  expect(words).toMatch(new RegExp(`\\b${waiting[0] + waiting[1]}\\s+Max lag`));
  expectNoErrors(consoleErrors);
});

test("Checks say that a topic can't keep up with its hot key, once and without a fix", async ({
  page,
  consoleErrors,
}) => {
  await gotoCanvas(page, "one-big-shop");
  await page.getByTestId("checks-count").click();
  await openCheckFinding(page, "hot-partition:orders");
  const row = page.getByTestId("check-row-hot-partition:orders");
  await expect(row).toContainText("Orders can't keep up with its hot key");
  await expect(row).toContainText("it would handle 30/s");
  await expect(row).toContainText("its reader gets 12/s. A free reader can take 10/s.");
  await expect(page.getByTestId("check-fix-hot-partition:orders")).toHaveCount(0);
  await expect(page.getByTestId("check-row-capacity:orders")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});
