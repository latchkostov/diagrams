import type { Page } from "@playwright/test";
import { expectNoViolations } from "./a11y-helpers";
import { faultDrillFixture } from "../../src/lab/faultDrillFixture";
import { expect, gotoLive, pageLoadTimeout, STORAGE_KEYS, test } from "./fixtures";

const open = (page: Page, example: string, sim: string) =>
  gotoLive(page, `./?view=canvas&example=${example}&live=1&paused=1&sim=${sim}`);
const line = (page: Page, i: number) => page.getByTestId(`live-run-story-${i}`);
/** What a line says, without the marks that keep a name's own direction. */
const says = (page: Page, i: number, text: string) =>
  expect(async () => expect((await line(page, i).innerText()).replace(/[\u2066-\u2069]/g, "")).toContain(text)).toPass({
    timeout: 20_000,
  });

/** Moves the timeline to the end of the run. */
async function toEnd(page: Page) {
  const input = page.getByTestId("live-timeline-input");
  await expect(input).toBeEnabled();
  await input.focus();
  await page.keyboard.press("End");
  await expect(page.getByTestId("live-run-result")).toBeVisible();
}

test("the end of a run tells what happened in order, and a line goes back to its moment", async ({ page }) => {
  await open(page, "slow-payment-provider", "three-retries-hold-threads");
  await expect(page.getByTestId("live-run-story")).toHaveCount(0);
  await toEnd(page);
  await says(page, 0, "Payment provider slows down");
  await says(page, 1, "All threads of Checkout are waiting");
  await says(page, 2, "Work starts piling up at Checkout");
  await says(page, 3, "Retries at least double the calls from Checkout to Payment provider");
  await expect(line(page, 4)).toHaveCount(0);
  await expectNoViolations(page, "live-run-story");

  // By keyboard: the focus goes on to the timeline, from where End leads back to the story.
  await line(page, 1).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("live-timeline-input")).toBeFocused();
  // The engine's own clock, to the step: the scrubber only knows thousandths of the run.
  await expect(page.getByTestId("live-clock")).toHaveAttribute("data-ms", "3970");
  await expect(page.getByTestId("live-run-story")).toHaveCount(0);
  await page.keyboard.press("End");
  await says(page, 1, "All threads of Checkout are waiting");
});

test("a run in which nothing happened has no story", async ({ page }) => {
  // The note waits for the worker that looks, so that "none" is its answer and not its absence.
  const worker = page.waitForEvent("worker", (w) => w.url().includes("followCallsWorker"));
  await open(page, "scale-on-busy-threads", "free-thread");
  await toEnd(page);
  const looked = await worker;
  await expect.poll(() => page.workers().includes(looked), { timeout: 20_000 }).toBe(false);
  await expect(page.getByTestId("live-run-story")).toHaveCount(0);
  await expect(page.getByTestId("live-run-story-failed")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("the story is behind Read note, and a line folds the note away again", async ({ page }) => {
    await open(page, "slow-payment-provider", "three-retries-hold-threads");
    await toEnd(page);
    await page.getByTestId("live-note-expand").click();
    await expect(line(page, 0)).toBeVisible();
    await expectNoViolations(page, "live-run-story");
    await line(page, 0).click();
    // A phone has no clock: 3 s of the 20 s, in thousandths.
    await expect(page.getByTestId("live-timeline-input")).toHaveValue("150");
    await expect(page.getByTestId("live-run-story")).toHaveCount(0);
  });
});

test("a challenge never tells its story, which would give the puzzle away", async ({ page }) => {
  await page.goto("./?tutorial=challenge-after-the-sale");
  await page.getByTestId("challenge-watch").click({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("live-toggle")).toHaveAttribute("aria-pressed", "true");
  // Only the story's own code counts: a latency budget of the run may use the same worker file.
  const asked: string[] = [];
  page.on("request", (r) => void (/\/RunStory[.-]/.test(r.url()) && asked.push(r.url())));
  await toEnd(page);
  // What the end of a run does load has arrived by then, and this wasn't part of it.
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("live-run-story")).toHaveCount(0);
  expect(asked).toEqual([]);
});

test.describe("with very long names, on a laptop", () => {
  test.use({ viewport: { width: 1366, height: 768 } });
  test("the story scrolls in its place, by keyboard too, and the diagram stays in view", async ({ page }) => {
    const diagram = faultDrillFixture();
    for (const n of diagram.nodes.slice(0, 3))
      n.label = `${n.label} ${"of the northern and western regions ".repeat(6)}`.slice(0, 200);
    const [drill] = diagram.simulations ?? [];
    drill.timeline = [1000, 1500, 2000, 2500, 3000, 3500].map((atMs, i) => ({
      atMs,
      action: { do: "fault", fault: { kind: "link", edge: "request", cut: i % 2 === 0 } },
    }));
    await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
      key: STORAGE_KEYS.autosavePrefix + "blocking-call",
      diagram,
    });
    await open(page, "blocking-call", "drill");
    await toEnd(page);
    await says(page, 5, "is back");
    const story = page.getByTestId("live-run-story");
    await expect(story).toHaveAttribute("tabindex", "0");
    expect((await story.boundingBox())?.height).toBeLessThanOrEqual(240);
    // The note begins well below the canvas's top: the diagram is above it.
    expect((await page.getByTestId("live-run-result").boundingBox())?.y).toBeGreaterThan(350);
    await line(page, 5).focus();
    await expect(line(page, 5)).toBeInViewport();
    await expectNoViolations(page, "live-run-story");
  });
});
