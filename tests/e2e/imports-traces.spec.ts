import { join } from "node:path";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { shopTraces } from "../../src/lab/shopTraces";
import { test, expect, expectNoErrors, gotoCanvas, publicExamples, waitForStableViewport } from "./fixtures";

// Exported traces (docs/research/trace-import.md): Open…, drop and paste draw the services, the report says what was
// measured, and Live plays the measured rates. Selectors are data-testid only.

const TRACES = shopTraces();
const JAEGER = readFileSync(join(process.cwd(), "tests", "fixtures", "imports", "traces", "shop.jaeger.json"), "utf8");
const SHOP = ["users", "storefront", "catalog", "orders", "payments", "mailer", "orders.placed", "api.stripe.com"];

const openFile = (page: Page, name: string, text: string) =>
  page
    .getByTestId("import-input")
    .setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text, "utf8") });

async function expectShop(page: Page) {
  await expect(page.getByTestId("diagram-title")).toHaveText("storefront and 4 more services");
  await waitForStableViewport(page);
  await page.getByTestId("fit-view-button").click();
  await waitForStableViewport(page);
  for (const id of SHOP) await expect(page.getByTestId(`node-${id}`)).toBeVisible();
}

test("a file of traces opens as a diagram with a report, and Live plays it", async ({
  page,
  consoleErrors,
}, testInfo) => {
  await gotoCanvas(page, publicExamples[0].slug);
  const origin = new URL(page.url()).origin;
  const requests: { url: string; type: string }[] = [];
  page.on("request", (r) => requests.push({ url: r.url(), type: r.resourceType() }));
  await openFile(page, "traces.json", TRACES);
  await expect(page.getByTestId("toast")).toContainText(
    "Imported “storefront and 4 more services” from OpenTelemetry traces: 11 nodes, 10 connections.",
  );
  await expectShop(page);
  // Read on this device: only the app's own code and icons load.
  expect(requests.filter((r) => !r.url.startsWith(origin) && !/^(?:data|blob):/.test(r.url))).toEqual([]);
  expect(requests.filter((r) => r.type === "fetch" || r.type === "xhr")).toEqual([]);

  await page.getByTestId("toast-import-details").click();
  const report = page.getByTestId("import-report");
  await expect(report).toContainText("Read 777 traces (3,774 spans): 5 services and 2,394 calls in 60 seconds.");
  await expect(report).toContainText("The rates count only the traces in this file.");
  await expect(page.getByTestId("import-report-measured")).toContainText("Measured (11)");
  await expect(page.getByTestId("import-report-measured-1")).toContainText("catalog");
  await expect(page.getByTestId("import-report-measured-1")).toContainText("7");
  await expect(page.getByTestId("import-report-measured-1")).toContainText("20 ms on average · 95% within 24 ms");
  await expect(page.getByTestId("import-report-privacy")).toContainText("Nothing was uploaded.");
  await page.screenshot({ path: testInfo.outputPath("report.png") });
  // A row's name goes to its component.
  await page.getByTestId("import-report-measured-name-1").click();
  await expect(report).toHaveCount(0);
  await expect(page.getByTestId("inspector-field-label")).toHaveValue("catalog");
  await page.keyboard.press("Escape");
  await page.getByTestId("fit-view-button").click();
  await waitForStableViewport(page);

  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-toggle")).toHaveAttribute("aria-pressed", "true");
  // Traffic arrives at the far end by itself.
  await expect(page.getByTestId("node-badge-mailer")).toContainText(/[1-9]/, { timeout: 20_000 });
  await page.screenshot({ path: testInfo.outputPath("live.png") });
  expectNoErrors(consoleErrors);
});

test("dropping and pasting traces work too", async ({ page, consoleErrors }) => {
  await gotoCanvas(page, publicExamples[0].slug);
  const dt = await page.evaluateHandle((text) => {
    const d = new DataTransfer();
    d.items.add(new File([text], "traces.json", { type: "application/json" }));
    return d;
  }, TRACES);
  await page.getByTestId("canvas-view").dispatchEvent("dragenter", { dataTransfer: dt });
  await expect(page.getByTestId("drop-overlay")).toContainText("Exported traces");
  await page.getByTestId("drop-overlay").dispatchEvent("drop", { dataTransfer: dt });
  await expectShop(page);

  await page.getByTestId("file-button").click();
  await page.getByTestId("file-import-from").click();
  await page.getByTestId("import-paste").click();
  await page.getByTestId("paste-input").fill(JAEGER);
  await expect(page.getByTestId("paste-format")).toContainText("Exported traces");
  await page.getByTestId("paste-submit").click();
  // Both of its services are in the open diagram: is it the same system (traces-update.spec.ts)?
  await page.getByTestId("traces-update-new").click();
  await expect(page.getByTestId("diagram-title")).toHaveText("storefront and 1 more service");
  await expect(page.getByTestId("node-stock")).toBeVisible();
  expectNoErrors(consoleErrors);
});

test("a trace file over the limit says how to get a smaller one", async ({ page, consoleErrors }) => {
  await gotoCanvas(page, publicExamples[0].slug);
  const title = await page.getByTestId("diagram-title").textContent();
  await openFile(page, "traces.json", TRACES.repeat(7));
  await expect(page.getByTestId("toast")).toHaveAttribute("data-kind", "error");
  await expect(page.getByTestId("toast")).toContainText("Export fewer traces or a shorter time.");
  await expect(page.getByTestId("diagram-title")).toHaveText(title ?? "");
  expectNoErrors(consoleErrors);
});

test("the traces import is overlap-free in the Lab's audit", async ({ page }) => {
  await page.goto("./?view=lab&preset=overlap-audit&diagram=imported-traces");
  await expect(page.getByTestId("audit-summary")).toBeVisible();
  for (const kind of ["label-node", "label-label", "node-node"])
    await expect(page.getByTestId(`audit-count-${kind}`)).toHaveAttribute("data-count", "0");
});
