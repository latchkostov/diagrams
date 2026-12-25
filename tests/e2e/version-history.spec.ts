import type { Page } from "@playwright/test";
import { shopBefore } from "../../src/lab/compareFixture";
import { callTool, installFakeModelContext, MOD, must } from "./ai-helpers";
import {
  currentDiagram,
  expect,
  expectNoErrors,
  gotoCanvas,
  openExample,
  savedCurrentDiagram,
  test,
  waitForAutosave,
  waitForLiveSession,
} from "./fixtures";
import { openTutorial } from "./pointer-tutorial-driver";

// File ▸ Versions ▸ Version history… (src/versions): what is kept in the browser, looking at it, and getting it back.

const row = (page: Page, cause: string) => page.locator(`[data-testid^="version-"][data-cause="${cause}"]`);
const since = (page: Page, cause: string) => row(page, cause).getByTestId(/^version-since-/);

/** Imports the shop as one of your diagrams. */
async function openShop(page: Page) {
  await gotoCanvas(page, "new");
  await page.getByTestId("import-input").setInputFiles({
    name: "shop.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(shopBefore)),
  });
  await expect(page.getByTestId("diagram-title").first()).toContainText("Online shop");
}

async function deleteNode(page: Page, id: string) {
  await page.getByTestId(`node-${id}`).click();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId(`node-${id}`)).toHaveCount(0);
  await waitForAutosave(page);
}

async function openHistory(page: Page) {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-versions").click();
  await page.getByTestId("file-version-history").click();
  await expect(page.getByTestId("versions")).toBeVisible();
}

const openVersion = async (page: Page, cause: string) => {
  await row(page, cause)
    .getByTestId(/^version-open-/)
    .click();
  await expect(page.getByTestId("compare-view")).toBeVisible();
};

/** Everything this browser stores for the page, as text: compressed versions unpacked. */
const everythingStored = (page: Page) =>
  page.evaluate(async () => {
    const found = Object.entries(localStorage).map(([k, v]) => `${k}=${v}`);
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(String(name));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of db.objectStoreNames) {
        const rows = await new Promise<Record<string, unknown>[]>((resolve) => {
          const all = db.transaction(store).objectStore(store).getAll();
          all.onsuccess = () => resolve(all.result);
        });
        for (const r of rows) {
          const body =
            r?.body instanceof ArrayBuffer
              ? await new Response(new Blob([r.body]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
              : "";
          found.push(`${name}/${store}: ${JSON.stringify(r)}${body}`);
        }
      }
      db.close();
    }
    return found.filter((line) => !line.startsWith("diagrams.generation")).join("\n");
  });

test("an edit made before a reload can be looked at, restored, and the restore undone", async ({
  page,
  consoleErrors,
}) => {
  await openShop(page);
  await deleteNode(page, "cache");
  await page.reload();
  await expect(page.getByTestId("node-orders")).toBeVisible();
  await expect(page.getByTestId("node-cache")).toHaveCount(0);

  await openHistory(page);
  await expect(page.getByTestId(/^version-open-/)).toHaveCount(1);
  await expect(row(page, "opened")).toContainText("As it was opened");
  await expect(since(page, "opened")).toContainText(/Since then: .*removed/);
  await openVersion(page, "opened");
  await expect(page.getByTestId("compare-mark-cache")).toHaveAttribute("data-status", "removed");
  await page.getByTestId("versions-restore").click();
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
  await expect(page.getByTestId("node-cache")).toBeVisible();
  await expect(page.getByTestId("toast")).toContainText("Restored: Today");
  await waitForAutosave(page);

  // What was left is a version too.
  await openHistory(page);
  await expect(since(page, "opened")).toHaveText("Same as now");
  await expect(since(page, "restore")).toContainText("added");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("versions")).toHaveCount(0);

  // One step back, one step forward.
  await page.getByTestId("canvas-wrap").focus();
  await page.keyboard.press(`${MOD}+z`);
  await expect(page.getByTestId("node-cache")).toHaveCount(0);
  await expect(page.getByTestId("node-orders")).toBeVisible();
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect(page.getByTestId("node-cache")).toBeVisible();
  expectNoErrors(consoleErrors);
});

test("a restore undone at once stays out of every history", async ({ page }) => {
  await openShop(page);
  await deleteNode(page, "cache");
  await openHistory(page);
  await openVersion(page, "opened");
  // Quicker than the autosave: Undo is pressed as soon as it's there.
  await page.evaluate(async () => {
    const button = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    button("versions-restore")?.click();
    while (!button("versions-restore-undo")) await new Promise(requestAnimationFrame);
    button("versions-restore-undo")?.click();
  });
  await expect(page.getByTestId("node-cache")).toHaveCount(0);
  await waitForAutosave(page);
  await openExample(page, "kafka-order-pipeline");
  await deleteNode(page, "payments");
  await expect.poll(() => currentDiagram(page)).toMatch(/^my-/);
  await openHistory(page);
  await expect(page.getByTestId(/^version-open-/)).toHaveCount(1);
  // The example as it was: only the deletion lies between.
  await openVersion(page, "opened");
  await expect(page.getByTestId("compare-mark-payments")).toHaveAttribute("data-status", "removed");
  await expect(page.getByTestId("compare-mark-orders")).toHaveCount(0);
});

test("restores in Live, and the message's Undo takes it back", async ({ page }) => {
  await openShop(page);
  await deleteNode(page, "cache");
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
  await openHistory(page);
  await openVersion(page, "opened");
  await page.getByTestId("versions-restore").click();
  await expect(page.getByTestId("node-cache")).toBeVisible();
  await page.getByTestId("versions-restore-undo").click();
  await expect(page.getByTestId("node-cache")).toHaveCount(0);
});

test("an agent's changes leave one version from before them", async ({ page }) => {
  await installFakeModelContext(page);
  await openShop(page);
  await deleteNode(page, "cache");
  // Two before the first autosave, and one after it.
  for (const label of ["Fraud check", "Loyalty", "Vouchers"]) {
    if (label === "Vouchers") await waitForAutosave(page);
    const done = await callTool(page, "edit_diagram", { ops: [{ op: "add_node", kind: "Redis cache", label }] });
    expect(done.isError).toBe(false);
  }
  await waitForAutosave(page);
  await openHistory(page);
  await expect(row(page, "ai")).toHaveCount(1);
  await expect(since(page, "ai")).toContainText("3 added");
  await openVersion(page, "ai");
  await page.getByTestId("versions-restore").click();
  await expect
    .poll(async () => (await savedCurrentDiagram(page)).nodes.map((n) => n.label))
    .not.toContain("Fraud check");
  expect((await savedCurrentDiagram(page)).nodes.some((n) => n.id === "cache")).toBe(false);
});

test("a private diagram leaves nothing in the browser but itself", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("node-cache").dblclick();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.type("Codename Heron");
  await page.keyboard.press("Enter");
  await waitForAutosave(page);
  await deleteNode(page, "cache");
  await openHistory(page);
  await page.getByTestId("versions-save").click();
  await expect(page.getByTestId("versions-message")).toHaveText("Version saved.");
  await page.keyboard.press("Escape");
  expect(await everythingStored(page)).toContain('"cause":"opened"');

  await page.getByTestId("file-button").click();
  await page.getByTestId("file-privacy").click();
  await page.getByTestId("privacy-diagram").click();
  await expect(page.getByTestId("toast")).toContainText("Its 2 earlier versions were removed", { timeout: 15_000 });
  await deleteNode(page, "queue");
  await openHistory(page);
  await expect(page.getByTestId("versions-none")).toContainText("Private diagrams keep no earlier versions");
  await expect(page.getByTestId("versions-name")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("node-orders")).toBeVisible();
  const stored = await everythingStored(page);
  expect(stored).not.toMatch(/"cause"|version-aside|\/bodies/);
});

test("says when a private diagram's versions couldn't be deleted yet, and does it on the next visit", async ({
  page,
}) => {
  await openShop(page);
  await deleteNode(page, "cache");
  await expect.poll(() => everythingStored(page)).toContain('"cause":"opened"');
  // A new visit that is offline before it has loaded the history's code.
  await page.reload();
  await expect(page.getByTestId("node-orders")).toBeVisible();
  await page.route(/\/assets\/recorder-[^/]*\.js/, (route) => route.abort());
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-privacy").click();
  await page.getByTestId("privacy-diagram").click();
  await expect(page.getByTestId("toast")).toContainText("earlier versions couldn't be deleted yet", {
    timeout: 15_000,
  });
  expect(await everythingStored(page)).toContain('"cause":"opened"');

  await page.unrouteAll();
  await page.reload();
  await expect(page.getByTestId("node-orders")).toBeVisible();
  await expect.poll(() => everythingStored(page), { timeout: 15_000 }).not.toMatch(/"cause"|\/bodies/);
  await expect.poll(() => everythingStored(page)).not.toContain("versions-to-forget");
  await expect(page.getByTestId("toast")).toHaveCount(0);
});

test("deleting a diagram deletes its versions, Undo brings them back, and Clear everything takes all", async ({
  page,
}) => {
  await openShop(page);
  await deleteNode(page, "cache");
  const slug = await currentDiagram(page);
  await openHistory(page);
  await page.getByTestId("versions-name").fill("Before the sale");
  await page.getByTestId("versions-save").click();
  await expect(row(page, "saved")).toContainText("Before the sale");
  await page.keyboard.press("Escape");

  await page.getByTestId("file-button").click();
  await page.getByTestId("file-library").click();
  await page.getByTestId(`library-delete-${slug}`).click();
  await expect.poll(() => everythingStored(page)).not.toContain("Before the sale");
  await page.getByTestId("library-delete-undo").click();
  await expect.poll(() => everythingStored(page)).toContain("Before the sale");

  await page.keyboard.press("Escape");
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-privacy").click();
  await page.getByTestId("privacy-clear-device").click();
  await expect(page.getByTestId("clear-device-list")).toContainText("Their earlier versions");
  await page.getByTestId("clear-device-confirm").click();
  await expect(page.getByTestId("clear-device-dialog")).toHaveCount(0);
  await expect.poll(() => everythingStored(page)).not.toMatch(/Before the sale|"cause"/);
});

test("names a version, opens it as a copy, and deletes it with Undo", async ({ page }) => {
  await openShop(page);
  await deleteNode(page, "cache");
  const original = await currentDiagram(page);
  await openHistory(page);
  await row(page, "opened")
    .getByTestId(/^version-name-/)
    .click();
  await page.getByTestId("version-rename").fill("With the cache");
  await page.keyboard.press("Enter");
  await expect(row(page, "opened").locator("b")).toHaveText(/With the cache/);
  // The keyboard goes back to the row, and Escape from a second try changes nothing and closes nothing.
  await expect(row(page, "opened").getByTestId(/^version-open-/)).toBeFocused();
  await expect(row(page, "opened").getByTestId(/^version-name-/)).toHaveAccessibleName(/^Rename .*With the cache/);
  await row(page, "opened")
    .getByTestId(/^version-name-/)
    .click();
  await page.getByTestId("version-rename").fill("Nonsense");
  await page.keyboard.press("Escape");
  await expect(row(page, "opened").locator("b")).toHaveText(/With the cache/);

  await row(page, "opened")
    .getByTestId(/^version-delete-/)
    .click();
  await expect(page.getByTestId("versions-none")).toContainText("No earlier versions yet");
  await page.getByTestId("versions-delete-undo").click();
  await expect(row(page, "opened").locator("b")).toHaveText(/With the cache/);

  await openVersion(page, "opened");
  await expect(page.getByTestId("compare-older")).toContainText("With the cache");
  await page.getByTestId("compare-another").click();
  await expect(row(page, "opened").getByTestId(/^version-open-/)).toBeFocused();
  await openVersion(page, "opened");
  await page.getByTestId("versions-copy").click();
  await expect(page.getByTestId("diagram-title").first()).toContainText("(copy)");
  await expect(page.getByTestId("node-cache")).toBeVisible();
  expect(await currentDiagram(page)).not.toBe(original);
  // The copy starts a history of its own.
  await openHistory(page);
  await expect(page.getByTestId("versions-none")).toContainText("No earlier versions yet");
});

test("the message after a restore says the version's name", async ({ page }) => {
  await openShop(page);
  await openHistory(page);
  await page.getByTestId("versions-name").fill("Before the sale");
  await page.getByTestId("versions-save").click();
  await expect(row(page, "saved")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await deleteNode(page, "cache");
  await openHistory(page);
  await openVersion(page, "saved");
  await page.getByTestId("versions-restore").click();
  await expect(page.getByTestId("toast")).toContainText(/Restored: .*Before the sale/);
});

test("the keyboard stays in the dialog when versions are deleted, and Escape closes it", async ({ page }) => {
  await openShop(page);
  await openHistory(page);
  for (const name of ["One", "Two", "Three"]) {
    await page.getByTestId("versions-name").fill(name);
    await page.getByTestId("versions-save").click();
    await expect(page.getByTestId("versions-list")).toContainText(name);
  }
  const named = (name: string) => page.locator('[data-testid^="version-"][data-cause="saved"]', { hasText: name });
  const remove = (name: string) =>
    named(name)
      .getByTestId(/^version-delete-/)
      .press("Enter");
  const open = (name: string) => named(name).getByTestId(/^version-open-/);
  // Newest first: the next one down, then the one above.
  await remove("Two");
  await expect(open("One")).toBeFocused();
  await remove("One");
  await expect(open("Three")).toBeFocused();
  await page.getByTestId("versions-delete-all").press("Enter");
  await expect(page.getByTestId("versions-none")).toBeVisible();
  await expect(page.getByTestId("versions-name")).toBeFocused();
  await page.getByTestId("versions-delete-undo").press("Enter");
  await expect(open("Three")).toBeFocused();
  await remove("Three");
  await expect(page.getByTestId("versions-name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("versions")).toHaveCount(0);
});

test("offers no saving where the browser blocks storage for versions", async ({ page }) => {
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    IDBFactory.prototype.open = (name, version) => {
      if (name.includes("versions")) throw new DOMException("blocked", "SecurityError");
      return open(name, version);
    };
  });
  await openShop(page);
  await deleteNode(page, "cache");
  await openHistory(page);
  await expect(page.getByTestId("versions-none")).toContainText("doesn't allow storage for earlier versions");
  await expect(page.getByTestId("versions-save")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("versions")).toHaveCount(0);
});

test("says so when another tab has made the diagram private meanwhile", async ({ page, context }) => {
  await openShop(page);
  await deleteNode(page, "cache");
  await openHistory(page);
  await expect(row(page, "opened")).toHaveCount(1);
  const other = await context.newPage();
  await gotoCanvas(other, await currentDiagram(page));
  await other.getByTestId("file-button").click();
  await other.getByTestId("file-privacy").click();
  await other.getByTestId("privacy-diagram").click();
  await expect.poll(() => everythingStored(other)).not.toContain('"cause"');
  // Whether or not the dialog has heard by now: it never blames an empty diagram.
  const save = page.getByTestId("versions-save");
  if (await save.isVisible()) await save.click();
  await expect(page.getByTestId("versions-none")).toContainText("Private diagrams keep no earlier versions");
});

test("a lesson offers no version history, as its File menu doesn't", async ({ page }) => {
  await openTutorial(page, "command-palette");
  await page.getByTestId("tutorial-start").click();
  await page.keyboard.press(`${MOD}+k`);
  await page.getByTestId("command-input").fill("version");
  await expect(page.getByTestId("command-item-action:file.compare")).toBeVisible();
  await expect(page.getByTestId("command-item-action:file.versions")).toHaveCount(0);
  await expect(page.getByTestId("command-item-action:file.save-version")).toHaveCount(0);
});

test("says why an example and a blank diagram have no history, and starts one with the first change", async ({
  page,
}) => {
  await gotoCanvas(page, "new");
  await openHistory(page);
  await expect(page.getByTestId("versions-none")).toContainText("still blank");
  await page.keyboard.press("Escape");
  await openExample(page, "kafka-order-pipeline");
  await openHistory(page);
  await expect(page.getByTestId("versions-none")).toContainText("This is an example");
  await page.keyboard.press("Escape");
  await deleteNode(page, "payments");
  await expect.poll(() => currentDiagram(page)).toMatch(/^my-/);
  await openHistory(page);
  await expect(row(page, "opened")).toHaveCount(1);
  await expect(since(page, "opened")).toContainText("removed");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("fits, with targets a finger can hit", async ({ page }) => {
    await openShop(page);
    await page.getByTestId("topbar-more").click();
    await openHistory(page);
    await page.getByTestId("versions-name").fill("A rather long name for a version, to see it wrap on a phone");
    await page.getByTestId("versions-save").click();
    await expect(row(page, "saved")).toHaveCount(1);
    // Enough older ones for a second page.
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open("livediagrams-versions-v1");
        request.onsuccess = () => resolve(request.result);
      });
      const tx = db.transaction(["versions", "bodies"], "readwrite");
      const [versions, bodies] = [tx.objectStore("versions"), tx.objectStore("bodies")];
      versions.getAll().onsuccess = (rows) => {
        const [first] = (rows.target as IDBRequest<{ id: number }[]>).result;
        bodies.get(first.id).onsuccess = (found) => {
          const { body } = (found.target as IDBRequest<{ body: unknown }>).result;
          for (let id = -45; id < 0; id++) {
            versions.put({ ...first, id, cause: "work" });
            bodies.put({ id, body });
          }
        };
      };
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
    });
    await page.keyboard.press("Escape");
    await openHistory(page);
    await expect(page.getByTestId("versions-more")).toBeAttached();
    const buttons = [
      /^version-open-/,
      /^version-name-/,
      /^version-delete-/,
      "versions-save",
      "versions-more",
      "versions-delete-all",
      "versions-close",
    ];
    for (const id of buttons) {
      // Once the dialog has finished growing into place.
      await expect
        .poll(async () => (await page.getByTestId(id).first().boundingBox())?.height)
        .toBeGreaterThanOrEqual(44);
      const box = must(await page.getByTestId(id).first().boundingBox(), "its place");
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await page.getByTestId("versions-more").click();
    await expect(page.getByTestId("versions-more")).toHaveCount(0);
    await openVersion(page, "saved");
    const restore = must(await page.getByTestId("versions-copy").boundingBox(), "its place");
    expect(restore.x).toBeGreaterThanOrEqual(0);
    expect(restore.x + restore.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByTestId("compare-close").click();

    // With a change to restore: both buttons, then a message that uses the width there is.
    await page.getByTestId("node-web").click();
    await page.keyboard.press("Delete");
    await waitForAutosave(page);
    await openHistory(page);
    await openVersion(page, "saved");
    const button = must(await page.getByTestId("versions-restore").boundingBox(), "its place");
    expect(button.x + button.width).toBeLessThanOrEqual(390);
    await page.getByTestId("versions-restore").click();
    const toast = must(await page.getByTestId("toast").boundingBox(), "its place");
    expect(toast.width).toBeGreaterThan(300);
    expect(toast.x).toBeGreaterThanOrEqual(0);
    expect(toast.x + toast.width).toBeLessThanOrEqual(390);
  });
});
