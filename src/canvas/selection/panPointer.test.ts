// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { captureCanvasPointer } from "./panPointer";

it("captures canvas pans and primary card drags while leaving controls and ports alone", () => {
  const pane = document.createElement("div");
  pane.className = "react-flow__pane";
  const card = document.createElement("div");
  pane.append(card);
  const capture = vi.fn();
  card.setPointerCapture = capture;
  const down = (button: number, edit: boolean, space = false, pointerType = "mouse", target: Element = card) => {
    const event = new PointerEvent("pointerdown", { button, pointerId: 17, pointerType });
    target.addEventListener("pointerdown", (e) => captureCanvasPointer(e as PointerEvent, edit, space), { once: true });
    target.dispatchEvent(event);
  };
  down(0, true);
  down(2, true);
  down(0, false, false, "touch");
  expect(capture).not.toHaveBeenCalled();
  down(1, true);
  down(0, true, true);
  down(0, false);
  expect(capture.mock.calls).toEqual([[17], [17], [17]]);
  pane.className = "react-flow__viewport";
  const wrapper = document.createElement("div");
  wrapper.className = "react-flow__node nopan";
  pane.append(wrapper);
  wrapper.append(card);
  card.className = "dn";
  const caption = document.createElement("span");
  caption.setPointerCapture = vi.fn();
  card.append(caption);
  down(1, true, false, "mouse", caption);
  expect(caption.setPointerCapture).not.toHaveBeenCalled();
  expect(capture).toHaveBeenCalledTimes(4);
  capture.mockClear();
  down(0, true, false, "mouse", caption);
  expect(capture).toHaveBeenCalledExactlyOnceWith(17);
  expect(caption.setPointerCapture).not.toHaveBeenCalled();
  capture.mockClear();
  for (const className of ["nodrag", "react-flow__handle nodrag nopan", "nopan"]) {
    caption.className = className;
    down(0, true, false, "mouse", caption);
  }
  down(0, true, false, "touch");
  down(0, true, false, "pen");
  down(2, true);
  expect(caption.setPointerCapture).not.toHaveBeenCalled();
  for (const className of ["nopan", ""]) {
    card.className = className;
    if (!className) pane.className = "";
    down(1, true);
  }
  expect(capture).not.toHaveBeenCalled();
  pane.className = "react-flow__pane";
  const button = document.createElement("button");
  button.setPointerCapture = capture;
  pane.append(button);
  button.addEventListener("pointerdown", (e) => captureCanvasPointer(e, false, false));
  button.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerType: "mouse" }));
  expect(capture).not.toHaveBeenCalled();
});
