import { expect, it, vi } from "vitest";
import { importFiles, importText } from "./formats";

// Offline before the app was idle: what recognises and reads a file isn't here, and won't come.
vi.mock("./importText", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

const LOAD_FAILED = "Part of the app couldn't be downloaded. Check your connection and try again.";
const own = (more: object = {}) =>
  JSON.stringify({
    format: "diagrams/v1",
    title: "Orders",
    nodes: [{ id: "api", stencil: "service.go", label: "API", x: 0, y: 0 }],
    edges: [],
    ...more,
  });

it("still opens the app's own files, with every check they always have", async () => {
  expect(await importText(own({ private: true }), "orders.diagram.json")).toMatchObject({
    ok: true,
    format: "native",
    diagram: { title: "Orders", private: true },
  });
  expect(await importFiles([{ name: "orders.diagram.json", text: "\uFEFF" + own() }])).toMatchObject({ ok: true });
  // Repairs are still told.
  expect(await importText(own({ groups: {} }))).toMatchObject({ ok: true, warnings: [expect.any(String)] });
});

it("says what is wrong with one of them, as it would online", async () => {
  const newer = await importText(own({ format: "diagrams/v9" }));
  expect(newer).toMatchObject({ ok: false, error: expect.stringMatching(/newer|version/i) });
  const broken = await importText(own({ nodes: "none" }));
  expect(broken.ok).toBe(false);
  expect(broken).not.toMatchObject({ error: LOAD_FAILED });
  const large = await importText(`${own().slice(0, -1)},"description":"${"x".repeat(8_000_001)}"}`);
  expect(large).toMatchObject({ ok: false, error: expect.stringContaining("8") });
  expect(large).not.toMatchObject({ error: LOAD_FAILED });
});

it("says of any other file that part of the app is missing, not that the file is bad", async () => {
  const failed = { ok: false, error: LOAD_FAILED };
  expect(await importText("flowchart LR\n  a --> b", "flow.mmd")).toEqual(failed);
  expect(await importText('{"asyncapi":"3.0.0","info":{}}', "orders.json")).toEqual(failed);
  const file = { name: "orders.diagram.json", text: own() };
  expect(await importFiles([file, { ...file, name: "more.diagram.json" }])).toEqual(failed);
});
