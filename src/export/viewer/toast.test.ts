// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { openModalLayer } from "../../lib/modalLayers";
import { toast as runtime } from "../../interop/ui/toastRuntime";
import { notify, subscribe, toast } from "./toast";

// Use the same ingress swap as both production viewer builds, with the real interaction runtime.
vi.mock("../../interop/ui/toast", () => import("./toast"));

afterEach(() => {
  runtime.release();
  toast.dismiss();
});

it("publishes recording feedback synchronously and keeps its recovery action and cleanup", () => {
  const listener = vi.fn();
  const unsubscribe = subscribe(listener);
  const restore = vi.fn();
  const cleanup = vi.fn();
  const id = notify("Discarded the recording.", {
    action: { label: "Undo", run: restore },
    onDismiss: cleanup,
  });
  expect(runtime.current).toMatchObject({ id, text: "Discarded the recording.", duration: 6000 });
  expect(listener).toHaveBeenCalled();
  expect(runtime.canRunAction(id)).toBe(true);
  runtime.current!.action!.run();
  expect(restore).toHaveBeenCalledOnce();
  toast.dismiss(id);
  expect(cleanup).toHaveBeenCalledOnce();
  expect(runtime.current).toBeNull();
  unsubscribe();
});

it("keeps copy/export failure feedback in its dialog and preserves Retry after the dialog closes", () => {
  const panel = document.createElement("div");
  const feedback = document.createElement("div");
  const close = openModalLayer(panel, { feedback });
  const retry = vi.fn();
  try {
    const id = toast.error("Couldn't download the sequence.", { action: { label: "Retry", run: retry } });
    expect(runtime.layered).toHaveLength(1);
    expect(runtime.layered[0].toast).toMatchObject({ id, kind: "error", duration: 8000 });
    expect(runtime.current).toBeNull();
    close();
    expect(runtime.layered).toHaveLength(0);
    expect(runtime.current?.id).toBe(id);
    expect(runtime.canRunAction(id)).toBe(true);
    runtime.current!.action!.run();
    expect(retry).toHaveBeenCalledOnce();
  } finally {
    close();
  }
});
