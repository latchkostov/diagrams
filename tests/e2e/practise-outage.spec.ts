import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { causes, type Picture } from "../../src/challenges/practice/choose";
import { causeOf } from "../../src/challenges/practice/run";
import type { DiagramFile } from "../../src/model/types";
import { expectNoViolations } from "./a11y-helpers";
import { callTool, installFakeModelContext, must, toolNames } from "./ai-helpers";
import {
  animationFrames,
  expect,
  expectNoErrors,
  gotoCanvas,
  pageLoadTimeout,
  test,
  waitForAutosave,
  waitForChecks,
  waitForHistoryIdle,
} from "./fixtures";

// Practise an outage on your own diagram (docs/research/practise-your-own.md). Which faults are offered, and that the
// engine's state has none of them, is src/challenges/practice/*.test.ts; this is the page around it.

const SLUG = "optional-reviews";
const PHONE = { width: 390, height: 844 };

async function practise(page: Page) {
  await ask(page);
  await started(page);
}
async function ask(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("practise an outage");
  await page.getByTestId("command-item-action:canvas.practise").click();
}
/** It played every outage there could be, picked one, and the run has got to where a person comes in. */
async function started(page: Page) {
  const dialog = page.getByTestId("practise-dialog");
  await expect(dialog.getByTestId("live-canvas")).toBeAttached({ timeout: 2 * pageLoadTimeout() });
}

/** Works it out as a person does: from what the panel says of everything there is to look at. */
async function workOut(page: Page) {
  const diagram = JSON.parse(readFileSync(`src/examples/${SLUG}.json`, "utf8")) as DiagramFile;
  const look = page.getByTestId("on-call-look");
  const [now, usual]: [Picture, Picture] = [{}, {}];
  await page.getByTestId("on-call-play").click();
  for (const { id } of [...diagram.nodes, ...diagram.edges]) {
    if (!(await look.evaluate((el: HTMLSelectElement, id) => [...el.options].some((o) => o.value === id), id)))
      continue;
    await look.selectOption(id);
    for (const [name, into] of [
      ["reading", now],
      ["usual", usual],
    ] as const) {
      into[id] = {};
      for (const cell of await page.getByTestId(new RegExp(`^on-call-${name}-`)).all()) {
        const key = must(await cell.getAttribute("data-testid"), "test id").slice(`on-call-${name}-`.length);
        into[id][key] = Number(/[\d.]+/.exec(await cell.innerText())?.[0] ?? 0);
      }
    }
  }
  const found = causes(diagram, now, usual);
  expect(found).toHaveLength(1);
  return causeOf(found[0]);
}

/** Everything that may not change: what is stored (the file with its simulations too), what can be undone, the address and the title. */
const around = async (page: Page) => ({
  undo: await page.getByTestId("undo-button").isDisabled(),
  redo: await page.getByTestId("redo-button").isDisabled(),
  title: await page.title(),
  address: page.url(),
  // All of it but the commands that were used: Practise an outage is one.
  stored: await page.evaluate(() =>
    JSON.stringify(
      Object.entries({ ...localStorage, ...sessionStorage })
        .filter(([key]) => !key.startsWith("diagrams.paletteRecent"))
        .sort(),
    ),
  ),
});

test("find it from the numbers alone, and then another one", async ({ page, consoleErrors }) => {
  await gotoCanvas(page, SLUG);
  await practise(page);
  await expect(page.getByTestId("practise-problem")).toBeVisible();
  const cause = await workOut(page);
  await page.getByTestId("on-call-look").selectOption(cause.at);
  await page.getByTestId(`on-call-trouble-${cause.trouble}`).check();
  await page.getByTestId("practise-answer").click();
  await expect(page.getByTestId("practise-end-title")).toBeFocused();
  await expect(page.getByTestId("practise-end-title")).toContainText("found");
  await expect(page.getByTestId(/^practise-change-/)).not.toHaveCount(0);
  await expect(page.getByTestId("practise-answer")).toHaveCount(0);

  const first = await page.getByTestId("practise-cause").innerText();
  await page.getByTestId("practise-another").click();
  await expect(page.getByTestId("practise-problem")).toBeVisible();
  await expect(page.getByTestId("practise-title")).toBeFocused();
  await expect(page.getByTestId("on-call-look")).toHaveValue("");
  await started(page);
  await page.getByTestId("practise-show").click();
  await expect(page.getByTestId("practise-cause")).not.toBeEmpty();
  expect(first).not.toBe("");
  expectNoErrors(consoleErrors);
});

test("a wrong answer ends it with what it really was, and it can be watched", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await practise(page);
  // Half an answer isn't one.
  await page.getByTestId("practise-answer").click();
  await expect(page.getByTestId("practise-result")).not.toBeEmpty();
  // Who sends the traffic is never the cause.
  await page.getByTestId("practise-dialog").getByTestId("node-visitors").click();
  await expect(page.getByTestId("on-call-look")).toHaveValue("visitors");
  await page.getByTestId("on-call-trouble-slow").check();
  await page.getByTestId("practise-answer").click();
  await expect(page.getByTestId("practise-end-title")).toBeFocused();
  await expect(page.getByTestId("practise-cause")).not.toBeEmpty();
  await page.getByTestId("practise-watch").click();
  await expect(page.getByTestId("practise-watching")).not.toBeEmpty();
});

test("what happened is in order, and says nothing of what was going on before", async ({ page }) => {
  // Work piles up in this one from its first second.
  await gotoCanvas(page, "retry-storm");
  await ask(page);
  await expect(page.getByTestId("practise-progress")).toHaveText(/^\d+ of \d+$/);
  await started(page);
  await expect(page.getByTestId("practise-progress")).toHaveCount(0);
  await page.getByTestId("practise-show").click();
  // One at Payments: more happens after it. With Checkout gone nothing does. None comes twice before all five were there.
  const cause = page.getByTestId("practise-cause");
  for (let had = 1; had < 5 && !(await cause.innerText()).includes("Payments"); had++) {
    await page.getByTestId("practise-another").click();
    await started(page);
    await page.getByTestId("practise-show").click();
  }
  await expect(cause).toContainText("Payments");
  const moments = page.getByTestId(/^live-run-story-\d+$/);
  await expect(moments.first()).toHaveAttribute("data-at", "10000");
  // The rest of it, once it was played with the outage and without.
  await expect(moments).not.toHaveCount(1, { timeout: pageLoadTimeout() });
  const times = await moments.evaluateAll((lines) => lines.map((line) => Number((line as HTMLElement).dataset.at)));
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(Math.min(...times)).toBe(10_000);
});

test("nothing on the page gives it away, nor to an agent", async ({ page }) => {
  await installFakeModelContext(page);
  await page.addInitScript(() => {
    const heard: string[] = [];
    (window as unknown as { __heard: string[] }).__heard = heard;
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('[role="status"], [role="alert"], [aria-live]'))
        if (el.textContent && !heard.includes(el.textContent)) heard.push(el.textContent);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await gotoCanvas(page, SLUG);
  await expect.poll(() => toolNames(page)).toContain("describe_diagram");
  await waitForAutosave(page);
  const agents = async () =>
    (
      await Promise.all(["describe_diagram", "check_diagram", "get_share_link"].map((tool) => callTool(page, tool)))
    ).map((reply) => reply.text);
  const told = await agents();
  const before = await around(page);
  await practise(page);
  // The app's own keys do nothing in here, and nothing that looks for causes is there.
  for (const key of ["l", "c", "e", " ", "ControlOrMeta+k"]) await page.keyboard.press(key);
  const dialog = page.getByTestId("practise-dialog");
  await dialog.getByTestId("node-page").click({ button: "right" });
  await dialog.getByTestId("node-page").hover();
  // Three seconds of the run, which keeps the clock's pace. Nothing on the page changes with every outage: a cut connection
  // draws no dots, and with the page down no count moves.
  await expect(dialog.getByTestId("on-call-play")).toHaveAccessibleName("Pause");
  const from = await page.evaluate(() => performance.now());
  await page.waitForFunction((from) => performance.now() - from > 3_000, from);
  for (const gone of [
    "command-input",
    "context-menu",
    "live-timeline",
    "live-events",
    "trouble-callout",
    "bottleneck-callout",
    "node-details",
    "edge-details",
  ])
    await expect(page.getByTestId(gone), gone).toHaveCount(0);
  const places = await dialog.evaluate((el) => ({
    html: el.outerHTML.replace(/<marker.*?<\/marker>/g, "").replace(/<p[^>]*practise-problem.*?<\/p>/, ""),
    heard: (window as unknown as { __heard: string[] }).__heard.join("\n"),
  }));
  const tells =
    /.{0,60}(\bfault|slower|slow down|is down|fails \d|link cut|cut link|live-cut|live-down|status="down|drill|\blost\b).{0,60}/gi;
  for (const [where, text] of Object.entries(places)) expect(text.match(tells), where).toBeNull();
  expect(await around(page)).toEqual(before);
  expect(await agents()).toEqual(told);
});

test("the diagram, its history and the address stay as they were, finished or not", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  // Something to undo, and something to redo.
  await page.getByTestId("node-page").click();
  for (const key of ["ControlOrMeta+d", "ControlOrMeta+d", "ControlOrMeta+z"]) {
    await page.keyboard.press(key);
    await waitForHistoryIdle(page);
  }
  await page.keyboard.press("Escape");
  await waitForAutosave(page);
  const before = await around(page);
  expect(before).toMatchObject({ undo: false, redo: false });

  await practise(page);
  await page.getByTestId("on-call-look").selectOption("page");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("practise-dialog")).toHaveCount(0);
  await waitForAutosave(page);
  expect(await around(page)).toEqual(before);

  await practise(page);
  await page.getByTestId("practise-show").click();
  await page.getByTestId("practise-watch").click();
  await page.getByTestId("practise-close").click();
  await expect(page.getByTestId("practise-dialog")).toHaveCount(0);
  await waitForAutosave(page);
  expect(await around(page)).toEqual(before);
  // Still the same steps back and forward.
  const shown = await page.getByTestId(/^node-(?!tooltip|editor-)/).count();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(page.getByTestId(/^node-(?!tooltip|editor-)/)).toHaveCount(shown + 1);
});

test("from the Checks card and back to it, with the keyboard alone", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await waitForChecks(page);
  const way = page.getByTestId("checks-practise");
  if (!(await way.isVisible())) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("check diagram");
    await page.getByTestId("command-item-action:canvas.check-diagram").click();
  }
  await way.focus();
  await page.keyboard.press("Enter");
  await started(page);
  const tabTo = async (id: string) => {
    const target = page.getByTestId(id);
    for (let i = 0; i < 30; i++) {
      if (await target.evaluate((el) => document.activeElement === el)) return;
      await page.keyboard.press("Tab");
    }
    await expect(target).toBeFocused();
  };
  await tabTo("on-call-look");
  await page.keyboard.type("Vis");
  await expect(page.getByTestId("on-call-look")).toHaveValue("visitors");
  await tabTo("on-call-trouble-slow");
  await page.keyboard.press("Space");
  await tabTo("practise-answer");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("practise-end-title")).toBeFocused();
  await tabTo("practise-watch");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("practise-watching")).not.toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(way).toBeFocused();
});

test("says so when there's nothing to practise", async ({ page }) => {
  await gotoCanvas(page, "azure-service-bus-integration");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("practise an outage");
  await page.getByTestId("command-item-action:canvas.practise").click();
  await expect(page.getByTestId("practise-status")).toContainText("Nothing sends traffic");
  await expect(page.getByTestId("practise-panel")).toHaveCount(0);
  await expectNoViolations(page, "practise-dialog");
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });
  test("the system and the question fit, and every target is large enough", async ({ page }) => {
    await gotoCanvas(page, SLUG);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("practise an outage");
    await page.getByTestId("command-item-action:canvas.practise").tap();
    await started(page);
    await animationFrames(page);
    const canvas = must(await page.getByTestId("practise-canvas").boundingBox(), "its box");
    const panel = must(await page.getByTestId("practise-panel").boundingBox(), "its box");
    expect(canvas.height).toBeGreaterThan(PHONE.height * 0.3);
    expect(panel.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
    expect(panel.y + panel.height).toBeLessThanOrEqual(PHONE.height + 1);
    for (const id of ["practise-close", "practise-answer", "on-call-look", "on-call-play", "practise-show"]) {
      const box = must(await page.getByTestId(id).boundingBox(), "its box");
      expect(box.height, id).toBeGreaterThanOrEqual(43.5);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
    await expectNoViolations(page, "practise-dialog");
    await page.getByTestId("practise-show").tap();
    await expect(page.getByTestId("practise-end-title")).toBeInViewport();
    await expectNoViolations(page, "practise-dialog");
  });
});
