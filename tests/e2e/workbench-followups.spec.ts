import { frameRoutingFixture, frameDependencyFixture, framePackedFanFixture } from "../../src/lab/frameRoutingFixture";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  test,
  expect,
  gotoCanvas,
  gotoLive,
  expectTheme,
  pauseClock,
  waitForCameraIdle,
  waitForStableBox,
  viewportTransform,
} from "./fixtures";

test("unselected dependency labels retain counter-scaling in Custom view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((diagram) => {
    localStorage.setItem("diagrams.autosave.v1:kafka-order-pipeline", JSON.stringify(diagram));
  }, frameDependencyFixture());
  await gotoCanvas(page, "kafka-order-pipeline");
  await page.getByTestId("canvas-wrap").focus();
  await page.keyboard.press("Shift+0");
  await waitForCameraIdle(page);
  const label = page.getByTestId("edge-label-request");
  for (let step = 0; step < 2; step++) {
    await page.getByTestId("zoom-out-button").click();
    await waitForCameraIdle(page);
    await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-view", "custom");
    await expect(label).toBeVisible();
    await expect
      .poll(() =>
        label.evaluate((el) => {
          const text = [...el.children].find((child) => child.textContent === "Reads settings");
          const canvas = document.querySelector<HTMLElement>('[data-testid="canvas-wrap"]');
          if (!text || !canvas) throw new Error("Expected dependency text and canvas");
          const zoom = parseFloat(canvas.style.getPropertyValue("--rf-zoom-exact"));
          return parseFloat(getComputedStyle(text).fontSize) * zoom;
        }),
      )
      .toBeGreaterThanOrEqual(10.99);
  }
});

test("enlarged label floor measures the full text before collision placement", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((diagram) => {
    localStorage.setItem("diagrams.autosave.v1:kafka-order-pipeline", JSON.stringify(diagram));
  }, frameRoutingFixture());
  await gotoCanvas(page, "kafka-order-pipeline");
  await page.getByTestId("node-source").click();
  await waitForCameraIdle(page);
  await page.getByTestId("canvas-wrap").focus();
  await page.keyboard.press("Shift+0");
  await waitForCameraIdle(page);
  await page.getByTestId("zoom-out-button").click();
  await waitForCameraIdle(page);
  await page.getByTestId("zoom-out-button").click();
  await waitForCameraIdle(page);
  const label = page.getByTestId("edge-label-request");
  await expect(label).toBeVisible();
  await expect(label).toHaveText("Checkout requested");
  const measured = await label.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const ink = range.getBoundingClientRect();
    const pill = el.getBoundingClientRect();
    const font = parseFloat(getComputedStyle(el).fontSize);
    const canvas = document.querySelector<HTMLElement>('[data-testid="canvas-wrap"]');
    if (!canvas) throw new Error("Expected the canvas frame");
    const zoom = parseFloat(canvas.style.getPropertyValue("--rf-zoom-exact"));
    return {
      overflow: el.scrollWidth - el.clientWidth,
      inkWidth: ink.width,
      inkHeight: ink.height,
      contentHeight: (el.clientHeight - 4) * zoom,
      pillWidth: pill.width,
      size: font * zoom,
      zoom,
    };
  });
  expect(measured.zoom).toBeLessThan(0.9);
  expect(measured.size).toBeGreaterThanOrEqual(11);
  expect(measured.overflow).toBe(0);
  expect(measured.inkWidth).toBeLessThan(measured.pillWidth);
  expect(measured.inkHeight).toBeLessThanOrEqual(measured.contentHeight);
});

test("fitted fan lanes preserve ports and stay eight screen pixels apart at two zooms", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const diagram = framePackedFanFixture();
  await page.addInitScript(
    (diagram) => localStorage.setItem("diagrams.autosave.v1:kafka-order-pipeline", JSON.stringify(diagram)),
    diagram,
  );
  await gotoCanvas(page, "kafka-order-pipeline");
  const canvas = page.getByTestId("canvas-wrap");
  const ids = diagram.edges.map((edge) => edge.id);
  const readFan = async () => {
    await waitForCameraIdle(page);
    // FrameDetail publishes the zoom after writing all the displayed paths.
    const zoom = await page.evaluate(() => window.__flowProbe?.().zoom);
    if (!zoom) throw new Error("Expected the canvas zoom");
    await expect(canvas).toHaveAttribute("data-detail-zoom", String(zoom));
    for (const id of ids) await expect(page.getByTestId(`connection-stroke-${id}`)).toBeVisible();
    return canvas.evaluate(
      (root, { ids, y }) =>
        ids.map((id) => {
          const path = root.querySelector<SVGPathElement>(`[data-testid="connection-stroke-${id}"]`);
          const matrix = path?.getScreenCTM();
          if (!path || !matrix) throw new Error(`Missing displayed route for ${id}`);
          const length = path.getTotalLength();
          const start = path.getPointAtLength(0);
          const end = path.getPointAtLength(length);
          // These paths descend monotonically. Intersect all three vertical runs at the same
          // height, clear of the rounded bends, regardless of the lengths of their port stubs.
          let lo = 0,
            hi = length;
          while (hi - lo > 0.001) {
            const mid = (lo + hi) / 2;
            if (path.getPointAtLength(mid).y < y) lo = mid;
            else hi = mid;
          }
          const track = path.getPointAtLength(hi);
          if (Math.abs(track.y - y) > 0.01) throw new Error(`${id} misses the fan cross-section`);
          return {
            ports: { id, start: [start.x, start.y], end: [end.x, end.y] },
            screenX: new DOMPoint(track.x, track.y).matrixTransform(matrix).x,
            zoom: Math.hypot(matrix.a, matrix.b),
          };
        }),
      { ids, y: diagram.nodes[1].y / 2 },
    );
  };

  await expect(canvas).toHaveAttribute("data-detail-view", "overview");
  await expect(page.getByTestId("edge-dependency")).not.toHaveAttribute("data-route-pending");
  const natural = await readFan();
  await canvas.press("ControlOrMeta+a");
  const fitSelection = async () => {
    await waitForCameraIdle(page);
    await canvas.press("Shift+2");
    await expect(canvas).toHaveAttribute("data-detail-view", "focus");
    const fitted = await readFan();
    await expect(page.getByTestId(/^focus-offscreen-/)).toHaveCount(0);
    expect(fitted.map((lane) => lane.ports)).toEqual(natural.map((lane) => lane.ports));
    const tracks = fitted.map((lane) => lane.screenX).sort((a, b) => a - b);
    // SVG coordinates are rounded to tenths of a flow pixel.
    const context = `tracks at ${fitted[0].zoom}: ${tracks}`;
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) expect(Math.abs(tracks[j] - tracks[i] - (j - i) * 8), context).toBeLessThan(0.1);
    return fitted[0].zoom;
  };

  const wide = await fitSelection();
  await page.setViewportSize({ width: 1392, height: 900 });
  await waitForStableBox(canvas);
  const narrow = await fitSelection();
  expect(narrow).toBeLessThan(wide);
});

for (const theme of ["light", "dark"]) {
  test.describe(`workbench follow-ups (${theme})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript(
        (theme) => localStorage.setItem("diagrams.settings.v1", JSON.stringify({ themePreference: theme })),
        theme,
      );
    });

    test("editing pins have one orthogonal connection and stay inside the seam", async ({ page }, info) => {
      await gotoCanvas(page, "outbox-saga-checkout");
      await page.getByTestId("node-order-api").click();
      await page.getByTestId("view-focus").click();
      await waitForCameraIdle(page);
      await expectTheme(page, theme);
      const pin = page.getByTestId("focus-offscreen-saga");
      await expect(pin).toBeVisible();
      const frame = await page.getByTestId("canvas-wrap").boundingBox();
      const box = await pin.boundingBox();
      if (!frame || !box) throw new Error("Expected editing frame and pin");
      expect(box.x).toBeGreaterThanOrEqual(frame.x + 28);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width - 28);
      expect(
        await page
          .getByTestId("frame-detail")
          .evaluate((el) => [...el.children].some((child) => child instanceof SVGElement)),
      ).toBe(false);
      const colour = await page.getByTestId("connection-stroke-saga-to-order-api").evaluate((el) => {
        const reference = document.createElement("span");
        reference.style.color = "var(--accent)";
        const parent = el.parentElement;
        if (!parent) throw new Error("Expected a connection group");
        parent.append(reference);
        const result = { stroke: getComputedStyle(el).stroke, accent: getComputedStyle(reference).color };
        reference.remove();
        return result;
      });
      expect(colour.stroke).toBe(colour.accent);
      const label = page.getByTestId("edge-label-saga-to-order-api");
      const ink = await label.evaluate((el) => {
        const canvas = document.querySelector<HTMLElement>('[data-testid="canvas-wrap"]');
        if (!canvas) throw new Error("Expected the canvas frame");
        return parseFloat(getComputedStyle(el).fontSize) * parseFloat(canvas.style.getPropertyValue("--rf-zoom-exact"));
      });
      expect(ink).toBeGreaterThanOrEqual(11);
      const overflow = await label.evaluate((el) => ({
        x: el.scrollWidth - el.clientWidth,
        y: el.scrollHeight - el.clientHeight,
      }));
      expect(overflow).toEqual({ x: 0, y: 0 });
      await capture("02-editing", theme, page, info);
    });

    test("Follow retains bottom neighbour pins without trunk intersections", async ({ page }, info) => {
      await page.clock.install();
      await gotoLive(page, "./?view=canvas&example=black-friday-commerce&live=1&sim=doors-open&paused=1");
      await pauseClock(page);
      // Owner decision: Follow keeps the chosen zoom. Request this close-up explicitly.
      await page.getByTestId("canvas-wrap").press("Shift+Digit0");
      await page.clock.runFor(1400);
      await waitForCameraIdle(page);
      await page.getByTestId("live-timeline-input").fill("205");
      await page.getByTestId("live-timeline-input").press("ArrowRight");
      if ((await page.getByTestId("live-play").getAttribute("data-state")) === "playing")
        await page.getByTestId("live-play").click();
      await page.getByTestId("live-view-menu").click();
      await page.getByTestId("view-follow").click();
      await page.clock.runFor(1400);
      await waitForCameraIdle(page);
      expect(Number((await viewportTransform(page)).match(/scale\(([^)]+)\)/)?.[1])).toBe(1);
      const frame = await page.getByTestId("canvas-wrap").boundingBox();
      const legend = await page.getByTestId("live-route-legend").boundingBox();
      if (!frame || !legend) throw new Error("Expected live frame and legend");
      for (const id of ["checkout-api", "payments", "orders-db"]) {
        const card = page.getByTestId(`rf__node-${id}`);
        const pin = page.getByTestId(`focus-offscreen-${id}`);
        // Follow keeps the selected zoom: a narrated neighbour that cannot fit must pin, never crop.
        const pinned = (await card.getAttribute("data-detail-hidden")) !== null;
        if (pinned) await expect(pin).toBeVisible();
        else await expect(pin).toHaveCount(0);
        const box = await (pinned ? pin : card).boundingBox();
        if (!box) throw new Error(`Expected narrated card ${id}`);
        expect(box.x).toBeGreaterThanOrEqual(frame.x + 28);
        expect(box.y).toBeGreaterThanOrEqual(frame.y + 28);
        expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width - 28);
        expect(box.y + box.height).toBeLessThan(legend.y - 28);
      }
      const strokes = await page.getByTestId(/^connection-stroke-/).evaluateAll((els) =>
        els.flatMap((el) => {
          const path = el as SVGPathElement;
          if (!path.parentElement?.parentElement?.hasAttribute("data-live-near")) return [];
          const matrix = path.getScreenCTM();
          return matrix ? [parseFloat(getComputedStyle(path).strokeWidth) * Math.hypot(matrix.a, matrix.b)] : [];
        }),
      );
      expect(strokes.length).toBeGreaterThan(0);
      for (const width of strokes) expect(width).toBeLessThanOrEqual(2.01);
      const pins = await page.getByTestId(/^focus-offscreen-/).evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.getAttribute("data-testid"), x: r.x, y: r.y, width: r.width, height: r.height };
        }),
      );
      for (const id of ["secrets", "roles", "flags", "datadog"]) {
        const pin = page.getByTestId(`focus-offscreen-${id}`);
        await expect(pin).toBeVisible();
        expect(pins.find((p) => p.id === `focus-offscreen-${id}`)?.y).toBeGreaterThan(frame.y + frame.height / 2);
      }
      for (const pin of pins) expect(pin.y + pin.height).toBeLessThan(legend.y);
      const intersections = await page.getByTestId(/^connection-stroke-/).evaluateAll(
        (els, pins) =>
          els.flatMap((el) => {
            if (el.parentElement?.parentElement?.hasAttribute("data-detail-hidden")) return [];
            const path = el as SVGPathElement,
              matrix = path.getScreenCTM();
            if (!matrix) return [];
            const length = path.getTotalLength();
            return Array.from({ length: Math.ceil(length / 2) + 1 }, (_, i) => {
              const p = path.getPointAtLength(Math.min(length, i * 2));
              return new DOMPoint(p.x, p.y).matrixTransform(matrix);
            }).flatMap((p) =>
              pins
                .filter(
                  (pin) =>
                    p.x > pin.x + 1 && p.x < pin.x + pin.width - 1 && p.y > pin.y + 1 && p.y < pin.y + pin.height - 1,
                )
                .map((pin) => `${el.getAttribute("data-testid")} crosses ${pin.id} at ${p.x},${p.y}`),
            );
          }),
        pins,
      );
      expect(intersections).toEqual([]);
      await expect(page.getByTestId("node-metric-checkout-api")).toBeVisible();
      const labelsUnderChips = await page.getByTestId(/^edge-label-/).evaluateAll((labels) => {
        const chips = [
          ...document.querySelectorAll<HTMLElement>(
            '[data-testid^="node-metric-"], [data-testid^="node-fleet-"], [data-testid^="node-latency-"], [data-testid^="node-processed-"]',
          ),
        ]
          .filter((el) => getComputedStyle(el).visibility === "visible")
          .map((el) => el.getBoundingClientRect());
        return labels
          .filter((el) => getComputedStyle(el).visibility === "visible")
          .flatMap((el) => {
            const r = el.getBoundingClientRect();
            return chips.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
              ? [el.getAttribute("data-testid")]
              : [];
          });
      });
      expect(labelsUnderChips).toEqual([]);
      await capture("07-live-large", theme, page, info);
      await page.getByTestId("node-checkout-api").click();
      await page.clock.runFor(1400);
      await waitForCameraIdle(page);
      const accent = await page.getByTestId("connection-stroke-checkout-api--payments").evaluate((el) => {
        const group = el.parentElement?.parentElement;
        const reference = document.createElement("span");
        reference.style.color = "var(--accent)";
        const parent = el.parentElement;
        if (!parent) throw new Error("Expected a connection group");
        parent.append(reference);
        const result = {
          near: group?.hasAttribute("data-live-near"),
          selected: group?.hasAttribute("data-detail-selected-edge"),
          spotlight: (() => {
            for (let parent: Element | null = el; parent; parent = parent.parentElement)
              if (parent.hasAttribute("data-live-spotlight")) return true;
            return false;
          })(),
          stroke: getComputedStyle(el).stroke,
          accent: getComputedStyle(reference).color,
        };
        reference.remove();
        return result;
      });
      expect(accent).toMatchObject({ near: true, selected: true, spotlight: true });
      expect(accent.stroke).toBe(accent.accent);
    });
  });
}

async function capture(
  state: string,
  theme: string,
  page: import("@playwright/test").Page,
  info: import("@playwright/test").TestInfo,
) {
  const dir = process.env.FU1_SCREENSHOTS;
  if (dir) mkdirSync(dir, { recursive: true });
  await page.getByTestId("canvas-wrap").evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const png = await page.screenshot(dir ? { path: join(dir, `${state}-${theme}.png`) } : {});
  await info.attach(`${state}-${theme}`, { body: png, contentType: "image/png" });
}
