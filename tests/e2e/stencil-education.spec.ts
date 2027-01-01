import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import en from "../../src/i18n/en";
import { catalogRequest as catalog } from "../../scripts/e2e-catalog";
import { holdChunk } from "./chunk";
import {
  expect,
  fitDiagram,
  gotoCanvas,
  goToNode,
  openLibrary,
  setTheme,
  STORAGE_KEYS,
  test,
  waitForStableViewport,
} from "./fixtures";
import type { DiagramFile } from "../../src/model/types";

const SHOTS_DIR = process.env.STENCIL_EDUCATION_SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: false, animations: "disabled" });
};

/** Twelve different stencils, with the guide each one shows. */
const DOZEN = [
  { id: "aws.kinesis", key: "awsKinesis", label: "Kinesis" },
  { id: "gcp.pubsub", key: "gcpPubsub", label: "Pub/Sub" },
  { id: "azure.service-bus.queue", key: "azureServiceBusQueue", label: "SB Queue" },
  { id: "rabbitmq.queue", key: "rabbitmqQueue", label: "Rabbit Queue" },
  { id: "aws.dynamodb", key: "awsDynamodb", label: "DynamoDB" },
  { id: "generic.vector-db", key: "vectorStore", label: "Vector DB" },
  { id: "generic.llm", key: "modelApi", label: "LLM API" },
  { id: "stripe", key: "stripeApi", label: "Stripe" },
  { id: "generic.ngfw", key: "ngfwAppliance", label: "NGFW" },
  { id: "generic.cdn", key: "edgeCdn", label: "Edge CDN" },
  { id: "vault", key: "secretStore", label: "Vault" },
  { id: "temporal", key: "workflowOrchestrator", label: "Temporal" },
] as const;

const dozenDiagram: DiagramFile = {
  format: "diagrams/v2",
  title: "Stencil education showcase",
  planning: { revision: "p4-w4" },
  nodes: DOZEN.map((item, i) => ({
    id: `n-${i}`,
    stencil: item.id,
    label: item.label,
    x: (i % 3) * 240,
    y: Math.floor(i / 3) * 140,
  })),
  edges: [],
};

const msg = (key: string, field: "does" | "limits" | "fix") =>
  en[`stencil.education.${key}.${field}` as keyof typeof en];

/** A stencil's own description, which its tile, tooltip and hover card keep. */
const description = (id: string) =>
  en[`stencil.${id.replace(/[.-](\w)/g, (_, c: string) => c.toUpperCase())}Description` as keyof typeof en];

/** Translated text of a guide that has its translations. */
const german = JSON.parse(readFileSync("src/i18n/locales/de.json", "utf8")) as Record<string, string>;

test("stencilAbout catalog loads only when About or a stencil drawer is opened", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("diagrams.locale", "de");
    localStorage.setItem("diagrams.inspector.open.v1", JSON.stringify({}));
  });
  const about = await holdChunk(page, catalog("de", "stencilAbout"));
  try {
    await gotoCanvas(page, "kafka-order-pipeline");
    await waitForStableViewport(page);
    await page.getByTestId("node-orders").click();
    await expect(page.getByTestId("inspector-section-node-about")).toBeVisible();
    await expect(page.getByTestId("inspector-section-node-about")).toHaveAttribute("aria-expanded", "false");
    expect(about.requested()).toBe(false);

    // Opening the Add rail only loads `stencils`, never `stencilAbout`.
    await openLibrary(page);
    await page.getByTestId("palette-search").fill("aws.dynamodb");
    await expect(page.getByTestId("palette-item-aws.dynamodb")).toBeVisible();
    expect(about.requested()).toBe(false);

    // Expanding About downloads `stencilAbout`.
    await page.getByTestId("inspector-section-node-about").click();
    await expect.poll(about.requested).toBe(true);
    about.release();
    await expect(page.getByTestId("inspector-about-content")).toBeVisible();
    await expect(page.getByTestId("inspector-about-limits")).toContainText(
      german["stencil.education.genericService.limits"],
    );
  } finally {
    about.release();
  }
});

test("the library drawer opens at once, and only its About section waits for the download", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "de"));
  const about = await holdChunk(page, catalog("de", "stencilAbout"));
  try {
    await page.goto("./?view=gallery");
    await page.getByTestId("gallery-search").fill("aws.sqs");
    await expect(page.getByTestId("stencil-tile-aws.sqs")).toBeVisible();
    expect(about.requested()).toBe(false);

    await page.getByTestId("stencil-tile-aws.sqs").click();
    await expect(page.getByTestId("stencil-drawer")).toBeFocused();
    await expect(page.getByTestId("drawer-copy-id")).toBeVisible();
    await expect(page.getByTestId("drawer-about-loading")).toHaveAttribute("aria-busy", "true");
    await expect.poll(about.requested).toBe(true);
    about.release();
    await expect(page.getByTestId("drawer-about-limits")).toContainText(german["stencil.education.awsSqs.limits"]);
  } finally {
    about.release();
  }
});

test("a failed About download leaves the rest of the drawer working, and Retry brings the guide", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "de"));
  const about = await holdChunk(page, catalog("de", "stencilAbout"));
  about.fail = true;
  await page.goto("./?view=gallery");
  await page.getByTestId("gallery-search").fill("aws.sqs");
  await page.getByTestId("stencil-tile-aws.sqs").click();
  await expect(page.getByTestId("drawer-about-loading")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("drawer-about-loading")).toContainText(german["fileDialog.loadFailed"]);
  await expect(page.getByTestId("drawer-add")).toBeEnabled();
  await page.getByTestId("drawer-about-retry").scrollIntoViewIfNeeded();
  await shot(page, "drawer-about-failed");

  about.fail = false;
  about.release();
  await page.getByTestId("drawer-about-retry").click();
  await expect(page.getByTestId("drawer-about-limits")).toContainText(german["stencil.education.awsSqs.limits"]);
});

test("a guide reads in its own direction in a right-to-left language", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "ar"));
  await page.goto("./?view=gallery");
  const limits = page.getByTestId("drawer-about-limits");
  const direction = () => limits.evaluate((el) => getComputedStyle(el.lastElementChild ?? el).direction);
  await page.getByTestId("gallery-search").fill("aws.sqs");
  await page.getByTestId("stencil-tile-aws.sqs").click();
  await expect(limits).toBeVisible();
  expect(await direction()).toBe("rtl");
  await shot(page, "drawer-ar-translated");
  // Text without a translation is English: its full stops belong at the end of the line.
  await limits.evaluate((el) => ((el.lastElementChild ?? el).textContent = "English text."));
  expect(await direction()).toBe("ltr");
});

test("the inspector and the drawer show a stencil's guide; tiles, tooltips and hover cards keep its own description", async ({
  page,
}) => {
  await page.addInitScript(
    ({ key, diagram }) => {
      localStorage.setItem(key, JSON.stringify(diagram));
      localStorage.setItem("diagrams.inspector.open.v1", JSON.stringify({ "node-about": true }));
    },
    { key: STORAGE_KEYS.autosavePrefix + "kafka-order-pipeline", diagram: dozenDiagram },
  );

  await gotoCanvas(page, "kafka-order-pipeline");
  await waitForStableViewport(page);

  // 1. Inspector About for all 12 entries (light theme).
  await page.getByTestId("node-n-0").click();
  await fitDiagram(page);
  for (let i = 0; i < DOZEN.length; i++) {
    const item = DOZEN[i];
    await page.getByTestId(`node-n-${i}`).click();
    await expect(page.getByTestId("inspector-about-does")).toContainText(msg(item.key, "does"));
    await expect(page.getByTestId("inspector-about-limits")).toContainText(msg(item.key, "limits"));
    await expect(page.getByTestId("inspector-about-fix")).toContainText(msg(item.key, "fix"));
    if (i === 0) {
      await page.getByTestId("inspector-about-content").scrollIntoViewIfNeeded();
      await shot(page, "inspector-about-light-kinesis");
    }
    if (i === 4) {
      await page.getByTestId("inspector-about-content").scrollIntoViewIfNeeded();
      await shot(page, "inspector-about-light-dynamodb");
    }
  }

  // 2. Edit-mode hover card.
  await page.getByTestId("node-n-7").hover();
  await expect(page.getByTestId("node-tooltip")).toContainText(description("stripe"));
  await shot(page, "hover-card-light-stripe");

  // 3. Palette tooltip.
  await openLibrary(page);
  for (const item of [DOZEN[0], DOZEN[4], DOZEN[6], DOZEN[10]]) {
    await page.getByTestId("palette-search").fill(item.id);
    const btn = page.getByTestId(`palette-item-${item.id}`);
    await expect(btn).toBeVisible();
    expect(await btn.getAttribute("title")).toContain(description(item.id));
  }
  await shot(page, "palette-light-vault");

  // 4. Dark theme inspector About + hover card.
  await page.keyboard.press("Escape");
  await setTheme(page, "dark");
  await page.getByTestId("node-n-6").click();
  await expect(page.getByTestId("inspector-about-limits")).toContainText(msg("modelApi", "limits"));
  await page.getByTestId("inspector-about-content").scrollIntoViewIfNeeded();
  await shot(page, "inspector-about-dark-llm");

  // 5. Library drawer in light and dark themes.
  await page.goto("./?view=gallery");
  for (const item of [DOZEN[1], DOZEN[5], DOZEN[8], DOZEN[11]]) {
    await page.getByTestId("gallery-search").fill(item.id);
    const tile = page.getByTestId(`stencil-tile-${item.id}`);
    await expect(tile).toContainText(description(item.id));
    await tile.click();
    await expect(page.getByTestId("drawer-about-does")).toContainText(msg(item.key, "does"));
    await expect(page.getByTestId("drawer-about-limits")).toContainText(msg(item.key, "limits"));
    await expect(page.getByTestId("drawer-about-fix")).toContainText(msg(item.key, "fix"));
    if (item.id === "gcp.pubsub") {
      await page.getByTestId("drawer-about-content").scrollIntoViewIfNeeded();
      await shot(page, "drawer-dark-pubsub");
    }
    await page.keyboard.press("Escape");
  }

  // Light theme gallery drawer screenshot.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    localStorage.setItem("diagrams.theme", "light");
  });
  await page.getByTestId("gallery-search").fill("generic.vector-db");
  await page.getByTestId("stencil-tile-generic.vector-db").click();
  await expect(page.getByTestId("drawer-about-content")).toBeVisible();
  await page.getByTestId("drawer-about-content").scrollIntoViewIfNeeded();
  await shot(page, "drawer-light-vector-db");
});

test("inspector About and library drawer read cleanly on a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(
    ({ key, diagram }) => {
      localStorage.setItem(key, JSON.stringify(diagram));
      localStorage.setItem("diagrams.inspector.open.v1", JSON.stringify({ "node-about": true }));
    },
    { key: STORAGE_KEYS.autosavePrefix + "kafka-order-pipeline", diagram: dozenDiagram },
  );

  await gotoCanvas(page, "kafka-order-pipeline");
  // A phone opens on the first card, and what is off the screen is hidden once the view has settled.
  await goToNode(page, "n-4");
  await page.getByTestId("node-n-4").click();
  await expect(page.getByTestId("inspector-about-limits")).toContainText(msg("awsDynamodb", "limits"));
  await page.getByTestId("inspector-about-content").scrollIntoViewIfNeeded();
  const inspBox = await page.getByTestId("inspector-about-content").boundingBox();
  expect(inspBox).toBeTruthy();
  if (inspBox) expect(inspBox.x + inspBox.width).toBeLessThanOrEqual(392);
  await shot(page, "phone-inspector-about-light");

  await page.goto("./?view=gallery");
  await page.getByTestId("gallery-search").fill("azure.service-bus.queue");
  await page.getByTestId("stencil-tile-azure.service-bus.queue").click();
  await expect(page.getByTestId("drawer-about-limits")).toContainText(msg("azureServiceBusQueue", "limits"));
  await page.getByTestId("drawer-about-content").scrollIntoViewIfNeeded();
  const drawerBox = await page.getByTestId("drawer-about-content").boundingBox();
  expect(drawerBox).toBeTruthy();
  if (drawerBox) expect(drawerBox.x + drawerBox.width).toBeLessThanOrEqual(392);
  await shot(page, "phone-drawer-about-light");
});
