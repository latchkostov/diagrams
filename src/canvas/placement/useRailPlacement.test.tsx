import { renderToStaticMarkup } from "react-dom/server";
import type { DragEvent } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import { STENCIL_DND_MIME } from "../../lib/canvasBridge";
import * as gestures from "../gestures";
import { useRailPlacement } from "./useRailPlacement";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Drops a stencil on a card, on a line or on empty canvas, on an editor that makes `made`. */
function drop(on: "node" | "line" | "canvas", made: boolean) {
  vi.stubGlobal("document", { elementFromPoint: () => null });
  const frames = vi.fn((run: () => void) => run());
  vi.stubGlobal("requestAnimationFrame", frames);
  vi.spyOn(gestures, "connectTarget").mockReturnValue(
    (on === "node" ? { kind: "node", id: "a" } : { kind: "none" }) as ReturnType<typeof gestures.connectTarget>,
  );
  const calls: string[] = [];
  const answer = (name: string, value: unknown) => () => (calls.push(name), made ? value : null);
  const editor = {
    getEdge: () => ({}),
    createConnected: answer("connect", { id: "new" }),
    insertNode: answer("insert", { id: "new" }),
    addNode: answer("add", "new"),
    keepClear: () => calls.push("clear"),
  } as unknown as EditorApi;
  const hover = { lit: () => (on === "line" ? "ab" : null), at: () => {}, clear: () => {} };
  let handlers!: ReturnType<typeof useRailPlacement>;
  function Rail() {
    handlers = useRailPlacement(
      true,
      () => hover as unknown as ReturnType<Parameters<typeof useRailPlacement>[1]>,
      () => undefined,
      (p) => p,
      "card" as Parameters<typeof useRailPlacement>[4],
      { placing: () => {} } as Parameters<typeof useRailPlacement>[5],
      editor,
      () => void calls.push("reveal"),
    );
    return null;
  }
  renderToStaticMarkup(<Rail />);
  const event = {
    clientX: 1,
    clientY: 1,
    preventDefault: () => {},
    dataTransfer: { getData: (type: string) => (type === STENCIL_DND_MIME ? "redis.cache" : "") },
  } as unknown as DragEvent;
  handlers[0](event);
  handlers[2](event);
  return calls;
}

it.each([
  ["node", ["connect", "reveal"], ["connect"]],
  ["line", ["insert"], ["insert"]],
  ["canvas", ["add", "clear"], ["add"]],
] as const)("drops a stencil on a %s, and tries nothing else when that is refused", (on, made, refused) => {
  expect(drop(on, true)).toEqual(made);
  expect(drop(on, false)).toEqual(refused);
});
