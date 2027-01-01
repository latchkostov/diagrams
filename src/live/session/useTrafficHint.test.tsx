// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTrafficHint as viewerHint } from "../../export/viewer/trafficHint";
import type { DiagramFile } from "../../model/types";
import { emptyInputs } from "../playbackInputs";
import * as watch from "../watchBridge";
import { useTrafficHint } from "./useTrafficHint";

const diagram: DiagramFile = {
  format: "diagrams/v1",
  title: "D",
  nodes: [
    { id: "web", stencil: "service.node", label: "Web app", x: 0, y: 0 },
    { id: "db", stencil: "db.postgres", label: "Db", x: 300, y: 0 },
  ],
  edges: [{ id: "e", from: "web", to: "db" }],
};
const quiet: DiagramFile = {
  ...diagram,
  nodes: [
    { id: "user", stencil: "client.user", label: "User", x: -300, y: 0, props: { ratePerSec: 0 } },
    ...diagram.nodes,
  ],
  edges: [...diagram.edges, { id: "u", from: "user", to: "web" }],
};
const sending: DiagramFile = { ...quiet, nodes: quiet.nodes.map((n) => ({ ...n, props: undefined })) };

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const editor = {} as NonNullable<Parameters<typeof useTrafficHint>[0]["editor"]>;
async function shown(d: DiagramFile, over: Partial<Parameters<typeof useTrafficHint>[0]> = {}, state: object = {}) {
  const askEdit = vi.fn();
  function Notice() {
    return useTrafficHint({
      session: {
        controller: { currentDiagram: d },
        state: { simulation: null, traffic: true, inputs: emptyInputs(), ...state },
      } as never,
      editor,
      presenting: false,
      camera: { dispatch: vi.fn() } as never,
      askEdit,
      ...over,
    });
  }
  await act(async () => {
    root.render(<Notice />);
    await vi.dynamicImportSettled();
  });
  // The offer's own code, once it's there.
  await act(async () => void (await vi.dynamicImportSettled()));
  return { says: container.textContent!.replace(/[\u2068\u2069]/g, ""), askEdit };
}

it("says that nothing sends, with the offer, and asks for the edit when it's pressed", async () => {
  const { says, askEdit } = await shown(diagram);
  expect(says).toBe("Nothing is sending traffic yet.Send traffic into Web appAt an example rate.");
  await act(() => container.querySelector<HTMLElement>('[data-testid="send-traffic-web"]')!.click());
  expect(askEdit).toHaveBeenCalledWith({ id: "traffic:web", components: ["web"] }, expect.any(Function));
});

it("offers to start the source that is there, beside the simulations that have traffic", async () => {
  expect((await shown(quiet)).says).toBe("Nothing is sending traffic yet.Send traffic from UserAt an example rate.");
  const simulations = [{ id: "s", title: "S", traffic: [{ node: "user", atMs: 0 }] }] as never;
  expect((await shown({ ...quiet, simulations })).says).toBe(
    "Nothing is sending traffic yet.Pick a simulation, or send example traffic:Send traffic from UserAt an example rate.",
  );
});

it("says what comes first when nothing takes a message", async () => {
  expect((await shown({ ...diagram, nodes: [], edges: [] })).says).toBe(
    "Nothing is sending traffic yet.Add a component that takes messages first.",
  );
});

it("keeps the message without the offer where the diagram can't be edited", async () => {
  expect((await shown(diagram, { editor: undefined })).says).toBe("Nothing is sending traffic yet.");
  const presented = (await shown(diagram, { presenting: true })).says;
  expect(presented).toContain("Nothing is sending traffic yet.");
  expect(presented).toContain("choose Inject to send a request.");
  // Nothing can be added there.
  expect(presented).not.toMatch(/\badd\b/i);
  expect(container.querySelector("button")).toBeNull();
  vi.spyOn(watch, "useFollowing").mockReturnValue(true);
  expect((await shown(diagram)).says).toBe("Nothing is sending traffic yet.");
});

it("is quiet when something sends, in a simulation, and with the traffic off", async () => {
  expect((await shown(sending)).says).toBe("");
  expect((await shown(diagram, {}, { simulation: {} })).says).toBe("");
  expect((await shown(diagram, {}, { traffic: false })).says).toBe("");
});

it("says it in an exported file too, without the offer", () => {
  const says = (role: string, over: object = {}) =>
    viewerHint({
      session: { state: { simulation: null, traffic: true, snapshot: { nodes: { a: { role } } }, ...over } } as never,
    });
  expect(says("processor")).toBe("Nothing is sending traffic yet.");
  expect(says("source")).toBeNull();
  expect(says("processor", { simulation: {} })).toBeNull();
  expect(says("processor", { traffic: false })).toBeNull();
});
