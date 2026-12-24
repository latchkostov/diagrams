import type { Locator, Page } from "@playwright/test";
import { faultDrillFixture } from "../../src/lab/faultDrillFixture";
import { pseudoText } from "../../src/i18n/pseudo";
import { expect, expectNoErrors, gotoCanvas, gotoLive, STORAGE_KEYS, test, waitForStableViewport } from "./fixtures";

// Text already on screen follows a language change: everything here once kept the language it was first shown in.

const SLUG = "blocking-call";
/** Fault drills, plus a config dependency, a deny rule and a topic nobody reads. */
function diagram() {
  const d = faultDrillFixture();
  d.nodes.push(
    { id: "settings", stencil: "azure.app-config", label: "Settings", x: 1000, y: 90 },
    { id: "firewall", stencil: "generic.ngfw", label: "Firewall", x: 1000, y: 230 },
    { id: "events", stencil: "azure.service-bus.topic", label: "Events", x: 1000, y: 370 },
  );
  d.edges.push(
    { id: "config", from: "worker", to: "settings", relation: "config" },
    { id: "denied", from: "firewall", to: "store", kind: "sync", props: { deny: true } },
    { id: "publish", from: "worker", to: "events", label: "Order placed" },
  );
  return d;
}

test.beforeEach(({ page }) =>
  page.addInitScript(
    ({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, value);
    },
    { key: STORAGE_KEYS.autosavePrefix + SLUG, value: JSON.stringify(diagram()) },
  ),
);

async function chooseLanguage(page: Page, code: string) {
  await page.getByTestId("view-button").click();
  await page.getByTestId("view-language").click();
  await page.getByTestId(`language-option-${code}`).click();
  await expect(page.getByTestId(`language-option-${code}`)).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("language-done").click();
}
const title = (edge: Locator) => edge.evaluate((el) => el.querySelector("title")?.textContent);

test("the canvas: a dependency's tooltip, a deny rule's, the list of dependencies and a selection's findings", async ({
  page,
  consoleErrors,
}) => {
  await gotoCanvas(page, SLUG);
  await waitForStableViewport(page);
  await page.getByTestId("node-events").click();
  const findings = page.getByTestId("inspector-findings");
  await expect(findings).toHaveAccessibleName("Checks");
  await expect.poll(() => title(page.getByTestId("edge-config"))).toContain("Config · reads config");
  await expect.poll(() => title(page.getByTestId("edge-denied"))).toContain("Firewall rule: deny");
  await chooseLanguage(page, "en-XA");
  await expect.poll(() => title(page.getByTestId("edge-config"))).toContain(pseudoText("Config · reads config"));
  await expect.poll(() => title(page.getByTestId("edge-denied"))).toContain(pseudoText("Firewall rule: deny"));
  await expect(findings).toHaveAccessibleName(new RegExp(pseudoText("Checks")));
  await page.getByTestId("view-button").click();
  await page.getByTestId("dependencies-toggle").click();
  await page.keyboard.press("Escape");
  const pips = page.getByTestId("node-pips-worker");
  await expect(pips).toHaveAccessibleName(new RegExp(pseudoText("dependencies")));
  await chooseLanguage(page, "en");
  await expect(pips).toHaveAccessibleName("Show dependencies");
  await expect(findings).toHaveAccessibleName("Checks");
  expectNoErrors(consoleErrors);
});

test("Live: the simulation editor's problems and a fault on the timeline, paused", async ({ page, consoleErrors }) => {
  await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&paused=1&sim=drill`);
  const marker = page.getByTestId("live-marker-0");
  await expect(marker).toHaveAccessibleName(/Zone outage: Zone b/);
  await page.getByTestId("live-more").click();
  await page.getByTestId("live-edit-sims").click();
  await page.getByTestId("sim-panel-title").fill("");
  const invalid = page.getByTestId("sim-panel-invalid");
  const warnings = page.getByTestId("sim-panel-warnings");
  const english = [await invalid.innerText(), await warnings.innerText()];
  for (const text of english) expect(text).toMatch(/[a-z]{3}/);
  await chooseLanguage(page, "en-XA");
  await expect(marker).toHaveAccessibleName(new RegExp(pseudoText("Zone outage")));
  for (const shown of [invalid, warnings]) {
    await expect(shown).toContainText("[");
    await expect(shown).not.toContainText(/\b(the|needs?|a title)\b/);
  }
  await chooseLanguage(page, "en");
  await expect(marker).toHaveAccessibleName(/Zone outage: Zone b/);
  await expect(invalid).toHaveText(english[0], { useInnerText: true });
  await expect(warnings).toHaveText(english[1], { useInnerText: true });
  expectNoErrors(consoleErrors);
});

test("Live: the trouble callout is translated, but isn't news again, and stays dismissed", async ({
  page,
  consoleErrors,
}) => {
  await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&paused=1&sim=drill`);
  await page.getByTestId("live-play").click();
  const callout = page.getByTestId("trouble-callout");
  await expect(callout).toBeVisible();
  await page.getByTestId("live-play").click();
  const announced = page.getByTestId("trouble-announce");
  const said = await announced.innerText();
  expect(said).toMatch(/[a-z]{3}/);
  await chooseLanguage(page, "en-XA");
  await expect(callout).toContainText("[");
  await expect(announced).toHaveText(said);
  // One notice for each of the zone's two services.
  for (const left of [1, 0]) {
    await page.getByTestId("trouble-dismiss").click();
    await expect(callout).toHaveCount(left);
  }
  await chooseLanguage(page, "en");
  await expect(page.getByTestId("live-play")).toHaveAccessibleName(/Play/);
  await expect(callout).toHaveCount(0);
  expectNoErrors(consoleErrors);
});
