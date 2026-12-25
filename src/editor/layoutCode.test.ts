// Tidy up and Auto-layout pressed before their code is here: they run once when it arrives, an edit or Undo comes first,
// and a download that fails offers Retry.
import { beforeEach, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import { editorHarness } from "../test/editorHarness";

const net = vi.hoisted(() => ({ fail: false, asked: 0, arrive: () => {} }));
vi.mock("../interop/ui/toast", () => ({ notify: vi.fn(() => 1), toast: { dismiss: vi.fn() } }));

const file = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "Layout",
  nodes: ["a", "b", "c"].map((id, i) => ({ id, stencil: "service.go", label: id, x: i * 10, y: 900 - i * 10 })),
  edges: [
    { id: "ab", from: "a", to: "b" },
    { id: "bc", from: "b", to: "c" },
  ],
});
const places = (h: ReturnType<typeof editorHarness>) => h.nodes().map((n) => n.position);

/** An editor on a page that hasn't the layouts' code yet: each download waits for `arrive`. */
async function open() {
  vi.resetModules();
  Object.assign(net, { fail: false, asked: 0 });
  vi.doMock("./layouts", async (original) => {
    net.asked++;
    await new Promise<void>((resolve) => (net.arrive = resolve));
    if (net.fail) throw new Error("offline");
    return original();
  });
  const { editorHarness: harness } = await import("../test/editorHarness");
  const { notify, toast } = await import("../interop/ui/toast");
  const { retryFailed } = await import("../lib/lazyLoad");
  // `retryFailed` is what any Retry runs: it stands for every failed download still offered.
  return { ...harness(file()), notify: vi.mocked(notify), dismiss: vi.mocked(toast.dismiss), retryFailed };
}
const arrived = async () => {
  await vi.waitFor(() => expect(net.asked).toBeGreaterThan(0));
  // The command's own download: a failed one is forgotten, so ask for it while it is on its way.
  const { loadLayoutCode } = await import("./layoutCode");
  const request = loadLayoutCode().catch(() => {});
  net.arrive();
  await request;
};
const commands = [
  ["Tidy up", (h: ReturnType<typeof editorHarness>) => h.api.tidy(["a", "b", "c"])],
  ["Auto-layout", (h: ReturnType<typeof editorHarness>) => h.api.autoLayout()],
] as const;

beforeEach(() => void vi.clearAllMocks());

it.each(commands)("%s waits for its code, then runs once", async (_, press) => {
  const h = await open();
  const before = places(h);
  press(h);
  press(h);
  expect(places(h)).toEqual(before);
  expect(h.api.canUndo(false), "Undo can cancel it").toBe(true);
  await arrived();
  await vi.waitFor(() => expect(places(h)).not.toEqual(before));
  expect(h.api.canUndo(false)).toBe(false);
  expect(net.asked).toBe(1);
  // A second press now is the plain command, at once.
  const laidOut = places(h);
  press(h);
  expect(places(h)).toEqual(laidOut);
  expect(h.notify).not.toHaveBeenCalled();
});

it.each(commands)("%s still waiting is dropped by Undo, and by an edit", async (_, press) => {
  for (const act of ["undo", "edit"] as const) {
    const h = await open();
    press(h);
    if (act === "undo") h.api.undo();
    else h.api.updateNode("a", { label: "Edited" });
    expect(h.deps.history.undo).not.toHaveBeenCalled();
    const after = places(h);
    await arrived();
    expect(places(h), act).toEqual(after);
  }
});

it.each(commands)("%s says when its code can't be downloaded, and Retry runs it", async (_, press) => {
  const h = await open();
  const before = places(h);
  net.fail = true;
  press(h);
  await arrived();
  await vi.waitFor(() => expect(h.notify).toHaveBeenCalledOnce());
  expect(places(h)).toEqual(before);
  expect(h.api.canUndo(false)).toBe(false);
  const { action } = h.notify.mock.calls[0][1]!;
  expect(action!.testId).toBe("lazy-load-retry");
  Object.assign(net, { fail: false, asked: 0 });
  action!.run();
  await arrived();
  await vi.waitFor(() => expect(places(h)).not.toEqual(before));
});

it.each(["arrives", "fails"] as const)(
  "nothing happens when the canvas is gone before its code %s",
  async (outcome) => {
    const h = await open();
    const before = places(h);
    net.fail = outcome === "fails";
    h.api.autoLayout();
    h.close();
    await arrived();
    expect(places(h)).toEqual(before);
    expect(h.notify).not.toHaveBeenCalled();
  },
);

it.each(commands)("%s still waiting ends with editing (Live, presenting, read-only)", async (_, press) => {
  const h = await open();
  const before = places(h);
  press(h);
  h.stopEditing();
  expect(h.api.canUndo(false)).toBe(false);
  await arrived();
  expect(places(h)).toEqual(before);
  expect(h.deps.fit).not.toHaveBeenCalled();
});

/** The command failed to download its code, and the toast with Retry is up. */
async function failed(press: (typeof commands)[number][1]) {
  const h = await open();
  net.fail = true;
  press(h);
  await arrived();
  await vi.waitFor(() => expect(h.notify).toHaveBeenCalledOnce());
  Object.assign(net, { fail: false, asked: 0 });
  return h;
}

it.each(commands)("%s that failed takes its Retry back when editing ends", async (_, press) => {
  const h = await failed(press);
  const before = places(h);
  expect(h.dismiss).not.toHaveBeenCalled();
  h.stopEditing();
  expect(h.dismiss).toHaveBeenCalledOnce();
  h.retryFailed();
  expect(h.api.canUndo(false)).toBe(false);
  expect(net.asked).toBe(0);
  expect(places(h)).toEqual(before);
});

it.each(commands)("%s that failed takes its Retry back when a layout is asked for again", async (_, press) => {
  const h = await failed(press);
  const before = places(h);
  h.api.autoLayout();
  expect(h.dismiss).toHaveBeenCalledOnce();
  await arrived();
  await vi.waitFor(() => expect(places(h)).not.toEqual(before));
  // Another download's Retry doesn't lay out again.
  vi.mocked(h.deps.fit).mockClear();
  h.retryFailed();
  expect(h.deps.fit).not.toHaveBeenCalled();
});

it("Tidy up of fewer than two cards asks for nothing and leaves a waiting layout alone", async () => {
  const h = await open();
  expect([h.api.tidy([]), h.api.tidy(["a"])]).toEqual([false, false]);
  expect(h.api.canUndo(false)).toBe(false);
  expect(net.asked).toBe(0);
  const before = places(h);
  h.api.autoLayout();
  h.api.tidy(["a"]);
  await arrived();
  await vi.waitFor(() => expect(places(h)).not.toEqual(before));
});
