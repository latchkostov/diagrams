import {
  test,
  expect,
  gotoCanvas,
  pauseClock,
  STORAGE_KEYS,
  viewportTransform,
  waitForCameraIdle,
  waitForInteractionIdle,
} from "./fixtures";
import { command, focus, node, activate } from "./keyboard-tutorial-driver";
import { chooseNativeSelect } from "./native-select";
import { zoomIdentity } from "./node-identity";
import { keyboardSelectionFixture } from "../../src/lab/keyboardSelectionFixture";
import type { Page } from "@playwright/test";

async function fixture(page: Page, diagram = keyboardSelectionFixture) {
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "kafka-order-pipeline",
    diagram,
  });
  await gotoCanvas(page, "kafka-order-pipeline");
}
async function pick(page: Page, end: "from" | "to", value: string) {
  await focus(page, `selection-area-${end}`);
  await chooseNativeSelect(page, `selection-area-${end}`, value);
  await expect(page.getByTestId(`selection-area-${end}`)).toHaveValue(value);
}
const selected = (page: Page, id: string) => page.getByTestId(`rf__node-${id}`);

test("keyboard navigation keeps the focused card described after automatic zoom", async ({ page }) => {
  await fixture(page);
  await node(page, "orders");
  await zoomIdentity(page, 0.15);
  await expect(selected(page, "orders")).toBeFocused();
  // The old card leaves a resting pointer as the camera brings the new one into view.
  await page.getByTestId("node-orders").hover();
  // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+ArrowRight");
  const worker = selected(page, "worker");
  await expect(worker).toBeFocused();
  await waitForCameraIdle(page);
  expect(Number.parseInt(await page.getByTestId("zoom-100").innerText(), 10)).toBeGreaterThanOrEqual(90);
  const tip = page.getByTestId("node-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("Worker");
  await expect(worker).toHaveAttribute("aria-describedby", /\bnode-tooltip-content\b/);
  await page.keyboard.press("Escape");
  await waitForInteractionIdle(page);
  await expect(worker).toBeFocused();
  await expect(tip).toHaveCount(0);
  await expect(worker).not.toHaveAttribute("aria-describedby", /\bnode-tooltip-content\b/);
});

test("a resting pointer preserves the keyboard tooltip after an instant fit", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await fixture(page);
  await node(page, "orders");
  await page.keyboard.press("Shift+Digit1");
  await waitForCameraIdle(page);
  const audit = page.getByTestId("node-audit");
  const rect = await audit.boundingBox();
  if (!rect) throw new Error("Missing Audit in the fitted diagram");
  await zoomIdentity(page, 0.15);
  await pauseClock(page);
  // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+ArrowRight");
  await finishCamera(page);
  const worker = selected(page, "worker");
  const tip = page.getByTestId("node-tooltip");
  await expect(worker).toBeFocused();
  await expect(tip).toContainText("Worker");
  // Move over empty canvas after focus, then stay where Audit will land until after the hover delay.
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  expect(
    await page.getByTestId("canvas-pane").evaluate((el, p) => document.elementFromPoint(p.x, p.y) === el, { x, y }),
  ).toBe(true);
  const overAudit = () => audit.evaluate((el) => el.matches(":hover"));
  expect(await overAudit()).toBe(false);
  await page.keyboard.press("Shift+Digit1");
  await finishCamera(page);
  await expect.poll(overAudit).toBe(true);
  await page.clock.runFor(600);
  await expect(worker).toBeFocused();
  await expect(worker).toHaveAttribute("aria-describedby", /\bnode-tooltip-content\b/);
  await expect(tip).toContainText("Worker");
  await page.keyboard.press("Shift+Digit0");
  await finishCamera(page);
  await expect(page.getByTestId("zoom-100")).toHaveText("100%");
  await expect(tip).toContainText("Worker");
});

for (const input of ["Shift", "wheel"] as const)
  test(`the keyboard tooltip during automatic zoom responds to ${input}`, async ({ page }) => {
    await page.clock.install();
    await fixture(page);
    await node(page, "orders");
    await zoomIdentity(page, 0.15);
    await pauseClock(page);
    // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
    await page.keyboard.press("Control+Alt+ArrowRight");
    const worker = selected(page, "worker");
    const tip = page.getByTestId("node-tooltip");
    await expect
      .poll(
        async () => {
          await page.clock.runFor(16);
          return (
            (await page.getByTestId("canvas-wrap").getAttribute("data-camera-state")) === "animating" &&
            (await worker.evaluate((el) => el === document.activeElement && el.hasAttribute("aria-describedby")))
          );
        },
        { intervals: [0] },
      )
      .toBe(true);
    await expect(tip).toBeVisible();
    if (input === "Shift") {
      // A modifier can be down for several frames before the next key arrives.
      await page.keyboard.down("Shift");
      await finishCamera(page);
      await page.keyboard.up("Shift");
      expect(Number.parseInt(await page.getByTestId("zoom-100").innerText(), 10)).toBeGreaterThanOrEqual(90);
      await expect(worker).toBeFocused();
      await expect(tip).toBeVisible();
      await expect(worker).toHaveAttribute("aria-describedby", /\bnode-tooltip-content\b/);
      return;
    }
    const before = await viewportTransform(page);
    await page.getByTestId("canvas-pane").dispatchEvent("wheel", { deltaX: 70, bubbles: true });
    // With the clock paused, only this wheel event can change the viewport.
    expect(await viewportTransform(page)).not.toBe(before);
    await finishCamera(page);
    await expect(worker).toBeFocused();
    await expect(tip).toHaveCount(0);
    await expect(worker).not.toHaveAttribute("aria-describedby", /\bnode-tooltip-content\b/);
  });

test("a later wheel tick keeps the pending hover tooltip after entering a card", async ({ page }) => {
  await page.clock.install();
  await fixture(page);
  await waitForCameraIdle(page);
  await pauseClock(page);
  const pan = () => page.getByTestId("canvas-pane").dispatchEvent("wheel", { deltaX: 8, bubbles: true });
  await pan();
  const card = page.getByTestId("node-orders");
  const rect = await card.boundingBox();
  if (!rect) throw new Error("Orders card missing after the first wheel tick");
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  const tip = page.getByTestId("node-tooltip");
  await expect(tip).toHaveCount(0);
  const before = await viewportTransform(page);
  await pan();
  expect(await viewportTransform(page)).not.toBe(before);
  // Advance beyond hover intent without leaving or re-entering the card.
  await page.clock.runFor(600);
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("Orders");
});

test("a wheel pan dismisses the hover tooltip after it opens", async ({ page }) => {
  await fixture(page);
  await waitForCameraIdle(page);
  await page.getByTestId("node-orders").hover();
  const tip = page.getByTestId("node-tooltip");
  await expect(tip).toBeVisible();
  const before = await viewportTransform(page);
  await page.getByTestId("canvas-pane").dispatchEvent("wheel", { deltaX: 280, bubbles: true });
  await expect.poll(() => viewportTransform(page)).not.toBe(before);
  await expect(tip).toHaveCount(0);
});

for (const step of ["next", "prev"] as const)
  test(`empty selection ${step} starts at the roving destination from the collapsed Inspector menu`, async ({
    page,
  }) => {
    await fixture(page);
    await node(page, "worker");
    await command(page, "action:remove-selection:node:worker", "Remove selection Worker");
    await expect(page.getByTestId("canvas-wrap")).toBeFocused();
    await expect(selected(page, "worker")).not.toHaveClass(/\bselected\b/);
    await expect(page.getByTestId("inspector")).toHaveAttribute("data-collapsed", "1");
    await page.getByTestId("inspector-selection-actions").click();
    await focus(page, "context-menu-item-selection.select");
    await page.keyboard.press("ArrowRight");
    await focus(page, "context-menu-item-selection.extend");
    await page.keyboard.press("ArrowRight");
    await focus(page, `context-menu-item-extend:${step}`);
    await page.keyboard.press("Enter");
    await expect(selected(page, "worker")).toBeFocused();
    await expect(selected(page, "worker")).toHaveClass(/\bselected\b/);
    await expect(selected(page, "orders")).not.toHaveClass(/\bselected\b/);
    await expect(page.getByTestId("canvas-announce")).toContainText("Worker added. 1 selected.");
  });

test("going to a card from low zoom keeps the command palette's 90% destination", async ({ page }) => {
  await fixture(page);
  await zoomIdentity(page, 0.35);
  await node(page, "orders");
  await expect(selected(page, "orders")).toBeInViewport();
  await expect(page.getByTestId("zoom-100")).toHaveText("90%");
  await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-view", "custom");
});

async function finishCamera(page: Page) {
  await expect
    .poll(
      async () => {
        await page.clock.runFor(32);
        return page.getByTestId("canvas-wrap").getAttribute("data-camera-state");
      },
      { intervals: [0] },
    )
    .toBe("idle");
  await page.clock.runFor(32);
  await waitForCameraIdle(page);
}

test("a keyboard selection during Shift+0 keeps the requested 100% zoom", async ({ page }) => {
  await page.clock.install();
  await fixture(page);
  await node(page, "orders");
  await zoomIdentity(page, 0.35);
  await expect(selected(page, "orders")).toBeFocused();
  await pauseClock(page);
  await page.keyboard.press("Shift+Digit0");
  // Navigate before the first zoom frame. A late reveal can pan but must preserve the destination zoom.
  // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+ArrowRight");
  await finishCamera(page);
  await expect(selected(page, "worker")).toBeInViewport();
  await expect(selected(page, "worker")).toBeFocused();
  await expect(selected(page, "worker")).toHaveClass(/\bselected\b/);
  await expect(page.getByTestId("zoom-100")).toHaveText("100%");
  await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-view", "custom");
});

for (const action of ["zoom in", "pan"] as const) {
  test(`keyboard navigation preserves the requested zoom after a manual ${action}`, async ({ page }) => {
    await page.clock.install();
    await fixture(page);
    await node(page, "orders");
    await zoomIdentity(page, 0.35);
    await expect(selected(page, "orders")).toBeFocused();
    await pauseClock(page);
    // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
    await page.keyboard.press("Control+Alt+ArrowRight");
    await expect(selected(page, "worker")).toHaveClass(/\bselected\b/);
    const before = await viewportTransform(page);
    // Move after selection but before the camera can measure its destination.
    if (action === "zoom in") await page.getByTestId("zoom-in-button").click();
    else await page.getByTestId("canvas-pane").dispatchEvent("wheel", { deltaX: 70, bubbles: true });
    await finishCamera(page);
    expect(await viewportTransform(page)).not.toBe(before);
    await expect(selected(page, "worker")).toBeInViewport();
    await expect(selected(page, "worker")).toHaveClass(/\bselected\b/);
    if (action === "pan") await expect(selected(page, "worker")).toBeFocused();
    else await expect(page.getByTestId("zoom-in-button")).toBeFocused();
    await expect(page.getByTestId("zoom-100")).toHaveText(action === "pan" ? "35%" : "42%");
    await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-view", "custom");
  });
}

test("Shift+2 keeps the whole wide selection in view when a keyboard extension is still pending", async ({ page }) => {
  await page.clock.install();
  const diagram = structuredClone(keyboardSelectionFixture);
  diagram.nodes = diagram.nodes.filter((n) => n.id !== "audit");
  diagram.groups = [];
  diagram.annotations = [];
  const worker = diagram.nodes.find((n) => n.id === "worker");
  if (!worker) throw new Error("Missing worker");
  worker.x = 3200;
  await fixture(page, diagram);
  await node(page, "orders");
  await zoomIdentity(page, 0.35);
  await pauseClock(page);
  // eslint-disable-next-line no-restricted-syntax -- Canvas navigation uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+Shift+ArrowRight");
  await expect(selected(page, "worker")).toHaveClass(/\bselected\b/);
  await page.keyboard.press("Shift+Digit2");
  await finishCamera(page);
  await expect(selected(page, "worker")).toBeFocused();
  const pane = await page.getByTestId("canvas-wrap").boundingBox();
  if (!pane) throw new Error("Missing canvas");
  for (const id of ["orders", "worker"]) {
    const card = selected(page, id);
    await expect(card).toHaveClass(/\bselected\b/);
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    if (!box) throw new Error("Missing selection");
    expect(box.x).toBeGreaterThanOrEqual(pane.x);
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
  }
  await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-view", "focus");
});

// At 100% the view pans to the destination; below 60% automatic Focus frames the destination itself.
for (const zoom of [1, 0.55]) {
  test(`extension reveals the destination at ${zoom * 100}% when the combined selection exceeds the pane`, async ({
    page,
  }) => {
    const diagram = structuredClone(keyboardSelectionFixture);
    diagram.nodes.push({ id: "far", label: "Far service", stencil: "service.node", x: 3200, y: 200 });
    diagram.edges.push({ id: "worker-far", from: "worker", to: "far" });
    await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
      key: STORAGE_KEYS.autosavePrefix + "kafka-order-pipeline",
      diagram,
    });
    await gotoCanvas(page, "kafka-order-pipeline");
    await node(page, "orders");
    await zoomIdentity(page, zoom);
    await command(page, "action:extend:node:far", "Extend selection Far service");
    await expect(selected(page, "far")).toBeFocused();
    await waitForCameraIdle(page);
    for (const id of ["orders", "far"]) await expect(selected(page, id)).toHaveClass(/\bselected\b/);
    const pane = await page.getByTestId("canvas-wrap").boundingBox();
    const origin = await selected(page, "orders").boundingBox();
    const destination = await selected(page, "far").boundingBox();
    if (!pane || !origin || !destination) throw new Error("Missing selection bounds");
    expect(destination.x + destination.width - origin.x).toBeGreaterThan(pane.width);
    expect(destination.x).toBeGreaterThanOrEqual(pane.x);
    expect(destination.x + destination.width).toBeLessThanOrEqual(pane.x + pane.width);
    expect(destination.y).toBeGreaterThanOrEqual(pane.y);
    expect(destination.y + destination.height).toBeLessThanOrEqual(pane.y + pane.height);
    if (zoom === 1) await expect(page.getByTestId("zoom-100")).toHaveText("100%");
  });
}

test("Shift extends node and edge navigation; unshifted navigation still replaces the selection", async ({ page }) => {
  await fixture(page);
  await node(page, "orders");
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  // eslint-disable-next-line no-restricted-syntax -- The existing navigation family uses literal Control on every platform.
  await page.keyboard.press("Control+Alt+Shift+ArrowRight");
  await expect(selected(page, "worker")).toBeFocused();
  for (const id of ["orders", "worker"]) await expect(selected(page, id)).toHaveClass(/\bselected\b/);
  await expect(page.getByTestId("edge-orders-worker")).not.toHaveClass(/is-selected/);
  await expect(page.getByTestId("canvas-announce")).toContainText("Worker added. 2 selected.");
  // eslint-disable-next-line no-restricted-syntax -- Literal Control is the navigation modifier, including on macOS.
  await page.keyboard.press("Control+Alt+Shift+ArrowLeft");
  await expect(selected(page, "orders")).toBeFocused();
  await expect(page.getByTestId("canvas-announce")).toContainText("2 selected");
  // eslint-disable-next-line no-restricted-syntax -- Extends the existing literal-Control connection shortcut.
  await page.keyboard.press("Control+Alt+Shift+]");
  await expect(page.getByTestId("relationship-wrapper-orders-worker")).toBeFocused();
  await expect(page.getByTestId("canvas-announce")).toContainText("3 selected.");
  for (const id of ["orders", "worker"]) await expect(selected(page, id)).toHaveClass(/\bselected\b/);
  // eslint-disable-next-line no-restricted-syntax -- Preserve the existing unshifted literal-Control shortcut.
  await page.keyboard.press("Control+Alt+]");
  for (const id of ["orders", "worker"]) await expect(selected(page, id)).not.toHaveClass(/\bselected\b/);
  await expect(page.getByTestId("edge-orders-worker")).toHaveClass(/is-selected/);
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});

test("searchable extension and selected-only removal return focus to the next selection or canvas", async ({
  page,
}) => {
  await fixture(page);
  await node(page, "orders");
  await command(page, "action:extend:node:worker", "Extend selection Worker");
  await expect(selected(page, "worker")).toBeFocused();
  await page.getByTestId("inspector-selection-actions").click();
  await focus(page, "context-menu-item-selection.select");
  await page.keyboard.press("ArrowRight");
  await focus(page, "context-menu-item-selection.remove");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("context-menu-item-remove-selection:node:audit")).toHaveCount(0);
  await focus(page, "context-menu-item-remove-selection:node:worker");
  await page.keyboard.press("Enter");
  await expect(selected(page, "orders")).toBeFocused();
  await expect(page.getByTestId("canvas-announce")).toHaveText("Worker removed. 1 selected.");
  await command(page, "action:remove-selection:node:orders", "Remove selection Orders");
  await expect(page.getByTestId("canvas-wrap")).toBeFocused();
  await expect(page.getByTestId("canvas-announce")).toHaveText("Orders API removed. 0 selected.");
  await page.getByTestId("inspector-selection-actions").click();
  await expect(page.getByTestId("context-menu-item-selection.select")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("inspector-selection-actions")).toBeFocused();
  await page.getByTestId("inspector-toggle").click();
  await expect(page.getByTestId("inspector")).not.toHaveAttribute("data-collapsed", "1");
  await expect(page.getByTestId("inspector-selection-actions")).toBeVisible();
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});

test("area preview uses full bounds and does not select until applied; Escape restores the selection", async ({
  page,
}) => {
  await fixture(page);
  await node(page, "orders");
  await command(page, "action:selection.area", "Inside this area");
  await expect(page.getByTestId("selection-area-from")).toHaveValue("orders");
  await expect(page.getByTestId("selection-area-to")).toHaveValue("orders");
  await expect(page.getByTestId("selection-area-wholly")).toBeChecked();
  await expect(page.getByTestId("selection-area-add")).not.toBeChecked();
  await pick(page, "to", "worker");
  await expect(page.getByTestId("selection-area-outline")).toBeVisible();
  expect(
    await page
      .getByTestId("selection-area")
      .evaluate((el) => el.parentElement && getComputedStyle(el.parentElement).backdropFilter),
  ).toBe("none");
  await expect(page.getByTestId("selection-area-preview")).toHaveText("3 selected");
  await expect(selected(page, "worker")).not.toHaveClass(/\bselected\b/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("selection-area")).toHaveCount(0);
  await expect(page.getByTestId("selection-area-outline")).toHaveCount(0);
  await expect(selected(page, "orders")).toBeFocused();
  await expect(selected(page, "worker")).not.toHaveClass(/\bselected\b/);
  await command(page, "action:selection.area", "Inside this area");
  await pick(page, "to", "worker");
  await activate(page, "selection-area-wholly");
  await expect(page.getByTestId("selection-area-preview")).toHaveText("4 selected");
  await activate(page, "selection-area-select");
  await expect(selected(page, "orders")).toBeFocused();
  await expect(selected(page, "partial-note")).toHaveClass(/\bselected\b/);
  await expect(page.getByTestId("edge-orders-worker")).toHaveClass(/is-selected/);
  await expect(page.getByTestId("canvas-announce")).toHaveText("4 selected");
  await waitForInteractionIdle(page);
  await waitForCameraIdle(page);
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});

test("Add to selection unions the area with existing items before inferring connections", async ({ page }) => {
  await fixture(page);
  await node(page, "audit");
  await command(page, "action:selection.area", "Inside this area");
  await pick(page, "from", "orders");
  await pick(page, "to", "worker");
  await activate(page, "selection-area-add");
  await expect(page.getByTestId("selection-area-preview")).toHaveText("4 selected");
  await activate(page, "selection-area-select");
  for (const id of ["audit", "orders", "worker"]) await expect(selected(page, id)).toHaveClass(/\bselected\b/);
  await expect(selected(page, "partial-note")).not.toHaveClass(/\bselected\b/);
  await expect(page.getByTestId("edge-orders-worker")).toHaveClass(/is-selected/);
  await expect(selected(page, "orders")).toBeFocused();
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});
