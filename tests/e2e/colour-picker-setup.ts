import type { Page } from "@playwright/test";

/** The independently lazy planning section and description insert tall fields above Colour. */
export async function openBackgroundPicker(page: Page) {
  await page.getByTestId("inspector-toggle").click();
  // A successful pointer action can land above Colour if either lazy section arrives after hit-testing.
  await page.getByTestId("planning-model").waitFor({ state: "visible" });
  await page.getByTestId("inspector-field-description").waitFor({ state: "visible" });
  await page.getByTestId("inspector-diagram-color-custom-btn").click();
}
