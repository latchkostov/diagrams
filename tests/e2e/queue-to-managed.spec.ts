import type { Page } from "@playwright/test";
import { queueToManagedFixture } from "../../src/lab/deliveryPolicyFixture";
import { STORAGE_KEYS, expect, expectNoErrors, gotoCanvas, gotoLive, pauseClock, savedDiagram, test } from "./fixtures";

/** Opens the Lab's diagram: SQS → Lambda, Kafka → Azure Functions and RabbitMQ → an API that takes 5 calls a second. */
async function seed(page: Page, revision: "p4-w2" | "p4-w3") {
  const diagram = { ...queueToManagedFixture(), planning: { revision } };
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    value: JSON.stringify(diagram),
  });
}

test("an older diagram previews what its queues will keep, and one Undo brings it back", async ({
  page,
  consoleErrors,
}) => {
  await seed(page, "p4-w2");
  await gotoCanvas(page, "blocking-call");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("diagram properties");
  await page.keyboard.press("Enter");
  const preview = page.getByTestId("delivery-upgrade-preview");
  await preview.click();
  await expect(preview).toHaveAttribute("aria-expanded", "true");
  for (const id of ["sqs-target", "kafka-target", "rabbit-target"])
    await expect(page.getByTestId(`delivery-upgrade-refused-${id}`)).toContainText("they wait in the queue");
  await page.getByTestId("delivery-upgrade").click();
  await expect.poll(async () => (await savedDiagram(page)).planning?.revision).toBe("p4-w3");
  await expect(page.getByTestId("planning-model-summary")).toBeFocused();
  await expect(preview).toHaveCount(0);
  await page.getByTestId("delivery-upgrade-undo").click();
  await expect.poll(async () => (await savedDiagram(page)).planning?.revision).toBe("p4-w2");
  await expect(preview).toBeVisible();
  expectNoErrors(consoleErrors);
});

test("a queue keeps what a function has no free call for, and gets back what an API refuses", async ({
  page,
  consoleErrors,
}) => {
  await page.clock.install();
  await seed(page, "p4-w3");
  await gotoLive(page, "./?view=canvas&example=blocking-call&live=1&paused=1");
  await pauseClock(page);
  await page.getByTestId("live-play").click();
  await page.clock.runFor(12_000);
  const count = async (id: string, what: string) =>
    Number(await page.getByTestId(`node-badge-${id}`).getAttribute(`data-${what}`));
  // Twenty messages a second into four calls of 250 ms: 16 a second are handled, and the rest wait.
  await expect.poll(() => count("sqs", "backlog")).toBeGreaterThan(20);
  await expect.poll(() => count("kafka", "backlog")).toBeGreaterThan(20);
  expect(await count("sqs-target", "processed")).toBeGreaterThan(100);
  for (const id of ["sqs-target", "kafka-target"]) expect(await count(id, "rejected")).toBe(0);
  expect(await count("rabbit-target", "rejected")).toBeGreaterThan(10);
  expectNoErrors(consoleErrors);
});
