import { animationFrames, fitDiagram, openInspectorLiveDetails } from "./fixtures";
import { openLiveNodeDetails } from "./fixtures";
import { pseudoText } from "../../src/i18n/pseudo";
import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { test, expect, gotoLive, waitForCameraIdle, waitForStableViewport, expectNoErrors } from "./fixtures";

/** Reaching a position can precede the compositor's final scroll; don't overlap native gestures. */
async function scrollGesture(detail: Locator, direction: "start" | "end", action: () => Promise<unknown>) {
  const pending = await detail.evaluateHandle((el, direction) => {
    const atBoundary = () =>
      direction === "start" ? el.scrollTop === 0 : el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    const startedAtBoundary = atBoundary();
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    let frame = 0;
    let acknowledged = false;
    let ended = false;
    const cancel = () => {
      el.removeEventListener("scrollend", onEnd);
      el.removeEventListener("wheel", onInput, true);
      el.removeEventListener("keydown", onInput, true);
      cancelAnimationFrame(frame);
    };
    const done = () => {
      cancel();
      finish();
    };
    const onEnd = () => {
      ended = true;
      if (acknowledged) done();
    };
    const onInput = () => {
      ended = false;
      el.removeEventListener("wheel", onInput, true);
      el.removeEventListener("keydown", onInput, true);
      // Playwright's input command can return before native delivery. Even a wheel at
      // the boundary must be consumed before Home can hand scrolling the other way.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          acknowledged = true;
          if (ended || (startedAtBoundary && atBoundary())) done();
        });
      });
    };
    el.addEventListener("scrollend", onEnd);
    el.addEventListener("wheel", onInput, true);
    el.addEventListener("keydown", onInput, true);
    return { finished, cancel };
  }, direction);
  try {
    await action();
    await pending.evaluate(({ finished }) => finished);
  } finally {
    await pending.evaluate(({ cancel }) => cancel());
    await pending.dispose();
  }
}

test("a scroll gesture finishes before the driver hands off the next input", async ({ page }) => {
  await page.setContent(
    '<div data-testid="scroll" tabindex="0" style="height:100px;overflow:auto"><div style="height:1000px">Native scroll</div></div>',
  );
  const scroller = page.getByTestId("scroll");
  await scroller.evaluate((el) => {
    el.addEventListener("wheel", () => (el.dataset.scrolling = "true"));
    el.addEventListener("scrollend", () => (el.dataset.scrolling = "false"));
  });
  await scroller.hover();
  await scrollGesture(scroller, "end", () => page.mouse.wheel(0, 300));
  expect(await scroller.getAttribute("data-scrolling")).toBe("false");
});

test("a boundary scroll waits for native input delivery before handing off", async ({ page }) => {
  await page.setContent(
    '<div data-testid="scroll" tabindex="0" style="height:100px;overflow:auto"><div style="height:1000px">Native scroll</div></div>',
  );
  const scroller = page.getByTestId("scroll");
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await scroller.hover();
  let enqueued = false;
  let returned = false;
  const waiting = scrollGesture(scroller, "end", async () => {
    enqueued = true;
  }).then(() => {
    returned = true;
  });
  try {
    await expect.poll(() => enqueued).toBe(true);
    await animationFrames(page);
    expect(returned, "being at the boundary does not acknowledge an undelivered wheel").toBe(false);
    await page.mouse.wheel(0, 300);
    await waiting;
    expect(returned).toBe(true);
    await scroller.focus();
    await scrollGesture(scroller, "start", () => page.keyboard.press("Home"));
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
  } finally {
    await page.mouse.wheel(0, 300);
    await waiting;
  }
});

test("a gesture that reaches the boundary still awaits its real scroll end", async ({ page }) => {
  await page.setContent(
    '<div data-testid="scroll" tabindex="0" style="height:100px;overflow:auto"><div style="height:1000px">Native scroll</div></div>',
  );
  const scroller = page.getByTestId("scroll");
  await scroller.evaluate((el) => {
    el.dataset.hold = "true";
    el.addEventListener(
      "scrollend",
      (event) => {
        if (el.dataset.hold === "true") {
          el.dataset.ended = "true";
          event.stopImmediatePropagation();
        }
      },
      true,
    );
  });
  await scroller.hover();
  let returned = false;
  const waiting = scrollGesture(scroller, "end", () => page.mouse.wheel(0, 2000)).then(() => {
    returned = true;
  });
  try {
    await expect(scroller).toHaveAttribute("data-ended", "true");
    await animationFrames(page);
    expect(returned, "reaching the boundary does not acknowledge a held native scrollend").toBe(false);
    await scroller.evaluate((el) => {
      el.dataset.hold = "false";
      el.dispatchEvent(new Event("scrollend"));
    });
    await waiting;
    expect(returned).toBe(true);
  } finally {
    await scroller.evaluate((el) => {
      el.dataset.hold = "false";
      el.dispatchEvent(new Event("scrollend"));
    });
    await waiting;
  }
});

async function editableLatencyDetails(page: Page) {
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "en-XA"));
  await gotoLive(page, "./?view=canvas&example=where-the-time-goes&sim=billing-spike&live=1&paused=1");
  const input = page.getByTestId("live-timeline-input");
  await input.fill("1000");
  await input.press("ArrowRight");
  await waitForCameraIdle(page);
  await fitDiagram(page);
  const node = page.getByTestId("node-billing");
  await node.hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -1600);
  await page.keyboard.up("Control");
  await waitForStableViewport(page);
  await node.click();
  await node.evaluate((el) => el.parentElement?.focus());
  await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
  const detail = page.getByTestId("node-detail-billing");
  await expect(detail).toBeVisible();
  await expect.poll(() => detail.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  return { node, detail };
}

test("editable latency details navigate sections with ArrowDown without moving the selected node", async ({ page }) => {
  const { node, detail } = await editableLatencyDetails(page);
  await detail.focus();
  await expect(detail).toBeFocused();
  const position = () => node.evaluate((el) => el.parentElement?.style.transform);
  const before = await position();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("hover-section-latency")).toBeFocused();
  expect(await position()).toBe(before);
});

test("editable latency details scroll with Space without changing playback", async ({ page }) => {
  const { detail } = await editableLatencyDetails(page);
  await detail.focus();
  await expect(detail).toBeFocused();
  const playback = await page.getByTestId("live-play").getAttribute("data-state");
  if (playback === null) throw new Error("Missing playback state");
  await page.keyboard.press("Space");
  await expect.poll(() => detail.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", playback);
});

test("pinned latency details join Tab reading order and restore their node with Esc", async ({ page }) => {
  const { node, detail } = await editableLatencyDetails(page);
  await detail.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("hover-section-latency")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(detail).toBeFocused();
  await page.keyboard.press("Escape");
  await expect.poll(() => node.evaluate((el) => document.activeElement?.contains(el))).toBe(true);
  await expect(detail).toHaveCount(0);
});

for (const locale of ["en-XA", "ar"]) {
  test(`latency hover fits the canvas in ${locale}`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), locale);
    await gotoLive(page, "./?view=canvas&example=where-the-time-goes&sim=billing-spike&paused=1");
    await waitForCameraIdle(page);
    const input = page.getByTestId("live-timeline-input");
    await input.evaluate((el) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "1000");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await input.dispatchEvent("pointerup");
    await expect(page.getByTestId("live-clock")).toHaveAttribute("data-ms", "9400");
    await expect(page.getByTestId("live-run-result")).toContainText(
      locale === "en-XA"
        ? pseudoText("No messages lost")
        : JSON.parse(readFileSync(`src/i18n/locales/${locale}.json`, "utf8"))["runResult.noLoss"],
    );
    await page.getByTestId("node-billing").hover();
    await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
    const detail = page.getByTestId("node-latency-detail-billing");
    await expect(detail).toBeVisible();
    await expect
      .poll(() => page.getByTestId("node-detail-billing").evaluate((el) => getComputedStyle(el).opacity))
      .toBe("1");
    const pane = await page.getByTestId("rf__wrapper").boundingBox();
    const bar = await page.getByTestId("live-controls").boundingBox();
    const box = await page.getByTestId("node-detail-billing").boundingBox();
    const node = await page.getByTestId("node-billing").boundingBox();
    if (!pane || !box || !node || !bar) throw new Error("Missing localized hover geometry");
    expect(box.x).toBeGreaterThanOrEqual(pane.x);
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
    expect(box.y).toBeGreaterThanOrEqual(pane.y);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    expect(
      box.y >= node.y + node.height ||
        box.y + box.height <= node.y ||
        box.x >= node.x + node.width ||
        box.x + box.width <= node.x,
    ).toBe(true);
    await page.screenshot({ path: `tests/.output/latency-hover-${locale}.png` });
  });
}

test("latency hover leaves the node and badges clear in a short viewport, with full details in Properties", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 460 });
  await gotoLive(page, "./?view=canvas&example=where-the-time-goes&sim=billing-spike&paused=1");
  await waitForCameraIdle(page);
  const input = page.getByTestId("live-timeline-input");
  await input.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "1000");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await input.dispatchEvent("pointerup");
  await expect(page.getByTestId("live-clock")).toHaveAttribute("data-ms", "9400");
  await page.getByTestId("node-billing").hover();
  await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
  const tooltip = page.getByTestId("node-detail-billing");
  await expect(tooltip).toBeVisible();
  await expect
    .poll(async () => {
      const pane = await page.getByTestId("rf__wrapper").boundingBox();
      const bar = await page.getByTestId("live-controls").boundingBox();
      const box = await tooltip.boundingBox();
      const node = await page.getByTestId("node-billing").boundingBox();
      if (!pane || !box || !node || !bar) return false;
      return (
        box.y >= pane.y &&
        box.y + box.height <= bar.y &&
        (box.y >= node.y + node.height + 34 ||
          box.y + box.height <= node.y - 12 ||
          box.x >= node.x + node.width + 12 ||
          box.x + box.width <= node.x - 12)
      );
    })
    .toBe(true);
  await expect(page.getByTestId("node-latency-percentiles-billing")).toBeVisible();
  await openLiveNodeDetails(page, "billing", "planning", { settleCamera: true });
  await expect(tooltip.getByTestId("node-detail-more")).toBeVisible();
  await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
  await expect(page.getByTestId("node-latency-breakdown-billing")).toBeVisible();
  await page.getByTestId("node-billing").dblclick();
  await openInspectorLiveDetails(page, "latency");
  await expect(page.getByTestId("node-latency-breakdown-billing-properties")).toBeVisible();
  await expect(page.getByTestId("node-latency-detail-billing-properties")).toContainText(
    "Approximate percentiles exclude travel",
  );
});

test("async percentiles disclose sampling, exclude travel, and replay after seeking", async ({
  page,
  consoleErrors,
}) => {
  await gotoLive(page, "./?view=canvas&example=where-the-time-goes&sim=billing-spike&paused=1");
  await waitForCameraIdle(page);
  const seek = async (fraction: number) => {
    const input = page.getByTestId("live-timeline-input");
    await input.evaluate((el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, String(value));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, fraction);
    await input.dispatchEvent("pointerup");
    await expect(page.getByTestId("live-clock")).toHaveAttribute(
      "data-ms",
      String(Math.round((9400 * fraction) / 10000) * 10),
    );
  };
  await seek(350);
  await expect(page.getByTestId("node-latency-receipts")).toHaveText("p95 0.3 s");
  await expect(page.getByTestId("node-latency-billing")).toHaveCount(0);
  await seek(1000);
  await expect(page.getByTestId("live-note")).toContainText("No messages lost");
  await page.getByTestId("node-billing").hover();
  await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
  const detail = page.getByTestId("node-latency-detail-billing");
  await expect(detail).toBeVisible();
  await expect
    .poll(() => page.getByTestId("node-detail-billing").evaluate((el) => getComputedStyle(el).opacity))
    .toBe("1");
  await expect(detail).toContainText(/From \d+ finished messages since restart/);
  await expect(detail).toContainText("Animation time not counted");
  await expect(page.getByTestId("node-latency-percentiles-billing")).toContainText(/p50 .*p95 3\.9 s.*p99 /);
  // Sampling 8a-pre: 79.56% waiting, as the same-arrivals scale-one run (79.55%); whole-dot prefetch read 78.72%.
  await expect(page.getByTestId("node-latency-breakdown-billing")).toHaveText("Waiting 80% · work 20%");
  const before = await detail.textContent();
  if (before === null) throw new Error("Missing latency detail");
  await seek(350);
  await seek(1000);
  await page.getByTestId("node-billing").hover();
  await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
  await expect(detail).toHaveText(before);
  await page.keyboard.press("c");
  await expect(page.getByTestId("node-latency-billing")).toHaveText(/^p95 3\.9 s$/);
  const pane = await page.getByTestId("rf__wrapper").boundingBox();
  const bar = await page.getByTestId("live-controls").boundingBox();
  const box = await page.getByTestId("node-detail-billing").boundingBox();
  const node = await page.getByTestId("node-billing").boundingBox();
  if (!pane || !box || !node || !bar) throw new Error("Missing hover geometry");
  expect(box.y).toBeGreaterThanOrEqual(pane.y);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  expect(
    box.y >= node.y + node.height ||
      box.y + box.height <= node.y ||
      box.x >= node.x + node.width ||
      box.x + box.width <= node.x,
  ).toBe(true);
  await page.screenshot({ path: "tests/.output/latency-hover.png" });
  expectNoErrors(consoleErrors);
});

for (const surface of ["embed", "presentation"]) {
  test(`latency hover stays above the live bar at 1280×720 in ${surface}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await gotoLive(
      page,
      `./?${surface === "embed" ? "embed=1" : "view=canvas"}&example=where-the-time-goes&sim=billing-spike&live=1&paused=1`,
    );
    if (surface === "presentation") await page.getByTestId("present-toggle").click();
    const input = page.getByTestId("live-timeline-input");
    await input.fill("1000");
    await input.press("ArrowRight");
    await waitForCameraIdle(page);
    await page.getByTestId("node-billing").hover();
    await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
    const tooltip = page.getByTestId("node-detail-billing");
    await expect(tooltip).toBeVisible();
    await expect(tooltip.getByTestId("node-detail-more")).toHaveCount(0);
    await expect(page.getByTestId("node-latency-breakdown-billing")).toBeVisible();
    await expect(tooltip).not.toContainText("Properties");
    await expect
      .poll(async () => {
        const box = await tooltip.boundingBox();
        const bar = await page.getByTestId("live-controls").boundingBox();
        return !!box && !!bar && box.y + box.height <= bar.y;
      })
      .toBe(true);
  });
}

for (const surface of ["embed", "presentation"]) {
  test(`overflowing latency details support pointer and keyboard scrolling in ${surface}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 400 });
    await page.addInitScript(() => localStorage.setItem("diagrams.locale", "en-XA"));
    await gotoLive(
      page,
      `./?${surface === "embed" ? "embed=1" : "view=canvas"}&example=where-the-time-goes&sim=billing-spike&live=1&paused=1`,
    );
    if (surface === "presentation") await page.getByTestId("present-toggle").click();
    const input = page.getByTestId("live-timeline-input");
    await input.fill("1000");
    await input.press("ArrowRight");
    await waitForCameraIdle(page);
    if (surface === "presentation") await fitDiagram(page);
    await waitForCameraIdle(page);
    const node = page.getByTestId("node-billing");
    await node.hover();
    // A fitted, zoomed-out diagram leaves the whole card tiny. Inspect at a readable zoom.
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -1600);
    await page.keyboard.up("Control");
    await waitForStableViewport(page);
    await waitForCameraIdle(page);
    await node.hover();
    await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
    const detail = page.getByTestId("node-detail-billing");
    await expect(detail).toBeVisible();
    await expect.poll(() => detail.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await detail.hover();
    await expect(detail).toBeVisible();
    // To the end and no further: past it, macOS stretches the list and springs back for a third of a second, which
    // moves it down again after Home's jump.
    await scrollGesture(detail, "end", () => page.mouse.wheel(0, 40));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const rest = await detail.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    await scrollGesture(detail, "end", () => page.mouse.wheel(0, rest));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    await detail.focus();
    await expect(detail).toBeFocused();
    await scrollGesture(detail, "start", () => page.keyboard.press("Home"));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop)).toBe(0);
    await scrollGesture(detail, "end", () => page.keyboard.press("End"));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    await scrollGesture(detail, "start", () => page.keyboard.press("Home"));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop)).toBe(0);
    const pages = await detail.evaluate((el) => Math.ceil(el.scrollHeight / (el.clientHeight * 0.875)));
    for (let i = 0; i < pages; i++) await scrollGesture(detail, "end", () => page.keyboard.press("PageDown"));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
    for (let i = 0; i < pages; i++) await scrollGesture(detail, "start", () => page.keyboard.press("PageUp"));
    await expect.poll(() => detail.evaluate((el) => el.scrollTop)).toBe(0);
    await page.keyboard.press("Shift+Tab");
    if (surface === "embed")
      await expect.poll(() => node.evaluate((el) => document.activeElement?.contains(el))).toBe(true);
    else await expect(detail).not.toBeFocused();
  });
}

test("drill percentiles restart their window on slowdown and restoration", async ({ page }) => {
  await gotoLive(page, "./?view=canvas&example=where-the-time-goes&sim=slow-billing-drill&paused=1");
  const seek = async (value: string) => {
    const input = page.getByTestId("live-timeline-input");
    await input.fill(value);
    await input.press("ArrowRight");
    await waitForCameraIdle(page);
    await page.getByTestId("node-billing").hover();
    await openLiveNodeDetails(page, "billing", "latency", { settleCamera: true });
  };
  await seek("300");
  const scope = page.getByTestId("node-latency-scope-billing");
  await expect(scope).toContainText("since restart");
  await seek("600");
  await expect(scope).toContainText("since Billing became 5× slower");
  await seek("900");
  await expect(scope).toContainText("since Billing was restored");
  await page.getByTestId("live-restart").click();
  await seek("300");
  await expect(scope).toContainText("since restart");
});
