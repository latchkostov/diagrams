import type { Page } from "@playwright/test";
import {
  expect,
  expectNoErrors,
  gotoCanvas,
  goToNode,
  savedDiagram,
  STORAGE_KEYS,
  test,
  waitForCameraIdle,
} from "./fixtures";
import { openHtmlExport } from "./html-export-dialog";
import { encodeShare } from "../../src/interop/share";
import { messageTypesFixture } from "../../src/lab/messageTypesFixture";
import type { DiagramFile } from "../../src/model/types";

// Getting to what's inside a collapsed boundary: from Checks, Ctrl+K, the keyboard and the pointer.

/** Orders holds a part of its own, with a queue that has no dead-letter queue. Everything is collapsed. */
const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", tone: "aws", x: 300, y: 0, width: 1700, height: 500, collapsed: true },
    { id: "work", label: "Work", tone: "neutral", group: "orders", x: 800, y: 80, width: 1100, height: 300 },
    { id: "mail", label: "Mail", tone: "aws", x: 2300, y: 0, width: 700, height: 500, collapsed: true },
  ].map((g) => (g.id === "work" ? { ...g, collapsed: true } : g)) as DiagramFile["groups"],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200 },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 900, y: 200, group: "work" },
    { id: "worker", stencil: "service.node", label: "Worker", x: 1500, y: 200, group: "work" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "Log", x: 2400, y: 300, group: "mail" },
  ],
  edges: [
    { id: "w-a", from: "web", to: "api", kind: "sync" },
    { id: "a-j", from: "api", to: "jobs" },
    { id: "j-w", from: "jobs", to: "worker" },
    { id: "w-s", from: "worker", to: "sender", label: "Shipped" },
    { id: "w-l", from: "worker", to: "log" },
  ],
};
const FINDING = "dead-letter:jobs";
const cards = (page: Page) => page.locator('[data-testid^="summary-card-"]');
const open = async (page: Page, d = shop, count = 2) => {
  await page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + "aws-serverless-orders",
    d,
  });
  await gotoCanvas(page, "aws-serverless-orders");
  await expect(cards(page)).toHaveCount(count);
  await waitForCameraIdle(page);
};
const flowNode = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

let errors: string[];
const watch = (page: Page) => {
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
};
test.beforeEach(({ page }) => {
  errors = [];
  watch(page);
});
test.afterEach(() => expectNoErrors(errors));

for (const [from, testId] of [
  ["a finding", `check-select-${FINDING}`],
  ["a finding's component", `check-element-jobs`],
])
  test(`${from} in a card inside a card opens both, and selects it`, async ({ page }) => {
    await open(page);
    await page.getByTestId("checks-count").click();
    await page.getByTestId(testId).click();
    await expect(flowNode(page, "jobs")).toHaveClass(/selected/);
    await expect(page.getByTestId("node-jobs")).toBeInViewport();
    // The other card isn't in the way.
    await expect(page.getByTestId("summary-card-mail")).toBeAttached();
  });

test("Ctrl+K goes to a component in a card, and the keyboard goes on from it", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("Worker");
  await page.keyboard.press("Enter");
  await expect(flowNode(page, "worker")).toHaveClass(/selected/);
  await expect(page.getByTestId("node-worker")).toBeInViewport();
  await waitForCameraIdle(page);
  await expect(flowNode(page, "worker")).toBeFocused();
});

/** Tab to the card's button and press it, as someone without a pointer does. */
const expandByKeyboard = async (page: Page) => {
  const expand = page.getByTestId("summary-expand-mail");
  for (let i = 0; i < 40 && !(await expand.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(expand).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("node-sender")).toBeVisible();
};

test("the keyboard opens a card in an embed", async ({ page }) => {
  await page.goto(`./?embed=1#d=${await encodeShare(shop)}`);
  await expect(cards(page)).toHaveCount(2);
  await expandByKeyboard(page);
});

test("the keyboard opens a card while presenting", async ({ page }) => {
  await open(page);
  await page.getByTestId("present-toggle").click();
  await expect(cards(page)).toHaveCount(2);
  await expandByKeyboard(page);
});

test("the keyboard opens a card in an Interactive HTML file, offline", async ({ page, context }, info) => {
  await open(page);
  await openHtmlExport(page);
  const download = page.waitForEvent("download");
  await page.getByTestId("html-export-download").click();
  const file = info.outputPath("shop.html");
  await (await download).saveAs(file);
  // The app may still be loading something in the background. Only the file has to do without a network.
  const own = await context.newPage();
  watch(own);
  await page.close();
  await context.setOffline(true);
  await own.goto(`file://${file.replaceAll("\\", "/")}`);
  await expect(cards(own)).toHaveCount(2);
  await expandByKeyboard(own);
});

const ROLLED = "rolled:group:orders>group:mail:async";
/** A point on the screen this far along a drawn line. */
const along = (page: Page, id: string, share: number) =>
  page.getByTestId(`connection-stroke-${id}`).evaluate((el, share) => {
    const line = el as SVGPathElement;
    const m = line.getScreenCTM();
    if (!m) throw new Error("not drawn");
    const p = line.getPointAtLength(line.getTotalLength() * share).matrixTransform(m);
    return { x: p.x, y: p.y };
  }, share);
const middleOf = async (page: Page, testId: string) => {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) throw new Error(testId);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** Rests the pointer there, coming from beside it, and reads what appears. */
const rest = async (page: Page, { x, y }: { x: number; y: number }) => {
  await page.mouse.move(x, y + 60);
  await page.mouse.move(x, y, { steps: 3 });
  return page.getByTestId("summary-line-tip");
};

test("resting on a rolled-up line says what it stands for, at any zoom, on the line and on its words", async ({
  page,
}) => {
  const names = "2 connections\nShipped\nWorker → Log";
  const text = (at: { x: number; y: number }) => rest(page, at).then((tip) => tip.evaluate((el) => el.textContent));
  await open(page);
  expect(await text(await middleOf(page, `edge-label-${ROLLED}`))).toBe(names);
  expect(await text(await along(page, ROLLED, 0.1))).toBe(names);
  await page.mouse.move(5, 300);
  await expect(page.getByTestId("summary-line-tip")).toHaveCount(0);
  await page.setViewportSize({ width: 700, height: 600 });
  await page.keyboard.press("Shift+Digit1");
  await waitForCameraIdle(page);
  await expect(page.locator("[data-low-zoom]")).toHaveCount(1);
  // A summary's lines stay stronger than a whole diagram's at this size.
  await expect(page.getByTestId(`connection-stroke-${ROLLED}`)).toHaveCSS("stroke-width", "2px");
  expect(await text(await along(page, ROLLED, 0.3))).toBe(names);
});

test("a rolled-up line of deny rules names them", async ({ page }) => {
  const props = { deny: true };
  await open(page, { ...shop, edges: shop.edges.map((e) => (e.from === "worker" ? { ...e, props } : e)) });
  const tip = await rest(page, await along(page, "rolled:group:orders>group:mail:deny", 0.7));
  await expect(tip).toContainText("Shipped");
  await expect(tip).toContainText("Worker → Log");
});

test("a connection's message types come through what a card hides", async ({ page }) => {
  const d = messageTypesFixture();
  d.groups = [{ id: "people", label: "People", x: 0, y: 40, width: 300, height: 180, collapsed: true }];
  d.nodes[0].group = "people";
  await open(page, d, 1);
  const label = page.getByTestId("edge-label-send");
  await label.hover();
  await expect(label).toHaveAttribute("title", /Message types: Send, Callback/);
});

for (const on of ["line", "words"] as const)
  test(`a gesture starts on a rolled-up line's ${on} as it does beside it`, async ({ page }) => {
    await open(page);
    const at = () => (on === "line" ? along(page, ROLLED, 0.1) : middleOf(page, `edge-label-${ROLLED}`));
    const drag = async (during?: () => Promise<void>) => {
      const { x, y } = await at();
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y + 90, { steps: 6 });
      await during?.();
      await page.mouse.up();
      await waitForCameraIdle(page);
    };
    const card = () => middleOf(page, "summary-card-orders");
    await drag(() => expect(page.locator(".react-flow__selection")).toBeVisible());

    const before = await card();
    await page.keyboard.down("Space");
    await drag();
    await page.keyboard.up("Space");
    const panned = await card();
    expect(panned.x - before.x).toBeGreaterThan(40);
    expect(panned.y - before.y).toBeGreaterThan(60);

    await page.getByTestId("present-toggle").click();
    await waitForCameraIdle(page);
    const presented = await card();
    await drag();
    expect((await card()).y - presented.y).toBeGreaterThan(60);
  });

const NOTE = "One\nTwo\nThree\nFour\nFive\nSix\nSeven\nEight";
const withNote: DiagramFile = {
  ...shop,
  annotations: [{ id: "note", kind: "note", text: "Short", x: 3300, y: 200, width: 180, height: 80 }],
};
const savedNote = async (page: Page) => (await savedDiagram(page)).annotations?.find((a) => a.id === "note");

for (const where of ["on the canvas", "in Properties"])
  test(`a longer note typed ${where} is kept, and only grows`, async ({ page }) => {
    await open(page, withNote);
    if (where === "on the canvas") {
      await page.getByTestId("annotation-note").dblclick();
      await page.getByTestId("annotation-editor").fill(NOTE);
      await page.keyboard.press("ControlOrMeta+Enter");
    } else {
      await page.getByTestId("annotation-note").click();
      await page.getByTestId("inspector-field-text").fill(NOTE);
    }
    await expect.poll(async () => (await savedNote(page))?.text).toBe(NOTE);
    await expect.poll(async () => (await savedNote(page))?.height).toBeGreaterThan(120);
    expect(await savedNote(page)).toMatchObject({ x: 3300, y: 200, width: 180 });
    await expect(cards(page)).toHaveCount(2);
    await expect(page.getByTestId("toast-expand-all")).toHaveCount(0);
  });

test("the keyboard follows a line that goes both ways from either end, and selects nothing by it", async ({ page }) => {
  const depends = (id: string, from: string, to: string) => ({ id, from, to, relation: "depends" as const });
  await open(page, {
    ...shop,
    edges: [depends("d1", "api", "sender"), depends("d2", "worker", "log"), depends("d3", "sender", "api")],
  });
  const line = page.locator('.react-flow__edge[data-id="rolled:group:mail>group:orders:needs"]');
  const said = page.getByTestId("canvas-announce");
  const stroke = page.getByTestId("connection-stroke-rolled:group:mail>group:orders:needs");
  // Before anything is selected: a selected card's lines stand out too.
  const plain = await stroke.evaluate((el) => getComputedStyle(el).stroke);
  const sentence = /“(Orders|Mail)” and “(Orders|Mail)” depend on each other: 3 connections/;
  for (const [card, other, arrow] of [
    ["orders", "mail", "ArrowRight"],
    ["mail", "orders", "ArrowLeft"],
  ]) {
    await page.getByTestId(`summary-name-${card}`).click();
    for (const [key, where] of [
      ["]", "Outgoing 1 of 1"],
      ["[", "Incoming 1 of 1"],
    ]) {
      await page.keyboard.press(`ControlOrMeta+Alt+${key}`);
      await expect(said).toContainText(sentence);
      await expect(said).toContainText(where);
      await expect(line).toBeFocused();
      await expect(stroke).not.toHaveCSS("stroke", plain);
      await expect(line).not.toHaveClass(/selected/);
    }
    // On to the card at the other end.
    await page.keyboard.press(`ControlOrMeta+Alt+${arrow}`);
    await expect(flowNode(page, `group:${other}`)).toBeFocused();
    await expect(said).toContainText("1 out, 1 in");
  }
});

test("Ctrl+K in Live goes to a component in a card, and it stays open after", async ({ page }) => {
  await open(page);
  await page.keyboard.press("l");
  await expect(page.getByTestId("live-controls")).toBeVisible();
  await expect(cards(page)).toHaveCount(2);
  await goToNode(page, "api");
  await expect(page.getByTestId("node-api")).toBeInViewport();
  await expect(flowNode(page, "api")).toHaveClass(/selected/);
  await expect(page.getByTestId("summary-card-orders")).toHaveCount(0);
  await expect(page.getByTestId("summary-card-mail")).toBeAttached();
  await page.keyboard.press("l");
  await expect(page.getByTestId("live-controls")).toHaveCount(0);
  await expect(page.getByTestId("node-api")).toBeVisible();
});

test("a card reads right to left in Hebrew, and the diagram isn't mirrored", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "he"));
  await open(page);
  const card = page.getByTestId("summary-card-orders");
  await expect(card).toHaveCSS("direction", "rtl");
  const [box, name, button, other] = await Promise.all(
    ["summary-card-orders", "summary-name-orders", "summary-expand-orders", "summary-card-mail"].map(async (id) => {
      const b = await page.getByTestId(id).boundingBox();
      if (!b) throw new Error(id);
      return b;
    }),
  );
  expect(Math.abs(button.x + button.width / 2 - box.x)).toBeLessThan(3);
  expect(name.x + name.width).toBeGreaterThan(box.x + box.width / 2);
  expect(other.x).toBeGreaterThan(box.x + box.width);
});
