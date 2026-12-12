import { test, expect, gotoCanvas, waitForSelectionSettled, STORAGE_KEYS, pauseClock } from "./fixtures";
import { cacheFixture, largeCacheFixture } from "../../src/lab/cacheFixture";

test("imported nested cache metadata stays opaque while large-diagram Expected renders", async ({
  page,
  consoleErrors,
}) => {
  const diagram = largeCacheFixture();
  diagram.title = "Imported cache metadata";
  diagram.nodes[1].props = {
    ...diagram.nodes[1].props,
    cache: { rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000, keys: 20 } }] },
  };
  diagram.nodes[2].props = { ...diagram.nodes[2].props, metadata: { cache: { rules: [null] } } };
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("import-input").setInputFiles({
    name: "cache-metadata.diagrams.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(diagram)),
  });
  await expect(page.getByTestId("diagram-title")).toHaveText(diagram.title);
  await page.getByTestId("node-cache").click();
  await waitForSelectionSettled(page);
  await page.getByTestId("inspector-section-node-cache").click();
  await page.getByTestId("cache-rule-pages").click();
  await expect(page.getByTestId("cache-rule-pages-expected")).toContainText("Expected:");
  expect(consoleErrors).toEqual([]);
});

test("large-cache Expected stays quiet while naming and announces the coalesced policy result", async ({ page }) => {
  const diagram = largeCacheFixture();
  diagram.nodes[1].props = {
    ...diagram.nodes[1].props,
    cache: {
      rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000, keys: 20, popularity: "even" } }],
    },
  };
  await page.addInitScript(
    ({ key, diagram }) => {
      localStorage.setItem(key, JSON.stringify(diagram));
      const counts = { starts: 0, posts: 0 };
      Object.assign(window, { __cacheWork: counts });
      window.Worker = new Proxy(window.Worker, {
        construct(Target, args: ConstructorParameters<typeof Worker>) {
          const worker = new Target(...args);
          if (args[1]?.name === "cache-expected") {
            counts.starts++;
            const post = worker.postMessage.bind(worker);
            worker.postMessage = (message: unknown) => {
              counts.posts++;
              post(message);
            };
          }
          return worker;
        },
      });
    },
    { key: STORAGE_KEYS.autosavePrefix + "blocking-call", diagram },
  );
  await page.clock.install();
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("node-cache").click();
  await waitForSelectionSettled(page);
  await page.getByTestId("inspector-section-node-cache").click();
  await page.getByTestId("cache-rule-pages").click();
  const expected = page.getByTestId("cache-rule-pages-expected");
  await expect(expected).toContainText("Expected:");
  await expect(expected).toHaveAttribute("role", "status");
  await expect(expected).toHaveAttribute("aria-live", "polite");
  await expect(expected).toHaveAttribute("aria-atomic", "true");
  await expect(expected).toHaveAttribute("aria-busy", "false");
  const work = () =>
    page.evaluate(() => ({ ...(window as unknown as { __cacheWork: { starts: number; posts: number } }).__cacheWork }));
  const initial = await work();
  const before = await expected.textContent();
  const name = page.getByTestId("cache-rule-pages-label");
  await name.pressSequentially("abcdefghij");
  await expect(name).toBeFocused();
  await expect(expected).toHaveText(before ?? "");
  await pauseClock(page);
  expect(await work()).toEqual(initial);
  const ttl = page.getByTestId("cache-rule-pages-ttl");
  for (let i = 0; i < 10; i++) await ttl.fill(String(2000 + i * 100));
  await expect(expected).toHaveText("Calculating Expected…");
  await expect(expected).toHaveAttribute("aria-busy", "true");
  expect(await work()).toEqual(initial);
  await page.clock.resume();
  await expect(expected).toContainText("Expected:");
  await expect(expected).toHaveAttribute("aria-busy", "false");
  await expect(ttl).toBeFocused();
  expect(await work()).toEqual({ starts: initial.starts + 1, posts: initial.posts + 1 });
});

test("Expected origin demand follows coalescing while fresh hits and TTL stay fixed", async ({ page }) => {
  await gotoCanvas(page, "cache-stampede");
  await page.getByTestId("node-cdn").click();
  await waitForSelectionSettled(page);
  await page.getByTestId("inspector-section-node-cache").click();
  await page.getByTestId("cache-rule-launch").click();
  await page.getByTestId("cache-rule-launch-expires-toggle").click();
  const expected = page.getByTestId("cache-rule-launch-expected");
  const before = await expected.textContent();
  await page.getByTestId("cache-rule-launch-coalesce").check();
  await expect(expected).toContainText(/0\.19\/s\u2069 reach \u2068Product API/);
  await page.getByTestId("undo-button").click();
  await expect(expected).toHaveText(before ?? "");
});

test("small-diagram Expected stays immediate while its atomic announcement waits for the edit burst", async ({
  page,
}) => {
  const diagram = cacheFixture();
  diagram.nodes[1].props = {
    ...diagram.nodes[1].props,
    cache: {
      rules: [{ id: "pages", match: { types: ["Readers"] }, policy: { ttlMs: 1000, keys: 20, popularity: "even" } }],
    },
  };
  await page.addInitScript(({ key, diagram }) => localStorage.setItem(key, JSON.stringify(diagram)), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    diagram,
  });
  await page.clock.install();
  await gotoCanvas(page, "blocking-call");
  await page.getByTestId("node-cache").click();
  await waitForSelectionSettled(page);
  await page.getByTestId("inspector-section-node-cache").click();
  await page.getByTestId("cache-rule-pages").click();
  const expected = page.getByTestId("cache-rule-pages-expected");
  await expect(expected).toHaveAttribute("aria-busy", "false");
  const before = await expected.textContent();
  await pauseClock(page);
  const ttl = page.getByTestId("cache-rule-pages-ttl");
  for (let i = 0; i < 10; i++) {
    await ttl.fill(String(2000 + i * 100));
    await expect(expected).toContainText("Expected:");
    await expect(expected).toHaveAttribute("aria-busy", "true");
  }
  await expect(expected).not.toHaveText(before ?? "");
  await page.clock.resume();
  await expect(expected).toHaveAttribute("aria-busy", "false");
  await expect(ttl).toBeFocused();
});
