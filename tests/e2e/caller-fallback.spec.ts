import type { Page } from "@playwright/test";
import { fallbackDrillFixture } from "../../src/lab/fallbackFixture";
import {
  expect,
  expectNoErrors,
  gotoLive,
  openLiveNodeDetails,
  savedDiagram,
  STORAGE_KEYS,
  test,
  waitForCameraIdle,
} from "./fixtures";

const EXAMPLE = "optional-reviews";

/** Moves the timeline to `fraction` of the run (0 to 1). */
async function seek(page: Page, fraction: number) {
  const input = page.getByTestId("live-timeline-input");
  await expect(input).toBeEnabled();
  const max = Number(await input.getAttribute("max"));
  await input.evaluate(
    (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, String(value));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    Math.round(max * fraction),
  );
  await input.dispatchEvent("pointerup");
}

async function openCall(page: Page) {
  await waitForCameraIdle(page);
  await page.getByTestId("edge-call").dblclick();
  const section = page.getByTestId("inspector-section-edge-simulation");
  await expect(section).toBeVisible();
  if ((await section.getAttribute("aria-expanded")) !== "true") await section.click();
  await expect(section).toHaveAttribute("aria-expanded", "true");
}

async function openFixture(page: Page, fallback: object | undefined, simulation: boolean) {
  await page.setViewportSize({ width: 1024, height: 768 });
  const diagram = fallbackDrillFixture();
  Object.assign(diagram.edges[1].props?.caller ?? {}, { fallback });
  await page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    d: diagram,
  });
  const url = "./?view=canvas&example=blocking-call";
  if (simulation) await gotoLive(page, `${url}&live=1&paused=1&sim=outage`);
  else await page.goto(url);
  await openCall(page);
}

test("one switch in the Inspector turns a fallback on, and shows its time", async ({ page, consoleErrors }) => {
  await openFixture(page, undefined, false);
  const time = page.getByTestId("inspector-field-fallback-latencyMs");
  await expect(page.getByTestId("inspector-field-fallback-off")).toHaveAttribute("aria-checked", "true");
  await expect(time).toHaveCount(0);
  await page.getByTestId("inspector-field-fallback-on").click();
  await expect(time).toBeVisible();
  await time.fill("25");
  await time.press("Enter");
  await expect
    .poll(async () => (await savedDiagram(page)).edges[1].props?.caller)
    .toMatchObject({ fallback: { latencyMs: 25 } });
  expectNoErrors(consoleErrors);
});

test("a simulation can switch the connection's fallback off, and says where the value comes from", async ({
  page,
  consoleErrors,
}) => {
  await openFixture(page, { latencyMs: 25 }, true);
  const on = page.getByTestId("inspector-field-fallback-on");
  await expect(on).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("inspector-field-fallback-off").click();
  await expect(page.getByTestId("call-override-fallback")).toContainText("On");
  await expect
    .poll(async () => (await savedDiagram(page)).simulations?.[0].setup?.edges?.call.caller?.fallback)
    .toBeNull();
  expect((await savedDiagram(page)).edges[1].props?.caller).toMatchObject({ fallback: { latencyMs: 25 } });
  await page.getByTestId("undo-button").click();
  await expect(on).toHaveAttribute("aria-checked", "true");
  expectNoErrors(consoleErrors);
});

test("during an outage the call pill says how much the fallback answers", async ({ page, consoleErrors }) => {
  await gotoLive(page, `./?view=canvas&example=${EXAMPLE}&live=1&paused=1&sim=fallback`);
  const pill = page.getByTestId("call-pill-read-reviews");
  await seek(page, 0.16);
  await expect(pill).toBeVisible();
  await expect(pill).not.toContainText("fallback");
  await seek(page, 0.5);
  await expect(pill).toContainText(/fallback .*\d+%/);
  await expect(pill).toHaveAccessibleName(/from a fallback in the last 10 seconds/);
  await expect(pill).not.toContainText("✕");
  await openLiveNodeDetails(page, "page", "threads");
  await expect(page.getByTestId("calls-fallback-read-reviews")).toContainText(/Answered from a fallback: \d+/);
  // Every call was answered, so the card says how many instead of raising an alarm.
  await expect(page.getByTestId("hover-status")).toHaveText(/Degraded/);
  await expect(page.getByTestId("hover-verdict")).toContainText(/\d+ so far with an answer from a fallback/);
  expectNoErrors(consoleErrors);
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
])
  test(`the drill report compares the three runs at ${viewport.width}px`, async ({ page, consoleErrors }) => {
    await page.setViewportSize(viewport);
    const row = page.getByTestId("live-drill-window-0");
    const fallback = page.getByTestId("live-drill-window-0-fallback");
    for (const [sim, result, answered] of [
      ["no-protection", /No messages lost; other expectations failed/, false],
      ["timeout-breaker", /recovered after the fault/, false],
      ["fallback", /Every request was answered, \d+ from a fallback/, true],
    ] as const) {
      await gotoLive(page, `./?view=canvas&example=${EXAMPLE}&live=1&paused=1&sim=${sim}`);
      await seek(page, 1);
      await expect(page.getByTestId("live-run-result")).toContainText(result);
      // A phone keeps the result to one line until it's opened.
      if (viewport.width < 600) await page.getByTestId("live-note-expand").click();
      await expect(row).toBeVisible();
      if (answered) {
        await expect(fallback).toContainText(/Product page.*\d+/);
        await expect(page.getByTestId("live-drill-window-0-lost")).toHaveText("No messages lost");
        await fallback.scrollIntoViewIfNeeded();
        const box = await fallback.boundingBox();
        if (!box) throw new Error("The fallback line has no box");
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      } else await expect(fallback).toHaveCount(0);
      await page.screenshot({ path: test.info().outputPath(`${sim}.png`) });
    }
    expectNoErrors(consoleErrors);
  });
