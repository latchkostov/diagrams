// @vitest-environment happy-dom
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PrivacyFlags } from "./diagramIO";

let flags: PrivacyFlags;
vi.mock("./diagramIO", () => ({ DIAGRAMS_CHANGED: "diagrams:changed", getPrivacyFlags: () => ({ ...flags }) }));
import { usePrivacyFlags } from "./usePrivacy";

let revision = 0;
let renders = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
/** An update React makes at once, as when the canvas publishes itself after an edit. */
const edit = () =>
  act(() => {
    revision++;
    for (const fn of listeners) fn();
  });
const saved = () => act(() => void window.dispatchEvent(new CustomEvent("diagrams:changed")));

function Probe() {
  renders++;
  useSyncExternalStore(subscribe, () => revision);
  return <i>{JSON.stringify(usePrivacyFlags("mine"))}</i>;
}

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  flags = {};
  root = createRoot(host);
  await act(() => root.render(<Probe />));
  await edit();
  renders = 0;
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("a save that changes no flag leaves no work behind for the next edit", async () => {
  await saved();
  await edit();
  expect(renders).toBe(1);
});

it("follows the flags there and back", async () => {
  flags = { private: true };
  await saved();
  expect(host.textContent).toBe('{"private":true}');
  flags = {};
  await saved();
  expect(host.textContent).toBe("{}");
  // Both before React renders again: the last one wins.
  await act(() => {
    flags = { private: true };
    window.dispatchEvent(new CustomEvent("diagrams:changed"));
    flags = {};
    window.dispatchEvent(new CustomEvent("diagrams:changed"));
  });
  expect(host.textContent).toBe("{}");
});
