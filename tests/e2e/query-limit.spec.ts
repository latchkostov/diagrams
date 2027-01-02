import type { Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import {
  STORAGE_KEYS,
  expect,
  expectNoErrors,
  gotoCanvas,
  gotoLive,
  openCheckFinding,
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

/** 300 orders a second, from more threads than the database has places. */
const shop: DiagramFile = {
  format: "diagrams/v2",
  title: "One database",
  planning: { revision: "p4-w4" },
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0, props: { ratePerSec: 300 } },
    {
      id: "app",
      stencil: "service.node",
      label: "Orders",
      x: 300,
      y: 0,
      props: { replicas: 8, concurrency: 8, latencyMs: 5, jitter: 0 },
    },
    { id: "db", stencil: "postgres", label: "Orders DB", x: 600, y: 0, props: { latencyMs: 40, jitter: 0 } },
  ],
  edges: [
    { id: "in", from: "web", to: "app", kind: "sync", props: { travelMs: 10 } },
    { id: "query", from: "app", to: "db", kind: "sync", props: { travelMs: 10 } },
  ],
};

/** The same with 8 places: 200 a second. */
const limited: DiagramFile = {
  ...shop,
  planning: { revision: "p4-w5" },
  nodes: shop.nodes.map((n) => (n.id === "db" ? { ...n, props: { ...n.props, querySlots: 8 } } : n)),
};

test("a database's queries at once are set in Properties, undone in one step, and Live says who waits", async ({
  page,
  consoleErrors,
}) => {
  await open(page, shop);
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("node-db").click();
  const simulation = page.getByTestId("inspector-section-node-simulation");
  if ((await simulation.getAttribute("aria-expanded")) !== "true") await simulation.click();
  await expect(page.getByTestId("inspector-summary-query-limit")).toHaveText("No limit");
  await page.getByTestId("inspector-section-query-limit").click();
  const field = page.getByTestId("inspector-field-querySlots");
  // One digit after the other: the first one moves the diagram to the version that plays it.
  await field.focus();
  await page.keyboard.type("12");
  await expect(field).toHaveValue("12");
  await expect(field).toBeFocused();
  await expect(page.getByTestId("inspector-query-limit-note")).toHaveText(
    "At 40 ms a query, that's at most about 300/s.",
  );
  const saved = async () => {
    const d = await savedDiagram(page);
    return [d.planning?.revision, d.nodes.find((n) => n.id === "db")?.props?.querySlots];
  };
  await expect.poll(saved).toEqual(["p4-w5", 12]);
  await field.blur();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(saved).toEqual(["p4-w4", undefined]);
  expectNoErrors(consoleErrors);
});

test("Live says that a database is at its limit", async ({ page, consoleErrors }) => {
  await open(page, limited);
  await page.clock.install();
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&traffic=1");
  await waitForStableViewport(page);
  await pauseClock(page);
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("node-queries-db")).toHaveText(/8\/8 queries · \d+ waiting/);
  await openLiveNodeDetails(page, "db", "threads");
  await page.clock.runFor(500);
  const card = page.getByTestId("node-detail-db");
  await expect(card).toContainText("At its limit of 8 queries at once; the next ones wait.");
  await expect(card.getByTestId("node-queries-detail-db")).toHaveText(
    /Works on 8 of at most 8 queries at once\. \d+ waiting, first come, first served\./,
  );
  expectNoErrors(consoleErrors);
});

test("Checks say that a database can't keep up, without a fix", async ({ page, consoleErrors }) => {
  await open(page, limited);
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("checks-count").click();
  await openCheckFinding(page, "capacity:db");
  const row = page.getByTestId("check-row-capacity:db");
  await expect(row).toContainText("Orders DB can't keep up");
  await expect(row).toContainText("queries wait, in it or in what calls it.");
  await expect(page.getByTestId("check-fix-capacity:db")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});
