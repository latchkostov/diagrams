import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { DiagramFile } from "../../src/model/types";
import {
  sampleTrafficFixture,
  routingFixture,
  routingSummaryFixture,
  ROUTING_TABLE,
} from "../../src/lab/routingFixture";
import { OPEN_API_LIMITS } from "../../src/planning/openApiLimits";
import {
  test,
  expect,
  gotoCanvas,
  gotoLive,
  pinLibrary,
  pauseClock,
  waitForStableViewport,
  waitForStableBox,
  waitForSelectionSettled,
  expectNoErrors,
  STORAGE_KEYS,
  savedDiagram,
  savedCurrentDiagram,
} from "./fixtures";

// Request routing R1 in the browser: adding a table and a mix from the inspector, keyboard reordering, weights and
// Default, Undo, the Live legend in words, a traced refusal and the repair a deleted target offers.
const slug = "kafka-order-pipeline";

/** The routing fixture without any routing: a Kong-style gateway in front of three services. */
function unrouted(): DiagramFile {
  const d = routingFixture();
  d.planning = { revision: "p3-a1" };
  d.nodes = d.nodes.map((n) => {
    const props = { ...n.props };
    delete props.trafficMix;
    delete props.routeTable;
    return { ...n, props };
  });
  return d;
}
const props = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id)?.props ?? {};

async function seed(page: Page, d: DiagramFile, { dark = false } = {}) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.addInitScript(
    ({ key, d }) => {
      localStorage.setItem(key, JSON.stringify(d));
      localStorage.setItem(
        "diagrams.inspector.open.v1",
        JSON.stringify({ "node-simulation": true, "node-routes": true }),
      );
    },
    { key: STORAGE_KEYS.autosavePrefix + slug, d },
  );
}

const table = async (page: Page) =>
  props(await savedDiagram(page), "kong").routeTable as typeof ROUTING_TABLE | undefined;

async function openDefault(page: Page) {
  const row = page.getByTestId("routes-default");
  // Finish native input/caret focus scrolling before measuring the click target.
  await row.focus();
  await waitForStableBox(row);
  await row.click();
}

test("Default clicks settle input focus before a native scroll correction", async ({ page }) => {
  await seed(page, unrouted());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await page.getByTestId("routes-add").click();
  await page.getByTestId("routes-add-rule").click();
  await page.getByTestId("routes-add-rule").click();
  await page.getByTestId("routes-rule-rule-2-targets-kong-orders-weight").fill("9");
  await page.getByTestId("routes-default").evaluate((row) => {
    const input = document.activeElement;
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected the edited weight to own focus");
    let scroller = row.parentElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
    if (!scroller) throw new Error("Expected a scrolling inspector");
    const pane = scroller;
    row.addEventListener(
      "mousedown",
      () => {
        // Model the native caret correction seen in the macOS trace, without
        // suppressing events or changing the button's normal activation.
        if (document.activeElement === input) pane.scrollTop = 0;
      },
      { capture: true, once: true },
    );
  });
  await openDefault(page);
  await expect(page.getByTestId("routes-default-reject")).toBeVisible();
});

test("adds a route table that keeps today's connections, edits a rule, reorders by keyboard and undoes", async ({
  page,
  consoleErrors,
}) => {
  await seed(page, unrouted());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await page.getByTestId("routes-add").click();
  // The first table forwards everything as before: a Default over every outgoing connection.
  await expect(page.getByTestId("routes-default")).toContainText("Orders");
  await expect.poll(async () => (await table(page))?.default?.targets.length).toBe(3);
  expect((await savedDiagram(page)).planning?.requestRoutes).toEqual([]);

  // Two rules; the second matches POST /orders exactly.
  await page.getByTestId("routes-add-rule").click();
  await page.getByTestId("routes-add-rule").click();
  await page.getByTestId("routes-rule-rule-2-match-method-GET").uncheck();
  await page.getByTestId("routes-rule-rule-2-match-method-POST").check();
  await page.getByTestId("routes-rule-rule-2-match-kind").selectOption("exact");
  await page.getByTestId("routes-rule-rule-2-match-path").fill("/orders");
  // Rule 1 (GET /* prefix) catches everything rule 2 would only for GET: no shadow warning.
  await expect(page.getByTestId("routes-shadowed-rule-2")).toHaveCount(0);
  await expect
    .poll(async () => (await table(page))?.rules[1]?.match)
    .toEqual({
      methods: ["POST"],
      path: { kind: "exact", value: "/orders" },
    });

  // Alt+ArrowUp moves the focused rule, announced; ids never change.
  await page.getByTestId("routes-rule-rule-2").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.getByTestId("routes-announce")).toHaveText("Moved to 1 of 2.");
  await expect.poll(async () => (await table(page))?.rules.map((r) => r.id)).toEqual(["rule-2", "rule-1"]);

  // Weights: 9 and 1 on the moved rule's targets.
  // Still open since it was added.
  await page.getByTestId("routes-rule-rule-2-targets-kong-canary").check();
  await page.getByTestId("routes-rule-rule-2-targets-kong-orders-weight").fill("9");
  await expect
    .poll(async () => (await table(page))?.rules[0]?.targets)
    .toEqual([
      { edgeId: "kong-orders", weight: 9 },
      { edgeId: "kong-canary", weight: 1 },
    ]);
  await expect(page.getByTestId("routes-rule-rule-2")).toContainText("90 / 10");

  // Default: Reject 404 is an explicit choice.
  await openDefault(page);
  await page.getByTestId("routes-default-reject").check();
  await expect(page.getByTestId("routes-default")).toContainText("Reject 404");
  await expect.poll(async () => (await table(page))?.default).toBeUndefined();

  // Undo puts the Default back, Redo takes it away again.
  await page.getByTestId("canvas-view").click({ position: { x: 5, y: 400 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await table(page))?.default?.targets.length).toBe(3);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await table(page))?.default).toBeUndefined();

  // Deleting the first rule moves keyboard focus to the rule after it, and the toast offers Undo.
  await page.getByTestId("node-kong").click();
  await page.getByTestId("routes-rule-rule-2").click();
  await page.getByTestId("routes-rule-rule-2-delete").click();
  await expect(page.getByTestId("routes-rule-rule-1")).toBeFocused();
  await expect(page.getByTestId("toast-rule-undo")).toBeVisible();
  expectNoErrors(consoleErrors);
});

test("OpenAPI JSON previews locally and appends two gateway rules in one undoable edit", async ({
  page,
  consoleErrors,
}) => {
  const original = { ...ROUTING_TABLE, default: { targets: [{ edgeId: "kong-orders", weight: 1 }] } };
  const diagram = routingFixture({ table: original });
  const server = "https://parcels.invalid";
  const requests: string[] = [];
  await page.route(
    (url) => url.origin === server,
    async (route) => {
      requests.push(route.request().url());
      await route.abort();
    },
  );
  const responses = { "200": { description: "OK" } };
  const schema = {
    openapi: "3.0.3",
    info: { title: "Parcels", version: "1.0.0" },
    servers: [{ url: server }],
    paths: {
      "/parcels/{id}": {
        get: {
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses,
        },
      },
      "/parcels/latest": { get: { operationId: "latestParcel", responses } },
    },
  };
  const preview = async () => {
    await page.getByTestId("routes-import").click();
    await page.getByTestId("routes-import-file").setInputFiles({
      name: "parcels.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(schema)),
    });
  };
  const routing = async () => {
    const saved = await savedCurrentDiagram(page);
    return {
      table: props(saved, "kong").routeTable,
      routes: saved.planning?.requestRoutes,
      mix: props(saved, "app").trafficMix,
    };
  };

  await seed(page, diagram);
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await waitForSelectionSettled(page);
  const before = await routing();
  await preview();
  const literal = page.getByTestId("routes-import-operation-0");
  const template = page.getByTestId("routes-import-operation-1");
  const apply = page.getByTestId("routes-import-apply");
  await expect(literal).toHaveAccessibleName(/\/parcels\/latest/);
  await expect(template).toHaveAccessibleName(/\/parcels\/\{id\}/);
  await expect(literal).not.toBeChecked();
  await expect(template).not.toBeChecked();
  await page.getByTestId("routes-import-select").click();
  await expect(template).toBeChecked();
  await expect(literal).toBeChecked();
  await page.getByTestId("routes-import-select").click();
  await expect(literal).not.toBeChecked();
  await template.check();
  await literal.check();
  await expect(apply).toBeDisabled();
  await page.getByTestId("routes-import-target").selectOption("kong-canary");
  await expect(apply).toBeEnabled();
  expect(await routing()).toEqual(before);
  await apply.click();
  await expect(apply).toBeHidden();
  await expect(page.getByTestId("routes-import")).toBeFocused();

  const targets = [{ edgeId: "kong-canary", weight: 1 }];
  const after = await routing();
  expect(after).toEqual({
    ...before,
    table: {
      ...original,
      rules: [
        ...original.rules,
        expect.objectContaining({
          label: "latestParcel",
          match: { methods: ["GET"], path: { kind: "exact", value: "/parcels/latest" } },
          targets,
        }),
        expect.objectContaining({
          match: { methods: ["GET"], path: { kind: "template", value: "/parcels/{id}" } },
          targets,
        }),
      ],
    },
  });
  await page.getByTestId("undo-button").click();
  expect(await routing()).toEqual(before);
  await page.getByTestId("redo-button").click();
  expect(await routing()).toEqual(after);

  await preview();
  const issues = page.getByTestId("routes-import-issues");
  await expect(issues).toContainText("duplicate rule GET /parcels/latest");
  await expect(issues).toContainText("duplicate rule GET /parcels/{id}");
  await expect(page.getByTestId(/^routes-import-operation-/)).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await page.getByTestId("routes-import-cancel").click();
  await expect(apply).toBeHidden();
  await expect(page.getByTestId("routes-import")).toBeFocused();
  await page.getByTestId("routes-rule-rule-3").click();
  const label = page.getByTestId("routes-rule-rule-3-label");
  await expect(label).toHaveValue("latestParcel");
  await label.fill("Latest parcel");
  await expect(label).toHaveValue("Latest parcel");
  await page.getByTestId("undo-button").click();
  expect(await routing()).toEqual(after);
  expect(requests).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("OpenAPI retries invalid and oversized files, skips a remote Path Item and cancels with Escape", async ({
  page,
  consoleErrors,
}) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await waitForSelectionSettled(page);
  const currentTable = async () => props(await savedCurrentDiagram(page), "kong").routeTable;
  const before = await currentTable();
  await page.getByTestId("routes-import").click();
  const dialog = page.getByTestId("routes-import-dialog");
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });

  // A same-origin reference would reach the request handler even under the app's CSP.
  const ref = new URL("/remote-path-item.json", page.url()).href;
  const requests: string[] = [];
  await page.route(ref, async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  const json = JSON.stringify({
    openapi: "3.0.3",
    info: { title: "Parcels", version: "1.0.0" },
    paths: {
      "/remote": { $ref: ref },
      "/parcels": { get: { responses: { "200": { description: "OK" } } } },
    },
  });
  const upload = (text: string) =>
    page.getByTestId("routes-import-file").setInputFiles({
      name: "parcels.json",
      mimeType: "application/json",
      buffer: Buffer.from(text),
    });
  const issues = page.getByTestId("routes-import-issues");
  await upload("{");
  await expect(issues).toContainText("not valid JSON");
  await upload(json.padEnd(OPEN_API_LIMITS.bytes + 1));
  await expect(issues).toContainText("no larger than 5 MiB");
  await upload(json);
  await expect(issues).toContainText("Skipped a reference /remote");
  const operation = page.getByTestId(/^routes-import-operation-/);
  await expect(operation).toHaveCount(1);
  await expect(operation).toHaveAccessibleName(/\/parcels/);
  await operation.check();
  await page.getByTestId("routes-import-target").selectOption("kong-orders");
  await expect(page.getByTestId("routes-import-apply")).toBeEnabled();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await currentTable()).toEqual(before);
  expect(requests).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("OpenAPI keeps YAML separate from JSON and reuses the gateway preview", async ({ page, consoleErrors }) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await waitForSelectionSettled(page);
  const workers: string[] = [];
  page.on("worker", (worker) => {
    if (worker.url().includes("openApi")) workers.push(worker.url());
  });
  const currentTable = async () => props(await savedCurrentDiagram(page), "kong").routeTable;
  const before = await currentTable();
  await page.getByTestId("routes-import").click();
  const file = page.getByTestId("routes-import-file");
  const upload = (name: string, text: string) =>
    file.setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  const yaml = [
    "openapi: 3.1.0",
    "paths:",
    "  /parcels/{id}:",
    "    get: {operationId: readParcel}",
    "  /parcels/latest:",
    "    get: {operationId: latestParcel}",
    "  /orders:",
    "    post: {}",
    "",
  ].join("\n");
  const issues = page.getByTestId("routes-import-issues");
  await upload("parcels.json", yaml);
  await expect(issues).toContainText("not valid JSON");
  expect(workers).toEqual([expect.stringContaining("openApiWorker")]);
  await upload("bad.yaml", yaml + "---\n" + yaml);
  await expect(issues).toContainText("one YAML document");
  await expect(page.getByTestId("routes-import-apply")).toBeDisabled();
  await upload("parcels.YmL", yaml);
  await expect(issues).toContainText("duplicate rule POST /orders");
  expect(workers.slice(1)).toEqual([
    expect.stringContaining("openApiYamlWorker"),
    expect.stringContaining("openApiYamlWorker"),
  ]);
  const operation = page.getByTestId("routes-import-operation-0");
  await expect(operation).toHaveAccessibleName(/GET \/parcels\/latest/);
  await operation.check();
  await page.getByTestId("routes-import-target").selectOption("kong-orders");
  await page.getByTestId("routes-import-apply").click();
  await expect(page.getByTestId("routes-import")).toBeFocused();
  await expect(page.getByTestId("routes-rule-rule-3-match")).toContainText("/parcels/latest");
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("routes-rule-rule-3")).toHaveCount(0);
  expect(await currentTable()).toEqual(before);
  expectNoErrors(consoleErrors);
});

test("OpenAPI fills the last rule slot without losing keyboard focus", async ({ page }) => {
  await seed(page, routingSummaryFixture(255));
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await waitForSelectionSettled(page);
  const opener = page.getByTestId("routes-import");
  await opener.click();
  await page.getByTestId("routes-import-file").setInputFiles({
    name: "orders.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        openapi: "3.1.0",
        paths: { "/{tenant}/{id}": { get: {} }, "/orders/{id}": { get: {} } },
      }),
    ),
  });
  const bulk = page.getByTestId("routes-import-select");
  await expect(bulk).toHaveText("Select first 1");
  await bulk.click();
  await expect(page.getByTestId("routes-import-operation-1")).toBeDisabled();
  await page.getByTestId("routes-import-target").selectOption("kong-orders");
  await page.getByTestId("routes-import-apply").click();
  await expect(opener).toBeFocused();
  await expect(opener).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("routes-rule-rule-256-match")).toContainText("/orders/{id}");
  await page.getByTestId("undo-button").click();
  await expect(opener).toBeEnabled();
  await expect(page.getByTestId("routes-rule-rule-256")).toHaveCount(0);
});

test("rule deletion: the toast's Undo restores the rule, and the toast leaves once history moves", async ({ page }) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-kong").click();
  await waitForSelectionSettled(page);
  await page.getByTestId("routes-rule-orders").click();
  await page.getByTestId("routes-rule-orders-delete").click();
  await expect.poll(async () => (await table(page))?.rules.map((r) => r.id)).toEqual(["search"]);
  await page.getByTestId("toast-rule-undo").click();
  await expect.poll(async () => (await table(page))?.rules.map((r) => r.id)).toEqual(["orders", "search"]);

  await page.getByTestId("routes-rule-orders").click();
  await page.getByTestId("routes-rule-orders-delete").click();
  await expect(page.getByTestId("toast-rule-undo")).toBeVisible();
  // The canvas's Undo moves history: the toast's Undo would now reverse something else, so it goes at once (checked
  // in the same frame, long before the toast could expire on its own).
  await expect(page.getByTestId("undo-button")).toBeEnabled();
  await expect(page.getByTestId("toast-rule-undo")).toBeVisible();
  const stale = await page.evaluate(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="undo-button"]')?.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return document.querySelector('[data-testid="toast-rule-undo"]') !== null;
  });
  expect(stale).toBe(false);
  await expect.poll(async () => (await table(page))?.rules.map((r) => r.id)).toEqual(["orders", "search"]);
});

test("Add route keeps the keyboard's place, and a pending mix form survives other edits", async ({ page }) => {
  const d = routingFixture({ mix: { mode: "shares", entries: [{ routeId: "orders-post", share: 1 }] } });
  await seed(page, d);
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click();
  // An existing route by keyboard: focus lands on its new row's value.
  await page.getByTestId("mix-add-route").focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("mix-add-route-search-get").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mix-row-search-get-value")).toBeFocused();
  // Every route is in the mix now: Add route opens the new route's form, Path focused.
  await page.getByTestId("mix-add-route-new").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mix-new-route-path")).toBeFocused();
});

test("a right-click traffic mix keeps its unfinished route while the node's name changes", async ({ page }) => {
  await seed(page, unrouted());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click({ button: "right" });
  await page.getByTestId("context-menu-item-node.add-mix").click();
  await expect(page.getByTestId("mix-new-route-path")).toBeFocused();
  await page.getByTestId("mix-new-route-path").fill("/parcels");
  await page.getByTestId("inspector-field-label").fill("Phone app");
  await expect.poll(async () => (await savedDiagram(page)).nodes.find((n) => n.id === "app")?.label).toBe("Phone app");
  await expect(page.getByTestId("mix-new-route-path")).toHaveValue("/parcels");
});

test("the first route chosen into a mix keeps the keyboard on its value as the mix gets its own section", async ({
  page,
}) => {
  const d = routingFixture();
  delete d.nodes[0].props?.trafficMix;
  await seed(page, d);
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click();
  await page.getByTestId("mix-add-route").focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("mix-add-route-search-get").focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () => (props(await savedDiagram(page), "app").trafficMix as { entries: unknown[] } | undefined)?.entries,
    )
    .toEqual([{ routeId: "search-get", share: 1 }]);
  await expect(page.getByTestId("mix-row-search-get-value")).toBeFocused();
});

test("asking for a traffic mix again opens the new route's form again", async ({ page }) => {
  await seed(page, unrouted());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click({ button: "right" });
  await page.getByTestId("context-menu-item-node.add-mix").click();
  await expect(page.getByTestId("mix-new-route-path")).toBeFocused();
  await page.getByTestId("mix-new-route-cancel").click();
  await expect(page.getByTestId("mix-new-route-path")).toHaveCount(0);
  await page.getByTestId("node-app").click({ button: "right" });
  await page.getByTestId("context-menu-item-node.add-mix").click();
  await expect(page.getByTestId("mix-new-route-path")).toBeFocused();
});

test("a source's traffic mix: new routes, shares that must add up, Normalize", async ({ page }) => {
  await seed(page, unrouted());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click();
  await page.getByTestId("mix-add-route-new").click();
  await page.getByTestId("mix-new-route-method").selectOption("POST");
  await page.getByTestId("mix-new-route-path").fill("/orders");
  await page.getByTestId("mix-new-route-add").click();
  await expect(page.getByTestId("mix-row-post-orders")).toBeVisible();
  // Every route is in the mix already: Add route opens a new one.
  await page.getByTestId("mix-add-route-new").click();
  await page.getByTestId("mix-new-route-path").fill("/search");
  await page.getByTestId("mix-new-route-add").click();
  await expect(page.getByTestId("mix-row-get-search-value")).toHaveValue("50");
  // 30 + 50 isn't 100: shown, not saved, until Normalize.
  await page.getByTestId("mix-row-post-orders-value").fill("30");
  await expect(page.getByTestId("mix-off")).toContainText("80%");
  await page.getByTestId("mix-normalize").click();
  await expect(page.getByTestId("mix-off")).toHaveCount(0);
  await expect
    .poll(async () => {
      const mix = props(await savedDiagram(page), "app").trafficMix as {
        entries: { routeId: string; share: number }[];
      };
      return mix.entries.map((e) => [e.routeId, Math.round(e.share * 1000) / 1000]);
    })
    .toEqual([
      ["post-orders", 0.375],
      ["get-search", 0.625],
    ]);
  // Each new route got its own colour and marker.
  const routes = (await savedDiagram(page)).planning?.requestRoutes ?? [];
  expect(routes.map((r) => r.appearance)).toEqual([
    { paletteSlot: 0, marker: "circle" },
    { paletteSlot: 1, marker: "circle" },
  ]);
});

test("switching a rates mix to shares keeps the total; a route's draft follows Undo", async ({ page }) => {
  const d = routingFixture({
    rate: 2,
    mix: {
      mode: "rates",
      entries: [
        { routeId: "orders-post", ratePerSec: 20 },
        { routeId: "search-get", ratePerSec: 80 },
      ],
    },
  });
  await seed(page, d);
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click();
  await page.getByTestId("mix-mode-shares").click();
  await expect.poll(async () => props(await savedDiagram(page), "app").ratePerSec).toBe(100);
  await expect(page.getByTestId("mix-row-search-get-value")).toHaveValue("80");
  // Keyboard: the arrow keys move the mode, one Tab stop.
  await page.getByTestId("mix-mode-shares").press("ArrowRight");
  await expect(page.getByTestId("mix-mode-rates")).toBeFocused();
  await expect(page.getByTestId("mix-mode-rates")).toHaveAttribute("aria-checked", "true");

  // A route's host, undone with the inspector still open, then its path edited: the host stays undone.
  await page.getByTestId("mix-row-orders-post-edit").click();
  await page.getByTestId("route-def-orders-post-address-advanced").locator("summary").click();
  await page.getByTestId("route-def-orders-post-address-host").fill("api.example.com");
  const host = async () =>
    (await savedDiagram(page)).planning?.requestRoutes?.find((r) => r.id === "orders-post")?.address;
  await expect.poll(async () => (await host())?.host).toBe("api.example.com");
  await page.getByTestId("undo-button").click();
  await expect.poll(async () => (await host())?.host).toBeUndefined();
  await page.getByTestId("route-def-orders-post-address-path").fill("/orders/new");
  await expect.poll(async () => (await host())?.path).toBe("/orders/new");
  expect((await host())?.host).toBeUndefined();
});

test("deleting a service a rule sends to is refused with a repair that removes it from the table", async ({ page }) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-search").click();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("node-search")).toBeVisible();
  await page.getByTestId("toast-routing-repair").click();
  await expect(page.getByTestId("node-search")).toHaveCount(0);
  // The search rule had nowhere left to send: removed with it, never widened to another connection.
  await expect.poll(async () => (await table(page))?.rules.map((r) => r.id)).toEqual(["orders"]);
});

test("the repair re-runs the refused edit against the document as it is when clicked", async ({ page }) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  // Turning a table's target into a dependency is refused, with the repair offered.
  await page.getByTestId("edge-label-kong-search").click();
  await page.getByTestId("inspector-field-relation").click();
  await page.getByTestId("context-menu-item-depends").click();
  await expect(page.getByTestId("toast-routing-repair")).toBeVisible();
  // Another edit meanwhile: a connection's new label.
  await page.getByTestId("edge-label-app-kong").click();
  await page.getByTestId("inspector-field-label").fill("Phone calls");
  await page.getByTestId("toast-routing-repair").click();
  await expect
    .poll(async () => (await savedDiagram(page)).edges.find((e) => e.id === "app-kong")?.label)
    .toBe("Phone calls");
  await expect
    .poll(async () => (await savedDiagram(page)).edges.find((e) => e.id === "kong-search")?.relation)
    .toBe("depends");
  await expect.poll(async () => (await table(page))?.rules.map((r) => r.id)).toEqual(["orders"]);
});

test("a stencil change let through later keeps what was done meanwhile, and is one step to undo", async ({ page }) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  const node = async (id: string) => (await savedDiagram(page)).nodes.find((n) => n.id === id);
  const count = async () => (await savedDiagram(page)).nodes.length;
  await pinLibrary(page);
  await waitForStableViewport(page);
  // Nothing can send to a ConfigMap, and a rule of the gateway sends to Orders: refused, with the repair offered.
  await page.getByTestId("node-orders").click();
  await page.getByTestId("inspector-field-stencil").click();
  await page.getByTestId("stencil-picker-search").fill("configmap");
  await page.getByTestId("context-menu-item-pick-stencil:k8s.configmap").click();
  await expect(page.getByTestId("toast-routing-repair")).toBeVisible();
  expect((await node("orders"))?.stencil).toBe("generic.service");

  // Meanwhile a new name and a new card, right before the click.
  await page.getByTestId("node-search").click();
  await page.getByTestId("inspector-field-label").fill("Finder");
  await expect.poll(async () => (await node("search"))?.label).toBe("Finder");
  // Nothing selected: the card comes without a connection, whose own message would replace the offer.
  await page.getByTestId("node-search").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("palette-after")).toHaveCount(0);
  await page.getByTestId("palette-search").fill("redis cache");
  await page.getByTestId("palette-item-redis.cache").click();
  await expect(page.getByTestId(/^node-cache/)).toHaveCount(1);
  await page.getByTestId("toast-routing-repair").click();

  await expect.poll(async () => (await node("orders"))?.stencil).toBe("k8s.configmap");
  const kept = async () => [(await node("search"))?.label, await count()];
  const targets = async () => (await table(page))?.rules.flatMap((r) => r.targets.map((x) => x.edgeId));
  expect(await kept()).toEqual(["Finder", 6]);
  expect(await targets()).toEqual(["kong-canary", "kong-search"]);
  await expect(page.getByTestId(/^node-cache/)).toHaveCount(1);

  // One step: Undo gives back the stencil and the table together, as they were just before the click.
  await page.getByTestId("undo-button").click();
  await expect.poll(async () => (await node("orders"))?.stencil).toBe("generic.service");
  expect(await kept()).toEqual(["Finder", 6]);
  expect(await table(page)).toEqual(ROUTING_TABLE);
  await page.getByTestId("redo-button").click();
  await expect.poll(async () => (await node("orders"))?.stencil).toBe("k8s.configmap");
  expect(await kept()).toEqual(["Finder", 6]);
  expect(await targets()).toEqual(["kong-canary", "kong-search"]);
});

test("Live: the Routes legend in words, refusals counted, a traced 404 explained", async ({ page }) => {
  // Only GET /search is sent, and only POST /orders has a rule: every request is refused 404.
  const d = routingFixture({ rate: 10, mix: { mode: "shares", entries: [{ routeId: "search-get", share: 1 }] } });
  d.nodes[1].props = { ...d.nodes[1].props, routeTable: { ...ROUTING_TABLE, rules: ROUTING_TABLE.rules.slice(0, 1) } };
  await seed(page, d);
  await page.clock.install();
  await gotoLive(page, `./?view=canvas&example=${slug}&live=1&paused=1`);
  await waitForStableViewport(page);
  await pauseClock(page);
  await page.getByTestId("live-play").click();
  await page.clock.runFor(5_000);
  if ((await page.getByTestId("inspector").getAttribute("data-collapsed")) === "1")
    await page.getByTestId("inspector-toggle").click();
  const legend = page.getByTestId("request-routes");
  await expect(legend).toBeVisible();
  // Not colour alone: each row names its look and address in words.
  await expect(page.getByTestId("request-route-search-get-row")).toHaveAttribute(
    "aria-label",
    /GET \/search, sky blue circle\. \d+ sent · 0 completed · \d+ rejected/,
  );
  await expect(page.getByTestId("request-route-orders-post-row")).toContainText("POST /orders");
  // A refused request, traced: the card says why.
  await page.getByTestId("node-kong").click({ button: "right" });
  await page.getByTestId("context-menu-item-sim.trace-next").click();
  await page.clock.runFor(3_000);
  await expect(page.getByTestId("trace-card")).toContainText("GET /search · no route: rejected 404");
});

for (const dark of [false, true])
  test(`route table and legend pass axe in the ${dark ? "dark" : "light"} theme`, async ({ page }) => {
    await seed(page, routingFixture(), { dark });
    await gotoCanvas(page, slug);
    await waitForStableViewport(page);
    await page.getByTestId("node-kong").click();
    await page.getByTestId("routes-rule-orders").click();
    const results = await new AxeBuilder({ page })
      .include('[data-testid="inspector"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  });

test("OpenAPI source samples require real paths, reuse routes and undo as one batch", async ({
  page,
  consoleErrors,
}) => {
  const d = sampleTrafficFixture();
  await seed(page, d);
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click();
  const open = page.getByTestId("mix-openapi");
  await open.click();
  const file = page.getByTestId("routes-import-file");
  await file.setInputFiles("docs/tutorials/sample-traffic.yaml");
  await expect(page.getByTestId("routes-import-target")).toHaveCount(0);
  await page.getByTestId("routes-import-select").click();
  const apply = page.getByTestId("routes-import-apply");
  const status = page.getByTestId("routes-import-status");
  await page.getByTestId("mix-sample-amount-0").fill("10");
  await page.getByTestId("mix-sample-amount-1").fill("20");
  await expect(apply).toBeDisabled();
  await expect(status).toContainText("GET /search/{sku}");
  const path = page.getByTestId("mix-sample-path-1");
  await path.fill("/wrong/blue");
  await expect(apply).toBeDisabled();
  await path.fill("/search/blue");
  await expect(status).toContainText("30 requests/s");
  await expect(status).toContainText("Reuses 1 existing route");
  await apply.click();
  await expect(page.getByTestId("mix-row-orders-post-value")).toBeFocused();
  const mix = async () => props(await savedDiagram(page), "app").trafficMix;
  await expect.poll(mix).toEqual({
    mode: "rates",
    entries: [
      { routeId: "orders-post", ratePerSec: 10 },
      { routeId: "get-search-blue", ratePerSec: 20 },
    ],
  });
  const after = await savedDiagram(page);
  expect(after.planning?.requestRoutes).toHaveLength(3);
  expect(props(after, "kong").routeTable).toEqual(props(d, "kong").routeTable);
  await page.getByTestId("mix-row-get-search-blue-value").fill("15");
  await expect.poll(mix).toMatchObject({ entries: [{ ratePerSec: 10 }, { ratePerSec: 15 }] });
  await page.getByTestId("mix-row-get-search-blue-edit").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(mix).toMatchObject({ entries: [{ ratePerSec: 10 }, { ratePerSec: 20 }] });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(mix).toBeUndefined();
  expect((await savedDiagram(page)).planning?.requestRoutes).toEqual(d.planning?.requestRoutes);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(mix).toMatchObject({ entries: [{ ratePerSec: 10 }, { ratePerSec: 20 }] });
  expectNoErrors(consoleErrors);
});

test("OpenAPI traffic shares preserve the existing split and reject duplicates", async ({ page, consoleErrors }) => {
  await seed(page, routingFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  await page.getByTestId("node-app").click();
  await page.getByTestId("mix-openapi").click();
  await page.getByTestId("routes-import-file").setInputFiles("docs/tutorials/sample-traffic.yaml");
  const select = page.getByTestId("routes-import-operation-0");
  await select.check();
  await expect(page.getByTestId("routes-import-status")).toContainText("already in this mix");
  await select.uncheck();
  await page.getByTestId("routes-import-operation-1").check();
  await page.getByTestId("mix-sample-path-1").fill("/search/blue");
  await page.getByTestId("mix-sample-amount-1").fill("100");
  await expect(page.getByTestId("routes-import-apply")).toBeDisabled();
  await page.getByTestId("mix-sample-amount-1").fill("20");
  await expect(page.getByTestId("routes-import-status")).toContainText("80%");
  await page.getByTestId("routes-import-apply").click();
  await expect(page.getByTestId("mix-row-orders-post-value")).toHaveValue("16");
  await expect(page.getByTestId("mix-row-search-get-value")).toHaveValue("64");
  await expect(page.getByTestId("mix-row-get-search-blue-value")).toHaveValue("20");
  expectNoErrors(consoleErrors);
});

test("A search sample and a targeted gateway endpoint can use the same OpenAPI file", async ({
  page,
  consoleErrors,
}) => {
  await seed(page, sampleTrafficFixture());
  await gotoCanvas(page, slug);
  await waitForStableViewport(page);
  async function pickSearch() {
    await page.getByTestId("routes-import-file").setInputFiles("docs/tutorials/sample-traffic.yaml");
    await page.getByTestId("routes-import-operation-1").check();
  }
  await page.getByTestId("node-app").click();
  await page.getByTestId("mix-openapi").click();
  await pickSearch();
  await page.getByTestId("mix-sample-path-1").fill("/search/blue");
  await page.getByTestId("mix-sample-amount-1").fill("20");
  await page.getByTestId("routes-import-apply").click();
  await expect(page.getByTestId("mix-row-get-search-blue-value")).toBeFocused();

  await page.getByTestId("node-kong").click();
  await page.getByTestId("admission-import-endpoints").click();
  await pickSearch();
  await page.getByTestId("routes-import-apply").click();
  await page.getByTestId("edge-label-app-kong").click();
  const picker = page.getByTestId("inspector-field-endpoint");
  await expect(picker).toContainText("Whole node");
  await picker.click();
  await page.getByTestId("context-menu-item-0").click();
  await expect(picker).toContainText("GET /search/{sku}");

  await page.getByTestId("node-kong").click();
  await page.getByTestId("admission-endpoint-settings").click();
  await expect(page.getByTestId("endpoint-path")).toHaveValue("/search/{sku}");
  await page.getByTestId("endpoint-latency").fill("50");
  await page.getByTestId("endpoint-concurrency").fill("0");
  await page.getByTestId("endpoint-save").click();
  await expect
    .poll(async () => props(await savedDiagram(page), "kong").endpoints)
    .toEqual([
      { id: "endpoint-1", method: "GET", path: "/search/{sku}", behaviour: { latencyMs: 50, maxInFlight: 0 } },
    ]);
  const result = await savedDiagram(page);
  expect(result.edges.find((e) => e.id === "app-kong")?.props?.endpointId).toBe("endpoint-1");
  expect(props(result, "app").trafficMix).toEqual({
    mode: "rates",
    entries: [{ routeId: "get-search-blue", ratePerSec: 20 }],
  });
  expect(props(result, "kong").routeTable).toEqual(ROUTING_TABLE);
  expectNoErrors(consoleErrors);
});
