import type { Page } from "@playwright/test";
import { chunk, holdChunk, releaseAndEvaluate } from "./chunk";
import {
  animationFrames,
  emptyCanvasPoint,
  expect,
  expectNoErrors,
  gotoLive,
  openExample,
  savedDiagram,
  test,
  waitForCameraIdle,
} from "./fixtures";
import { expectLiveParticles } from "./node-identity";

// Parts of Live that download when a trace card, a menu or a panel offers them: slow motion itself, what the live
// submenus list, and what Live changes in the diagram. Each is held or failed here, and asked for meanwhile.

const SLOW = chunk("controller", "src/live/slowmo/controller.ts");
const SUBMENUS = chunk("liveSubmenus", "src/live/liveSubmenus.ts");
const EDITS = chunk("liveEdits", "src/live/liveEdits.ts");
const KAFKA = "./?view=canvas&example=kafka-order-pipeline&live=1";

const item = (page: Page, id: string) => page.getByTestId(`context-menu-item-${id}`);
const canvas = (page: Page) => page.getByTestId("live-canvas");
const play = (page: Page) => page.getByTestId("live-play");
const retry = (page: Page) => page.getByTestId("lazy-load-retry");
const inMenu = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('[role="menu"]'));
async function openMenu(page: Page, node: string) {
  await waitForCameraIdle(page);
  await page.getByTestId(`node-${node}`).click({ button: "right" });
  await expect(item(page, "sim.fault")).toBeVisible();
}
async function openKafka(page: Page) {
  await gotoLive(page, KAFKA);
  await expectLiveParticles(page, 40);
}
async function askForSlowMotion(page: Page) {
  await openMenu(page, "shopper");
  await item(page, "sim.slowmo-from").click();
}

test("opening Live downloads none of its menus, slow motion or edits; a menu brings them all", async ({ page }) => {
  const parts = await Promise.all([SLOW, SUBMENUS, EDITS].map((part) => holdChunk(page, part)));
  try {
    await openKafka(page);
    expect(parts.map((p) => p.requested())).toEqual([false, false, false]);
    await openMenu(page, "shopper");
    await expect.poll(() => parts.map((p) => p.requested())).toEqual([true, true, true]);
  } finally {
    for (const part of parts) part.release();
  }
});

test("a trace card brings slow motion before its button is pressed", async ({ page }) => {
  const slow = await holdChunk(page, SLOW);
  try {
    await openKafka(page);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("Next message");
    expect(slow.requested()).toBe(false);
    await page.getByTestId("command-item-action:sim.trace-message:next").click();
    await expect(page.getByTestId("trace-card")).toBeVisible();
    await expect.poll(slow.requested).toBe(true);
  } finally {
    slow.release();
  }
});

test("slow motion asked for before its code holds live, keeps the keyboard, then plays; Esc gives live back", async ({
  page,
  consoleErrors,
}) => {
  const slow = await holdChunk(page, SLOW);
  try {
    await openKafka(page);
    await askForSlowMotion(page);
    await expect(page.getByTestId("slowmo-loading")).toContainText("Loading slow motion");
    await expect(play(page)).toBeDisabled();
    await expect(canvas(page)).not.toHaveAttribute("data-slowmo", /./);
    // The canvas publishes its clock a few times a second: past the last time it moved.
    await animationFrames(page, 20);
    const at = (await canvas(page).getAttribute("data-sim-time")) ?? "";
    await animationFrames(page, 10);
    await expect(canvas(page)).toHaveAttribute("data-sim-time", at);
    const owner = await page.evaluateHandle(() => document.activeElement as HTMLElement);
    expect(await owner.evaluate((el) => el === document.body)).toBe(false);
    slow.release();
    await expect(canvas(page)).toHaveAttribute("data-slowmo", "playing");
    expect(await owner.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press("Space");
    await expect(canvas(page)).toHaveAttribute("data-slowmo", "paused");
    await page.keyboard.press("Escape");
    await expect(play(page)).toHaveAttribute("data-state", "playing");
    expectNoErrors(consoleErrors);
  } finally {
    slow.release();
  }
});

test("Esc while slow motion downloads gives live back, and its late arrival starts nothing", async ({ page }) => {
  const slow = await holdChunk(page, SLOW);
  try {
    await openKafka(page);
    await askForSlowMotion(page);
    await expect(page.getByTestId("slowmo-loading")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("slowmo-loading")).toHaveCount(0);
    await expect(play(page)).toHaveAttribute("data-state", "playing");
    await releaseAndEvaluate(page, SLOW, slow.release);
    await expect(play(page)).toHaveAttribute("data-state", "playing");
    await expect(canvas(page)).not.toHaveAttribute("data-slowmo", /./);
    // Asked again, it starts.
    await askForSlowMotion(page);
    await expect(canvas(page)).toHaveAttribute("data-slowmo", "playing");
  } finally {
    slow.release();
  }
});

test("blocked slow motion says nothing until it's asked for; then live is back with a focused Retry", async ({
  page,
}) => {
  const slow = await holdChunk(page, SLOW);
  slow.fail = true;
  await openKafka(page);
  await openMenu(page, "shopper");
  await expect.poll(slow.requested).toBe(true);
  await animationFrames(page);
  await expect(retry(page)).toHaveCount(0);
  await item(page, "sim.slowmo-from").click();
  await expect(retry(page)).toBeFocused();
  await expect(play(page)).toBeEnabled();
  await expect(play(page)).toHaveAttribute("data-state", "playing");
  slow.fail = false;
  slow.release();
  await page.keyboard.press("Enter");
  await expect(canvas(page)).toHaveAttribute("data-slowmo", "playing");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

for (const away of ["leaving Live", "opening another diagram"] as const)
  test(`${away} while slow motion downloads drops it, and offers no Retry`, async ({ page }) => {
    const slow = await holdChunk(page, SLOW);
    try {
      await openKafka(page);
      await askForSlowMotion(page);
      await expect(page.getByTestId("slowmo-loading")).toBeVisible();
      if (away === "leaving Live") {
        await page.getByTestId("live-toggle").click();
        await expect(page.getByTestId("live-controls")).toHaveCount(0);
      } else {
        await openExample(page, "slow-payment-provider");
        await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", "slow-payment-provider");
      }
      const failed = page.waitForEvent("requestfailed", (r) => SLOW.test(r.url()));
      slow.fail = true;
      slow.release();
      await failed;
      await animationFrames(page);
      await expect(retry(page)).toHaveCount(0);
      await expect(page.getByTestId("slowmo-loading")).toHaveCount(0);
      if (away !== "leaving Live") return;
      // Live opens as ever: playing, not held.
      await page.getByTestId("live-toggle").click();
      await expect(play(page)).toBeEnabled();
      await expect(play(page)).toHaveAttribute("data-state", "playing");
    } finally {
      slow.release();
    }
  });

test("a submenu opened by keyboard before its rows says so, then has them with the first one highlighted", async ({
  page,
}) => {
  const submenus = await holdChunk(page, SUBMENUS);
  try {
    await openKafka(page);
    await openMenu(page, "payments");
    await page.keyboard.press("ArrowDown");
    await expect(item(page, "sim.inject")).toHaveClass(/is-active/);
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "sim.inject:loading")).toHaveText("Loading…");
    expect(await inMenu(page)).toBe(true);
    const list = await page.evaluateHandle(() => document.activeElement);
    submenus.release();
    await expect(item(page, "sim.inject:1")).toHaveClass(/is-active/);
    await expect(item(page, "sim.inject:loading")).toHaveCount(0);
    expect(await inMenu(page)).toBe(true);
    // The same list all along: one that is made anew would lose a key pressed in between.
    expect(await list.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press("ArrowLeft");
    await expect(item(page, "sim.inject:1")).toHaveCount(0);
    await expect(item(page, "sim.inject")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("context-menu")).toHaveCount(0);
  } finally {
    submenus.release();
  }
});

test("a blocked submenu offers Retry in its place, which keeps the menu open and brings the rows on screen", async ({
  page,
}) => {
  const submenus = await holdChunk(page, SUBMENUS);
  submenus.fail = true;
  await openKafka(page);
  await openMenu(page, "payments");
  await item(page, "sim.behaviour").click();
  const again = item(page, "sim.behaviour:loading");
  await expect(again).toContainText("Retry");
  await expect(again).toContainText("couldn't be downloaded");
  await expect(retry(page)).toHaveCount(0);
  submenus.fail = false;
  await again.click();
  await expect(again).toHaveText("Loading…");
  submenus.release();
  await expect(item(page, "sim.events")).toBeVisible();
  // The keyboard is in the submenu, all of which is on screen.
  expect(await inMenu(page)).toBe(true);
  const box = await page.getByTestId("context-menu-sub").boundingBox();
  const view = page.viewportSize();
  if (!box || !view) throw new Error("The submenu has no place");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  await item(page, "sim.events").click();
  await expect(page.getByTestId("live-events")).toBeVisible();
});

test("Ctrl+K lists the submenus' commands once they arrive, and says there when they don't, with Retry", async ({
  page,
}) => {
  const submenus = await holdChunk(page, SUBMENUS);
  submenus.fail = true;
  await openKafka(page);
  await page.getByTestId("node-payments").click();
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByTestId("command-input");
  await search.fill("Take down");
  const kill = page.getByTestId("command-item-action:sim.kill");
  const again = page.getByTestId("command-palette-feedback").getByTestId("lazy-load-retry");
  await expect(again).toBeVisible();
  await expect(kill).toHaveCount(0);
  // Inside the palette, above its footer.
  const box = await again.boundingBox();
  const palette = await page.getByTestId("command-palette").boundingBox();
  if (!box || !palette) throw new Error("The palette has no place");
  expect(box.y + box.height).toBeLessThanOrEqual(palette.y + palette.height);
  submenus.fail = false;
  await page.keyboard.press("Tab");
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(again).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(kill).toHaveCount(0);
  // It arrives while the palette is open: listed at once, and the typing stays.
  submenus.release();
  await expect(kill).toBeVisible();
  await expect(search).toHaveValue("Take down");
  await kill.click();
  await expect(page.getByTestId("node-badge-payments")).toHaveAttribute("data-status", "down");
});

test("a menu opened after Ctrl+K failed keeps its own failure in the menu", async ({ page }) => {
  const submenus = await holdChunk(page, SUBMENUS);
  submenus.fail = true;
  await openKafka(page);
  await page.getByTestId("node-payments").click();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(retry(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("command-palette")).toHaveCount(0);
  // Nobody waits for them any more.
  await expect(retry(page)).toHaveCount(0);
  await openMenu(page, "payments");
  await item(page, "sim.behaviour").click();
  await expect(item(page, "sim.behaviour:loading")).toContainText("Retry");
  await expect(retry(page)).toHaveCount(0);
});

test("Ctrl+K with nothing selected asks for no submenus", async ({ page }) => {
  const submenus = await holdChunk(page, SUBMENUS);
  submenus.fail = true;
  await openKafka(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("Record");
  await expect(page.getByTestId(/^command-item-action:/).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("command-palette")).toHaveCount(0);
  await animationFrames(page);
  expect(submenus.requested()).toBe(false);
  await expect(retry(page)).toHaveCount(0);
});

test("Retry in Ctrl+K doesn't start slow motion that failed before it", async ({ page }) => {
  const [slow, submenus] = await Promise.all([SLOW, SUBMENUS].map((part) => holdChunk(page, part)));
  slow.fail = submenus.fail = true;
  await openKafka(page);
  await askForSlowMotion(page);
  await expect(retry(page)).toBeVisible();
  await page.getByTestId("node-payments").click();
  await page.keyboard.press("ControlOrMeta+k");
  const again = page.getByTestId("command-palette-feedback").getByTestId("lazy-load-retry");
  await expect(again).toBeVisible();
  slow.fail = submenus.fail = false;
  slow.release();
  submenus.release();
  await page.getByTestId("command-input").fill("Take down");
  await again.click();
  await expect(page.getByTestId("command-item-action:sim.kill")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("command-palette")).toHaveCount(0);
  await animationFrames(page, 20);
  await expect(page.getByTestId("slowmo-loading")).toHaveCount(0);
  await expect(canvas(page)).not.toHaveAttribute("data-slowmo", /./);
});

test("slow motion's old Retry goes when it starts another way", async ({ page }) => {
  const slow = await holdChunk(page, SLOW);
  slow.fail = true;
  await openKafka(page);
  await askForSlowMotion(page);
  await expect(retry(page)).toBeVisible();
  slow.fail = false;
  slow.release();
  await askForSlowMotion(page);
  await expect(canvas(page)).toHaveAttribute("data-slowmo", "playing");
  await expect(retry(page)).toHaveCount(0);
});

test("a component selected while slow motion downloads doesn't take the first Esc", async ({ page }) => {
  const slow = await holdChunk(page, SLOW);
  try {
    await openKafka(page);
    await askForSlowMotion(page);
    await expect(page.getByTestId("slowmo-loading")).toBeVisible();
    await waitForCameraIdle(page);
    await page.getByTestId("node-payments").click();
    slow.release();
    await expect(canvas(page)).toHaveAttribute("data-slowmo", "playing");
    await page.keyboard.press("Escape");
    await expect(canvas(page)).not.toHaveAttribute("data-slowmo", /./);
    await expect(play(page)).toHaveAttribute("data-state", "playing");
  } finally {
    slow.release();
  }
});

for (const then of ["an example becomes the person's own copy", "another diagram opens"] as const)
  test(`inputs saved just before ${then}`, async ({ page }) => {
    const edits = await holdChunk(page, EDITS);
    try {
      await gotoLive(page, `${KAFKA}&traffic=0&sim=black-friday&paused=1`);
      await page.getByTestId("live-capacity").click();
      await page.getByTestId("capacity-replicas-payments-inc").click();
      await page.getByTestId("capacity-save").click();
      const shown = page.getByTestId("example-picker");
      if (then === "another diagram opens") {
        await openExample(page, "slow-payment-provider");
        await expect(shown).toHaveAttribute("data-diagram-slug", "slow-payment-provider");
        await expect(page.getByTestId("toast")).toContainText("Not done");
        return;
      }
      await waitForCameraIdle(page);
      await page.getByTestId("capacity-close").click();
      await page.getByTestId("node-shopper").click();
      await page.keyboard.press("F2");
      await page.getByTestId("inspector-field-label").fill("Shop");
      await page.keyboard.press("Enter");
      await expect(shown).not.toHaveAttribute("data-diagram-slug", "kafka-order-pipeline");
      edits.release();
      await expect(page.getByTestId("live-notice")).toContainText("Saved");
      await expect(page.getByTestId("toast")).toHaveCount(0);
    } finally {
      edits.release();
    }
  });

for (const then of ["stays", "goes to another control", "clicks the empty canvas"] as const)
  test(`a fix that arrives late: the person ${then}`, async ({ page }) => {
    const edits = await holdChunk(page, EDITS);
    try {
      await gotoLive(page, `${KAFKA}&traffic=0&sim=black-friday&paused=1`);
      await page.getByTestId("live-capacity").click();
      // 3×: one fix, and no other after it.
      await page.getByTestId("capacity-traffic-mult").fill("14");
      await page.getByTestId("capacity-close").click();
      const callout = page.getByTestId("bottleneck-callout");
      const apply = page.getByTestId("bottleneck-apply");
      await apply.focus();
      await page.keyboard.press("Enter");
      await expect(apply).toBeFocused();
      const control = page.getByTestId("live-sim-picker");
      if (then === "goes to another control") await control.focus();
      if (then === "clicks the empty canvas")
        // Well beside the callout: right below it, a click lands on it once its words take another line.
        await page.getByTestId("canvas-wrap").click({ position: await emptyCanvasPoint(page, -450) });
      edits.release();
      await expect(apply).toHaveCount(0);
      if (then === "stays") await expect(callout).toBeFocused();
      else if (then === "goes to another control") await expect(control).toBeFocused();
      else expect(await callout.evaluate((el) => el.contains(document.activeElement))).toBe(false);
    } finally {
      edits.release();
    }
  });

for (const when of ["while it downloads", "before Retry"] as const)
  for (const what of ["a fix", "saving the inputs"] as const)
    test(`${what} asked for in one simulation is not made in Free play chosen ${when}`, async ({ page }) => {
      const edits = await holdChunk(page, EDITS);
      try {
        await gotoLive(page, `${KAFKA}&traffic=0&sim=black-friday&paused=1`);
        await page.getByTestId("live-capacity").click();
        // 3×: Payments service falls behind, and there is something to fix and to save.
        await page.getByTestId("capacity-traffic-mult").fill("14");
        await expect(page.getByTestId("capacity-dirty")).toBeVisible();
        const ask = page.getByTestId(what === "a fix" ? "bottleneck-apply" : "capacity-save");
        await ask.first().click();
        if (when === "before Retry") {
          edits.fail = true;
          edits.release();
          await expect(retry(page)).toBeVisible();
          edits.fail = false;
        }
        const picker = page.getByTestId("live-sim-picker");
        await picker.focus();
        await picker.selectOption("");
        await expect(picker).toHaveValue("");
        await expect(picker).toBeFocused();
        if (when === "before Retry") await retry(page).click();
        else edits.release();
        await expect(page.getByTestId("toast")).toContainText("Not done");
        // Nothing changed: there is nothing to undo.
        await expect(page.getByTestId("undo-button")).toBeDisabled();
      } finally {
        edits.release();
      }
    });

test("Inputs applies and saves once its code is here: held it waits, blocked it offers Retry, never twice", async ({
  page,
  consoleErrors,
}) => {
  const edits = await holdChunk(page, EDITS);
  try {
    await gotoLive(page, `${KAFKA}&traffic=0&sim=black-friday&paused=1`);
    expect(edits.requested()).toBe(false);
    await page.getByTestId("live-capacity").click();
    await expect.poll(edits.requested).toBe(true);
    await page.getByTestId("capacity-replicas-payments-inc").click();
    await expect(page.getByTestId("capacity-replicas-payments")).toHaveValue("7");
    const save = page.getByTestId("capacity-save");
    await save.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(save).toBeFocused();
    await expect(page.getByTestId("capacity-dirty")).toBeVisible();
    edits.fail = true;
    edits.release();
    await expect(retry(page)).toHaveCount(1);
    await expect(page.getByTestId("capacity-dirty")).toBeVisible();
    edits.fail = false;
    await retry(page).press("Enter");
    await expect(page.getByTestId("capacity-dirty")).toHaveCount(0);
    await expect(page.getByTestId("live-notice")).toContainText("Saved");
    const saved = async () =>
      (await savedDiagram(page)).simulations?.find((s) => s.id === "black-friday")?.setup?.props?.payments?.replicas;
    await expect.poll(saved).toBe(7);
    // One step.
    await page.getByTestId("undo-button").click();
    await expect.poll(saved).not.toBe(7);
    await expect(page.getByTestId("undo-button")).toBeDisabled();
    expectNoErrors(consoleErrors.filter((e) => !/liveEdits|lazy load failed|Failed to load resource/.test(e)));
  } finally {
    edits.release();
  }
});
