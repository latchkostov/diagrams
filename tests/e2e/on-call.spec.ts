import type { Page } from "@playwright/test";
import { animationFrames, expect, livePaint, pageLoadTimeout, test, waitForCameraIdle } from "./fixtures";
import { expectNoViolations } from "./a11y-helpers";
import { chunk } from "./chunk";

// On call (docs/research/on-call-practice.md): find what's wrong in a running system. What the engine shows in each
// case is src/challenges/evidence.test.ts; what the page is given at all is sealed.test.ts.

const open = async (page: Page, id: string) => {
  await page.goto(`./?tutorial=challenge-${id}`);
  await running(page);
};
/** The badges are there once the run has got to where a person comes in. */
const running = (page: Page) => expect(page.getByTestId("live-canvas")).toBeAttached({ timeout: pageLoadTimeout() });
const answer = async (page: Page, trouble: string) => {
  await page.getByTestId(`on-call-trouble-${trouble}`).check();
  await page.getByTestId("on-call-answer").click();
};
const reading = (page: Page, key: string) => page.getByTestId(`on-call-reading-${key}`);
/** On a connection's own line, clear of its count and of every component. */
const linePoint = (page: Page, id: string) =>
  page.getByTestId(`edge-${id}`).evaluate((edge) => {
    const path = [...edge.children].find((child) => child instanceof SVGPathElement);
    const toScreen = path instanceof SVGPathElement && path.getScreenCTM();
    if (!toScreen) throw new Error("Expected a connection's line");
    for (const part of [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85]) {
      const at = path.getPointAtLength(path.getTotalLength() * part);
      const { x, y } = new DOMPoint(at.x, at.y).matrixTransform(toScreen);
      const top = document.elementFromPoint(x, y);
      if (top && (edge.contains(top) || top.matches('[data-testid="canvas-pane"]'))) return { x, y };
    }
    throw new Error(`The whole of ${edge.getAttribute("data-testid")} is covered`);
  });

test("follow the evidence from the list to the cause, and find it solved", async ({ page }) => {
  await page.goto("./?view=tutorials");
  await page.getByTestId("tutorials-challenges").click();
  await expect(page.getByTestId("challenges-on-call")).toBeVisible();
  await page.getByTestId("challenge-open-slow-pages").click();
  await running(page);
  await expect(page.getByTestId("challenge-title")).toBeFocused();

  // Each one waits for the next, and the last waits for nobody.
  await page.getByTestId("node-shop").click();
  await expect(page.getByTestId("on-call-look")).toHaveValue("shop");
  await expect(page.getByTestId("on-call-ring")).toHaveAttribute("data-at", "shop");
  await expect(reading(page, "waiting-shop-catalogue")).toHaveText(/^[1-3]\d$/);
  await page.getByTestId("node-catalogue").click();
  await expect(reading(page, "waiting-catalogue-stock")).toHaveText(/^[1-3]\d$/);
  await page.getByTestId("node-stock").click();
  await expect(reading(page, "busy")).toHaveText(/^[1-3]\d$/);
  await expect(page.getByTestId(/^on-call-reading-waiting-/)).toHaveCount(0);

  await answer(page, "slow");
  await expect(page.getByTestId("on-call-end-title")).toBeFocused();
  await expect(page.getByTestId("on-call-cause")).toContainText("Stock");
  await expect(page.getByTestId("on-call-opened")).toContainText("3 components");
  await expect(page.getByTestId("on-call-answer")).toHaveCount(0);

  // What happened, with Live's own mark on the cause.
  await page.getByTestId("on-call-watch").click();
  await expect(page.getByTestId("on-call-watching")).not.toBeEmpty();
  await expect(page.getByTestId("node-badge-stock")).toContainText("10× slower", { timeout: 30_000 });

  await page.getByTestId("on-call-next").click();
  await expect(page.getByTestId("tutorial-app")).toHaveAttribute("data-challenge", "failing-checkouts");
  await page.getByTestId("tutorial-exit").click();
  await expect(page.getByTestId("challenge-open-failing-checkouts")).toBeFocused();
  await expect(page.getByTestId("challenge-card-slow-pages")).toContainText("Solved");
});

test("a wrong answer leads on, without a score, and is there when you come back", async ({ page }) => {
  await open(page, "stuck-bookings");
  // Half an answer isn't one.
  await page.getByTestId("on-call-answer").click();
  await expect(page.getByTestId("on-call-result")).toContainText("First choose");
  await page.getByTestId("on-call-look").selectOption("booking");
  await page.getByTestId("on-call-answer").click();
  await expect(page.getByTestId("on-call-result")).toContainText("Booking, too");

  await answer(page, "slow");
  await expect(page.getByTestId("on-call-wrong")).toContainText("Booking");
  await expect(page.getByTestId("on-call-clue")).toContainText("Is Rooms working on them?");
  await expect(page.getByTestId("on-call-result")).not.toContainText(/\d|score|wrong/i);
  // The right place, and the wrong trouble.
  await page.getByTestId("on-call-look").selectOption("booking-rooms");
  await answer(page, "errors");
  await expect(page.getByTestId("on-call-wrong")).toHaveCount(0);
  await expect(page.getByTestId("on-call-clue")).toContainText("this connection");
  await page.getByTestId("on-call-hint").click();
  await expect(page.getByTestId("on-call-hint-1")).toBeVisible();

  await page.getByTestId("tutorial-exit").click();
  await open(page, "stuck-bookings");
  await expect(page.getByTestId("on-call-look")).toHaveValue("booking-rooms");
  await expect(page.getByTestId("on-call-trouble-errors")).toBeChecked();
  await expect(page.getByTestId("on-call-clue")).toContainText("this connection");
  await expect(page.getByTestId("on-call-hint-1")).toBeVisible();
  await answer(page, "cut");
  await expect(page.getByTestId("on-call-cause")).toContainText("Booking → Rooms");

  // Start over hides it again, and Undo brings it back.
  const line = page.getByTestId("relationship-wrapper-booking-rooms");
  await expect(line).not.toHaveAttribute("data-live-cut");
  await page.getByTestId("on-call-watch").click();
  await expect(line).toHaveAttribute("data-live-cut", "1", { timeout: 30_000 });
  await page.getByTestId("challenge-start-over").click();
  await expect(line).not.toHaveAttribute("data-live-cut");
  await expect(page.getByTestId("on-call-end")).toHaveCount(0);
  await expect(page.getByTestId("on-call-look")).toHaveValue("");
  await expect(page.getByTestId("on-call-ring")).toHaveCount(0);
  // Also after you've begun again: nothing of that is left in what comes back.
  await page.getByTestId("on-call-look").selectOption("office");
  await answer(page, "slow");
  await expect(page.getByTestId("on-call-wrong")).toContainText("Back office");
  await page.getByTestId("challenge-start-over-undo").click();
  await expect(page.getByTestId("on-call-end")).toBeVisible();
  await expect(page.getByTestId("on-call-look")).toHaveValue("booking-rooms");
});

test("a click on a connection, its line or its count, chooses it, and a drag doesn't", async ({ page }) => {
  await open(page, "stuck-bookings");
  const look = page.getByTestId("on-call-look");
  await page.getByTestId("call-pill-booking-rooms").click();
  await expect(look).toHaveValue("booking-rooms");
  await expect(reading(page, "out")).toHaveText("40");
  await expect(reading(page, "across")).toHaveText("0");
  // The first seconds of the run were counted too: this one is never at 0.
  await page.getByTestId("call-pill-office-rooms").click();
  await expect(reading(page, "across")).toHaveText(/^\d\d$/);

  await waitForCameraIdle(page);
  const line = await linePoint(page, "booking-prices");
  await page.mouse.click(line.x, line.y);
  await expect(look).toHaveValue("booking-prices");
  await expect(page.getByTestId("on-call-ring")).toHaveAttribute("data-at", "booking-prices");
  // Pressed on another line, and let go after the view moved with the pointer.
  const other = await linePoint(page, "rooms-calendar");
  const node = page.getByTestId("node-rooms");
  const left = async () => (await node.boundingBox())?.x ?? 0;
  const before = await left();
  await page.mouse.move(other.x, other.y);
  await page.mouse.down();
  await page.mouse.move(other.x + 40, other.y + 30, { steps: 4 });
  await page.mouse.up();
  await expect.poll(left).toBeGreaterThan(before + 20);
  await expect(look).toHaveValue("booking-prices");
});

for (const [id, cause] of [
  ["slow-pages", "stock"],
  ["failing-checkouts", "fraud"],
  ["stuck-bookings", "booking-rooms"],
] as const)
  test(`nothing on the page gives ${id} away`, async ({ page }) => {
    // Every word that is ever put in a live region, from the first moment.
    await page.addInitScript(() => {
      const heard: string[] = [];
      (window as unknown as { __heard: string[] }).__heard = heard;
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[role="status"], [role="alert"], [aria-live]'))
          if (el.textContent && !heard.includes(el.textContent)) heard.push(el.textContent);
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await open(page, id);
    // Live's keys, its simulation, its log, its callouts and everything that looks for causes aren't here.
    for (const key of ["l", "c", "e", " "]) await page.keyboard.press(key);
    await page.getByTestId(`node-${id === "stuck-bookings" ? "rooms" : cause}`).click({ button: "right" });
    // A few seconds of the run: badges, counts and lines change as it goes.
    await page.getByTestId(`node-${id === "stuck-bookings" ? "rooms" : cause}`).hover();
    await page.waitForFunction(
      () => Number(document.querySelector<HTMLElement>('[data-testid="live-canvas"]')?.dataset.frames) > 120,
    );
    for (const gone of [
      "live-toggle",
      "live-sim",
      "live-timeline",
      "live-events",
      "live-more",
      "trouble-callout",
      "bottleneck-callout",
      "live-note",
      "checks-card",
      "context-menu",
      "inspector",
      "node-details",
      "edge-details",
    ])
      await expect(page.getByTestId(gone), gone).toHaveCount(0);

    const places = await page.evaluate(() => ({
      // Without the arrowheads, which every diagram has in each kind of line, used or not.
      html: (document.querySelector('[data-testid="tutorial-app"]')?.outerHTML ?? "").replace(
        /<marker.*?<\/marker>/g,
        "",
      ),
      title: document.title,
      address: location.href + JSON.stringify(history.state),
      stored: JSON.stringify({ ...localStorage, ...sessionStorage }),
      heard: (window as unknown as { __heard: string[] }).__heard.join("\n"),
    }));
    const tells =
      /.{0,60}(\bfault|slower|slow down|fails \d|new version|rollout|deploy|link cut|cut link|live-cut|drill).{0,60}/gi;
    for (const [where, text] of Object.entries(places)) expect(text.match(tells), where).toBeNull();
    for (const where of ["title", "address", "stored", "heard"] as const)
      expect(places[where], where).not.toContain(cause);

    // The palette has the tutorials and challenges, and nothing else: no component, simulation, fault, check or export.
    await page.keyboard.press("ControlOrMeta+k");
    const commands = page.getByTestId(/^command-item-/);
    await expect(commands).not.toHaveCount(0);
    const offered = new Set<string>();
    for (const words of ["", ">", "@", "+", cause, "simulation", "fault", "what breaks", "export", "share", "live"]) {
      await page.getByTestId("command-input").fill(words);
      await animationFrames(page);
      for (const command of await commands.all()) offered.add((await command.getAttribute("data-testid")) ?? "");
    }
    expect(
      [...offered].filter((c) => !/^command-item-(tutorial:[\w-]+|view:tutorials|view:language)$/.test(c)),
    ).toEqual([]);
  });

test("everything works from the keyboard, and after the last hint it's shown", async ({ page }) => {
  await open(page, "failing-checkouts");
  await page.keyboard.press("Tab");
  const tabTo = async (id: string) => {
    const target = page.getByTestId(id);
    for (let i = 0; i < 40; i++) {
      if (await target.evaluate((el) => document.activeElement === el)) return;
      await page.keyboard.press("Tab");
    }
    await expect(target).toBeFocused();
  };
  await tabTo("on-call-look");
  await page.keyboard.type("Pay");
  await expect(page.getByTestId("on-call-look")).toHaveValue("payments");
  await tabTo("on-call-trouble-slow");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("on-call-trouble-errors")).toBeChecked();
  await tabTo("on-call-answer");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("on-call-wrong")).toContainText("Payments");
  await expect(page.getByTestId("on-call-answer")).toBeFocused();

  await page.getByTestId("on-call-hint").focus();
  for (let i = 1; i <= 3; i++) {
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(`on-call-hint-${i}`)).toBeVisible();
    await expect(page.getByTestId("on-call-end")).toHaveCount(0);
  }
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("on-call-end-title")).toBeFocused();
  await expect(page.getByTestId("on-call-cause")).toContainText("Fraud check");
  // Being shown isn't finding it.
  await tabTo("on-call-watch");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("on-call-watching")).not.toBeEmpty();
  await page.getByTestId("tutorial-exit").focus();
  await page.keyboard.press("Enter");
  await page.goto("./?view=tutorials");
  await page.getByTestId("tutorials-challenges").click();
  await expect(page.getByTestId("challenge-card-failing-checkouts")).not.toContainText("Solved");
});

test("the run can be paused, and its view moved with buttons", async ({ page }) => {
  await open(page, "slow-pages");
  const play = page.getByTestId("on-call-play");
  await expect(play).toHaveAccessibleName("Pause");
  await page.getByTestId("on-call-look").selectOption("shop");
  /** Every number there is: on the canvas, and of what you look at. */
  const numbers = async () =>
    (await page.getByTestId(/^(node-badge-|call-pill-|on-call-reading-)/).allTextContents()).join("|");
  const running = await numbers();
  expect(running).toMatch(/\d/);
  await expect.poll(numbers).not.toBe(running);
  await play.click();
  await expect(play).toHaveAccessibleName("Play");
  await animationFrames(page);
  const paused = await numbers();
  for (let i = 0; i < 6; i++) {
    await animationFrames(page, 30);
    expect(await numbers()).toBe(paused);
  }
  await play.click();
  await expect.poll(numbers).not.toBe(paused);
  await play.click();
  const node = page.getByTestId("node-shop");
  const width = async () => (await node.boundingBox())?.width ?? 0;
  const before = await width();
  await page.getByTestId("on-call-zoom-in").click();
  await expect.poll(width).toBeGreaterThan(before * 1.1);
  await page.getByTestId("on-call-zoom-out").click();
  await page.getByTestId("on-call-zoom-out").click();
  await expect.poll(width).toBeLessThan(before * 0.95);
  await page.getByTestId("on-call-fit").click();
  await expect.poll(async () => Math.abs((await width()) - before)).toBeLessThan(2);
});

test("with reduced motion the dots are fewer, without trails", async ({ page }) => {
  await open(page, "slow-pages");
  await page.getByTestId("on-call-play").click();
  await waitForCameraIdle(page);
  const moving = await livePaint(page, "base");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => livePaint(page, "base")).toBeLessThan(moving * 0.7);
  expect(await livePaint(page, "base")).toBeGreaterThan(0);
});

test("only who found every cause is told so", async ({ page }) => {
  await page.addInitScript(() => {
    const found = { version: 1, at: 1 };
    localStorage.setItem(
      "diagrams.challenges.v1",
      JSON.stringify({ solved: { "slow-pages": found, "failing-checkouts": found } }),
    );
  });
  await open(page, "stuck-bookings");
  for (let i = 0; i < 4; i++) await page.getByTestId("on-call-hint").click();
  // Shown, not found: there's no next one, and nothing to congratulate.
  await expect(page.getByTestId("on-call-end")).toBeVisible();
  await expect(page.getByTestId("on-call-next")).toHaveCount(0);
  await expect(page.getByTestId("on-call-all-found")).toHaveCount(0);

  await page.getByTestId("challenge-start-over").click();
  await page.getByTestId("on-call-look").selectOption("booking-rooms");
  await answer(page, "cut");
  await expect(page.getByTestId("on-call-all-found")).toBeVisible();
  await expect(page.getByTestId("on-call-next")).toHaveCount(0);
});

for (const locale of ["en", "ar"])
  test(`fits a phone in ${locale}, with targets a finger can hit`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((code) => localStorage.setItem("diagrams.locale", code), locale);
    await open(page, "stuck-bookings");
    await expect(page.locator("html")).toHaveCSS("direction", locale === "ar" ? "rtl" : "ltr");
    await page.getByTestId("on-call-look").selectOption("booking");
    await answer(page, "slow");
    await expect(page.getByTestId("on-call-clue")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for (const id of [
      "on-call-look",
      "on-call-answer",
      "on-call-hint",
      "on-call-play",
      "on-call-fit",
      "challenge-toggle",
    ])
      expect((await page.getByTestId(id).boundingBox())?.height, id).toBeGreaterThanOrEqual(44);
    await expectNoViolations(page, "tutorial-app");
    // Folded, the diagram has the screen.
    await page.getByTestId("challenge-toggle").click();
    await expect(page.getByTestId("on-call-panel")).toBeHidden();
  });

for (const colorScheme of ["light", "dark"] as const)
  test(`no accessibility violations in ${colorScheme}, before and after the answer`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, "slow-pages");
    await page.getByTestId("on-call-look").selectOption("shop");
    await answer(page, "slow");
    await expectNoViolations(page, "tutorial-app");
    await page.getByTestId("on-call-look").selectOption("stock");
    await answer(page, "slow");
    await expect(page.getByTestId("on-call-end")).toBeVisible();
    await expectNoViolations(page, "tutorial-app");
  });

test("a link opens an incident from the start", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "slow-pages");
  await page.getByTestId("on-call-look").selectOption("shop");
  await page.getByTestId("on-call-copy-link").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/\?tutorial=challenge-slow-pages$/);
  // Somebody else's browser: nothing of what you did is in the link.
  const other = await browser.newContext();
  try {
    const theirs = await other.newPage();
    await theirs.goto(await page.evaluate(() => navigator.clipboard.readText()));
    await running(theirs);
    await expect(theirs.getByTestId("tutorial-app")).toHaveAttribute("data-challenge", "slow-pages");
    await expect(theirs.getByTestId("on-call-look")).toHaveValue("");
    await expect(theirs.getByTestId("on-call-answer")).toBeVisible();
    await expect(theirs.getByTestId("node-badge-shop")).toBeVisible();
  } finally {
    await other.close();
  }
});

test("a download that fails says so, and Retry brings the incident", async ({ page }) => {
  const code = chunk("OnCallApp", "src/challenges/OnCallApp.tsx");
  await page.route(code, (route) => route.abort());
  await page.goto("./?tutorial=challenge-slow-pages");
  await expect(page.getByTestId("lazy-load-retry")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("tutorial-exit")).toBeVisible();
  await page.unroute(code);
  await page.getByTestId("lazy-load-retry").click();
  await running(page);
  await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
});
