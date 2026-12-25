import { beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";

const made: (() => void)[] = [];
const withdraw = vi.fn(() => void made.splice(0));
vi.mock("../../lib/lazyLoad", () => ({
  retryOffer: () => ({ make: (retry: () => void) => made.push(retry), withdraw }),
}));
const insertPattern = vi.fn();
vi.mock("../../patterns/insert", () => ({ insertPattern: (...args: unknown[]) => insertPattern(...args) }));
let catalogs: () => Promise<void>;
vi.mock("../../i18n/surfaces", () => ({
  withCatalogs: (_: unknown, code: Promise<unknown>) => Promise.all([code, catalogs()]).then(([m]) => m),
}));
const { addPattern, stopAdding } = await import("./addPattern");

const editor = {} as EditorApi;
const settle = () => new Promise((done) => setTimeout(done, 20));
beforeEach(() => {
  stopAdding();
  insertPattern.mockClear();
  catalogs = () => Promise.resolve();
});

it("adds a pattern once it's here, and leaves a stencil to the others", async () => {
  expect(addPattern(editor, "generic.queue")).toBe(false);
  expect(addPattern(editor, "pattern:outbox", { after: "a" })).toBe(true);
  await settle();
  expect(insertPattern.mock.calls).toEqual([[editor, "outbox", { after: "a" }]]);
});

it("adds nothing to a canvas that closed, or is presented, while it was downloading", async () => {
  addPattern(editor, "pattern:outbox");
  stopAdding();
  await settle();
  expect(insertPattern).not.toHaveBeenCalled();
});

it("offers Retry when any part of the download failed, for this canvas only", async () => {
  catalogs = () => Promise.reject(new Error("offline"));
  addPattern(editor, "pattern:outbox");
  await settle();
  expect(made).toHaveLength(1);
  // Another one that works takes the old offer back.
  catalogs = () => Promise.resolve();
  addPattern(editor, "pattern:saga");
  expect(made).toHaveLength(0);
  await settle();

  catalogs = () => Promise.reject(new Error("offline"));
  addPattern(editor, "pattern:outbox");
  await settle();
  stopAdding();
  expect(made).toHaveLength(0);

  // It fails after the canvas is gone: nobody is there to ask.
  addPattern(editor, "pattern:outbox");
  stopAdding();
  await settle();
  expect(made).toHaveLength(0);
});
