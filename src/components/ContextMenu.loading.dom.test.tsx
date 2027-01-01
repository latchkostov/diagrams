// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MenuItem, MenuNode } from "../editor/actions";
import { ContextMenu } from "./ContextMenu";

// A submenu whose rows are still downloading (src/live/submenus.ts), and one whose own row goes away while it is open:
// the keyboard stays in the menu throughout.

const item = (id: string, more: Partial<MenuItem> = {}): MenuItem => ({ type: "item", id, label: id, ...more });
const loading = item("wait", { label: "Loading", loading: true, disabled: true });
const failed = item("wait", { label: "Retry", loading: true, disabled: false });
const faults = (children: MenuNode[]) => [item("copy"), item("faults", { children }), item("delete")];

let root: ReturnType<typeof createRoot>;
const closed = vi.fn();
const show = (items: MenuNode[]) =>
  act(() => root.render(<ContextMenu x={20} y={20} label="Node" items={items} onClose={closed} />));
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const menu = () => find("context-menu")!;
const sub = () => find("context-menu-sub");
const active = (list: HTMLElement | null) =>
  list?.querySelector("[data-active]")?.getAttribute("data-testid")?.replace("context-menu-item-", "");
/** As a keyboard does: to whatever has the focus now. */
const press = (key: string) =>
  act(() => void document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
/** Every time the focus fell to the page. */
const lost = vi.fn();
const onBlur = (e: FocusEvent) => !e.relatedTarget && lost();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  document.removeEventListener("focusout", onBlur, true);
  act(() => root.unmount());
  document.body.innerHTML = "";
  closed.mockClear();
  lost.mockClear();
  vi.unstubAllGlobals();
});

function openFaults(children: MenuNode[]) {
  show(faults(children));
  press("ArrowDown");
  press("ArrowDown");
  if (active(menu()) !== "faults") press("ArrowUp");
  expect(active(menu())).toBe("faults");
  press("ArrowRight");
  expect(document.activeElement).toBe(sub());
  document.addEventListener("focusout", onBlur, true);
  return sub()!;
}

it("rows that arrive fill the open submenu, which keeps the keyboard", () => {
  const list = openFaults([loading]);
  expect(active(list)).toBeUndefined();
  expect(list.getAttribute("aria-busy")).toBe("true");
  show(faults([item("slow"), item("fail")]));
  expect(sub()).toBe(list);
  expect(list.hasAttribute("aria-busy")).toBe(false);
  expect(document.activeElement).toBe(list);
  expect(lost).not.toHaveBeenCalled();
  expect(active(list)).toBe("slow");
  press("ArrowDown");
  expect(active(list)).toBe("fail");
});

it("Retry keeps the menu open and the keyboard in it, until the rows are here", () => {
  const retry = vi.fn();
  const pick = vi.fn();
  const list = openFaults([loading]);
  show(faults([{ ...failed, run: retry }]));
  expect(active(list)).toBe("wait");
  press("Enter");
  expect(retry).toHaveBeenCalledOnce();
  expect(closed).not.toHaveBeenCalled();
  show(faults([loading]));
  expect(active(list)).toBeUndefined();
  show(faults([item("slow", { run: pick }), item("fail")]));
  expect(sub()).toBe(list);
  expect(lost).not.toHaveBeenCalled();
  press("Enter");
  expect(pick).toHaveBeenCalledOnce();
});

it("rows that arrive for the pointer highlight nothing, and Retry clicked takes the keyboard along", async () => {
  show(faults([loading]));
  vi.useFakeTimers();
  act(() => void find("context-menu-item-faults")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })));
  act(() => void vi.advanceTimersByTime(1000));
  vi.useRealTimers();
  const list = sub()!;
  show(faults([failed]));
  expect(active(list)).toBeUndefined();
  act(() => find("context-menu-item-wait")!.click());
  expect(document.activeElement).toBe(list);
  show(faults([loading]));
  show(faults([item("slow"), item("fail")]));
  expect(sub()).toBe(list);
  expect(active(list)).toBe("slow");
});

it("a row that goes away with its submenu open gives the keyboard back to the menu", () => {
  openFaults([item("slow"), item("fail")]);
  show([item("copy"), item("delete")]);
  expect(sub()).toBeNull();
  expect(document.activeElement).toBe(menu());
  press("ArrowDown");
  expect(active(menu())).toBe("delete");
});
