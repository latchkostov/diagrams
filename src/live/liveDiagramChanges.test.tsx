// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import type { DiagramFile, Simulation } from "../model/types";
import { t } from "../i18n";
import { LiveController } from "./controller";
import { editsFor, type EditHost } from "./session/edits";
import { useLiveDiagramChanges } from "./session/useLiveDiagramChanges";
import { LiveSync } from "./session/liveSync";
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

describe("says that the simulation restarted when a run could have lost something", () => {
  const shop = (ratePerSec: number): DiagramFile => ({
    format: "diagrams/v1",
    title: "D",
    nodes: [
      { id: "user", stencil: "client.user", label: "User", x: 0, y: 0, props: { ratePerSec } },
      { id: "web", stencil: "service.node", label: "Web", x: 300, y: 0 },
    ],
    edges: [{ id: "e", from: "user", to: "web", kind: "sync", props: { latencyMs: 2000 } }],
  });
  const later: Simulation = {
    id: "later",
    title: "Later",
    durationMs: 60_000,
    traffic: [{ id: "t", node: "user", shape: { kind: "constant", ratePerSec: 5, fromMs: 5000, durationMs: 10_000 } }],
  };
  /** A component is added to what runs. What was said of it. */
  const edited = (
    start: DiagramFile,
    before: (c: LiveController) => void,
    change = (d: DiagramFile): DiagramFile => ({
      ...d,
      nodes: [...d.nodes, { id: "new", stencil: "service.node", label: "New", x: 600, y: 0 }],
    }),
  ) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const controller = new LiveController(start, { replayDelayMs: 0 });
    controller.setTraffic(true);
    controller.setPlaying(true);
    before(controller);
    const next = change(controller.currentDiagram);
    const flash = vi.fn();
    const session = {
      controller,
      sync: new LiveSync(controller),
      getDiagram: () => next,
      flash,
      draftRef: {},
      state: {},
      draft: null,
      simulations: [later],
    } as unknown as LiveSessionState;
    function Probe() {
      useLiveDiagramChanges({ session, editor: {} as EditorApi, privateDiagram: false });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<ReactFlowProvider children={<Probe />} />));
    act(() => void vi.advanceTimersByTime(300));
    expect(controller.currentDiagram).toBe(next);
    act(() => root.unmount());
    controller.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    return flash.mock.calls.map(([text]) => text);
  };
  // Nothing reads from "New".
  const restarted = [t("liveSession.restartedReader")];

  it("a simulation whose traffic starts later", () => {
    const said = edited(shop(0), (c) => {
      c.selectSimulation(later);
      c.advance(3000);
      expect(c.snapshot().time).toBeGreaterThan(2000);
      expect(c.snapshot().events).toEqual([]);
    });
    expect(said).toEqual([t("liveSession.restartedSaved")]);
  });

  it("Free play with a source whose first message is still to come", () => {
    const said = edited(shop(0.01), (c) => {
      c.advance(100);
      expect(c.snapshot()).toMatchObject({ inSystem: 0, events: [] });
    });
    expect(said).toEqual(restarted);
  });

  it("Free play with a message on its way, which the published state hasn't got yet", () => {
    const said = edited(shop(50), (c) => {
      c.advance(100);
      expect(c.getState().snapshot.events).toEqual([]);
      expect(c.snapshot().inSystem).toBeGreaterThan(0);
    });
    expect(said).toEqual(restarted);
  });

  it("Free play with a message on its way from a source that has stopped since", () => {
    const said = edited(shop(50), (c) => {
      c.advance(100);
      c.updateDiagram(shop(0));
      expect(c.snapshot().inSystem).toBeGreaterThan(0);
    });
    expect(said).toEqual(restarted);
  });

  it("not in Free play with nothing that sends and nothing that moves", () => {
    expect(edited(shop(0), (c) => c.advance(3000))).toEqual([]);
  });

  it("without a word about additions when something else changed", () => {
    const said = edited(
      shop(50),
      (c) => c.advance(1000),
      (d) => ({ ...d, edges: [] }),
    );
    expect(said).toEqual([t("liveSession.restarted")]);
  });

  it("without a word about additions after a fix in Live, which nobody asked more of; once", async () => {
    const queue = { id: "new", stencil: "aws.sqs", label: "Failed orders", x: 600, y: 0 };
    let d = shop(50);
    const host = {
      controller: { getState: () => ({ simulation: null }) },
      getDiagram: () => d,
      view: () => null,
      locked: () => false,
    } as unknown as EditHost;
    await new Promise<void>((made) =>
      editsFor(host)({ id: "dlq:web", components: ["web"] }, () => {
        d = { ...d, nodes: [...d.nodes, queue] };
        made();
      }),
    );
    const run = () =>
      edited(
        shop(50),
        (c) => c.advance(1000),
        () => ({ ...d }),
      );
    expect(run()).toEqual([t("liveSession.restarted")]);
    // The same one, drawn by hand.
    expect(run()).toEqual(restarted);
  });

  it("nothing when a consumer joins, and that the run went back when that is undone", () => {
    const topic: DiagramFile = { ...shop(50), edges: [] };
    topic.nodes[1] = { id: "web", stencil: "kafka.topic", label: "Topic", x: 300, y: 0 };
    topic.edges.push({ id: "e", from: "user", to: "web" });
    const more = (d: DiagramFile): DiagramFile => ({
      ...d,
      nodes: [...d.nodes, { id: "new", stencil: "service.node", label: "New", x: 600, y: 0 }],
      edges: [...d.edges, { id: "n", from: "web", to: "new" }],
    });
    expect(edited(topic, (c) => c.advance(2000), more)).toEqual([]);
    const undone = (c: LiveController) => {
      c.advance(2000);
      c.updateDiagram(more(topic));
      c.advance(2000);
    };
    expect(edited(topic, undone, () => ({ ...topic }))).toEqual([t("liveSession.wentBack")]);
  });
});
