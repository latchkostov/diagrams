import { savedCurrentDiagram, savedDiagram } from "./fixtures";
import type { Page } from "@playwright/test";
import { test, expect, gotoCanvas, expectNoErrors, gotoLive, fitDiagram, pauseClock } from "./fixtures";
import { interactionJournalMark, interactionLog } from "./fixtures";
import { holdResizeObservers } from "../parity/browser/holdReadiness";

// Inputs & capacity: the presenter's what-if flow (Black Friday at 3×, the heat map, Apply fix),
// undo, "Save to simulation" across a reload, the heat map in edit mode, and real units.

const KAFKA = "kafka-order-pipeline";
/** Index of 3× on the Traffic × slider (TRAFFIC_STOPS in src/live/capacityModel.ts). */
const TRAFFIC_3X = "14";

const level = (page: Page, nodeId: string) => page.getByTestId(`capacity-label-${nodeId}`);

async function openBlackFridayInputs(page: Page, playing = false) {
  // Input validation does not need a running engine. In particular, an intentionally
  // invalid 1× scale/rate draft must not create hundreds of thousands of live dots.
  await gotoLive(
    page,
    `./?view=canvas&example=${KAFKA}&live=1&traffic=0&sim=black-friday${playing ? "" : "&paused=1"}`,
  );
  await page.getByTestId("live-capacity").click();
  await expect(page.getByTestId("capacity-panel")).toBeVisible();
}

test.describe("inputs & capacity", () => {
  test("the first tested traffic overload follows the plan without editing it", async ({ page, consoleErrors }) => {
    await openBlackFridayInputs(page);
    const check = page.getByTestId("capacity-check-traffic");
    const result = page.getByTestId("capacity-traffic-result");
    await check.focus();
    await check.press("Enter");
    await expect(result).toContainText("First overload found at 1.5×");
    await expect(result).toContainText("Order service · Over capacity");
    await expect(check).toBeFocused();
    await expect(page.getByTestId("capacity-dirty")).toHaveCount(0);
    const traffic = page.getByTestId("capacity-traffic-mult");
    await traffic.press("ArrowRight");
    await expect(traffic).toHaveAttribute("aria-valuetext", "1.25×");
    await expect(result).toBeEmpty();
    await page.getByTestId("capacity-preset-black-friday").click();
    await expect(result).toBeEmpty();
    await check.click();
    await expect(result).toContainText("Already over a limit at 5×");
    await check.click();
    await expect(result).toBeEmpty();
    await expect(page.getByTestId("capacity-dirty")).toBeVisible();
    expectNoErrors(consoleErrors);
  });

  test("Sale day projects the first overloaded setting from the steady run", async ({ page, consoleErrors }) => {
    await gotoLive(page, "./?view=canvas&example=sale-day&live=1&sim=steady&paused=1");
    await page.getByTestId("live-capacity").click();
    await page.getByTestId("capacity-check-traffic").click();
    const result = page.getByTestId("capacity-traffic-result");
    await expect(result).toContainText("First overload found at 1.5×");
    await expect(result).toContainText("Order worker");
    await page.getByTestId("capacity-growth").click();
    await expect(page.getByTestId("capacity-growth-result")).toContainText("from 1× to at least 1.5× in 5 months");
    expectNoErrors(consoleErrors);
  });

  test("monthly growth projects the tested setting without editing or rerunning the plan", async ({
    page,
    consoleErrors,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await gotoLive(page, `./?view=canvas&example=${KAFKA}&live=1&traffic=0&sim=black-friday&paused=1`);
    await page.getByTestId("live-more").click();
    await page.getByTestId("live-capacity").click();
    const check = page.getByTestId("capacity-check-traffic");
    const growth = page.getByTestId("capacity-growth");
    const rate = page.getByTestId("capacity-growth-rate");
    const projection = page.getByTestId("capacity-growth-result");
    await expect(growth).toHaveCount(0);
    await check.click();
    await expect(growth).toBeVisible();
    await growth.press("Enter");
    await expect(projection).toContainText("from 1× to at least 1.5× in 5 months");
    await rate.fill("0");
    await expect(rate).toHaveAttribute("aria-invalid", "true");
    await expect(projection).toContainText("Enter at least");
    await rate.fill("50");
    await expect(projection).toContainText("in 1 month.");
    await expect(rate).toBeFocused();
    await expect(page.getByTestId("capacity-dirty")).toHaveCount(0);
    const panel = page.getByTestId("capacity-panel");
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByTestId("capacity-traffic-mult").press("ArrowRight");
    await expect(projection).toContainText("Check traffic limits again");
    await check.click();
    await expect(projection).toContainText("from 1.25× to at least 1.5× in 1 month.");
    await rate.fill("10");
    await expect(projection).toContainText("in 2 months.");
    await check.click();
    await expect(projection).not.toContainText("2 months");
    await growth.focus();
    await growth.press("Enter");
    await expect(growth).toBeFocused();
    expectNoErrors(consoleErrors);
  });

  test("a pinned comparison follows the same service through reranking and Reset until cleared or closed", async ({
    page,
    consoleErrors,
  }) => {
    await openBlackFridayInputs(page);
    const panel = page.getByTestId("capacity-panel");
    const top = panel.getByTestId("bottleneck-callout");
    const pin = panel.getByTestId("capacity-pin");
    const comparison = panel.getByTestId("capacity-comparison");
    const expectOrders = async (before: string, now: string) => {
      await expect(comparison).toContainText("Order service");
      await expect(comparison.getByTestId("capacity-before")).toHaveText(before);
      await expect(comparison.getByTestId("capacity-now")).toHaveText(now);
    };

    await expect(top).toHaveAttribute("data-node", "orders");
    await expect(comparison).toHaveCount(0);
    await pin.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByTestId("capacity-clear")).toBeFocused();
    await expect(panel.getByTestId("capacity-dirty")).toHaveCount(0);
    await expectOrders("78%", "78%");
    await panel.getByTestId("capacity-preset-black-friday").click();
    await expectOrders("78%", "391%");

    // Clear leaves the 5× what-if intact. Pinning again captures that plan.
    await panel.getByTestId("capacity-clear").click();
    await expect(comparison).toHaveCount(0);
    await expect(panel.getByTestId("capacity-traffic-mult-value")).toHaveText("5×");
    await pin.click();
    await expectOrders("391%", "391%");
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(comparison).toBeInViewport();
    expect(await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    // One extra Order replica breaks the tie. Inventory now leads at 391%.
    await panel.getByTestId("capacity-replicas-orders-inc").click();
    await expect(top).toHaveAttribute("data-node", "inventory");
    await expectOrders("391%", "361%");
    await expect(comparison).toBeInViewport();
    await expect(page.getByTestId("live-note-details")).toBeVisible();
    expect(await panel.getByTestId("capacity-body").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.getByTestId("capacity-reset").click();
    await expectOrders("391%", "78%");

    await panel.getByTestId("capacity-close").click();
    await expect(panel).toHaveCount(0);
    await page.getByTestId("live-more").click();
    await page.getByTestId("live-capacity").click();
    await expect(pin).toBeVisible();
    await expect(comparison).toHaveCount(0);
    expectNoErrors(consoleErrors);
  });

  test("a phone keeps room to change a pinned plan with both a trace and a note open", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await gotoLive(page, `./?view=canvas&example=${KAFKA}&live=1&traffic=0&sim=black-friday&paused=1`);
    const more = page.getByTestId("live-more");
    await more.click();
    await page.getByTestId("live-trace-message").click();
    await page.getByTestId("live-trace-next").click();
    const trace = page.getByTestId("trace-card");
    await expect(trace).toBeVisible();
    await more.click();
    await page.getByTestId("live-capacity").click();
    await page.getByTestId("capacity-pin").click();
    await page.getByTestId("capacity-preset-black-friday").click();
    await expect(page.getByTestId("live-note-details")).toBeVisible();
    await expect(page.getByTestId("capacity-comparison")).toBeInViewport();
    const body = page.getByTestId("capacity-body");
    // Keep enough room to see a whole what-if slider and its label.
    await expect.poll(() => body.evaluate((el) => el.clientHeight)).toBeGreaterThan(110);
    await page.getByTestId("capacity-reset").click();
    await expect(page.getByTestId("capacity-now")).toHaveText("78%");
    await page.getByTestId("capacity-close").click();
    await expect(trace).toBeInViewport();
  });

  test("a pinned comparison stays within the panel and clears between Free play and a simulation named free", async ({
    page,
  }) => {
    const label = "International fulfillment service with a long display name";
    await openInEditor(page, {
      format: "diagrams/v1",
      title: "Capacity comparison",
      nodes: [
        { id: "source", stencil: "client.browser", label: "Store", x: 0, y: 0, props: { ratePerSec: 10 } },
        {
          id: "orders",
          stencil: "service.go",
          label,
          x: 400,
          y: 0,
          props: { replicas: 1, concurrency: 1, latencyMs: 50 },
        },
      ],
      edges: [{ id: "buy", from: "source", to: "orders" }],
      simulations: [
        {
          id: "free",
          title: "Saved run",
          traffic: [{ id: "load", node: "source", shape: { kind: "constant", ratePerSec: 15, durationMs: 60000 } }],
        },
      ],
    });
    await page.getByTestId("live-toggle").click();
    const picker = page.getByTestId("live-sim-picker");
    await picker.selectOption("free");
    await page.getByTestId("live-capacity").click();
    await page.getByTestId("capacity-pin").click();
    const comparison = page.getByTestId("capacity-comparison");
    await expect(comparison).toContainText(label);
    expect(await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await picker.selectOption("");
    await expect(page.getByTestId("capacity-pin")).toBeVisible();
    await expect(comparison).toHaveCount(0);
  });

  test("presenter flow: Black Friday, 3× traffic, Payments saturates, Apply fix turns it green", async ({
    page,
    consoleErrors,
  }) => {
    await openBlackFridayInputs(page, true);
    const panel = page.getByTestId("capacity-panel");
    // Meaningful with zero input: real rates, a healthy-but-busy fleet, databases left neutral.
    await expect(page.getByTestId("capacity-rate-shopper")).toHaveValue("2k");
    await expect(page.getByTestId("scale-indicator")).toContainText("1 dot ≈ 50 messages");
    await expect(level(page, "payments")).toHaveAttribute("data-level", "warn");
    await expect(level(page, "payments")).toContainText("78% · 2k/s of 2.6k/s");
    await expect(page.getByTestId("capacity-label-payment-db")).toHaveCount(0);
    await expect(panel.getByTestId("bottleneck-callout")).toHaveAttribute("data-tone", "warn");
    await expect(page.getByTestId("bottleneck-apply")).toHaveCount(0);
    await expect(page.getByTestId("capacity-preset-normal")).toHaveAttribute("aria-pressed", "true");

    const run = await page.getByTestId("live-clock").getAttribute("data-ms");
    await page.getByTestId("capacity-traffic-mult").fill(TRAFFIC_3X);
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("3×");
    await expect(page.getByTestId("capacity-dirty")).toBeVisible();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "over");
    await expect(page.getByTestId("capacity-ring-payments")).toHaveAttribute("data-level", "over");
    await expect(page.getByTestId("bottleneck-callout")).toHaveAttribute("data-tone", "over");
    await expect(page.getByTestId("bottleneck-headline")).toContainText("over capacity");
    await expect(page.getByTestId("bottleneck-fix")).toContainText("and 2 more");
    await expect(page.getByTestId("bottleneck-fix")).toHaveAttribute("title", /Payments service 6 → 26 replicas/);
    // Multipliers apply to the running run: it keeps going rather than restarting.
    expect(Number(await page.getByTestId("live-clock").getAttribute("data-ms"))).toBeGreaterThanOrEqual(Number(run));

    await page.getByTestId("bottleneck-apply").click();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "ok");
    for (const id of ["orders", "inventory", "notifications", "order-events"])
      await expect(level(page, id)).toHaveAttribute("data-level", "ok");
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveValue("26");
    await expect(page.getByTestId("bottleneck-callout")).toHaveAttribute("data-tone", "ok");
    await expect(page.getByTestId("live-notice")).toContainText("Applied the fix");
    expectNoErrors(consoleErrors);
  });

  test("Apply fix is one undoable edit", async ({ page }) => {
    await openBlackFridayInputs(page);
    await page.getByTestId("capacity-traffic-mult").fill(TRAFFIC_3X);
    await page.getByTestId("bottleneck-apply").click();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "ok");
    await page.getByTestId("undo-button").click();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "over");
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveValue("6");
    // The what-if (3× traffic) survives the undo.
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("3×");
    await page.getByTestId("redo-button").click();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "ok");
  });

  test("Save to simulation persists the inputs across a reload", async ({ page }) => {
    test.slow();
    await openBlackFridayInputs(page);
    await page.getByTestId("capacity-traffic-mult").fill(TRAFFIC_3X);
    await page.getByTestId("capacity-replicas-payments-inc").click();
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveValue("7");
    await page.getByTestId("capacity-rate-shopper").fill("2.5k");
    await page.getByTestId("capacity-rate-shopper").press("Enter");
    await expect(page.getByTestId("capacity-effective-shopper")).toContainText("7.5k/s");
    await page.getByTestId("capacity-save").click();
    await expect(page.getByTestId("capacity-dirty")).toHaveCount(0);
    await expect(page.getByTestId("capacity-save")).toBeDisabled();
    await expect(page.getByTestId("live-notice")).toContainText("Saved");

    await page.reload();
    await expect(page.getByTestId("live-sim-picker")).toHaveValue("black-friday");
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("capacity-dirty")).toHaveCount(0);
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("3×");
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveValue("7");
    await expect(page.getByTestId("capacity-rate-shopper")).toHaveValue("2.5k");
    await expect(page.getByTestId("scale-indicator")).toHaveAttribute("data-scale", "50");
  });

  test("Reset discards the what-ifs; Esc closes the panel and keeps live view", async ({ page }) => {
    await openBlackFridayInputs(page);
    await page.getByTestId("capacity-preset-black-friday").click();
    await expect(page.getByTestId("capacity-preset-black-friday")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("5×");
    await page.getByTestId("capacity-preset-half-pods").click();
    await expect(page.getByTestId("capacity-capacity-mult-value")).toHaveText("0.5×");
    await page.getByTestId("capacity-reset").click();
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("1×");
    await expect(page.getByTestId("capacity-capacity-mult-value")).toHaveText("1×");
    const mark = await interactionJournalMark(page);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("capacity-panel")).toHaveCount(0);
    await expect(page.getByTestId("live-controls")).toBeVisible();
    await expect(page.getByTestId("live-capacity")).toBeFocused();
    // The panel owns Esc (liveKeys row X4) and gives focus back to the bar button that opened it (row D2).
    expect(await interactionLog(page, mark)).toEqual([
      "live.key:escape:owner -> keep",
      "dialog.closed:livePanel:escape -> focus:element@now",
      "focused: focus:element@now",
      "focus.ran -> keep",
    ]);
    // The heat map stays on with the callout floating over the canvas.
    await expect(page.getByTestId("bottleneck-callout")).toBeVisible();
  });

  test("the heat map in edit mode: View menu, C and the canvas menu; a fix there is undoable", async ({
    page,
    consoleErrors,
  }) => {
    await gotoCanvas(page, KAFKA);
    await expect(page.getByTestId("capacity-layer")).toHaveCount(0);
    await page.getByTestId("view-button").click();
    await page.getByTestId("capacity-overlay-toggle").click();
    await expect(page.getByTestId("capacity-layer")).toBeAttached();
    await expect(level(page, "orders")).toHaveAttribute("data-level", "ok");
    await expect(page.getByTestId("bottleneck-headline")).toHaveText("Healthy: every service has headroom");

    // A slow service in the inspector goes red; Apply fix raises its replicas, and undo reverts it.
    await page.getByTestId("node-payments").click();
    await page.getByTestId("inspector-section-node-simulation").click();
    await page.getByTestId("inspector-field-latencyMs").fill("20000");
    await expect(level(page, "payments")).toHaveAttribute("data-level", "over");
    await page.getByTestId("bottleneck-apply").click();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "ok");
    await expect(page.getByTestId("inspector-field-replicas")).not.toHaveValue("");
    await page.getByTestId("undo-button").click();
    await expect(level(page, "payments")).toHaveAttribute("data-level", "over");

    // C hides it again; the canvas menu shows and toggles the same setting.
    await page.getByTestId("node-payments").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("c");
    await expect(page.getByTestId("capacity-layer")).toHaveCount(0);
    await page.getByTestId("canvas-pane").click({ position: { x: 4, y: 4 } });
    await page.getByTestId("canvas-view").click({ button: "right", position: { x: 700, y: 820 } });
    // Under Show ▸, with the other things you can show (grid, minimap, inspector).
    await page.getByTestId("context-menu-item-canvas.view-options").click();
    await expect(page.getByTestId("context-menu-item-view:capacity")).toBeVisible();
    await page.getByTestId("context-menu-item-view:capacity").click();
    await expect(page.getByTestId("capacity-layer")).toBeAttached();
    // It's a remembered preference.
    await page.reload();
    await expect(page.getByTestId("capacity-layer")).toBeAttached();
    expectNoErrors(consoleErrors);
  });

  test("opening Inputs shows the heat map for the live session only, not as a remembered setting", async ({ page }) => {
    await openBlackFridayInputs(page);
    await expect(page.getByTestId("capacity-ring-payments")).toBeAttached();
    await page.getByTestId("capacity-close").click();
    // Closing the panel keeps the colours for the rest of the session...
    await expect(page.getByTestId("bottleneck-callout")).toBeVisible();
    // ...but edit mode, and the next visit, return to what the user chose.
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("capacity-layer")).toHaveCount(0);
    await expect(page.getByTestId("bottleneck-callout")).toHaveCount(0);
    await gotoLive(page, `./?view=canvas&example=${KAFKA}&live=1&traffic=0`);
    await expect(page.getByTestId("bottleneck-callout")).toHaveCount(0);
  });

  test("no entry point yet: the panel offers one, and the planner sets 5k msg/s", async ({ page, consoleErrors }) => {
    const diagram = {
      format: "diagrams/v1",
      title: "Orders",
      nodes: [
        { id: "api", stencil: "service.go", label: "Order API", x: 0, y: 120 },
        { id: "orders", stencil: "kafka.topic", label: "orders", x: 320, y: 120, props: { partitions: 6 } },
        ...["Billing", "Shipping", "Email"].map((label, i) => ({
          id: label.toLowerCase(),
          stencil: "service.java",
          label,
          x: 640,
          y: i * 120,
        })),
      ],
      edges: [
        { id: "e0", from: "api", to: "orders" },
        ...["billing", "shipping", "email"].map((to) => ({ id: `e-${to}`, from: "orders", to })),
      ],
    };
    await page.goto("./?view=lab&preset=custom-json");
    await page.getByTestId("lab-json-toggle").click();
    await page.getByTestId("lab-json-input").fill(JSON.stringify(diagram));
    await page.getByTestId("lab-json-apply").click();
    await page.getByTestId("lab-open-editor").click();
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("live-notice")).toContainText("Nothing is sending traffic yet.");
    await expect(page.getByTestId("send-traffic-api")).toBeVisible();
    await page.getByTestId("live-capacity").click();

    // Not a dead end: it names where traffic could enter.
    await expect(page.getByTestId("capacity-no-entries")).toBeVisible();
    await expect(page.getByTestId("capacity-add-entry-orders")).toHaveCount(0);
    await page.getByTestId("capacity-add-entry-api").click();
    await expect(page.getByTestId("capacity-no-entries")).toHaveCount(0);
    await expect(page.getByTestId("live-notice")).toHaveCount(0);
    const rate = page.locator('[data-testid^="capacity-rate-"]:not([data-testid*="slider"])').first();
    await expect(rate).toBeFocused();
    await rate.fill("5k");
    await rate.press("Enter");
    // Committed as 5,000 msg/s: that's what reaches the API.
    await expect(page.getByTestId("capacity-label-api")).toContainText("5k/s of");
    // The answer: a named bottleneck with a fix.
    await expect(page.getByTestId("bottleneck-callout")).toHaveAttribute("data-tone", "over");
    await expect(page.getByTestId("bottleneck-apply")).toBeVisible();
    // One undo removes the entry point (node, label and edge together).
    await page.getByTestId("capacity-close").click();
    await page.getByTestId("live-toggle").click();
    await page.getByTestId("undo-button").click();
    await expect(page.locator('[data-testid^="node-"]').filter({ hasText: "Incoming traffic" })).toHaveCount(0);
    expectNoErrors(consoleErrors);
  });

  test("idle replicas behind too few partitions say so, and the fix adds partitions", async ({ page }) => {
    await gotoLive(page, "./?view=canvas&example=ev-charging-network&live=1&sim=hot-spot&paused=1");
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("bottleneck-headline")).toHaveText("Twin updater: 63 of 64 replicas idle");
    await expect(page.getByTestId("capacity-idle-state")).toContainText("63/64 idle");
    await expect(page.getByTestId("bottleneck-fix")).toHaveText("Fix: Charger events: Partitions → 64");
    await expect(page.getByTestId("bottleneck-fix")).toHaveAttribute("title", "Charger events 1 → 64 partitions");
    await page.getByTestId("bottleneck-apply").click();
    await expect(page.getByTestId("capacity-partitions-events")).toHaveValue("64");
    await expect(page.getByTestId("capacity-idle-state")).toHaveCount(0);
  });

  test("fan-out edges take a share of messages in the inspector; it feeds the analysis", async ({ page }) => {
    await gotoCanvas(page, KAFKA);
    await page.getByTestId("view-button").click();
    await page.getByTestId("capacity-overlay-toggle").click();
    // Order service fans out: its edge to the topic can carry only part of the traffic.
    await page.getByTestId("edge-label-orders-to-order-events").click();
    await expect(page.getByTestId("inspector-field-share")).toHaveCount(0);
    await page.getByTestId("inspector-section-edge-simulation").click();
    await expect(page.getByTestId("inspector-field-share")).toHaveValue("");
    await page.getByTestId("inspector-field-share").fill("50");
    await expect(page.getByTestId("capacity-label-order-events")).toContainText("13/s");
    await page.getByTestId("inspector-field-share").fill("");
    await expect(page.getByTestId("capacity-label-order-events")).toContainText("25/s");
    // A broker's competing route takes no share: it delivers to one consumer rather than copying.
    await page.getByTestId("edge-label-order-events-to-payments").click();
    await expect(page.getByTestId("inspector-section-edge-simulation")).toHaveCount(0);
  });
});

/** Order API → orders → three services, with no source: traffic has nowhere to enter yet. */
const ORDERS = {
  format: "diagrams/v1",
  title: "Orders",
  nodes: [
    { id: "api", stencil: "service.go", label: "Order API", x: 0, y: 120 },
    { id: "orders", stencil: "kafka.topic", label: "orders", x: 320, y: 120, props: { partitions: 6 } },
    ...["Billing", "Shipping", "Email"].map((label, i) => ({
      id: label.toLowerCase(),
      stencil: "service.java",
      label,
      x: 640,
      y: i * 120,
    })),
  ],
  edges: [
    { id: "e0", from: "api", to: "orders" },
    ...["billing", "shipping", "email"].map((to) => ({ id: `e-${to}`, from: "orders", to })),
  ],
};

/** Opens a diagram in the editor (it joins Your diagrams), through the Lab's JSON preset. */
async function openInEditor(page: Page, diagram: object) {
  await page.goto("./?view=lab&preset=custom-json");
  await page.getByTestId("lab-json-toggle").click();
  await page.getByTestId("lab-json-input").fill(JSON.stringify(diagram));
  await page.getByTestId("lab-json-apply").click();
  await page.getByTestId("lab-open-editor").click();
  await expect(page.getByTestId("canvas-view")).toBeVisible();
}

const testIds = (page: Page, pattern: RegExp) =>
  page.getByTestId(pattern).evaluateAll((els) => els.map((el) => el.getAttribute("data-testid") ?? "").sort());
/** Edit-mode nodes and edges (not their labels, tooltips or inline editors). */
const topology = async (page: Page) => ({
  nodes: await testIds(page, /^node-(?!tooltip|editor-)/),
  edges: await testIds(page, /^edge-(?!label-)/),
});

async function expectTopology(
  page: Page,
  expected: Awaited<ReturnType<typeof topology>>,
  observed?: (snapshot: Awaited<ReturnType<typeof topology>>) => void,
) {
  await expect
    .poll(async () => {
      const snapshot = await topology(page);
      observed?.(snapshot);
      return snapshot;
    })
    .toEqual(expected);
}

/** "Traffic into Order API" from the Inputs panel; returns the new entry point's node id. */
async function addEntryIntoApi(page: Page): Promise<string> {
  await page.getByTestId("live-toggle").click();
  await page.getByTestId("live-capacity").click();
  const mark = await interactionJournalMark(page);
  await page.getByTestId("capacity-add-entry-api").click();
  const rate = page.getByTestId(/^capacity-rate-(?!.*slider)/).first();
  await expect(rate).toBeFocused();
  // Row L4: the rate field takes the cursor once the panel lists the new entry point, through the controller.
  const id = ((await rate.getAttribute("data-testid")) ?? "").slice("capacity-rate-".length);
  const log = await interactionLog(page, mark);
  expect(log).toContain(`panel.field -> focus:panelField:capacity-rate-${id}@ready`);
  expect(log).toContain(`focused: focus:panelField:capacity-rate-${id}@ready`);
  return id;
}

test.describe("entry points (sixth review)", () => {
  test("adding an entry point is one undoable topology edit", async ({ page }) => {
    await openInEditor(page, ORDERS);
    await expect(page.getByTestId(/^edge-(?!label-)/)).toHaveCount(ORDERS.edges.length);
    const before = await topology(page);
    expect(before.nodes).toHaveLength(5);
    const id = await addEntryIntoApi(page);
    await page.getByTestId("capacity-close").click();
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId(`node-${id}`)).toBeVisible();
    const added = await topology(page);
    expect(added.nodes).toEqual([...before.nodes, `node-${id}`].sort());
    const newEdges = added.edges.filter((e) => !before.edges.includes(e));
    expect(newEdges).toHaveLength(1);
    // A person's request into a service, as one drawn by hand.
    expect((await savedCurrentDiagram(page)).edges.find((e) => e.from === id)?.kind).toBe("sync");

    // One undo takes the node and its edge away together, leaving the original topology.
    await page.getByTestId("undo-button").click();
    await expect(page.getByTestId(`node-${id}`)).toHaveCount(0);
    await expect(page.getByTestId(newEdges[0])).toHaveCount(0);
    await expectTopology(page, before);
    // One redo brings both back.
    await page.getByTestId("redo-button").click();
    await expect(page.getByTestId(`node-${id}`)).toBeVisible();
    await expect(page.getByTestId(newEdges[0])).toBeAttached();
    await expectTopology(page, added);
  });

  test("Undo waits for restored node measurements before comparing its full topology", async ({ page }) => {
    await page.addInitScript(holdResizeObservers, false);
    await openInEditor(page, ORDERS);
    await expect(page.getByTestId(/^edge-(?!label-)/)).toHaveCount(ORDERS.edges.length);
    const before = await topology(page);
    const id = await addEntryIntoApi(page);
    await page.getByTestId("capacity-close").click();
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId(`node-${id}`)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("hold-resize-observers")));
    let verifying: Promise<void> | undefined;
    let failure: unknown;
    try {
      await page.getByTestId("undo-button").click();
      await expect(page.getByTestId(`node-${id}`)).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { heldResizeObservers(): number }).heldResizeObservers()))
        .toBeGreaterThan(0);
      let read!: (snapshot: Awaited<ReturnType<typeof topology>>) => void;
      const firstRead = new Promise<Awaited<ReturnType<typeof topology>>>((resolve) => (read = resolve));
      let finished = false;
      verifying = expectTopology(page, before, read).then(
        () => {
          finished = true;
        },
        (error: unknown) => {
          finished = true;
          failure = error;
        },
      );
      expect((await firstRead).edges).toEqual([]);
      await Promise.resolve();
      expect(finished).toBe(false);
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event("release-resize-observers")));
      await verifying;
    }
    if (failure) throw failure;
    expect(await topology(page)).toEqual(before);
  });

  test("a new entry point commits 5k as 5,000 msg/s, and Save keeps it across a reload", async ({ page }) => {
    await openInEditor(page, ORDERS);
    const id = await addEntryIntoApi(page);
    const rate = page.getByTestId(`capacity-rate-${id}`);
    await rate.fill("5k");
    await rate.press("Enter");
    await expect(page.getByTestId("capacity-label-api")).toContainText("5k/s of");
    await page.getByTestId("capacity-save").click();
    await page.reload();
    await expect(page.getByTestId(`node-${id}`)).toBeVisible();
    const saved = (await savedDiagram(page)).nodes.find((node) => node.id === id)?.props?.ratePerSec;
    expect(saved).toBe(5000);
  });

  test("a diagram that's all one cycle still offers where traffic could enter", async ({ page }) => {
    await openInEditor(page, {
      format: "diagrams/v1",
      title: "Loop",
      nodes: [
        { id: "a", stencil: "service.go", label: "Retry worker", x: 0, y: 0 },
        { id: "b", stencil: "service.java", label: "Scheduler", x: 320, y: 0 },
      ],
      edges: [
        { id: "ab", from: "a", to: "b" },
        { id: "ba", from: "b", to: "a" },
      ],
    });
    await page.getByTestId("live-toggle").click();
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("capacity-no-entries")).toBeVisible();
    await expect(page.getByTestId("capacity-add-entry-a")).toBeVisible();
    await expect(page.getByTestId("capacity-add-entry-b")).toBeVisible();
  });
});

test.describe("outages in the run (UX gate 3)", () => {
  test("the callout says Payments is down during the outage, and healthy again after", async ({ page }) => {
    await gotoLive(page, `./?view=canvas&example=${KAFKA}&live=1&sim=payments-outage&paused=1`);
    await page.keyboard.press("c");
    const headline = page.getByTestId("bottleneck-headline");
    await expect(headline).toHaveText("Healthy: every service has headroom");
    // Jump to the outage (the note stacked on the status change at 4.0s).
    await page.getByTestId("live-marker-2").click();
    // What the run shows leads the plan's callout: Payments is down, its orders waiting in the topic, with Revive.
    await expect(page.getByTestId("trouble-headline")).toHaveText("Payments service is down");
    await expect(page.getByTestId("trouble-callout")).toHaveAttribute("data-node", "payments");
    await expect(page.getByTestId("trouble-detail")).toContainText(
      "Messages wait in orders.created.v1 until it's back",
    );
    await expect(page.getByTestId("trouble-action")).toHaveText(/Restore/);
    await expect(page.getByTestId("capacity-label-payments")).toContainText("Down · ");
    await expect(page.getByTestId("capacity-label-payments")).toContainText("waiting in orders.created.v1");
    await expect(page.getByTestId("node-badge-payments")).toHaveAttribute("data-status", "down");
    await expect(page.getByTestId("node-metric-payments")).toHaveCount(0);
    await expect(page.getByTestId("node-latency-payments")).toHaveCount(0);
    // Payments comes back at 12.0s.
    await page.getByTestId("live-marker-4").click();
    await expect(page.getByTestId("trouble-callout")).toHaveCount(0);
    await expect(headline).toHaveText("Healthy: every service has headroom");
    await expect(page.getByTestId("node-badge-payments")).toHaveAttribute("data-status", "up");
    await expect(page.getByTestId("capacity-label-payments")).toHaveAttribute("data-level", "ok");
    await expect(page.getByTestId("capacity-label-payments")).not.toContainText("Down");
  });
});

test.describe("fourth review capacity regressions", () => {
  test("unsupported rate drafts show inline errors and never save", async ({ page }) => {
    test.slow();
    await openBlackFridayInputs(page);
    await page.getByTestId("capacity-capacity-mult").fill("9");
    // The file format takes up to 10 million msg/s.
    for (const rate of ["12M", "20M"]) {
      await page.getByTestId("capacity-rate-shopper").fill(rate);
      await page.getByTestId("capacity-rate-shopper").press("Enter");
      await expect(page.getByTestId("capacity-rate-shopper")).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByTestId("capacity-rate-shopper-error")).toContainText("10,000,000");
      await expect(page.getByTestId("capacity-save")).toBeDisabled();
      await page.getByTestId("capacity-context").click();
      await expect(page.getByTestId("capacity-rate-shopper")).toHaveValue(rate);
    }
    await page.reload();
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("capacity-rate-shopper")).toHaveValue("2k");
    await expect(page.getByTestId("capacity-capacity-mult-value")).toHaveText("1×");
  });

  test("invalid numeric drafts explain native bounds and block Save until corrected", async ({ page }) => {
    await openBlackFridayInputs(page);
    await page.getByTestId("capacity-capacity-mult").fill("9");
    await page.getByTestId("capacity-replicas-payments").fill("10001");
    await expect(page.getByTestId("capacity-replicas-payments-error")).toBeVisible();
    expect(
      await page.getByTestId("capacity-replicas-payments-error").evaluate((el) => el.scrollHeight <= el.clientHeight),
    ).toBe(true);
    await expect(page.getByTestId("capacity-save")).toBeDisabled();
    await page.getByTestId("capacity-replicas-payments").fill("7");
    await page.getByTestId("capacity-latency-payments").fill("600001");
    await expect(page.getByTestId("capacity-latency-payments-error")).toBeVisible();
    await expect(page.getByTestId("capacity-save")).toBeDisabled();
    await page.getByTestId("capacity-latency-payments").press("Escape");
    await expect(page.getByTestId("capacity-save")).toBeEnabled();
    await page.getByTestId("capacity-replicas-payments").fill("0");
    await page.getByTestId("capacity-reset").click();
    await expect(page.getByTestId("capacity-replicas-payments-error")).toHaveCount(0);
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveValue("6");
  });

  test("Save rejects the document traffic budget and keeps unsaved inputs", async ({ page }) => {
    await page.clock.install();
    await openBlackFridayInputs(page);
    await pauseClock(page);
    // The budget counts what plays: at one message per dot, 3k/s × 10 for 10 s is 300,000 dots.
    await page.getByTestId("scale-override").selectOption("1");
    await page.getByTestId("capacity-rate-shopper").fill("3k");
    await page.getByTestId("capacity-rate-shopper").press("Enter");
    // Settle the scale/rate replay before Traffic patches the paused run. Save validation
    // must not depend on whether the replay debounce happened before or after that patch.
    await page.clock.runFor(1000);
    await expect(page.getByTestId("scale-indicator")).toHaveAttribute("data-scale", "1");
    await page.getByTestId("capacity-traffic-mult").fill("19");
    await page.getByTestId("capacity-save").click();
    await expect(page.getByTestId("capacity-save-error")).toContainText("traffic volume budget");
    await expect(page.getByTestId("capacity-dirty")).toBeVisible();
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("10×");
    await expect(page.getByTestId("live-notice")).toHaveCount(0);
    await page.clock.resume();
    await page.reload();
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("capacity-traffic-mult-value")).toHaveText("1×");
  });

  test("free-play Save rejects folded rates over the native limit", async ({ page }) => {
    await gotoLive(page, `./?view=canvas&example=${KAFKA}&live=1&paused=1`);
    await page.getByTestId("live-capacity").click();
    await page.getByTestId("capacity-rate-shopper").fill("2M");
    await page.getByTestId("capacity-rate-shopper").press("Enter");
    await page.getByTestId("capacity-traffic-mult").fill("19");
    await page.getByTestId("capacity-save").click();
    await expect(page.getByTestId("capacity-save-error")).toContainText("10,000,000");
    await expect(page.getByTestId("capacity-dirty")).toBeVisible();
    await page.reload();
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("capacity-rate-shopper")).toHaveValue("25");
  });

  test("Apply fix transfers keyboard focus to the stable announcement in both modes", async ({ page }) => {
    await openBlackFridayInputs(page);
    await page.getByTestId("capacity-traffic-mult").fill(TRAFFIC_3X);
    await page.getByTestId("bottleneck-apply").focus();
    await page.getByTestId("bottleneck-apply").press("Enter");
    await expect(page.getByTestId("bottleneck-callout")).toBeFocused();
    await expect(page.getByTestId("bottleneck-callout")).toHaveAttribute("role", "status");
    await page.getByTestId("capacity-close").click();
    await page.getByTestId("live-toggle").click();
    // The panel showed the heat map for the live session only; edit mode turns it on explicitly.
    await expect(page.getByTestId("capacity-layer")).toHaveCount(0);
    await page.keyboard.press("c");
    await expect(page.getByTestId("capacity-layer")).toBeAttached();
    // Closing Inputs and leaving live changes the available canvas width. Keyboard
    // input can cancel that refit; bring the whole diagram into view before clicking.
    await fitDiagram(page);
    await page.getByTestId("node-payments").click();
    await page.getByTestId("inspector-section-node-simulation").click();
    await page.getByTestId("inspector-field-latencyMs").fill("20000");
    await page.getByTestId("bottleneck-apply").focus();
    await page.getByTestId("bottleneck-apply").press("Enter");
    await expect(page.getByTestId("bottleneck-callout")).toBeFocused();
  });

  test("service and topic fields identify their node to screen readers", async ({ page }) => {
    await openBlackFridayInputs(page);
    await expect(page.getByTestId("capacity-row-payments")).toHaveAccessibleName("Payments service");
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveAccessibleName("Payments service Replicas");
    await expect(page.getByTestId("capacity-latency-payments")).toHaveAccessibleName("Payments service Latency");
    await expect(page.getByTestId("capacity-failure-payments")).toHaveAccessibleName("Payments service Failures");
    await page.getByTestId("capacity-advanced-payments-toggle").click();
    await expect(page.getByTestId("capacity-concurrency-payments")).toHaveAccessibleName("Payments service Parallel");
    await expect(page.getByTestId("capacity-jitter-payments")).toHaveAccessibleName("Payments service Jitter");
    await expect(page.getByTestId("capacity-retry-payments")).toHaveAccessibleName("Payments service On failure");
    await expect(page.getByTestId("capacity-partitions-order-events")).toHaveAccessibleName(
      "orders.created.v1 Partitions",
    );
  });

  test("editing the fourth of five services keeps its row and keyboard focus", async ({ page }) => {
    const diagram = {
      format: "diagrams/v1",
      title: "Editing rows",
      nodes: [
        { id: "source", stencil: "client.browser", label: "Source", x: 0, y: 0, props: { ratePerSec: 1 } },
        ...[500, 400, 300, 200, 100].map((latencyMs, i) => ({
          id: `svc${i}`,
          stencil: "service.go",
          label: `Service ${i}`,
          x: 400,
          y: i * 120,
          props: { latencyMs, concurrency: 1, replicas: 1 },
        })),
      ],
      edges: [0, 1, 2, 3, 4].map((i) => ({ id: `e${i}`, from: "source", to: `svc${i}` })),
    };
    // Custom fixtures enter through the Lab's existing JSON surface.
    await page.goto("./?view=lab&preset=custom-json");
    await page.getByTestId("lab-json-toggle").click();
    await page.getByTestId("lab-json-input").fill(JSON.stringify(diagram));
    await page.getByTestId("lab-json-apply").click();
    await page.getByTestId("lab-open-editor").click();
    await page.getByTestId("live-toggle").click();
    await page.getByTestId("live-capacity").click();
    await expect(page.getByTestId("capacity-row-svc4")).toHaveCount(0);
    const edited = page.getByTestId("capacity-replicas-svc3");
    await edited.fill("10");
    await expect(edited).toBeFocused();
    await expect(page.getByTestId("capacity-row-svc3")).toBeVisible();
    await edited.press("Tab");
    await expect(page.getByTestId("capacity-replicas-svc3-inc")).toBeFocused();
  });

  test("playback clock ticks do not render unchanged capacity controls", async ({ page }) => {
    await page.addInitScript(() => {
      type Fiber = { child: Fiber | null; sibling: Fiber | null; memoizedProps?: { "data-testid"?: string } };
      let last: Fiber["memoizedProps"];
      let renders = 0;
      Object.assign(window, {
        capacityRenderCount: () => renders,
        __REACT_DEVTOOLS_GLOBAL_HOOK__: {
          supportsFiber: true,
          renderers: new Map(),
          inject: () => 1,
          onCommitFiberRoot: (_id: number, root: { current: Fiber }) => {
            const visit = (fiber: Fiber | null) => {
              if (!fiber) return;
              if (fiber.memoizedProps?.["data-testid"] === "capacity-panel" && fiber.memoizedProps !== last) {
                renders++;
                last = fiber.memoizedProps;
              }
              visit(fiber.child);
              visit(fiber.sibling);
            };
            visit(root.current);
          },
          onCommitFiberUnmount: () => {},
        },
      });
    });
    await openBlackFridayInputs(page, true);
    const count = () =>
      page.evaluate(() => (window as unknown as { capacityRenderCount(): number }).capacityRenderCount());
    // Let opening the panel settle (under load its first renders can land late), then measure.
    let previous = -1;
    await expect
      .poll(
        async () => {
          const now = await count();
          const settled = now === previous;
          previous = now;
          return settled;
        },
        { intervals: [400] },
      )
      .toBe(true);
    const before = await count();
    expect(before).toBeGreaterThan(0);
    const clock = Number(await page.getByTestId("live-clock").getAttribute("data-ms"));
    await expect
      .poll(async () => Number(await page.getByTestId("live-clock").getAttribute("data-ms")))
      .toBeGreaterThan(clock + 1000);
    expect(await count()).toBe(before);
    await page.getByTestId("capacity-replicas-payments-inc").click();
    expect(await count()).toBeGreaterThan(before);
  });
});
