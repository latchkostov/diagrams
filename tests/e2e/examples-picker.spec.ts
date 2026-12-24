import { toggleTheme, openLibrary } from "./fixtures";
import { readFileSync } from "node:fs";
import { chunk, holdChunk, releaseAndEvaluate } from "./chunk";
import { waitForStableViewport, viewportTransform } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";
import { settledCanvas } from "../parity/browser/canvas";
import { openAdvanced } from "./ai-helpers";
import {
  test,
  gotoCanvas,
  gotoLive,
  expect,
  publicExamples,
  publicExampleCards,
  expectNoErrors,
  openExample,
  currentDiagram,
  pageLoadTimeout,
  pauseClock,
  savedDiagram,
  waitForSelectionSettled,
} from "./fixtures";

import type { Page } from "@playwright/test";

test("opening and fitting an edited example never saves or promotes; a real edit does", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "diagrams.autosave.v1:aws-serverless-orders",
      JSON.stringify({
        format: "diagrams/v1",
        title: "Retained example edits",
        nodes: [{ id: "retained", stencil: "generic.service", label: "Retained", x: 0, y: 0 }],
        edges: [],
      }),
    );
    const writes: string[] = [];
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (/^diagrams\.(autosave|doc)\./.test(key)) writes.push(key);
      return set.call(this, key, value);
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const rec = value as { key?: unknown } | null | undefined;
      if (typeof rec?.key === "string" && /^diagrams\.(autosave|doc)\./.test(rec.key)) writes.push(rec.key);
      return put.call(this, value, key);
    };
    Object.assign(window, { persistenceWrites: writes });
  });
  await page.goto("./?view=canvas&example=aws-serverless-orders");
  await settledCanvas(page);
  await page.clock.install();
  await pauseClock(page);
  // Also deliver the ordinary autosave debounce: opening is still not an edit.
  await page.clock.runFor(350);
  await page.evaluate(() => {
    const stringify = JSON.stringify;
    const probe = { diagrams: 0 };
    JSON.stringify = function (value, ...args) {
      if (value?.format === "diagrams/v1" && Array.isArray(value.nodes)) probe.diagrams++;
      return stringify.call(JSON, value, ...args);
    } as typeof JSON.stringify;
    Object.assign(window, { fitSerializations: probe });
  });
  await page.keyboard.press("Shift+Digit1");
  await page.clock.runFor(400);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  expect(
    await page.evaluate(
      () => (window as unknown as { fitSerializations: { diagrams: number } }).fitSerializations.diagrams,
    ),
  ).toBe(0);
  expect(await currentDiagram(page)).toBe("aws-serverless-orders");
  expect(await page.evaluate(() => (window as unknown as { persistenceWrites: string[] }).persistenceWrites)).toEqual(
    [],
  );

  await page.getByTestId("node-retained").click();
  await page.clock.runFor(32); // Deliver the deferred pointer-up Inspector reveal.
  await page.getByTestId("inspector-field-label").fill("A real edit");
  await page.clock.runFor(350);
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  expect((await savedDiagram(page)).nodes[0].label).toBe("A real edit");
  expect(
    await page.evaluate(() => (window as unknown as { persistenceWrites: string[] }).persistenceWrites.length),
  ).toBeGreaterThan(0);
});

async function seedWork(page: Page, shared = false) {
  await page.addInitScript((shared) => {
    const entries = Array.from({ length: 9 }, (_, i) => {
      const slug = `my-${String(i).padStart(6, "0")}`;
      const title = `Saved work ${i}`;
      const diagram = {
        format: "diagrams/v1",
        title,
        nodes: [{ id: "worker", stencil: "generic.service", label: "Worker", x: 0, y: 0 }],
        edges: [],
      };
      localStorage.setItem(`diagrams.doc.v1:${slug.slice(3)}`, JSON.stringify(diagram));
      if (shared && i === 0)
        localStorage.setItem("diagrams.shared.v1", JSON.stringify({ ...diagram, title: "Shared work" }));
      return { slug, title, createdAt: i, updatedAt: i, nodes: 1 };
    });
    localStorage.setItem("diagrams.library.v1", JSON.stringify({ format: "diagrams/library/v1", entries }));
  }, shared);
}

test("opens older saved work through picker overflow", async ({ page }) => {
  await seedWork(page);
  await page.goto("./");
  await expect(page.getByTestId("diagram-title")).toHaveText("Saved work 8");
  await openExample(page, "my-000000");
  await expect(page.getByTestId("diagram-title")).toHaveText("Saved work 0");
  expect(await currentDiagram(page)).toBe("my-000000");
});

test("inactive shared work stays reachable with an overflowing library", async ({ page }) => {
  await seedWork(page, true);
  await page.goto("./");
  await expect(page.getByTestId("diagram-title")).toHaveText("Saved work 8");
  await openExample(page, "shared");
  await expect(page.getByTestId("diagram-title")).toHaveText("Shared work");
  expect(await currentDiagram(page)).toBe("shared");
});

test("ordinary autosaves serialize the diagram once and reuse that result", async ({ page }) => {
  // Install before mounting: an already scheduled native save timer survives a later clock install.
  await page.clock.install();
  await seedWork(page);
  await page.goto("./");
  await page.getByTestId("node-worker").click();
  await expect(page.getByTestId("inspector-field-label")).toBeVisible();
  await waitForSelectionSettled(page);
  await pauseClock(page);
  await page.getByTestId("inspector-field-label").fill("Edited worker");
  // The input action can finish before the canvas commit updates the pagehide snapshot.
  // Keep the save timer paused, but wait for the edit itself before counting the flush's work.
  await expect(page.getByTestId("node-worker")).toContainText("Edited worker");
  const serializations = await page.evaluate(() => {
    const stringify = JSON.stringify;
    let calls = 0;
    JSON.stringify = function (...args: Parameters<typeof stringify>) {
      const value = args[0] as { format?: string; title?: string } | null;
      if (value?.format === "diagrams/v1" && value.title === "Saved work 8") calls++;
      return stringify(...args);
    };
    try {
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
      return calls;
    } finally {
      JSON.stringify = stringify;
    }
  });
  expect(serializations).toBe(1);
});

/** Every public example's intended theme, in display order (src/examples/themes.ts and index.ts). */
const BY_THEME: Record<string, string[]> = {
  systems: [
    "black-friday-commerce",
    "cell-based-bookings",
    "payments-ledger",
    "delivery-dispatch",
    "ev-charging-network",
    "recommendations-feature-store",
    "video-on-demand-pipeline",
    "observability-pipeline",
    "hybrid-enterprise-network",
  ],
  streaming: [
    "where-the-time-goes",
    "kafka-order-pipeline",
    "autoscaling-basics",
    "cqrs-event-sourcing",
    "cdc-analytics",
    "partitions-vs-subscriptions",
    "shared-worker-pool",
    "sale-day",
  ],
  data: [
    "event-driven-data-platform",
    "nightly-batch-elt",
    "gcp-streaming-analytics",
    "rag-assistant",
    "shared-api-quotas",
    "inline-rate-limit",
  ],
  cloud: [
    "vendor-edge-storefront",
    "aws-serverless-orders",
    "aks-app-config-key-vault",
    "serverless-burst-buffer",
    "cloud-run-timetable-api",
  ],
  integration: ["webhook-ingestion", "api-route-table", "notification-fanout", "azure-service-bus-integration"],
  reliability: [
    "blocking-call",
    "cache-stampede",
    "retry-storm",
    "slow-payment-provider",
    "scale-on-busy-threads",
    "outbox-saga-checkout",
    "zone-outage-drill",
    "branch-to-datacentre",
    "measured-order-capacity",
    "contoso-dmz",
  ],
};

const SLUG = "kafka-order-pipeline";

test("picker contains your work and a separate gallery entry; gallery filters and opens examples", async ({
  page,
  consoleErrors,
}) => {
  const diagrams: string[] = [];
  page.on("request", (request) => {
    if (/assets\/kafka-order-pipeline-/.test(request.url())) diagrams.push(request.url());
  });
  await page.goto("./");
  await page.getByTestId("example-picker").click();
  const menu = page.getByTestId("diagram-menu");
  await expect(menu).toHaveAttribute("role", "menu");
  await expect(menu.getByTestId(/^picker-option-.*(?<!-title)$/)).toHaveCount(1);
  await expect(page.getByTestId(`picker-option-${SLUG}`)).toHaveCount(0);
  await expect(page.getByTestId("picker-option-scale-on-busy-threads")).toHaveCount(0);
  await expect(page.getByTestId("picker-option-pool-of-40")).toHaveCount(0);
  await expect(page.getByTestId("picker-new")).toBeVisible();
  await page.getByTestId("picker-browse-examples").click();
  await expect(page.getByTestId("examples-search")).toBeFocused();
  expect(diagrams).toEqual([]);
  await expect(publicExampleCards(page)).toHaveCount(publicExamples.length);
  for (const [theme, slugs] of Object.entries(BY_THEME)) {
    const cards = page.getByTestId(`examples-theme-${theme}`).getByTestId(/^example-card-/);
    expect(
      await cards.evaluateAll((elements) =>
        elements.map((el) => el.getAttribute("data-testid")?.slice("example-card-".length)),
      ),
    ).toEqual(slugs);
  }
  await page.getByTestId("examples-search").fill("no such system");
  await expect(page.getByTestId("examples-empty")).toBeVisible();
  await page.getByTestId("examples-search").fill("kafka order");
  await expect(page.getByTestId(`example-card-${SLUG}`)).toBeVisible();
  await page.getByTestId(`example-open-${SLUG}`).click();
  await expect(page.getByTestId("examples-dialog")).toHaveCount(0);
  await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline");
  await expect(page.getByTestId("example-badge")).toHaveText("Example");
  expectNoErrors(consoleErrors);
});

test("start card opens the gallery; feature filter and Run it start a saved simulation in live view", async ({
  page,
  consoleErrors,
}) => {
  await page.goto("./");
  await page.getByTestId("start-all-examples").click();
  await page.getByTestId("examples-feature").selectOption("rateLimits");
  await expect(page.getByTestId(/^example-card-/)).toHaveCount(9);
  await expect(page.getByTestId("example-card-shared-api-quotas")).toBeVisible();
  await expect(page.getByTestId("example-card-inline-rate-limit")).toBeVisible();
  await expect(page.getByTestId("example-card-notification-fanout")).toBeVisible();
  await page.getByTestId("example-run-notification-fanout").click();
  await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("live-sim-picker")).toHaveValue("shipping-wave");
  await expect(page).toHaveURL(/live=1/);
  expectNoErrors(consoleErrors);
});

test("Autoscaling filter finds the autoscaling showcases and runs the HPA story", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-all-examples").click();
  await page.getByTestId("examples-feature").selectOption("autoscaling");
  await expect(publicExampleCards(page)).toHaveCount(9);
  for (const slug of [
    "blocking-call",
    "scale-on-busy-threads",
    "black-friday-commerce",
    "delivery-dispatch",
    "recommendations-feature-store",
    "video-on-demand-pipeline",
    "observability-pipeline",
    "autoscaling-basics",
    "cloud-run-timetable-api",
  ])
    await expect(page.getByTestId(`example-card-${slug}`)).toBeVisible();
  await page.getByTestId("example-run-autoscaling-basics").click();
  await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("live-sim-picker")).toHaveValue("upload-burst");
});

test("Routing filter finds the route table showcases and runs the parcel API's saved afternoon", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-all-examples").click();
  await page.getByTestId("examples-feature").selectOption("routing");
  await expect(publicExampleCards(page)).toHaveCount(6);
  for (const slug of [
    "delivery-dispatch",
    "black-friday-commerce",
    "payments-ledger",
    "recommendations-feature-store",
    "video-on-demand-pipeline",
    "api-route-table",
  ])
    await expect(page.getByTestId(`example-card-${slug}`)).toBeVisible();
  await expect(page.getByTestId("example-card-pool-of-40")).toHaveCount(0);
  await page.getByTestId("example-run-api-route-table").click();
  await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("live-sim-picker")).toHaveValue("busy-afternoon");
});

test("Live opens an example in Free play with traffic moving, including on re-entry", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("live-sim-picker")).toHaveValue("");
    await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
    await page.getByTestId("live-more").click();
    await expect(page.getByTestId("live-traffic")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("live-more").click();
    await expect
      .poll(async () => Number(await page.getByTestId("live-canvas").getAttribute("data-particles")))
      .toBeGreaterThan(0);
    await expect(page).not.toHaveURL(/[?&]sim=/);
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("live-controls")).toHaveCount(0);
  }
});

test("Run it starts and restarts the currently open example", async ({ page }) => {
  await page.goto(`./?example=${SLUG}`);
  await expect(page.getByTestId("example-badge")).toBeVisible();
  await page.clock.install();
  await pauseClock(page);
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByTestId("example-picker").click();
    await page.getByTestId("picker-browse-examples").click();
    await page.getByTestId(`example-run-${SLUG}`).click();
    await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
    await expect(page.getByTestId("live-sim-picker")).toHaveValue("black-friday");
    await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
    await expect(page.getByTestId("live-clock")).toHaveAttribute("data-ms", "0");
    await page.clock.runFor(1000);
    await expect
      .poll(async () => Number(await page.getByTestId("live-clock").getAttribute("data-ms")))
      .toBeGreaterThan(0);
    await page.getByTestId("live-play").click();
    await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "paused");
  }
});

for (const variant of ["dev", "build"] as const)
  test(
    `queued gallery run stays document-scoped (${variant})`,
    { tag: variant === "dev" ? "@dev" : [] },
    async ({ page }) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let requested = false;
      await page.route(/\/(?:assets\/LiveSession-[\w-]+\.js|src\/live\/LiveSession\.tsx)(?:\?.*)?$/, async (route) => {
        requested = true;
        await held;
        await route.continue();
      });
      try {
        await page.goto(`./?example=${SLUG}`);
        await page.getByTestId("example-picker").click();
        await page.getByTestId("picker-browse-examples").click();
        await page.getByTestId(`example-run-${SLUG}`).click();
        await expect.poll(() => requested).toBe(true);
        await page.getByTestId("example-picker").click();
        await page.getByTestId("picker-browse-examples").click();
        // Browser navigation while the shared LiveSession chunk is held. This destination asks
        // for its own simulation, with no second gallery launch to overwrite the stale pending run.
        await page.evaluate(() => {
          window.history.pushState(null, "", "?view=canvas&example=notification-fanout&live=1&sim=shipping-wave");
          window.dispatchEvent(new PopStateEvent("popstate"));
        });
        await expect(page.getByTestId("diagram-title")).toHaveText("Notification fan-out");
        release();
        await expect(page.getByTestId("live-sim-picker")).toHaveValue("shipping-wave", { timeout: pageLoadTimeout() });
      } finally {
        release();
      }
    },
  );

test("copy notice stays clear of expanded stencil controls", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`./?example=${SLUG}`);
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("inspector-field-label").fill("My storefront");
  const notice = page.getByTestId("example-copy-notice");
  await expect(notice).toBeVisible();
  // Measure placement while the notice exists, independently of library load time.
  await pauseClock(page);
  await openLibrary(page);
  const search = page.getByTestId("palette-search");
  if (!(await search.isVisible())) await openLibrary(page);
  await expect(search).toBeVisible();
  for (const control of [search, page.getByTestId("palette-toggle")]) {
    await expect
      .poll(async () => {
        // Deliver layout/avoidance frames, rather than waiting for wall time.
        await page.clock.runFor(32);
        const a = await notice.boundingBox();
        const b = await control.boundingBox();
        if (!a || !b) throw new Error("Missing notification or stencil control");
        return a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;
      })
      .toBe(true);
  }
});

for (const locale of ["en", "ar"])
  test(`Run it includes its visible action in the accessible name: ${locale}`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), locale);
    await page.goto("./");
    await page.getByTestId("start-all-examples").click();
    const run = page.getByTestId(`example-run-${SLUG}`);
    await expect(run).toBeVisible();
    await expect(run).toHaveAccessibleName(`${await run.innerText()} Kafka order pipeline`);
  });

test("first edit creates your named copy, preserves undo and leaves the deep-linked example pristine", async ({
  page,
  consoleErrors,
}) => {
  await page.goto(`./?example=${SLUG}`);
  await expect(page.getByTestId("example-badge")).toBeVisible();
  await page.getByTestId("canvas-view").evaluate((el) => el.setAttribute("data-test-instance", "kept"));
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("inspector-field-label").fill("My storefront");
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  const copy = await currentDiagram(page);
  await expect(page.getByTestId("canvas-view")).toHaveAttribute("data-test-instance", "kept");
  await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline (copy)");
  await expect(page.getByTestId("example-badge")).toHaveCount(0);
  await expect(page.getByTestId("example-copy-notice")).toContainText("Your diagrams");
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("node-shopper")).toContainText("Storefront");
  await page.getByTestId("redo-button").click();
  await expect(page.getByTestId("node-shopper")).toContainText("My storefront");
  await openExample(page, SLUG);
  await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline");
  await expect(page.getByTestId("node-shopper")).toContainText("Storefront");
  await openExample(page, copy);
  await expect(page.getByTestId("node-shopper")).toContainText("My storefront");
  await page.reload();
  await expect(page.getByTestId("node-shopper")).toContainText("My storefront");
  await openExample(page, SLUG);
  await expect(page.getByTestId("node-shopper")).toContainText("Storefront");
  await expect(page.getByTestId("node-shopper")).not.toContainText("My storefront");
  await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline");
  expectNoErrors(consoleErrors);
});

test("persisted edits follow example promotion", async ({ page }) => {
  await page.goto(`./?example=${SLUG}`);
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("inspector-field-label").fill("Before reload");
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await expect
    .poll(async () => (await savedDiagram(page)).nodes.find((node) => node.id === "shopper")?.label)
    .toBe("Before reload");
  await page.reload();
  await expect(page.getByTestId("node-shopper")).toContainText("Before reload");
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("inspector-field-label").fill("After reload");
  await expect
    .poll(async () => (await savedDiagram(page)).nodes.find((node) => node.id === "shopper")?.label)
    .toBe("After reload");
  await page.reload();
  await expect(page.getByTestId("node-shopper")).toContainText("After reload");
  expect((await savedDiagram(page)).nodes.find((node) => node.id === "shopper")?.label).toBe("After reload");
});

test("promotion preserves another tab after its storage refresh", async ({ page, context }) => {
  await page.clock.install();
  await page.goto(`./?example=${SLUG}`);
  await expect(page.getByTestId("node-shopper")).toBeVisible();
  const other = await context.newPage();
  await other.goto(`./?example=${SLUG}`);
  await other.getByTestId("node-shopper").click();
  await expect(other.getByTestId("inspector-field-label")).toBeVisible();
  await pauseClock(other);
  await other.getByTestId("inspector-field-label").fill("Pending in other tab");
  await other.getByTestId("canvas-view").evaluate((el) => el.setAttribute("data-test-instance", "retained"));
  await other.evaluate(() => {
    const w = window as unknown as { __entryReceived: Promise<void> };
    w.__entryReceived = new Promise((resolve) => {
      const onStorage = (event: StorageEvent) => {
        if (!event.key?.startsWith("diagrams.library-entry.v1:") || !event.newValue) return;
        window.removeEventListener("storage", onStorage);
        resolve();
      };
      window.addEventListener("storage", onStorage);
    });
  });
  await page.getByTestId("node-shopper").click();
  await page.keyboard.press("F2"); // Explicit rename opens the field without advancing the other tab's clock.
  await page.getByTestId("inspector-field-label").fill("Owned in first tab");
  // Playwright's clock is context-wide: flush this tab without advancing the other's pending timer.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  const firstCopy = await currentDiagram(page);
  await other.evaluate(() => (window as unknown as { __entryReceived: Promise<void> }).__entryReceived);
  // The menu is rendered from the receiving tab's refreshed React library state.
  await other.getByTestId("example-picker").click();
  await expect(other.getByTestId(`picker-option-${firstCopy}`)).toBeVisible();
  await other.keyboard.press("Escape");
  await expect(other.getByTestId("canvas-view")).toHaveAttribute("data-test-instance", "retained");
  await expect(other.getByTestId("node-shopper")).toContainText("Pending in other tab");
  await other.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await expect(other.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  const secondCopy = await currentDiagram(other);
  expect(secondCopy).not.toBe(firstCopy);
  await other.getByTestId("undo-button").click();
  await expect(other.getByTestId("node-shopper")).toContainText("Storefront");
  await other.getByTestId("redo-button").click();
  await expect(other.getByTestId("node-shopper")).toContainText("Pending in other tab");
  await expect(page.getByTestId("node-shopper")).toContainText("Owned in first tab");
  await other.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await other.clock.resume();
  await other.reload();
  await expect(other.getByTestId("node-shopper")).toContainText("Pending in other tab");
  await other.close();
});

test("promotion leaves another tab's conversation and subsequent edits durable", async ({ page, context }) => {
  const key = `diagrams.ai-thread.v1:example:${SLUG}`;
  await page.goto(`./?example=${SLUG}`);
  await page.evaluate(
    (key) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          turns: [{ id: "first", at: 1, kind: "explain", request: "First tab snapshot", changed: [] }],
        }),
      ),
    key,
  );
  await openAdvanced(page);
  await expect(page.getByTestId("ai-turn-0")).toContainText("First tab snapshot");
  const other = await context.newPage();
  await other.goto(`./?example=${SLUG}`);
  await openAdvanced(other);
  await expect(other.getByTestId("ai-turn-0")).toContainText("First tab snapshot");
  await other.getByTestId("ai-clear").click();
  await expect(other.getByTestId("ai-empty")).toBeVisible();
  const empty = await other.evaluate((key) => localStorage.getItem(key), key);
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("inspector-field-label").fill("First tab copy");
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await openAdvanced(page);
  await expect(page.getByTestId("ai-turn-0")).toContainText("First tab snapshot");
  expect(await other.evaluate((key) => localStorage.getItem(key), key)).toBe(empty);
  // Undo clear writes from the still-open example after the first tab's promotion.
  await other.getByTestId("ai-clear-undo").click();
  await expect(other.getByTestId("ai-turn-0")).toContainText("First tab snapshot");
  await other.reload();
  await openAdvanced(other);
  await expect(other.getByTestId("example-badge")).toBeVisible();
  await expect(other.getByTestId("ai-turn-0")).toContainText("First tab snapshot");
  await other.getByTestId("node-shopper").click();
  await other.getByTestId("inspector-field-label").fill("Second tab copy");
  await expect(other.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await other.reload();
  await openAdvanced(other);
  await expect(other.getByTestId("node-shopper")).toContainText("Second tab copy");
  await expect(other.getByTestId("ai-turn-0")).toContainText("First tab snapshot");
  await expect(page.getByTestId("node-shopper")).toContainText("First tab copy");
  await other.close();
});

test("legacy persisted edits survive reload before and after promotion", async ({ page }) => {
  await page.addInitScript((slug) => {
    if (sessionStorage.getItem("legacy-edits-seeded")) return;
    sessionStorage.setItem("legacy-edits-seeded", "1");
    localStorage.setItem(
      `diagrams.autosave.v1:${slug}`,
      JSON.stringify({
        format: "diagrams/v1",
        title: "Retained work",
        nodes: [{ id: "retained", stencil: "generic.service", label: "Before promotion", x: 0, y: 0 }],
        edges: [],
      }),
    );
  }, SLUG);
  await page.goto(`./?example=${SLUG}`);
  await expect(page.getByTestId("node-retained")).toContainText("Before promotion");
  await page.reload();
  await expect(page.getByTestId("node-retained")).toContainText("Before promotion");
  await page.getByTestId("node-retained").click();
  await page.getByTestId("inspector-field-label").fill("After promotion");
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await page.reload();
  await expect(page.getByTestId("node-retained")).toContainText("After promotion");
  await openExample(page, SLUG);
  await expect(page.getByTestId("node-retained")).toContainText("Before promotion");
});

test("storage-full promotion preserves conversation, pending edits and undo, then retries", async ({ page }) => {
  await page.addInitScript((slug) => {
    if (sessionStorage.getItem("promotion-seeded")) return;
    sessionStorage.setItem("promotion-seeded", "1");
    localStorage.setItem(
      `diagrams.ai-thread.v1:example:${slug}`,
      JSON.stringify({
        turns: [{ id: "retained", at: 1, kind: "explain", request: "Keep the conversation", changed: [] }],
      }),
    );
    const probe = { blocked: true };
    (window as unknown as { __promotionProbe: typeof probe }).__promotionProbe = probe;
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (probe.blocked && (key.startsWith("diagrams.doc.v1:") || key.startsWith("diagrams.library-entry.v1:")))
        throw new DOMException("full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  }, SLUG);
  await page.goto(`./?example=${SLUG}`);
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("canvas-view").evaluate((el) => el.setAttribute("data-test-instance", "retained"));
  await expect(page.getByTestId("inspector-field-label")).toBeVisible();
  await page.clock.install();
  await pauseClock(page);
  await page.getByTestId("inspector-field-label").fill("Edited while full");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await expect(page.getByTestId("toast")).toContainText("Storage is full or blocked");
  await openAdvanced(page);
  await expect(page.getByTestId("ai-turn-0")).toContainText("Keep the conversation");
  await page.evaluate(() => {
    (window as unknown as { __promotionProbe: { blocked: boolean } }).__promotionProbe.blocked = false;
    // Force a library refresh while the failed promotion is still pending.
    window.dispatchEvent(new StorageEvent("storage", { key: "diagrams.library.v1" }));
  });
  await expect(page.getByTestId("canvas-view")).toHaveAttribute("data-test-instance", "retained");
  await expect(page.getByTestId("node-shopper")).toContainText("Edited while full");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("node-shopper")).toContainText("Storefront");
  await page.getByTestId("redo-button").click();
  await expect(page.getByTestId("node-shopper")).toContainText("Edited while full");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await page.clock.resume();
  await page.reload();
  await expect(page.getByTestId("node-shopper")).toContainText("Edited while full");
  await expect(page.getByTestId("ai-turn-0")).toContainText("Keep the conversation");
});

test("a failed example copy debounces retries, warns once and recovers the latest edits", async ({ page }) => {
  await page.goto(`./?example=${SLUG}`);
  await page.getByTestId("node-shopper").click();
  await expect(page.getByTestId("inspector-field-label")).toBeVisible();
  await page.clock.install();
  await pauseClock(page);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    const probe = { attempts: 0, blocked: true };
    (window as unknown as { __copyProbe: typeof probe }).__copyProbe = probe;
    Storage.prototype.setItem = function (key, value) {
      if (
        key.startsWith("diagrams.doc.v1:") ||
        (key.startsWith("diagrams.library-entry.v1:") && !localStorage.getItem(key))
      ) {
        probe.attempts++;
        if (probe.blocked) throw new DOMException("full", "QuotaExceededError");
      }
      return write.call(this, key, value);
    };
  });
  await page.getByTestId("inspector-field-label").fill("First failed edit");
  await page.clock.runFor(1);
  const attempts = () =>
    page.evaluate(() => (window as unknown as { __copyProbe: { attempts: number } }).__copyProbe.attempts);
  await expect.poll(attempts).toBe(1);
  await page.getByTestId("toast").evaluate((el) => el.setAttribute("data-test-notification", "retained"));
  for (let edit = 0; edit < 8; edit++) {
    await page.getByTestId("inspector-field-label").fill(`Latest edit ${edit}`);
    await page.clock.runFor(1);
  }
  expect(await attempts()).toBe(1);
  await page.clock.runFor(300);
  expect(await attempts()).toBe(2);
  // Every failed attempt used to publish a new toast; observe notifications, not their expiry.
  await expect(page.getByTestId("toast")).toHaveAttribute("data-test-notification", "retained");
  await page.evaluate(() => ((window as unknown as { __copyProbe: { blocked: boolean } }).__copyProbe.blocked = false));
  await page.getByTestId("inspector-field-label").fill("Recovered latest edit");
  await page.clock.runFor(300);
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  expect(await attempts()).toBe(3);
  await page.clock.resume();
  await page.reload();
  await expect(page.getByTestId("node-shopper")).toContainText("Recovered latest edit");
});

test("a title-first edit can be undone and stays undone after the owned copy reloads", async ({ page }) => {
  await page.clock.install();
  await page.goto(`./?example=${SLUG}`);
  await page.getByTestId("inspector-toggle").click();
  // This is one rapid rename. Transport delays on a busy dev server must not
  // split it across the history coalescing window.
  await pauseClock(page);
  await page.getByTestId("inspector-field-title").fill("");
  // Preserve the initial empty-title promotion before typing, inside the merge window.
  await page.clock.runFor(300);
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await expect(page.getByTestId("inspector-field-title")).toHaveValue("");
  await page.getByTestId("inspector-field-title").pressSequentially("My renamed example");
  await page.clock.runFor(300);
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await expect(page.getByTestId("diagram-title")).toHaveText("My renamed example");
  await expect(page.getByTestId("toast")).toHaveCount(0);
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await page.clock.resume();
  await page.reload();
  await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline");
  await expect(page.getByTestId("example-badge")).toHaveCount(0);
});

test("a cleared title keeps an owned copy and later edits survive reload", async ({ page }) => {
  await page.goto(`./?example=${SLUG}`);
  await page.getByTestId("inspector-toggle").click();
  await page.getByTestId("inspector-field-title").fill("");
  await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", /^my-/);
  await expect(page.getByTestId("inspector-field-title")).toHaveValue("");
  await page.getByTestId("node-shopper").click();
  await page.getByTestId("inspector-field-label").fill("Saved with no title");
  await expect(page.getByTestId("node-shopper")).toContainText("Saved with no title");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await page.reload();
  await expect(page.getByTestId("node-shopper")).toContainText("Saved with no title");
  await expect(page.getByTestId("diagram-title")).toHaveText("Untitled diagram");
});

test("keyboard menu navigation, dialog arrows, Escape and focus return", async ({ page }) => {
  await page.goto("./");
  const picker = page.getByTestId("example-picker");
  await picker.focus();
  await picker.press("Enter");
  await expect(page.getByTestId("picker-option-new")).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByTestId("picker-browse-examples")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const localMenu = page.getByTestId("picker-local-examples");
  if (await localMenu.count()) {
    await expect(localMenu).toBeFocused();
    await page.keyboard.press("ArrowUp");
  }
  await expect(page.getByTestId("picker-new")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("examples-search")).toBeFocused();
  await page.getByTestId(`example-open-${SLUG}`).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId(`example-run-${SLUG}`)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("examples-dialog")).toHaveCount(0);
  await expect(picker).toBeFocused();
  await page.getByTestId("start-all-examples").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("start-all-examples")).toBeFocused();
});

for (const theme of ["light", "dark"] as const)
  for (const mobile of [false, true])
    test(`gallery fits and passes accessibility: ${theme} ${mobile ? "mobile" : "desktop"}`, async ({ page }) => {
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 });
      await page.goto("./");
      if (theme === "dark") await toggleTheme(page);
      await page.getByTestId("start-all-examples").click();
      const dialog = page.getByTestId("examples-dialog");
      await expect(dialog).toBeVisible();
      await expect(publicExampleCards(page)).toHaveCount(publicExamples.length);
      const rect = await dialog.boundingBox();
      expect(rect).toBeTruthy();
      if (!rect) throw new Error("No dialog");
      const viewport = page.viewportSize();
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(viewport?.width ?? 0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(viewport?.height ?? 0);
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      // Axe must sample the final ink, after both dialog and backdrop entrance animations.
      await dialog.evaluate(async (el) => {
        const animations: Animation[] = [];
        for (let ancestor: Element | null = el; ancestor; ancestor = ancestor.parentElement)
          animations.push(...ancestor.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity));
        await Promise.all(animations.map((a) => a.finished));
      });
      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(axe.violations).toEqual([]);
      await page.getByTestId("examples-search").fill(SLUG);
      await page.getByTestId(`example-open-${SLUG}`).click();
      await expect(page.getByTestId("diagram-title")).toHaveText("Kafka order pipeline");
      const trigger = page.getByTestId("example-picker");
      const triggerBox = await trigger.boundingBox();
      expect(triggerBox?.width).toBeGreaterThan(100);
      expect(await page.getByTestId("topbar").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await trigger.click();
      await expect(page.getByTestId("picker-browse-examples")).toBeInViewport();
    });

test("gallery horizontal arrows follow the visual order in Arabic", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "ar"));
  await page.goto("./");
  await page.getByTestId("start-all-examples").click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).direction)).toBe("rtl");
  await page.getByTestId(`example-open-${SLUG}`).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId(`example-run-${SLUG}`)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId(`example-open-${SLUG}`)).toBeFocused();
  expect(await page.getByTestId("examples-dialog").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("selection-only changes do not schedule example autosaves", async ({ page }) => {
  await page.goto(`./?example=${SLUG}`);
  await expect(page.getByTestId("node-shopper")).toBeVisible();
  await settledCanvas(page);
  await page.clock.install();
  await pauseClock(page);
  await page.clock.runFor(1000);
  await page.evaluate(() => {
    const original = JSON.stringify;
    (window as unknown as { diagramSerializations: number }).diagramSerializations = 0;
    JSON.stringify = function (...args: Parameters<typeof original>) {
      const value = args[0] as { format?: string } | null;
      if (value?.format === "diagrams/v1")
        (window as unknown as { diagramSerializations: number }).diagramSerializations++;
      return original(...args);
    };
  });
  const calls = () =>
    page.evaluate(() => (window as unknown as { diagramSerializations: number }).diagramSerializations);
  for (let i = 0; i < 3; i++) {
    await page.getByTestId("node-shopper").click();
    const selected = await calls();
    await page.clock.runFor(0);
    expect(await calls()).toBe(selected);
  }
});

test("gallery supports a synthetic local catalog entry", async ({ page }) => {
  await page.goto("./?view=lab&preset=gallery-local-catalog");
  const fixture = page.getByTestId("gallery-catalog-fixture");
  await fixture.getByTestId("example-picker").click();
  // Menus render in a portal: choose the menu opened by this fixture.
  const menu = page.getByTestId("diagram-menu");
  await page.keyboard.press("End");
  await expect(menu.getByTestId("picker-browse-examples")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByTestId("picker-local-examples")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("picker-local-synthetic-local")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("examples-search")).toBeFocused();
  for (const example of publicExamples) await expect(page.getByTestId(`example-card-${example.slug}`)).toBeVisible();
  await expect(publicExampleCards(page)).toHaveCount(publicExamples.length);
  await expect(page.getByTestId("example-card-synthetic-local")).toBeVisible();
  await page.getByTestId("examples-search").fill("synthetic local");
  await expect(page.getByTestId("example-card-synthetic-local")).toBeVisible();
  await expect(page.getByTestId(/^example-card-/)).toHaveCount(1);
});

test("gallery Run it supersedes a palette run while LiveSession loads", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route(/\/(?:assets\/LiveSession-[\w-]+\.js|src\/live\/LiveSession\.tsx)(?:\?.*)?$/, async (route) => {
    requested = true;
    await held;
    await route.continue();
  });
  try {
    await page.goto(`./?example=${SLUG}`);
    await expect(page.getByTestId("node-shopper")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("black friday");
    await page.getByTestId("command-item-sim:black-friday").click();
    await expect.poll(() => requested).toBe(true);
    await page.getByTestId("example-picker").click();
    await page.getByTestId("picker-browse-examples").click();
    await page.getByTestId("example-run-notification-fanout").click();
    await expect(page.getByTestId("diagram-title")).toHaveText("Notification fan-out");
    release();
    await expect(page.getByTestId("live-sim-picker")).toHaveValue("shipping-wave", { timeout: pageLoadTimeout() });
  } finally {
    release();
  }
});

for (const exit of ["toggle", "keyboard"] as const) {
  test(`leaving Live via ${exit} cancels a launch during the session download`, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requested = false;
    await page.route(/\/(?:assets\/LiveSession-[\w-]+\.js|src\/live\/LiveSession\.tsx)(?:\?.*)?$/, async (route) => {
      requested = true;
      await held;
      await route.continue();
    });
    try {
      await gotoCanvas(page, SLUG);
      await page.keyboard.press("ControlOrMeta+k");
      // Launch a named simulation so replaying a cancelled request is observable.
      await page.getByTestId("command-input").fill("payments service goes down");
      await page.getByTestId("command-item-sim:payments-outage").click();
      await expect.poll(() => requested).toBe(true);
      const toggle = page.getByTestId("live-toggle");
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      if (exit === "toggle") await toggle.click();
      else await page.keyboard.press("l");
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      release();
      // Re-entering proves the cancelled request cannot replay when the session finally mounts.
      await toggle.click();
      await expect(page.getByTestId("live-hud")).toBeVisible();
      await expect(page.getByTestId("live-sim-picker")).toHaveValue("");
      await expect(page.getByTestId("live-sim-picker")).not.toHaveValue("payments-outage");
    } finally {
      release();
    }
  });
}

test.describe("retired examples", () => {
  test("a retired example's link opens its replacement, in the mapped story", async ({ page, consoleErrors }) => {
    await gotoLive(page, "./?view=canvas&example=aws-fanout&live=1&sim=throttle");
    await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", "aws-serverless-orders");
    await expect(page.getByTestId("live-sim-picker")).toHaveValue("throttle");
    await expect(page).toHaveURL(/example=aws-serverless-orders/);
    await expect(page).not.toHaveURL(/aws-fanout/);
    expectNoErrors(consoleErrors);
  });

  test("a remembered retired example reopens as its replacement", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("diagrams.lastCanvas.v1", "keda-render-workers"));
    await page.goto("./?view=canvas");
    await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", "autoscaling-basics");
    await expect(page.getByTestId("node-render-workers")).toBeVisible();
  });

  test("edits kept under a retired example become one of your diagrams", async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        "diagrams.autosave.v1:iot-telemetry",
        JSON.stringify({
          format: "diagrams/v1",
          title: "My plant telemetry",
          nodes: [{ id: "kept", stencil: "generic.service", label: "Kept", x: 0, y: 0 }],
          edges: [],
        }),
      ),
    );
    await page.goto("./?view=canvas&example=iot-telemetry");
    await expect(page.getByTestId("example-picker")).toHaveAttribute("data-diagram-slug", "ev-charging-network");
    await page.getByTestId("example-picker").click();
    const mine = page.getByTestId(/^picker-option-my-.*(?<!-title)$/).filter({ hasText: "My plant telemetry" });
    await expect(mine).toHaveCount(1);
  });
});

test("the start card features the Black Friday platform among its examples", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByTestId("start-example-black-friday-commerce")).toBeVisible();
  await expect(page.getByTestId("start-example-aws-serverless-orders")).toHaveCount(0);
});

for (const locale of ["en", "ar"]) {
  test(`held discovery preserves gallery query, arrows and trigger focus in ${locale}`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), locale);
    const pattern = chunk("ExampleDetails", "src/examples/ExampleDetails.tsx");
    const held = await holdChunk(page, pattern);
    try {
      await gotoCanvas(page, "kafka-order-pipeline");
      await page.getByTestId("example-picker").click();
      await page.getByTestId("picker-browse-examples").click();
      await expect.poll(held.requested).toBe(true);
      const search = page.getByTestId("examples-search");
      await search.fill("kafka order");
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).direction)).toBe(
        locale === "ar" ? "rtl" : "ltr",
      );
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(search).toBeFocused();
      await releaseAndEvaluate(page, pattern, held.release);
      await expect(search).toHaveValue("kafka order");
      await expect(search).toBeFocused();
      const open = page.getByTestId("example-open-kafka-order-pipeline");
      await open.focus();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByTestId("example-run-kafka-order-pipeline")).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(open).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("example-picker")).toBeFocused();
    } finally {
      held.release();
    }
  });
}

test("held discovery allows eager picker/start activation and late completion leaves the diagram alone", async ({
  page,
}) => {
  await page.addInitScript(
    (diagram) => localStorage.setItem("diagrams.autosave.v1:rag-assistant", JSON.stringify(diagram)),
    JSON.parse(readFileSync("src/examples/rag-assistant.json", "utf8")),
  );
  const pattern = chunk("ExampleDetails", "src/examples/ExampleDetails.tsx");
  const held = await holdChunk(page, pattern);
  try {
    await gotoCanvas(page, "kafka-order-pipeline");
    await page.getByTestId("example-picker").click();
    await page.getByTestId("picker-browse-examples").click();
    await expect.poll(held.requested).toBe(true);
    await page.keyboard.press("Escape");
    await page.getByTestId("example-picker").click();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await expect(page.getByTestId("picker-new")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByTestId("start-example-rag-assistant").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("diagram-title")).toHaveText("RAG support assistant");
    await waitForStableViewport(page);
    const example = publicExamples.find((example) => example.slug === "rag-assistant");
    if (!example) throw new Error("Missing public RAG example");
    const nodeId = example.nodeIds[0];
    await page.getByTestId(`node-${nodeId}`).click();
    await waitForSelectionSettled(page);
    await expect(page.getByTestId(`grow-chip-${nodeId}`)).toBeVisible();
    await page.getByTestId("example-picker").focus();
    const before = await savedDiagram(page);
    const viewport = await viewportTransform(page);
    await releaseAndEvaluate(page, pattern, held.release);
    await expect(page.getByTestId("examples-dialog")).toHaveCount(0);
    await expect(page.getByTestId("example-picker")).toBeFocused();
    expect(await savedDiagram(page)).toEqual(before);
    expect(await viewportTransform(page)).toEqual(viewport);
    await expect(page.getByTestId(`grow-chip-${nodeId}`)).toBeVisible();
  } finally {
    held.release();
  }
});
