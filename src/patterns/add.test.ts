import { beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import { paletteHost, publish, type CanvasHost } from "../palette/host";

const made: (() => void)[] = [];
vi.mock("../lib/lazyLoad", () => ({
  retryOffer: () => ({ make: (retry: () => void) => made.push(retry), withdraw: () => made.splice(0) }),
}));
const insertPattern = vi.fn();
vi.mock("./insert", () => ({ insertPattern: (...args: unknown[]) => insertPattern(...args) }));
let online = true;
vi.mock("../i18n/surfaces", () => ({
  withCatalogs: (_: unknown, code: Promise<unknown>) =>
    code.then((m) => (online ? m : Promise.reject(new Error("offline")))),
}));
const { addPattern } = await import("./add");

const editor = {} as EditorApi;
/** Also between two adds: of two imports of a mocked file at once, Vitest gives the second the real one. */
const settle = async () => {
  await vi.dynamicImportSettled();
  await new Promise((done) => setTimeout(done));
};
let close: () => void;
/** The canvas publishes itself again, as it does after each change. */
const show = (over: Partial<CanvasHost> = {}) => {
  close?.();
  close = publish("canvas", { editor, live: false, ...over } as CanvasHost);
};
beforeEach(() => {
  paletteHost.reset();
  show();
  made.splice(0);
  insertPattern.mockClear();
  online = true;
});

it("adds it once it's here: to what's selected, where it was dropped, or by itself in live view", async () => {
  addPattern(editor, "outbox");
  await settle();
  addPattern(editor, "saga", { after: "a" });
  await settle();
  show({ live: true });
  addPattern(editor, "cqrs");
  await settle();
  expect(insertPattern.mock.calls).toEqual([
    [editor, "outbox", undefined],
    [editor, "saga", { after: "a" }],
    [editor, "cqrs", {}],
  ]);
});

it("connects nothing when the live view was started while it was downloading", async () => {
  addPattern(editor, "outbox");
  show({ live: true });
  await settle();
  show();
  addPattern(editor, "saga", { into: "charge", at: { x: 1, y: 2 } });
  show({ live: true });
  await settle();
  expect(insertPattern.mock.calls).toEqual([
    [editor, "outbox", {}],
    [editor, "saga", { at: { x: 1, y: 2 } }],
  ]);
});

const ends: [string, () => void][] = [
  ["closed", () => close()],
  ["replaced by another diagram's", () => show({ editor: {} as EditorApi })],
  ["presented", () => show({ presenting: true })],
];

it.each(ends)("adds nothing to a canvas that was %s while it was downloading", async (_, end) => {
  addPattern(editor, "outbox");
  end();
  await settle();
  expect(insertPattern).not.toHaveBeenCalled();
});

it.each(ends)("offers a failed download again until the canvas is %s", async (_, end) => {
  online = false;
  addPattern(editor, "outbox");
  await settle();
  expect(made).toHaveLength(1);
  // An edit isn't the end of it.
  show({ canUndo: true });
  await settle();
  expect(made).toHaveLength(1);
  end();
  await settle();
  expect(made).toHaveLength(0);

  // It fails after the end: nobody is there to ask.
  show();
  addPattern(editor, "outbox");
  end();
  await settle();
  expect(made).toHaveLength(0);
});

it("takes the offer back when another one is asked for, and Retry adds the first where it was dropped", async () => {
  online = false;
  addPattern(editor, "outbox", { into: "e" });
  await settle();
  online = true;
  const retry = made[0];
  addPattern(editor, "saga");
  expect(made).toHaveLength(0);
  await settle();
  retry();
  await settle();
  expect(insertPattern.mock.calls.map((c) => c.slice(1))).toEqual([
    ["saga", undefined],
    ["outbox", { into: "e" }],
  ]);
});
