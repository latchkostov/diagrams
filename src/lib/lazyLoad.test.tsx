// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "../interop/ui/toastRuntime";
import { lazyComponent, loadFailed, loadRecovered } from "./lazyLoad";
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
