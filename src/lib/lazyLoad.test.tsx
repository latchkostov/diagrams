// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "../interop/ui/toastRuntime";
import { openModalLayer } from "./modalLayers";
import { lazyComponent, loadFailed, loadRecovered, type LoadStatus, type Placeholder } from "./lazyLoad";
import { defineLazySurface } from "./lazySurface";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  toast.dismiss();
  vi.restoreAllMocks();
});

/** A download each test fails and answers by hand, in the order it wants. */
function download(id: string) {
  const attempts: { resolve(): void; reject(): void }[] = [];
  const load = () =>
    new Promise<() => React.ReactNode>((yes, no) =>
      attempts.push({ resolve: () => yes(() => <b data-testid={id} />), reject: () => no(new Error("offline")) }),
    );
  return { attempts, load };
}
const shown = (id: string) => host.querySelector(`[data-testid="${id}"]`) !== null;

it("one Retry recovers a component and a surface, whichever failed last", async () => {
  const markers = download("markers");
  const Markers = defineLazySurface({
    id: "canvas.check-markers",
    load: markers.load,
    placeholder: {},
    focus: {},
    export: "skip",
    retryToast: true,
  });
  for (const last of ["component", "surface"]) {
    const card = download("card");
    const Card = lazyComponent(card.load);
    await act(() =>
      root.render(
        <div key={last}>
          <Card />
          <Markers />
        </div>,
      ),
    );
    const order = [markers.attempts.at(-1)!, card.attempts[0]];
    if (last === "surface") order.reverse();
    for (const attempt of order) await act(async () => attempt.reject());
    const [cards, surfaces] = [card.attempts.length, markers.attempts.length];
    await act(async () => toast.current!.action!.run());
    expect(card.attempts.length, last).toBe(cards + 1);
    expect(markers.attempts.length, last).toBe(surfaces + 1);
    expect(toast.current).toBeNull();
    // Another failure is said again; leave the surface failed so the next order starts over.
    await act(async () => markers.attempts.at(-1)!.reject());
    expect(toast.current?.action?.testId).toBe("lazy-load-retry");
    await act(async () => card.attempts.at(-1)!.resolve());
    expect(shown("card")).toBe(true);
    await act(() => root.render(null));
  }
});

it("keeps the toast while something else still needs its Retry", () => {
  const [first, second] = [vi.fn(), vi.fn()];
  loadFailed(first);
  loadFailed(second);
  const last = toast.current;
  // The one the toast was raised for recovered by itself.
  loadRecovered(second);
  expect(toast.current?.id).toBe(last?.id);
  last!.action!.run();
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  expect(toast.current).toBeNull();
});

it("takes the toast away with a component that nobody shows any more", async () => {
  const card = download("card");
  const Card = lazyComponent(card.load);
  await act(() => root.render(<Card />));
  await act(async () => card.attempts[0].reject());
  expect(toast.current).not.toBeNull();
  await act(() => root.render(null));
  expect(toast.current).toBeNull();
});

it("gives up something asked for once when its toast is dismissed, but not a part still on screen", () => {
  const [start, part, later] = [vi.fn(), vi.fn(), vi.fn()];
  loadFailed(part);
  loadFailed(start, undefined, true);
  toast.dismiss(toast.current!.id);
  loadFailed(later);
  toast.current!.action!.run();
  expect(start).not.toHaveBeenCalled();
  expect(part).toHaveBeenCalledTimes(1);
  expect(later).toHaveBeenCalledTimes(1);
});

it("keeps something asked for once while another failure's toast stands for it", () => {
  const [start, part] = [vi.fn(), vi.fn()];
  loadFailed(start, undefined, true);
  loadFailed(part);
  toast.current!.action!.run();
  expect(start).toHaveBeenCalledTimes(1);
  expect(part).toHaveBeenCalledTimes(1);
  // Dismissing the toast that stood for both gives it up as well.
  loadFailed(start, undefined, true);
  loadFailed(part);
  toast.dismiss(toast.current!.id);
  loadFailed(part);
  toast.current!.action!.run();
  expect(start).toHaveBeenCalledTimes(1);
  expect(part).toHaveBeenCalledTimes(2);
});

it("keeps something asked for once while its own toast waits behind a dialog", () => {
  const [start, part] = [vi.fn(), vi.fn()];
  loadFailed(start, undefined, true);
  const page = toast.current!;
  const close = openModalLayer(host, { feedback: host });
  loadFailed(part);
  // The dialog's own failure is dismissed; the page's toast, and its Retry, come back when the dialog closes.
  toast.dismiss(toast.layered[0].toast.id);
  close();
  expect(toast.current?.id).toBe(page.id);
  toast.current!.action!.run();
  expect(start).toHaveBeenCalledTimes(1);
  expect(part).toHaveBeenCalledTimes(1);
  expect(toast.current).toBeNull();
});

it("keeps something asked for once while a second failure waits behind the toast in use", () => {
  const [start, part] = [vi.fn(), vi.fn()];
  loadFailed(start, undefined, true);
  const first = toast.current!;
  toast.contact("pointer", true, first.id);
  loadFailed(part);
  expect(toast.current?.id).toBe(first.id);
  toast.contact("pointer", false, first.id);
  expect(toast.current?.id).not.toBe(first.id);
  toast.current!.action!.run();
  expect(start).toHaveBeenCalledTimes(1);
  expect(part).toHaveBeenCalledTimes(1);
});

type SurfaceId = "edge.message-tip" | "canvas.selection-area";
const surface = (id: SurfaceId, load: () => Promise<() => React.ReactNode>, frame?: Placeholder<object>) =>
  defineLazySurface({
    id,
    load,
    placeholder: frame ? { render: frame } : {},
    focus: {},
    export: "skip",
    retryToast: !frame,
  });

it("takes a surface's toast away with the last place that shows it", async () => {
  const [markers, card] = [download("markers"), download("card")];
  const Markers = surface("edge.message-tip", markers.load);
  const Card = lazyComponent(card.load);
  const show = (first: boolean, second: boolean) =>
    act(() =>
      root.render(
        <>
          {first && <Markers key="1" />}
          {second && <Markers key="2" />}
          {first && <Card />}
        </>,
      ),
    );
  await show(true, true);
  await act(async () => markers.attempts[0].reject());
  await act(async () => card.attempts[0].reject());
  await show(false, true);
  expect(toast.current?.action?.testId).toBe("lazy-load-retry");
  await show(false, false);
  expect(toast.current).toBeNull();
  // Nothing is left behind for a later Retry.
  const other = vi.fn();
  loadFailed(other);
  await act(async () => toast.current!.action!.run());
  expect(other).toHaveBeenCalledTimes(1);
  expect(markers.attempts).toHaveLength(1);
});

it("a surface whose own frame offers Retry raises no toast, and its Retry stands for other failures too", async () => {
  const markers = download("markers");
  let status: LoadStatus | undefined;
  const Markers = surface("canvas.selection-area", markers.load, (_props, now) => {
    status = now;
    return null;
  });
  await act(() => root.render(<Markers />));
  await act(async () => markers.attempts[0].reject());
  expect(status?.failed).toBe(true);
  expect(toast.current).toBeNull();
  const other = vi.fn();
  loadFailed(other);
  await act(async () => status!.retry());
  expect(markers.attempts).toHaveLength(2);
  expect(other).toHaveBeenCalledTimes(1);
  expect(toast.current).toBeNull();
  await act(async () => markers.attempts[1].resolve());
  expect(shown("markers")).toBe(true);
});
