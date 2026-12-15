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

test("OpenAPI endpoints append together and only an explicit choice changes a Request", async ({
  page,
  consoleErrors,
}) => {
  const d = endpointFixture();
  d.edges[0].props = { travelMs: 0, endpointId: "read" };
  await openRequest(page, d);
  const open = await showCatalogImport(page);
  const file = page.getByTestId("routes-import-file");
  const apply = page.getByTestId("routes-import-apply");
  const issues = page.getByTestId("routes-import-issues");
  const catalog = async () => (await savedDiagram(page)).nodes.find((n) => n.id === "catalog")?.props;
  const initial = await catalog();
  if (!Array.isArray(initial?.endpoints)) throw new Error("Missing Catalog endpoints");
  const json = {
    name: "catalog.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        openapi: "3.1.0",
        paths: {
          "/items": { get: {} },
          "/status": { get: {} },
          "/items/{sku}/hold": { post: { operationId: "read" } },
        },
      }),
    ),
  };
  await open.click();
  await file.setInputFiles(json);
  await expect(issues).toContainText("duplicate endpoint");
  await expect(page.getByTestId("routes-import-target")).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await page.getByTestId("routes-import-select").click();
  await apply.click();
  await expect(open).toBeFocused();
  const after = {
    ...initial,
    endpoints: [
      ...initial.endpoints,
      { id: "endpoint-1", method: "GET", path: "/status" },
      { id: "endpoint-2", method: "POST", path: "/items/{sku}/hold" },
    ],
  };
  await expect.poll(catalog).toEqual(after);
  await expect.poll(() => saved(page)).toEqual(d.edges[0].props);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(catalog).toEqual(initial);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(catalog).toEqual(after);
  await page.getByTestId("node-catalog").click();
  await open.click();
  await file.setInputFiles({
    name: "catalog.yaml",
    mimeType: "application/yaml",
    buffer: Buffer.from("openapi: 3.0.3\npaths:\n  /items/{id}/hold:\n    post: {}\n  /status:\n    get: {}\n"),
  });
  await expect(issues).toContainText("/items/{id}/hold");
  await expect(issues).toContainText("/status");
  await expect(page.getByTestId("routes-import-operation-0")).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await page.getByTestId("edge-label-lookup").click();
  await expect(picker(page)).toContainText("GET /items");
  await picker(page).click();
  await choose(page, "3").click();
  await expect(picker(page)).toContainText("POST /items/{sku}/hold");
  await expect.poll(() => saved(page)).toEqual({ ...d.edges[0].props, endpointId: "endpoint-2" });
  expectNoErrors(consoleErrors);
});

async function showCatalogImport(page: Page) {
  await page.getByTestId("node-catalog").click();
  const section = page.getByTestId("inspector-section-node-simulation");
  if ((await section.getAttribute("aria-expanded")) !== "true") await section.click();
  const open = page.getByTestId("admission-import-endpoints");
  return open;
}

test("Sale day imports the sample YAML without replacing the reservation or its measurements", async ({
  page,
  consoleErrors,
}) => {
  await gotoCanvas(page, "sale-day");
  await waitForStableViewport(page);
  const open = await showCatalogImport(page);
  await open.click();
  await page.getByTestId("routes-import-file").setInputFiles("docs/tutorials/sale-day-catalog.yaml");
  await expect(page.getByTestId("routes-import-issues")).toContainText("POST /reservations");
  await page.getByTestId("routes-import-select").click();
  await page.getByTestId("routes-import-apply").click();
  const endpoints = async () => (await savedDiagram(page)).nodes.find((n) => n.id === "catalog")?.props?.endpoints;
  await expect
    .poll(endpoints)
    .toMatchObject([
      { id: "product" },
      { id: "reserve", behaviour: { maxInFlight: 4, latencyMs: 100 } },
      { method: "GET", path: "/reservations/{id}" },
      { method: "DELETE", path: "/reservations/{id}" },
    ]);
  await page.getByTestId("edge-label-reserve-stock").click();
  await expect(picker(page)).toContainText("POST /reservations");
  await picker(page).click();
  await expect(choose(page, "3")).toContainText("DELETE /reservations/{id}");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(endpoints).toHaveLength(2);
  expectNoErrors(consoleErrors);
});

test("Endpoint editing keeps requests attached and saves all measurements in one undo step", async ({
  page,
  consoleErrors,
}) => {
  const d = endpointFixture();
  d.edges[0].props = { travelMs: 0, endpointId: "read" };
  await openRequest(page, d);
  await showCatalogImport(page);
  const open = page.getByTestId("admission-endpoint-settings");
  const catalog = async () => (await savedDiagram(page)).nodes.find((n) => n.id === "catalog")?.props;
  const before = await catalog();
  if (!Array.isArray(before?.endpoints)) throw new Error("Missing endpoints");
  await open.click();
  await expect(page.getByTestId("endpoint-remove")).toBeDisabled();
  await expect(page.getByTestId("endpoint-uses")).toContainText("1 connection");
  await page.getByTestId("endpoint-path").fill("/products/{sku}");
  await page.getByTestId("endpoint-latency").fill("175");
  await page.getByTestId("endpoint-rate").fill("8");
  await page.getByTestId("endpoint-concurrency").fill("2");
  await page.getByTestId("endpoint-errors").fill("101");
  await expect(page.getByTestId("endpoint-status")).toContainText("0 to 100");
  await expect(page.getByTestId("endpoint-save")).toBeDisabled();
  await page.getByTestId("endpoint-errors").fill("2.5");
  await page.getByTestId("endpoint-save").click();
  await expect(open).toBeFocused();
  const after = {
    ...before,
    endpoints: [
      {
        id: "read",
        method: "GET",
        path: "/products/{sku}",
        behaviour: {
          maxInFlight: 2,
          latencyMs: 175,
          errorRate: 0.025,
          quotas: [
            { id: "local-rate", algorithm: "token-bucket", unit: "requests", amount: 8, windowMs: 1000, burst: 8 },
          ],
        },
      },
      before.endpoints[1],
    ],
  };
  await expect.poll(catalog).toEqual(after);
  await expect.poll(() => saved(page)).toEqual(d.edges[0].props);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(catalog).toEqual(before);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(catalog).toEqual(after);
  await page.reload();
  await waitForStableViewport(page);
  await page.getByTestId("edge-label-lookup").click();
  await expect(picker(page)).toContainText("GET /products/{sku}");
  expectNoErrors(consoleErrors);
});

test("Endpoint settings add, cancel, discard and confirm removal on a narrow screen", async ({
  page,
  consoleErrors,
}) => {
  await openRequest(page);
  await showCatalogImport(page);
  const open = page.getByTestId("admission-endpoint-settings");
  const endpoints = async () => (await savedDiagram(page)).nodes.find((n) => n.id === "catalog")?.props?.endpoints;
  const before = await endpoints();
  if (!Array.isArray(before)) throw new Error("Missing endpoints");
  await open.click();
  const dialog = page.getByTestId("endpoint-editor");
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 375, height: 610 });
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const select = page.getByTestId("endpoint-select");
  const path = page.getByTestId("endpoint-path");
  await select.selectOption("-1");
  await path.fill("/items");
  await expect(page.getByTestId("endpoint-status")).toContainText("already exist");
  await page.getByTestId("endpoint-reset").click();
  await expect(path).toHaveValue("");
  await page.getByTestId("endpoint-method").selectOption("DELETE");
  await path.fill("/items/{sku}");
  await page.getByTestId("endpoint-save").click();
  await expect.poll(endpoints).toEqual([...before, { id: "endpoint-1", method: "DELETE", path: "/items/{sku}" }]);
  await open.click();
  await select.selectOption("2");
  await path.fill("/wrong");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.click();
  await select.selectOption("2");
  await expect(path).toHaveValue("/items/{sku}");
  const remove = page.getByTestId("endpoint-remove");
  await remove.click();
  await expect(remove).toHaveText("Confirm removal");
  await remove.click();
  await expect.poll(endpoints).toEqual(before);
  expectNoErrors(consoleErrors);
});
