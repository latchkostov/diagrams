import { expect, it, vi } from "vitest";
import { registerFrameCapture, registerLiveMarks, suspendFrameCapture, takeOffLiveMarks } from "./frameCapture";
it("suspends and restores identity and frame decoration together", () => {
  const viewport = {} as Element;
  const identity = vi.fn();
  const frame = vi.fn();
  const suspendIdentity = vi.fn(() => identity);
  const suspendFrame = vi.fn(() => frame);
  const unregisterIdentity = registerFrameCapture(viewport, suspendIdentity);
  const unregisterFrame = registerFrameCapture(viewport, suspendFrame);
  const release = suspendFrameCapture(viewport);
  expect(suspendIdentity).toHaveBeenCalledOnce();
  expect(suspendFrame).toHaveBeenCalledOnce();
  release();
  expect(identity).toHaveBeenCalledOnce();
  expect(frame).toHaveBeenCalledOnce();
  unregisterIdentity();
  unregisterFrame();
});
it("suspends detail that mounts during capture and resumes only after the last capture", () => {
  const viewport = {} as Element;
  const first = suspendFrameCapture(viewport);
  const resume = vi.fn();
  const suspend = vi.fn(() => resume);
  const unregister = registerFrameCapture(viewport, suspend);
  expect(suspend).toHaveBeenCalledOnce();
  const second = suspendFrameCapture(viewport);
  first();
  first();
  expect(resume).not.toHaveBeenCalled();
  second();
  expect(resume).toHaveBeenCalledOnce();
  unregister();
});
it("unregistering a suspended surface never reapplies its mutations", () => {
  const viewport = {} as Element;
  const resume = vi.fn();
  const unregister = registerFrameCapture(viewport, () => resume);
  const release = suspendFrameCapture(viewport);
  unregister();
  release();
  expect(resume).toHaveBeenCalledOnce();
});
it("captures natural identity size even before any canvas surface has registered", () => {
  // The frame-detail chunk may still be loading (or have failed): nothing registered, yet the image
  // must not inherit the on-screen zoom that counter-scales titles and icons.
  const props = new Map<string, string>();
  const style = {
    getPropertyValue: (name: string) => props.get(name) ?? "",
    setProperty: (name: string, value: string) => void props.set(name, value),
    removeProperty: (name: string) => void props.delete(name),
  };
  const viewport = { style } as unknown as Element;
  const first = suspendFrameCapture(viewport);
  expect(props.get("--rf-zoom-exact")).toBe("1");
  const nested = suspendFrameCapture(viewport);
  nested();
  expect(props.get("--rf-zoom-exact")).toBe("1");
  first();
  expect(props.has("--rf-zoom-exact")).toBe(false);
  props.set("--rf-zoom-exact", "0.24");
  const again = suspendFrameCapture(viewport);
  expect(props.get("--rf-zoom-exact")).toBe("1");
  again();
  expect(props.get("--rf-zoom-exact")).toBe("0.24");
});
it("marks the enclosing flow root during capture so hover styles stay out of exports", () => {
  const attrs = new Map<string, string>();
  const flow = {
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute: (name: string) => void attrs.delete(name),
  };
  const viewport = {
    closest: (selector: string) => (selector === ".react-flow" ? flow : null),
  } as unknown as Element;
  const first = suspendFrameCapture(viewport);
  expect(attrs.has("data-frame-capture")).toBe(true);
  const nested = suspendFrameCapture(viewport);
  first();
  expect(attrs.has("data-frame-capture")).toBe(true);
  nested();
  expect(attrs.has("data-frame-capture")).toBe(false);
});
it("takes Live's marks off only when asked, and not once Live has ended", () => {
  const viewport = {} as Element;
  const putBack = vi.fn();
  const takeOff = vi.fn(() => putBack);
  const unregister = registerLiveMarks(viewport, takeOff);
  suspendFrameCapture(viewport)();
  expect(takeOff).not.toHaveBeenCalled();
  takeOffLiveMarks(viewport)();
  expect(takeOff).toHaveBeenCalledOnce();
  expect(putBack).toHaveBeenCalledOnce();
  unregister();
  takeOffLiveMarks(viewport)();
  expect(takeOff).toHaveBeenCalledOnce();
});
it("keeps Live's marks off until the last of overlapping pictures is taken, each counted once", () => {
  const viewport = {} as Element;
  const putBack = vi.fn();
  const takeOff = vi.fn(() => putBack);
  registerLiveMarks(viewport, takeOff);
  const first = takeOffLiveMarks(viewport);
  const second = takeOffLiveMarks(viewport);
  expect(takeOff).toHaveBeenCalledOnce();
  first();
  first();
  expect(putBack).not.toHaveBeenCalled();
  second();
  expect(putBack).toHaveBeenCalledOnce();
});
it("tells a Live that starts during a picture, and puts nothing back into one that ended", () => {
  const viewport = {} as Element;
  const release = takeOffLiveMarks(viewport);
  const putBack = vi.fn();
  const takeOff = vi.fn(() => putBack);
  const unregister = registerLiveMarks(viewport, takeOff);
  expect(takeOff).toHaveBeenCalledOnce();
  unregister();
  expect(putBack).toHaveBeenCalledOnce();
  release();
  expect(putBack).toHaveBeenCalledOnce();
});
it("leaves nothing aside when something fails to step aside", () => {
  const viewport = {} as Element;
  const putBack = vi.fn();
  registerFrameCapture(viewport, () => putBack);
  const broken = registerFrameCapture(viewport, () => {
    throw new Error("no");
  });
  expect(() => suspendFrameCapture(viewport)).toThrow("no");
  expect(putBack).toHaveBeenCalledOnce();
  broken();
  // The count is right again: the next picture suspends and resumes.
  suspendFrameCapture(viewport)();
  expect(putBack).toHaveBeenCalledTimes(2);
});
