import type { Page } from "@playwright/test";
import { expect, pageLoadTimeout, waitForHtmlTemplate } from "./fixtures";

export async function openHtmlExport(page: Page, visible?: () => void) {
  const template = waitForHtmlTemplate(page);
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-more-formats").click();
  await expect(page.getByTestId("file-more-formats-menu")).toBeVisible();
  await page.getByTestId("export-html").click();
  // The dialog itself is lazy, independently of the viewer template below.
  await expect(page.getByTestId("html-export-dialog")).toBeVisible({ timeout: pageLoadTimeout() });
  visible?.();
  await template;
}
