// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { capacityOverlay } from "../live/capacityOverlay";
import { DIAGRAMS_CHANGED } from "../lib/diagramIO";
import { paletteHost } from "../palette/host";
import { visitChoice } from "./choice";
import * as site from "./site";
import { VisitsMount } from "./VisitsMount";

/** How many of the mount's four sources it listens to. */
async function subscriptions() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const spies = [
    vi.spyOn(paletteHost, "subscribe"),
    vi.spyOn(capacityOverlay, "subscribe"),
    vi.spyOn(visitChoice, "subscribe"),
  ];
  const listen = vi.spyOn(window, "addEventListener");
  const root = createRoot(document.createElement("div"));
  await act(() => root.render(<VisitsMount slug="kafka-order-pipeline" view="canvas" presenting={false} />));
  const count =
    spies.filter((s) => s.mock.calls.length).length +
    (listen.mock.calls.some(([type]) => type === DIAGRAMS_CHANGED) ? 1 : 0);
  await act(() => root.unmount());
  return count;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("listens to nothing where no visits are counted", async () => {
  vi.spyOn(site, "countsHere").mockReturnValue(false);
  expect(await subscriptions()).toBe(0);
});

it("listens to all four where they are", async () => {
  vi.spyOn(site, "countsHere").mockReturnValue(true);
  expect(await subscriptions()).toBe(4);
});
