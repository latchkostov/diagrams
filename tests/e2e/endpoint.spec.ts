import type { Page } from "@playwright/test";
import { endpointFixture } from "../../src/lab/endpointFixture";
import { test, expect, expectNoErrors, gotoCanvas, savedDiagram, waitForStableViewport } from "./fixtures";

const picker = (page: Page) => page.getByTestId("inspector-field-endpoint");
const choose = (page: Page, key: string) => page.getByTestId("context-menu-item-" + key);
const saved = async (page: Page) => (await savedDiagram(page)).edges.find((e) => e.id === "lookup")?.props;

async function openRequest(page: Page, d = endpointFixture()) {
  await gotoCanvas(page, "new");
  await page.getByTestId("import-input").setInputFiles({
    name: "catalog.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(d)),
  });
  await expect(page.getByTestId("diagram-title")).toHaveText(d.title);
  await waitForStableViewport(page);
  await page.getByTestId("edge-label-lookup").click();
}

test("Sale day can switch the Stock request from reserving to looking up a product", async ({
  page,
  consoleErrors,
}) => {
  await gotoCanvas(page, "sale-day");
  await waitForStableViewport(page);
  await page.getByTestId("edge-label-reserve-stock").click();
  await expect(picker(page)).toContainText("POST /reservations");
  await picker(page).click();
  await choose(page, "0").click();
  await expect(picker(page)).toContainText("GET /products/{sku}");
  const target = async () =>
    (await savedDiagram(page)).edges.find((edge) => edge.id === "reserve-stock")?.props?.endpointId;
  await expect.poll(target).toBe("product");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(target).toBe("reserve");
  expectNoErrors(consoleErrors);
});

test("Target endpoint uses keyboard selection, separate undo steps and persisted opaque IDs", async ({
  page,
  consoleErrors,
}) => {
  const d = endpointFixture();
  d.edges[0].props = { travelMs: 0, tag: "keep" };
  await openRequest(page, d);
  const field = picker(page);
  await expect(field).toContainText("Whole node");
  await field.press("Enter");
  await expect(choose(page, "0")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toContainText("Whole node");
  await field.press("Enter");
  await expect(choose(page, "1")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(field).toContainText("POST /items");
  await expect(field).toBeFocused();
  await expect.poll(() => saved(page)).toEqual({ ...d.edges[0].props, endpointId: "write" });
  await field.click();
  await choose(page, "0").click();
  await expect(field).toContainText("GET /items");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(page)).toEqual({ ...d.edges[0].props, endpointId: "write" });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(page)).toEqual(d.edges[0].props);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => saved(page)).toEqual({ ...d.edges[0].props, endpointId: "write" });
  await page.reload();
  await waitForStableViewport(page);
  await page.getByTestId("edge-label-lookup").click();
  await expect(field).toContainText("POST /items");
  await page.getByTestId("inspector-section-edge-advanced").click();
  await expect(page.getByTestId("inspector-prop-remove-tag")).toBeVisible();
  await expect(page.getByTestId("inspector-prop-remove-endpointId")).toHaveCount(0);
  await field.click();
  await choose(page, "whole").click();
  await expect.poll(() => saved(page)).toEqual(d.edges[0].props);
  await page.getByTestId("inspector-prop-new").fill("endpointId");
  await expect(page.getByTestId("inspector-prop-add")).toBeDisabled();
  expectNoErrors(consoleErrors);
});

test("A missing endpoint stays explicit and the last of 500 endpoints is searchable by ID", async ({
  page,
  consoleErrors,
}) => {
  const d = endpointFixture();
  d.edges[0].props = { endpointId: "gone" };
  d.nodes[1].props = {
    endpoints: Array.from({ length: 500 }, (_, i) => ({
      id: i === 499 ? "whole" : "read-" + i,
      method: "GET",
      path: "/items",
    })),
  };
  await openRequest(page, d);
  const field = picker(page);
  await expect(field).toContainText("Missing endpoint (gone)");
  expect(await saved(page)).toEqual({ endpointId: "gone" });
  await page.getByTestId("inspector-endpoint-next").click();
  await expect(page.getByTestId("inspector-endpoint-results")).toContainText("51–100");
  await field.click();
  await expect(choose(page, "50")).toBeVisible();
  await expect(choose(page, "100")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("inspector-endpoint-search").fill("whole");
  await field.click();
  await expect(choose(page, "499")).toContainText("GET /items");
  await choose(page, "499").click();
  await expect(field).toContainText('GET /items · "whole"');
  await expect.poll(() => saved(page)).toEqual({ endpointId: "whole" });
  await field.click();
  await choose(page, "whole").click();
  await expect(field).toContainText("Whole node");
  await expect.poll(async () => (await saved(page))?.endpointId).toBeUndefined();
  expectNoErrors(consoleErrors);
});

test("A custom target ID stays editable while typing and clearing its last missing reference restores focus", async ({
  page,
  consoleErrors,
}) => {
  const d = endpointFixture();
  d.nodes[1].props = {};
  await openRequest(page, d);
  await expect(picker(page)).toHaveCount(0);
  await page.getByTestId("inspector-section-edge-advanced").click();
  await page.getByTestId("inspector-prop-new").fill("endpointId");
  await page.getByTestId("inspector-prop-add").click();
  const raw = page.getByTestId("inspector-prop-endpointId");
  await raw.pressSequentially("future");
  await expect(raw).toHaveValue("future");
  await expect(picker(page)).toContainText("Missing endpoint (future)");
  await picker(page).press("Enter");
  await expect(choose(page, "whole")).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(picker(page)).toHaveCount(0);
  await expect(page.getByTestId("inspector-field-relation")).toBeFocused();
  await expect.poll(() => saved(page)).toEqual({ travelMs: 0 });
  expectNoErrors(consoleErrors);
});
