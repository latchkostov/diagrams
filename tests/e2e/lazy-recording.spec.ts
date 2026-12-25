import type { Page } from "@playwright/test";
import { expect, gotoLive, waitForCameraIdle, pauseClock } from "./fixtures";
import { captureTest as test } from "./capture-browser";
import { openSurface, surfaceChunk, surfaceContract } from "./lazy-surface-helpers";
import { chunk, holdChunk } from "./chunk";
import { installCaptureReady } from "./capture-ready";
import { activeEncodedChunks, observeRecording } from "./recording-observer";

// The indicator precedes the encoder by two frames. Advance only to native start,
// then let the encoder deliver data without advancing the paused page clock.
async function waitForPausedClockRecording(page: Page) {
  await expect
    .poll(
      async () => {
        await page.clock.runFor(16);
        return page.evaluate(() => window.__tabRecording().state);
      },
      { intervals: [0] },
    )
    .toBe("recording");
  await expect.poll(() => page.evaluate(activeEncodedChunks)).toBeGreaterThan(0);
}

test("recording waits before countdown and captures the released narration", async ({ page }) => {
  await page.addInitScript(installCaptureReady);
  await page.addInitScript(observeRecording);
  const [id, name, source] = surfaceContract("live.note");
  const held = await holdChunk(page, chunk(name, `src/${source}.tsx`));
  try {
    await page.clock.install();
    await openSurface(page, id);
    await expect.poll(held.requested).toBe(true);
    await page.getByTestId("live-more").click();
    await page.getByTestId("live-record").click();
    // Keep the active narration at its current point instead of restarting its simulation.
    await page.getByTestId("record-opt-from-start").uncheck();
    await page.getByTestId("record-start").click();
    await expect.poll(() => page.evaluate(() => window.__lazySurfaces?.pendingOutputs())).toBeGreaterThan(0);
    await expect(page.getByTestId("record-countdown")).toHaveCount(0);
    await expect(page.getByTestId("record-indicator")).toHaveCount(0);
    await expect(page.getByTestId("live-note-text")).toHaveCount(0);
    // A conspicuous test-only background makes this actual deferred element identifiable in video pixels.
    await page.addStyleTag({
      content: '[data-testid="live-note-text"] { background: rgb(216,35,194); padding: 16px; }',
    });
    await pauseClock(page);
    held.release();
    await expect
      .poll(
        async () => {
          await page.clock.runFor(16);
          return (await page.getByTestId("live-note-text").allTextContents()).join("");
        },
        { intervals: [0] },
      )
      .toBe("Follow a request through the decision service.");
    await expect(page.getByTestId("record-countdown")).toBeVisible();
    for (const count of ["3", "2", "1"]) {
      await expect
        .poll(() =>
          page.getByTestId("record-countdown").evaluate((el) => el.firstElementChild?.getAttribute("data-count")),
        )
        .toBe(count);
      await page.clock.runFor(1000);
    }
    await expect(page.getByTestId("record-indicator")).toBeVisible();
    await waitForPausedClockRecording(page);
    await page.clock.runFor(1000);
    await waitForCameraIdle(page);
    const sample = await page.getByTestId("live-note-text").boundingBox();
    const pane = await page.getByTestId("canvas-wrap").boundingBox();
    if (!sample || !pane) throw new Error("Missing captured narration geometry");
    // Read real captured frames until the released element's marker is in the compositor output.
    await page.evaluate(
      async ({ sample, pane }) => {
        const video = document.createElement("video");
        video.muted = true;
        video.srcObject = window.__tabRecording().stream;
        await video.play();
        const canvas = document.createElement("canvas");
        const read = () => {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Missing video pixel context");
          ctx.drawImage(video, 0, 0);
          const x = Math.round(((sample.x + 6 - pane.x) / pane.width) * canvas.width);
          const y = Math.round(((sample.y + 6 - pane.y) / pane.height) * canvas.height);
          return Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
        };
        try {
          await window.__captureReady(
            (callback) => video.requestVideoFrameCallback(callback),
            read,
            (rgb) => window.__captureMarker(rgb, false),
          );
        } finally {
          video.srcObject = null;
        }
      },
      { sample, pane },
    );
    await page.getByTestId("record-stop").click();
    await page.clock.resume();
    await expect(page.getByTestId("record-review")).toBeVisible();
    await expect
      .poll(() => page.getByTestId("record-preview").evaluate((video: HTMLVideoElement) => video.videoWidth))
      .toBeGreaterThan(0);
    // Check the encoded clip too: a correct capture stream alone would miss recording the wrong stream.
    const recordedSurface = await page.getByTestId("record-preview").evaluate(
      async (video: HTMLVideoElement, { sample, pane }) => {
        video.muted = true;
        await video.play();
        const canvas = document.createElement("canvas");
        try {
          return await window.__captureReady(
            (callback) => video.requestVideoFrameCallback(callback),
            () => {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext("2d");
              if (!ctx) throw new Error("Missing recorded video pixel context");
              ctx.drawImage(video, 0, 0);
              const x = Math.round(((sample.x + 6 - pane.x) / pane.width) * canvas.width);
              const y = Math.round(((sample.y + 6 - pane.y) / pane.height) * canvas.height);
              return Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
            },
            (rgb) => window.__captureMarker(rgb, false),
          );
        } finally {
          video.pause();
        }
      },
      { sample, pane },
    );
    expect(recordedSurface[0]).toBeGreaterThan(recordedSurface[1] + 64);
    expect(recordedSurface[2]).toBeGreaterThan(recordedSurface[1] + 64);
    await page.getByTestId("record-discard").click();
  } finally {
    held.release();
  }
});

test("Record video opens after its early download failed unseen", async ({ page }) => {
  const held = await holdChunk(page, surfaceChunk("live.recorder"));
  held.fail = true;
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&paused=1");
  const state = () => page.evaluate(() => window.__lazySurfaces?.states()["live.recorder"]);
  // Nobody asked for it yet, so nothing says so.
  await expect.poll(state).toEqual({ state: "failed", active: false });
  await expect(page.getByTestId("toast")).toHaveCount(0);
  const record = async () => {
    await page.getByTestId("live-more").click();
    await page.getByTestId("live-record").click();
  };
  await record();
  await expect(page.getByTestId("lazy-dialog-error")).toBeVisible();
  await page.getByTestId("lazy-dialog-cancel").click();
  await expect(page.getByTestId("lazy-dialog")).toHaveCount(0);
  held.fail = false;
  held.release();
  await record();
  await expect(page.getByTestId("record-start")).toBeVisible();
});

test("Live and recording start while discovery remains held", async ({ page }) => {
  await page.addInitScript(observeRecording);
  await page.clock.install();
  const held = await holdChunk(page, chunk("ExampleDetails", "src/examples/ExampleDetails.tsx"));
  try {
    await page.goto("./");
    await expect.poll(held.requested).toBe(true);
    await page.getByTestId("start-example-rag-assistant").click();
    await expect(page.getByTestId("diagram-title")).toHaveText("RAG support assistant");
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("live-controls")).toBeVisible();
    await page.getByTestId("live-more").click();
    await page.getByTestId("live-record").click();
    await pauseClock(page);
    await page.getByTestId("record-start").click();
    await expect(page.getByTestId("record-countdown")).toBeVisible();
    for (const count of ["3", "2", "1"]) {
      await expect
        .poll(() =>
          page.getByTestId("record-countdown").evaluate((el) => el.firstElementChild?.getAttribute("data-count")),
        )
        .toBe(count);
      await page.clock.runFor(1000);
    }
    await expect(page.getByTestId("record-indicator")).toBeVisible();
    expect(await page.evaluate(() => window.__lazySurfaces?.states()["examples.discovery"]?.state)).toBe("loading");
    await expect(page.getByTestId("start-card")).toHaveCount(0);
    await waitForPausedClockRecording(page);
    await page.getByTestId("record-stop").click();
    await page.clock.resume();
    await expect(page.getByTestId("record-download")).toBeVisible();
    await page.getByTestId("record-discard").click();
  } finally {
    held.release();
  }
});
