import { SKILL_FOLDER } from "./skill-folder";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { callTool, installFakeModelContext, openAdvanced, toolNames } from "./ai-helpers";
import {
  expect,
  expectNoErrors,
  gotoCanvas,
  pageLoadTimeout,
  savedDiagram,
  STORAGE_KEYS,
  test,
  waitForCameraIdle,
} from "./fixtures";
import type { DiagramFile } from "../../src/model/types";

// What Checks, What breaks first?, agents and the skill's viewer do with a collapsed boundary.

/** Web → Orders (API → Jobs → Worker, and its database) → Mail (Sender, Log). Mail's Log reads Orders' database. */
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", tone: "aws", x: 300, y: 0, width: 1700, height: 600, collapsed: true },
    { id: "mail", label: "Mail", tone: "k8s", x: 2300, y: 0, width: 700, height: 600, collapsed: true },
  ],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200, props: { ratePerSec: 20 } },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 900, y: 200, group: "orders" },
    { id: "worker", stencil: "service.node", label: "Worker", x: 1500, y: 100, group: "orders" },
    { id: "db", stencil: "postgres", label: "Orders DB", x: 1500, y: 400, group: "orders" },
    { id: "sender", stencil: "service.node", label: "Worker", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "Log", x: 2400, y: 400, group: "mail" },
    { id: "bounces", stencil: "aws.sqs", label: "Bounces", x: 2700, y: 100, group: "mail" },
  ],
  edges: [
    { id: "w-a", from: "web", to: "api", kind: "sync" },
    { id: "a-j", from: "api", to: "jobs", kind: "async" },
    { id: "a-d", from: "api", to: "db", kind: "sync" },
    { id: "j-w", from: "jobs", to: "worker", kind: "async" },
    { id: "w-s", from: "worker", to: "sender", kind: "async" },
    { id: "s-b", from: "sender", to: "bounces", kind: "async" },
    { id: "w-l", from: "worker", to: "log", kind: "async" },
    { id: "l-d", from: "log", to: "db", kind: "sync" },
    { id: "s-d", from: "sender", to: "db", kind: "sync" },
  ],
};
const SLUG = "aws-serverless-orders";
const boxOf = async (at: Locator) => {
  const box = await at.boundingBox();
  if (!box) throw new Error("not on screen");
  return box;
};
const cards = (page: Page) => page.locator('[data-testid^="summary-card-"]');
const card = (page: Page, id: string) => page.getByTestId(`summary-card-${id}`);
const mark = (page: Page, id: string) => page.getByTestId(`check-count-${id}`);
const open = async (page: Page, count = 2, d = shop) => {
  await page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + SLUG,
    d,
  });
  await gotoCanvas(page, SLUG);
  await expect(cards(page)).toHaveCount(count);
  await waitForCameraIdle(page);
};
const openChecks = async (page: Page) => {
  await page.getByTestId("checks-count").click();
  await expect(page.getByTestId("checks-card")).toBeVisible({ timeout: pageLoadTimeout() });
};
const rows = (page: Page) =>
  page
    .getByTestId("checks-card")
    .getByTestId(/^check-row-/)
    .evaluateAll((all) => all.map((el) => el.getAttribute("data-testid")));

let errors: string[];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
});
test.afterEach(() => expectNoErrors(errors));

test("a card counts what Checks found inside it, and shows only that when it's asked", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("check-markers")).toHaveCount(0);
  await openChecks(page);
  const all = await rows(page);
  await expect(mark(page, "group:orders")).toBeVisible();
  await expect(mark(page, "group:orders")).toHaveAccessibleName(/^\d+ findings? in Orders: /);
  // It covers neither the name nor the way in.
  const [badge, name, expand] = await Promise.all(
    [
      mark(page, "group:orders"),
      page.getByTestId("summary-name-orders"),
      page.getByTestId("summary-expand-orders"),
    ].map(boxOf),
  );
  expect(badge.y + badge.height).toBeLessThanOrEqual(name.y + 1);
  expect(badge.x + badge.width).toBeLessThan(expand.x);

  await mark(page, "group:orders").click();
  await expect(page.getByTestId("checks-filter")).toContainText("Orders");
  const inside = await rows(page);
  expect(inside.length).toBeGreaterThan(0);
  expect(inside.length).toBeLessThan(all.length);
  await expect(card(page, "orders")).toBeVisible();

  // The same findings, collapsed or not.
  await page.getByTestId("checks-clear-filter").click();
  await page.getByTestId("summary-expand-orders").click();
  await expect(page.getByTestId("node-jobs")).toBeVisible();
  await expect(mark(page, "group:orders")).toHaveCount(0);
  await expect(page.getByTestId("check-marker-jobs")).toBeVisible();
  expect(await rows(page)).toEqual(all);
});

test("a card's filter keeps up: what comes back shows, its name follows, and opening the card changes nothing", async ({
  page,
}) => {
  await open(page);
  await openChecks(page);
  const says = async () => parseInt((await mark(page, "group:orders").getAttribute("aria-label")) ?? "", 10);
  await mark(page, "group:orders").click();
  const before = await rows(page);
  expect(await says()).toBe(before.length);

  const id = (before[0] ?? "").replace("check-row-", "");
  await page.getByTestId(`check-more-${id}`).click();
  await page.getByTestId(`check-ignore-${id}`).click();
  await page.getByTestId(`check-ignore-confirm-${id}`).click();
  await expect.poll(() => rows(page)).toEqual(before.slice(1));
  // Filtered again without it: that's the list it comes back to.
  await page.getByTestId("checks-clear-filter").click();
  await mark(page, "group:orders").click();
  await expect.poll(() => rows(page)).toEqual(before.slice(1));
  await page.getByTestId("checks-ignored-toggle").click();
  await page.getByTestId(`check-unignore-${id}`).click();
  await expect.poll(() => rows(page)).toEqual(before);
  await expect.poll(says).toBe(before.length);

  await page.getByTestId("summary-expand-orders").click();
  await expect(page.getByTestId("node-jobs")).toBeVisible();
  await expect(page.getByTestId("checks-filter")).toContainText("Orders");
  expect(await rows(page)).toEqual(before);
});

test("Live's trouble has the card to itself", async ({ page }) => {
  await open(page);
  await openChecks(page);
  await expect(mark(page, "group:orders")).toBeVisible();
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-controls")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("check-markers")).toHaveCount(0);
});

test("What breaks first? says which boundary a hidden component is in, and opens it", async ({ page }) => {
  await open(page);
  await openChecks(page);
  await page.getByTestId("checks-breaks-run").click();
  await expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-status", "done", {
    timeout: pageLoadTimeout(),
  });
  const api = page.getByTestId("checks-breaks-head-api");
  await expect(api).toContainText(/API\u2069?, in \u2068?Orders/);
  await api.click();
  await expect(page.getByTestId("node-api")).toBeInViewport();
  await expect(card(page, "orders")).toHaveCount(0);
  await expect(card(page, "mail")).toBeVisible();
  // On the canvas now, its name is enough. Two are called Worker, so those still say where they are.
  await expect(api).not.toContainText(", in");
  await expect(page.getByTestId("checks-breaks-head-worker")).toContainText(", in");
});

test.describe("an agent", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeModelContext(page);
    await open(page);
    await expect.poll(() => toolNames(page)).toContain("edit_diagram");
  });
  const edit = async (page: Page, ...ops: object[]) => {
    const reply = await callTool(page, "edit_diagram", { ops });
    expect(reply.isError, reply.text).toBe(false);
    return JSON.parse(reply.text) as { summary: string; undo?: string; results: { id: string }[] };
  };

  test("reads what's collapsed, and opens the boundary it changes", async ({ page }) => {
    expect((await callTool(page, "describe_diagram")).text).toContain('boundary "orders" "Orders" (aws, collapsed)');
    const { results } = await edit(page, { op: "add_node", kind: "Redis", label: "Cache", in: "Orders" });
    await expect(card(page, "orders")).toHaveCount(0);
    await expect(page.getByTestId(`node-${results[0].id}`)).toBeVisible();
    await expect(card(page, "mail")).toBeVisible();
    expect((await callTool(page, "describe_diagram")).text).toContain('boundary "orders" "Orders" (aws):');
  });

  test("changes something inside and keeps the card: the card is what's pointed at", async ({ page }) => {
    const reply = await edit(
      page,
      { op: "update", target: "jobs", label: "Job queue" },
      { op: "update", target: "Orders", collapsed: true },
    );
    expect(reply).toMatchObject({ summary: "1 changed", undo: expect.any(String) });
    await expect(page.getByTestId("toast")).toContainText("AI: 1 changed");
    await expect(card(page, "orders")).toBeVisible();
    await expect(card(page, "orders").locator("xpath=ancestor::*[@data-id]")).toHaveCSS("animation-name", /ai-flash/);
  });

  test("collapses and expands without an Undo step, and it's saved", async ({ page }) => {
    const reply = await edit(
      page,
      { op: "update", target: "Orders", collapsed: false },
      { op: "update", target: "Mail", collapsed: false },
    );
    expect(reply.summary).toBe("2 boundaries expanded");
    expect(reply.undo).toBeUndefined();
    await expect(cards(page)).toHaveCount(0);
    await expect(page.getByTestId("toast")).toContainText("AI: 2 boundaries expanded");
    await expect(page.getByTestId("ai-toast-undo")).toHaveCount(0);
    await expect(page.getByTestId("undo-button")).toBeDisabled();
    // With a change of its own to save.
    await edit(page, { op: "update", target: "log", label: "Mail log" });
    await edit(page, { op: "update", target: "Mail", collapsed: true });
    await expect(card(page, "mail")).toBeVisible();
    await expect
      .poll(async () => (await savedDiagram(page)).groups?.filter((g) => g.collapsed).map((g) => g.id))
      .toEqual(["mail"]);
  });
});

test("a pasted reply can collapse a boundary", async ({ page }) => {
  await open(page);
  await openAdvanced(page);
  await page.getByTestId("ai-reply").fill('[{ "op": "update", "target": "Orders", "collapsed": false }]');
  await page.getByTestId("ai-apply").click();
  await expect(card(page, "orders")).toHaveCount(0);
  await expect(card(page, "mail")).toBeVisible();
});

test("a pasted reply that can't collapse a boundary says why", async ({ page }) => {
  const later = { id: "later", label: "Later", x: 0, y: 1500, width: 400, height: 300 };
  await open(page, 2, { ...shop, groups: [...(shop.groups ?? []), later] });
  await openAdvanced(page);
  await page.getByTestId("ai-reply").fill('[{ "op": "update", "target": "Later", "collapsed": true }]');
  await page.getByTestId("ai-apply").click();
  await expect(page.getByTestId("ai-error")).toContainText("has nothing in it, so it can't be collapsed");
});

test("a file the skill makes opens on its cards and can expand, offline", async ({ page, context }, info) => {
  const script = (name: string, ...args: string[]) => {
    const at = join(SKILL_FOLDER, "scripts", name);
    const r = spawnSync(process.execPath, [at, ...args], { encoding: "utf8" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    return r.stdout;
  };
  const source = info.outputPath("shop.diagram.json");
  // As an agent writes it: no positions.
  const bare = {
    ...shop,
    groups: shop.groups?.map(({ id, label, tone, collapsed }) => ({ id, label, tone, collapsed })),
    nodes: shop.nodes.map((n) => ({ ...n, x: undefined, y: undefined })),
  };
  writeFileSync(source, JSON.stringify(bare));
  script("layout.mjs", source);
  expect((JSON.parse(readFileSync(source, "utf8")) as DiagramFile).groups?.map((g) => g.collapsed)).toEqual([
    true,
    true,
  ]);
  script("validate.mjs", source);
  const made = script("export-html.mjs", source, "--out", info.outputPath("out"));
  const file = made.split("\n")[0].replace(/ \([\d,]+ kB.*$/, "");
  await context.setOffline(true);
  await page.goto(pathToFileURL(file).href);
  await expect(cards(page)).toHaveCount(2);
  await page.getByTestId("summary-expand-orders").click();
  await expect(page.getByTestId("node-jobs")).toBeVisible();
  await expect(cards(page)).toHaveCount(1);
});
