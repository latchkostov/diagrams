// Live view on large diagrams (docs/BENCHMARKS.md § Live view on large diagrams): above LARGE_LIVE_ELEMENTS nodes and
// edges the per-element fades are dropped, because hundreds of them running at once starved the renderer; a small
// diagram keeps them.

import type { Page } from "@playwright/test";
import { eventPipeline } from "../../src/bench/workloads/pipeline";
import { LARGE_LIVE_ELEMENTS } from "../../src/live/decorations";
import { expect, pageLoadTimeout, test, waitForCameraIdle, gotoLive, pauseClock } from "./fixtures";
import { zoomIdentity } from "./node-identity";
import { waitingFixture } from "../../src/lab/waitingFixture";

/** Opens a generated pipeline of `n` nodes live, as a saved diagram opens. */
async function openLive(page: Page, n: number) {
  const d = eventPipeline(n);
  await page.addInitScript((text) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("diagrams.imported.v1", text);
      sessionStorage.setItem("seeded", "1");
    }
  }, JSON.stringify(d));
  await page.goto("./?view=canvas&example=imported&live=1");
  await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("rf__wrapper")).toHaveAttribute("data-live", "on");
  return { d, elements: d.nodes.length + d.edges.length };
}

/** Read both durations in one browser turn. An idle camera can still be showing compact edges. */
function readFades({ edgeId, nodeId, naturalZoom }: { edgeId: string; nodeId: string; naturalZoom?: number }) {
  const root = document.querySelector<HTMLElement>('[data-testid="canvas-wrap"]');
  if (!root) return null;
  if (naturalZoom !== undefined) {
    const scale = Number(root.style.getPropertyValue("--rf-zoom-exact"));
    if (
      !(Math.abs(scale - naturalZoom) < 0.005) ||
      root.dataset.cameraState !== "idle" ||
      root.hasAttribute("data-viewport-moving") ||
      root.hasAttribute("data-low-zoom") ||
      root.dataset.chipsPending !== "false"
    )
      return null;
  }
  const edge = root.querySelector(`[data-testid="edge-${edgeId}"]`);
  const node = root.querySelector(`[data-testid="node-${nodeId}"]`);
  const wrapper = node?.closest(`[data-testid="rf__node-${nodeId}"]`);
  if (!edge || !wrapper || (naturalZoom !== undefined && edge.hasAttribute("data-chip-group"))) return null;
  const durations = [...edge.querySelectorAll("*")].map((el) => getComputedStyle(el).transitionDuration);
  return { edge: [...new Set(durations)].sort(), node: getComputedStyle(wrapper).transitionDuration };
}

async function fades(page: Page, edgeId: string, nodeId: string, naturalZoom?: number) {
  // Wait only for the drawing. Compare the first ready sample once, including incorrect durations.
  const sample = await page.waitForFunction(readFades, { edgeId, nodeId, naturalZoom });
  return sample.jsonValue();
}

test.describe("live view on large diagrams", () => {
  test("off-screen accessible thread readings update without moving the viewport or focus", async ({ page }) => {
    const d = waitingFixture();
    d.nodes[0].props = { ...d.nodes[0].props, ratePerSec: 100 };
    d.nodes[1].props = { ...d.nodes[1].props, latencyMs: 1000 };
    d.nodes[2].props = { ...d.nodes[2].props, api: { latencyMs: 5000 } };
    d.edges[1].props = { ...d.edges[1].props, caller: { wait: "non-blocking" } };
    await page.addInitScript((text) => localStorage.setItem("diagrams.imported.v1", text), JSON.stringify(d));
    await page.clock.install();
    await gotoLive(page, "./?view=canvas&example=imported&live=1&paused=1");
    await zoomIdentity(page, 1);
    const node = page.getByTestId("rf__node-caller");
    const before = await node.boundingBox();
    const pane = await page.getByTestId("canvas-wrap").boundingBox();
    if (!before || !pane) throw new Error("Missing node or pane");
    await page.getByTestId("canvas-pane").dispatchEvent("wheel", {
      deltaX: before.x - pane.x + before.width + 512,
      bubbles: true,
    });
    await waitForCameraIdle(page);
    await pauseClock(page);
    const box = await node.boundingBox();
    if (!box) throw new Error("Missing off-screen node");
    expect(box.x + box.width).toBeLessThan(pane.x - 256);
    const meter = page.getByTestId("thread-readout-caller");
    await expect(meter).toHaveAttribute("aria-valuenow", "0");
    const focus = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
    await page.getByTestId("live-play").evaluate((el: HTMLButtonElement) => el.click());
    await page.clock.runFor(2500);
    await expect(meter).toHaveAttribute("aria-valuenow", "4");
    await expect(meter).toHaveAttribute("aria-label", "4 of 4 threads busy");
    await expect(meter).toHaveAttribute("aria-valuetext", /calls in flight, no thread held/);
    // The current readings are exposed to the accessibility tree, with the old visual meter hidden.
    const accessible = await page.getByTestId("node-badge-caller").ariaSnapshot();
    expect(accessible).toContain('group "Processed:');
    expect(accessible).toContain('meter "4 of 4 threads busy"');
    await expect(page.getByTestId("thread-meter-caller")).toHaveAttribute("aria-valuenow", "0");
    expect(await node.boundingBox()).toEqual(box);
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe(focus);
  });

  test("an off-screen badge retains its DOM and paints current state in the first entering frame", async ({ page }) => {
    test.slow();
    const d = eventPipeline(160);
    const id = "l13-enrich";
    d.simulations = [
      {
        id: "offscreen",
        title: "Off-screen fault",
        seed: 3,
        traffic: [{ id: "source", node: d.nodes[0].id, shape: { kind: "constant", ratePerSec: 1, durationMs: 10000 } }],
        timeline: [{ atMs: 1000, action: { do: "status", node: id, status: "down" } }],
      },
    ];
    await page.addInitScript((text) => localStorage.setItem("diagrams.imported.v1", text), JSON.stringify(d));
    await page.clock.install();
    await gotoLive(page, "./?view=canvas&example=imported&sim=offscreen&paused=1");
    await zoomIdentity(page, 1);
    const node = page.getByTestId(`rf__node-${id}`);
    const badge = page.getByTestId(`node-badge-${id}`);
    const pane = page.getByTestId("canvas-wrap");
    const before = await node.boundingBox();
    const frame = await pane.boundingBox();
    if (!before || !frame) throw new Error("Missing node or pane");
    await page.getByTestId("canvas-pane").dispatchEvent("wheel", {
      deltaX: before.x - frame.x + before.width + 512,
      bubbles: true,
    });
    await waitForCameraIdle(page);
    await pauseClock(page);
    const box = await node.boundingBox();
    if (!box) throw new Error("Missing off-screen node");
    expect(
      box.x > frame.x + frame.width + 256 ||
        box.y > frame.y + frame.height + 256 ||
        box.x + box.width < frame.x - 256 ||
        box.y + box.height < frame.y - 256,
    ).toBe(true);
    await expect(badge).toHaveAttribute("data-status", "up");
    await page.getByTestId("live-play").evaluate((el: HTMLButtonElement) => el.click());
    await page.clock.runFor(1600);
    await expect(node).toHaveAttribute("data-live-status", "down");
    // No removal, and no off-screen write. The latest state remains in the parent snapshot.
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveAttribute("data-status", "up");
    await page.getByTestId("canvas-pane").dispatchEvent("wheel", {
      deltaX: box.x - frame.x - frame.width / 2,
      deltaY: box.y - frame.y - frame.height / 2,
      bubbles: true,
    });
    // Hold the next frame: no UI-clock publish or settled-camera wait can repair a stale badge.
    await page.clock.runFor(16);
    const entered = await node.boundingBox();
    if (!entered) throw new Error("Entering node lost its DOM");
    expect(entered.x).toBeGreaterThanOrEqual(frame.x);
    expect(entered.x).toBeLessThan(frame.x + frame.width);
    expect(entered.y).toBeGreaterThanOrEqual(frame.y);
    expect(entered.y).toBeLessThan(frame.y + frame.height);
    await expect(badge).toHaveAttribute("data-status", "down");
  });

  test("settled Overview never remeasures cards for changing Live badge numbers", async ({ page }) => {
    test.slow();
    const { d } = await openLive(page, 500);
    await waitForCameraIdle(page);
    await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-far", "");
    await page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
      const original = Element.prototype.getBoundingClientRect;
      const counter = {
        reads: 0,
        restore: () => {
          Element.prototype.getBoundingClientRect = original;
        },
      };
      (window as unknown as { __cardReads: typeof counter }).__cardReads = counter;
      Element.prototype.getBoundingClientRect = function () {
        if (this.getAttribute("data-testid")?.startsWith("rf__node-")) counter.reads++;
        return original.call(this);
      };
    });
    try {
      await page.getByTestId(`rf__node-${d.nodes[0].id}`).evaluate((el) => el.getBoundingClientRect());
      expect(
        await page.evaluate(() => (window as unknown as { __cardReads: { reads: number } }).__cardReads.reads),
      ).toBe(1);
      const reads = await page.evaluate(async () => {
        const w = window as unknown as {
          __cardReads: { reads: number };
          __liveBench: { decorations: { applies: number } };
        };
        w.__cardReads.reads = 0;
        const start = w.__liveBench.decorations.applies;
        while (w.__liveBench.decorations.applies - start < 10) await new Promise(requestAnimationFrame);
        return w.__cardReads.reads;
      });
      expect(reads).toBe(0);
    } finally {
      await page.evaluate(() => (window as unknown as { __cardReads: { restore(): void } }).__cardReads.restore());
    }
  });

  for (const n of [100, 500])
    test(`closing the capacity panel only reads Overview labels for the camera fit @${n}`, async ({ page }) => {
      test.slow();
      await openLive(page, n);
      await waitForCameraIdle(page);
      await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-far", "");
      await page.getByTestId("live-capacity").click();
      await expect(page.getByTestId("capacity-panel")).toBeVisible();
      await waitForCameraIdle(page);
      await page.evaluate(() => {
        const original = Element.prototype.getBoundingClientRect;
        const counter = {
          reads: new Map<string, number>(),
          restore: () => {
            Element.prototype.getBoundingClientRect = original;
          },
        };
        (window as unknown as { __labelReads: typeof counter }).__labelReads = counter;
        Element.prototype.getBoundingClientRect = function () {
          const id = this.getAttribute("data-testid");
          if (id?.startsWith("edge-label-")) counter.reads.set(id, (counter.reads.get(id) ?? 0) + 1);
          return original.call(this);
        };
      });
      try {
        await page.getByTestId("capacity-close").click();
        await expect(page.getByTestId("capacity-panel")).toHaveCount(0);
        await waitForCameraIdle(page);
        const reads = await page.evaluate(async () => {
          for (let frame = 0; frame < 20; frame++) await new Promise(requestAnimationFrame);
          return Math.max(
            0,
            ...(window as unknown as { __labelReads: { reads: Map<string, number> } }).__labelReads.reads.values(),
          );
        });
        expect(reads).toBeLessThanOrEqual(1);
      } finally {
        await page.evaluate(() => (window as unknown as { __labelReads: { restore(): void } }).__labelReads.restore());
      }
    });

  test("a small diagram keeps its fades", async ({ page, consoleErrors }) => {
    const { d, elements } = await openLive(page, 100);
    await zoomIdentity(page, 0.8);
    expect(elements).toBeLessThan(LARGE_LIVE_ELEMENTS);
    await expect(page.getByTestId("rf__wrapper")).not.toHaveAttribute("data-live-large", /.*/);
    expect(await fades(page, d.edges[0].id, d.nodes[0].id, 0.8)).toEqual({
      edge: ["0.35s, 0.35s", "0s"],
      node: "0.35s, 0.35s",
    });
    expect(consoleErrors).toEqual([]);
  });

  test("the fade check rejects compact edges while zoom settles", async ({ page, consoleErrors }) => {
    await page.clock.install();
    const { d } = await openLive(page, 100);
    const ids = { edgeId: d.edges[0].id, nodeId: d.nodes[0].id, naturalZoom: 0.8 };
    const root = page.getByTestId("canvas-wrap");
    const edge = page.getByTestId(`edge-${ids.edgeId}`);
    await zoomIdentity(page, 0.4);
    await expect(root).toHaveAttribute("data-low-zoom", "mid");
    await expect(root).toHaveAttribute("data-chips-pending", "false");
    await expect(edge).toHaveAttribute("data-chip-group", /.+/);
    await pauseClock(page);
    await zoomIdentity(page, ids.naturalZoom);
    // The transform is already at 80%, but the 40% drawing can report the very same fades.
    await expect(edge).toHaveAttribute("data-chip-group", /.+/);
    expect(await page.evaluate(readFades, ids)).toBeNull();
    await expect
      .poll(
        async () => {
          await page.clock.runFor(16);
          return page.evaluate(readFades, ids);
        },
        { intervals: [0] },
      )
      .not.toBeNull();
    await expect(edge).not.toHaveAttribute("data-chip-group");
    expect(consoleErrors).toEqual([]);
  });

  test("a large diagram changes state without fading", async ({ page, consoleErrors }) => {
    test.slow();
    const { d, elements } = await openLive(page, 600);
    expect(elements).toBeGreaterThan(LARGE_LIVE_ELEMENTS);
    await expect(page.getByTestId("rf__wrapper")).toHaveAttribute("data-live-large", "1");
    expect(await fades(page, d.edges[0].id, d.nodes[0].id)).toEqual({ edge: ["0s"], node: "0s" });
    // Edges still go active as messages travel them.
    await expect
      .poll(() => page.evaluate(() => document.querySelectorAll('[data-live-edge="active"]').length), {
        timeout: 20_000,
      })
      .toBeGreaterThan(0);
    // Leaving live view clears the mark.
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("rf__wrapper")).not.toHaveAttribute("data-live-large", /.*/);
    expect(consoleErrors).toEqual([]);
  });
});
