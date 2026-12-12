// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import type { Point } from "../geometry/rect";
import { onDots } from "./connectDots";
import { createInteractionController } from "./controller";
import { watchConnectionGesture, type ViewportSource } from "./watchConnectionGesture";

vi.mock("./connectDots", () => ({ onDots: vi.fn() }));

const down = { clientX: 160, clientY: 80 };
const moved = { clientX: 760, clientY: 240 };
const other = { identifier: 8, ...down };
const touchStart = () =>
  Object.assign(new Event("touchstart"), { touches: [{ identifier: 0, ...down }] }) as unknown as TouchEvent;
const touchMove = (...changedTouches: (typeof other)[]) =>
  Object.assign(new Event("touchmove", { bubbles: true }), { changedTouches });

function harness() {
  const controller = createInteractionController(
    {
      active: () => null,
      resolve: () => ({ state: "gone" }),
      focus: () => false,
      connected: () => true,
      publish: () => {},
    },
    { frame: () => () => {}, microtask: (run) => run() },
  );
  onTestFinished(() => {
    if (controller.gesture) controller.endGesture(controller.gesture.seq, "cancel");
  });
  const preview = { kind: "connect", from: "source", over: null } as const;
  const move = vi.fn((screen: Point) => ({ ...preview, screen }));
  const clean = vi.fn();
  let dots!: () => void;
  vi.mocked(onDots).mockImplementationOnce((run) => {
    dots = run;
    return () => {};
  });
  let pan!: () => void;
  const viewport: ViewportSource = {
    subscribe(listener) {
      pan = () => listener({ transform: [1, 0, 1] }, { transform: [0, 0, 1] });
      return () => {};
    },
  };
  const start = (event: MouseEvent | TouchEvent) => {
    const seq = controller.beginGesture("connect", preview, {
      via: "touches" in event ? "touch" : "mouse",
      commit: vi.fn(),
    });
    watchConnectionGesture(controller, seq, move, clean, viewport, event);
  };
  return { controller, start, move, clean, pan: () => pan(), dots: () => dots() };
}

it.each(["mouse", "touch"])("previews the activating %s move and re-resolves it while held", (via) => {
  const { controller, start, move, pan, dots } = harness();
  const press = via === "mouse" ? new MouseEvent("mousedown", down) : touchStart();
  const activate =
    via === "mouse"
      ? new MouseEvent("mousemove", { bubbles: true, ...moved })
      : touchMove(other, { identifier: 0, ...moved });
  // XYHandle starts during document bubble, after the corresponding pointermove.
  document.addEventListener(activate.type, () => start(press), { once: true });
  document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...moved }));
  document.body.dispatchEvent(activate);
  const screen = { x: 760, y: 240 };
  expect(controller.gesture?.preview).toMatchObject({ screen });
  expect(move.mock.calls).toEqual([[screen]]);
  document.body.dispatchEvent(activate);
  pan();
  dots();
  expect(move.mock.calls).toEqual([[screen], [screen], [screen]]);
  document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...down }));
  document.body.dispatchEvent(activate);
  expect(move).toHaveBeenCalledTimes(4);
  const latest = { x: 160, y: 80 };
  expect(controller.gesture?.preview).toMatchObject({ screen: latest });
  pan();
  dots();
  expect(move.mock.calls.slice(4)).toEqual([[latest], [latest]]);
});

it("waits for the owning touch even if another touch moves first", () => {
  const { start, move } = harness();
  start(touchStart());
  window.dispatchEvent(touchMove(other));
  expect(move).not.toHaveBeenCalled();
  window.dispatchEvent(touchMove(other, { identifier: 0, ...moved }));
  expect(move).toHaveBeenCalledExactlyOnceWith({ x: 760, y: 240 });
});

it("retires the pending mouse sample when a newer pointermove arrives", () => {
  const { start, move } = harness();
  start(new MouseEvent("mousedown", down));
  document.dispatchEvent(new PointerEvent("pointermove", moved));
  window.dispatchEvent(new MouseEvent("mousemove", down));
  expect(move).toHaveBeenCalledTimes(1);
  expect(move.mock.calls[0][0]).toEqual({ x: 760, y: 240 });
});

it("leaves click-connect on its normal pointer path", () => {
  const { start, move, pan } = harness();
  start(new MouseEvent("click", down));
  window.dispatchEvent(new MouseEvent("mousemove", moved));
  expect(move).not.toHaveBeenCalled();
  pan();
  expect(move).toHaveBeenCalledExactlyOnceWith({ x: 160, y: 80 });
});

it.each(["cancellation", "supersession"])("retires the pending move and stale feedback on %s", (end) => {
  const { start, controller, move, clean, pan, dots } = harness();
  const remove = vi.spyOn(window, "removeEventListener");
  onTestFinished(() => remove.mockRestore());
  if (end === "cancellation") {
    start(touchStart());
    document.dispatchEvent(Object.assign(new Event("touchcancel"), { changedTouches: [{ identifier: 0 }] }));
    expect(remove).toHaveBeenCalledWith("touchmove", expect.any(Function));
    window.dispatchEvent(touchMove({ identifier: 0, ...moved }));
  } else {
    start(new MouseEvent("mousedown", down));
    controller.beginGesture(
      "connect",
      { kind: "connect", from: "next", over: null },
      { via: "mouse", commit: vi.fn() },
    );
    expect(remove).toHaveBeenCalledWith("mousemove", expect.any(Function));
    window.dispatchEvent(new MouseEvent("mousemove", moved));
  }
  expect(clean).toHaveBeenCalledOnce();
  // A subscriber can already be in the notification snapshot at teardown.
  pan();
  dots();
  expect(move).not.toHaveBeenCalled();
});
