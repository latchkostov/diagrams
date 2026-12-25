// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import type { DiagramFile, Simulation } from "../model/types";
import { useLiveDiagramChanges } from "./session/useLiveDiagramChanges";
import type { LiveSessionState } from "./session/useLiveSessionState";

vi.mock("./urlParams", () => ({ writeLiveParams: () => {} }));

it("the run gets the document again when anything Live reads of it changes, not only its nodes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const sync = { diagram: vi.fn(() => () => {}), simulations: vi.fn(), setFollowing: vi.fn() };
  const stable = { sync, getDiagram: () => ({}), flash: () => {}, draftRef: {}, state: {}, draft: null };
  const editor = {} as EditorApi;
  type Parts = Pick<DiagramFile, "prices" | "planning"> & { simulations: Simulation[] };
  function Probe({ prices, planning, simulations }: Parts) {
    const session = { ...stable, simulations } as unknown as LiveSessionState;
    useLiveDiagramChanges({ session, editor, privateDiagram: false, prices, planning });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  let parts: Parts = { simulations: [] };
  const render = (patch: Partial<Parts>) => {
    parts = { ...parts, ...patch };
    const before = sync.diagram.mock.calls.length;
    act(() => root.render(<ReactFlowProvider children={<Probe {...parts} />} />));
    return sync.diagram.mock.calls.length - before;
  };
  expect(render({})).toBe(1);
  expect(render({})).toBe(0);
  expect(render({ prices: { currency: "EUR", asOf: "2026-12-24", stencils: {} } })).toBe(1);
  expect(render({ planning: { revision: "p4-w3" } })).toBe(1);
  expect(render({ simulations: [{ id: "busy", title: "Busy", traffic: [] }] })).toBe(1);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
