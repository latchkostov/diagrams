import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect, expectNoErrors, pageLoadTimeout, savedCurrentDiagram, waitForAutosave } from "./fixtures";

// A Mermaid sequence diagram opens like a flowchart, by every door (docs/design-review/2027-01-01-mermaid-sequence.md).
// data-testid only.

const CHECKOUT = readFileSync("tests/parity/corpus/imports/sequence.mmd", "utf8");
const README = `# Shop\n\nHow an order is placed:\n\n\`\`\`mermaid\n${CHECKOUT}\`\`\`\n`;
const LEFT_OUT =
  "Left out: the order of the steps, 4 replies or repeated calls, 1 step inside one component, 1 loop, 1 condition, " +
  "1 note, 1 box, activation bars, and step numbers.";

async function expectCheckout(page: Page) {
  await expect(page.getByTestId("toast")).toContainText(LEFT_OUT, { timeout: pageLoadTimeout() });
  for (const id of ["Shopper", "Web", "API", "Q", "DB", "Worker", "Mail"])
    await expect(page.getByTestId(`node-${id}`)).toBeVisible();
  await waitForAutosave(page);
  const d = (await savedCurrentDiagram(page))!;
  expect(d.edges.map((e) => `${e.from} ${e.kind} ${e.to}: ${e.label}`)).toEqual([
    "Shopper sync Web: Press Buy",
    "Web sync API: POST /orders",
    "API sync DB: INSERT order",
    "API async Q: OrderPlaced",
    "Worker sync Q: Receive",
    "Worker sync Mail: Send a receipt",
  ]);
}

test("pasting a sequence diagram draws who calls whom, and says what was left out", async ({
  page,
  consoleErrors,
}, info) => {
  await page.goto("./?view=canvas&new=1");
  await page.getByTestId("start-paste").click();
  await page.getByTestId("paste-input").fill(CHECKOUT);
  await expect(page.getByTestId("paste-format")).toContainText("Mermaid");
  await page.getByTestId("paste-submit").click();
  await expectCheckout(page);
  await expect(page.getByTestId("diagram-title")).toHaveText("Checkout");
  await info.attach("pasted", { body: await page.screenshot(), contentType: "image/png" });
  expectNoErrors(consoleErrors);
});

test("a file, a README with one inside and a dropped file open the same way", async ({ page, consoleErrors }) => {
  await page.goto("./?view=canvas&new=1");
  const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.getByTestId("import-input").setInputFiles(file("checkout.mmd", CHECKOUT));
  await expectCheckout(page);

  await page.goto("./?view=canvas&new=1");
  await page.getByTestId("import-input").setInputFiles(file("README.md", README));
  await expectCheckout(page);

  await page.goto("./?view=canvas&new=1");
  await expect(page.getByTestId("canvas-wrap")).toBeVisible();
  const data = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], "README.md", { type: "text/markdown" }));
    return transfer;
  }, README);
  await page.dispatchEvent("body", "drop", { dataTransfer: data });
  await expectCheckout(page);
  expectNoErrors(consoleErrors);
});
