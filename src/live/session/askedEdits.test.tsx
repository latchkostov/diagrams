// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { readFileSync } from "node:fs";
import { act, type ReactElement, type ReactNode, type SetStateAction } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CameraController } from "../../canvas/camera";
import { t } from "../../i18n";
import { retryFailed } from "../../lib/lazyLoad";
import type { DiagramFile } from "../../model/types";
import { stencilRole } from "../../stencils/roles";
import { editorHarness } from "../../test/editorHarness";
import type { CapacityFix } from "../capacityModel";
import { LiveController } from "../controller";
import { connectedSources } from "../sending";
import type { TroubleAction } from "../observedTrouble";
import type { SlowMotionView } from "../slowmo/useSlowMotion";
import type { TrafficOffer } from "../trafficOffers";
import { watchBridge } from "../watchBridge";
import { editsWaiting } from "./edits";
import { LiveSync } from "./liveSync";
import { useAskEdit } from "./useAskEdit";
import { useCapacityEntry, useCapacityInputs } from "./useCapacityInputs";
import { useLiveCommands } from "./useLiveCommands";
import { useLiveFixes } from "./useLiveFixes";
import { useTrafficHint } from "./useTrafficHint";
import type { LiveSessionState } from "./useLiveSessionState";
import type { TraceSpotlight } from "./useTraceSpotlight";

// The rule for everything Live does once its code has downloaded (./edits.ts): it remembers what it was asked for, and
// when that no longer holds, as the code arrives or as Retry is pressed, nothing happens and the person is told.
// Each action, through Live's own hooks, against each way that can end.

const net = vi.hoisted(() => ({
  said: vi.fn((_text: string) => 1),
  pending: [] as { arrive(): void; fail(): void }[],
}));
vi.mock("../../interop/ui/toast", async (original) => ({
  ...(await original<typeof import("../../interop/ui/toast")>()),
  notify: net.said,
}));
vi.mock("../../lib/lazyLoad", async (original) => {
  const real = await original<typeof import("../../lib/lazyLoad")>();
  return {
    ...real,
    // The edits' code is asked for anew each time, held until the test lets it through or fails it.
    loadOnce: <T,>(load: () => Promise<T>) =>
      String(load).includes("liveEdits")
        ? async () => {
            await new Promise<void>((resolve, reject) =>
              net.pending.push({ arrive: resolve, fail: () => reject(new Error("offline")) }),
            );
            return String(load) && (await import("../liveEdits"));
          }
        : real.loadOnce(load),
  };
});

const kafka = JSON.parse(readFileSync("src/examples/kafka-order-pipeline.json", "utf8")) as DiagramFile;
const NODE = "payments";
const BROKER = kafka.nodes.find((n) => n.stencil === "kafka.topic")!.id;
/** The same system with every rate at zero: Live offers to send traffic. */
const quiet: DiagramFile = {
  ...kafka,
  nodes: kafka.nodes.map((n) =>
    stencilRole(n.stencil) === "source" ? { ...n, props: { ...n.props, ratePerSec: 0 } } : n,
  ),
};
const SOURCE = connectedSources(quiet)[0].id;
const FIX = {
  label: "More of them",
  changes: [{ nodeId: NODE, key: "replicas", from: 1, to: 7 }],
} as unknown as CapacityFix;

let mounted: (() => void) | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  net.said.mockClear();
  net.pending = [];
});
afterEach(() => {
  mounted?.();
  mounted = undefined;
  watchBridge.setFollower(null);
  vi.unstubAllGlobals();
});

function live(action?: string) {
  const diagram = action === "sendTraffic" ? quiet : kafka;
  const h = editorHarness(diagram);
  // Edits of the document (its simulations) are read back, as the canvas does.
  Object.assign(h.deps, {
    setMeta: (next: SetStateAction<typeof h.deps.meta>) => {
      h.deps.meta = typeof next === "function" ? next(h.deps.meta) : next;
      h.commit();
    },
  });
  h.commit();
  const controller = new LiveController(diagram, { replayDelayMs: 0 });
  controller.selectSimulation(kafka.simulations![0]);
  controller.setPlaying(false);
  controller.setInputs({ ...controller.getState().inputs, traffic: 2 });
  controller.flush();
  const setPanel = vi.fn();
  const flash = vi.fn();
  const onSaveDiagram = vi.fn();
  const slowRef: { current: SlowMotionView | null } = { current: null };
  const camera = { dispatch: vi.fn() } as unknown as CameraController;
  const session = {
    controller,
    getDiagram: () => h.api.getDiagram(),
    simsRef: { current: kafka.simulations! },
    draftRef: { current: null },
    setDraft: vi.fn(),
    setTrace: vi.fn(),
    setEvents: vi.fn(),
    setPanel,
    flash,
    sync: new LiveSync(controller),
    state: controller.getState(),
    capacityOpen: false,
  } as unknown as LiveSessionState;
  const spotlight = { slowRef } as unknown as TraceSpotlight;
  let applyFix!: (fix: CapacityFix) => void;
  let asks!: {
    applyFix(): void;
    saveInputs(): void;
    addEntry(): void;
    addReader(): void;
    addDeadLetterQueue(): void;
    startStorm(): void;
    sendTraffic(): void;
  };
  type Props = { presenting: boolean; capturing: boolean };
  let props: Props = { presenting: false, capturing: false };
  function Live({ presenting, capturing }: Props) {
    const askEdit = useAskEdit({ session, spotlight, presenting, capturing });
    const setCapacityError = () => {};
    const commands = useLiveCommands({ session, editor: h.api, onSaveDiagram, spotlight, setCapacityError, askEdit });
    const capacity = useCapacityInputs({ session, params: { capacity: false }, locale: "en", editor: h.api, askEdit });
    const fixes = useLiveFixes({
      session,
      commands,
      spotlight,
      capacity,
      editor: h.api,
      camera,
      presenting,
      capturing,
      setCapacityError,
      onSaveDiagram,
      askEdit,
    });
    const interaction = { dispatch: () => {} } as unknown as Parameters<typeof useCapacityEntry>[0]["interaction"];
    const { addEntry } = useCapacityEntry({ editor: h.api, session, camera, interaction, askEdit });
    const hint = useTrafficHint({
      // As in Free play: the diagram's own rates.
      session: {
        controller: {
          currentDiagram: diagram,
          isPlaying: true,
          getState: () => controller.getState(),
        } as LiveController,
        state: { ...session.state, simulation: null, traffic: true },
      },
      editor: h.api,
      presenting: false,
      camera,
      askEdit,
    });
    applyFix = capacity.applyFix;
    asks = {
      applyFix: () => applyFix(FIX),
      saveInputs: fixes.saveInputs,
      addEntry: () => addEntry(NODE),
      addReader: () => fixes.addReader(BROKER),
      addDeadLetterQueue: () => fixes.runTroubleAction({ kind: "add-dlq", node: BROKER } as TroubleAction, ""),
      startStorm: () => commands.startStorm(NODE),
      sendTraffic: () => offered(hint)({ kind: "from", id: SOURCE, name: "" }),
    };
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (next: Partial<Props> = {}) => {
    props = { ...props, ...next };
    act(() => root.render(<ReactFlowProvider children={<Live {...props} />} />));
  };
  render();
  const leave = () => act(() => root.unmount());
  mounted = () => {
    leave();
    controller.dispose();
  };
  /** Everything an action could have changed. */
  const world = () => {
    const { simulation, inputs, base } = controller.getState() as ReturnType<typeof controller.getState> & {
      base?: unknown;
    };
    return JSON.stringify([
      h.api.getDiagram(),
      simulation,
      inputs,
      base,
      [setPanel, flash, onSaveDiagram].map((f) => f.mock.calls.length),
    ]);
  };
  return { h, controller, sync: session.sync, slowRef, render, leave, world, applyFix, ask: () => asks };
}
/** What a press on the hint's button calls. */
function offered(hint: ReactNode): (offer: TrafficOffer) => void {
  const [, part] = (hint as ReactElement<{ children: ReactElement<{ onSend(offer: TrafficOffer): void }>[] }>).props
    .children;
  return part.props.onSend;
}
type Live = ReturnType<typeof live>;
type Action = keyof ReturnType<Live["ask"]>;

/** What each action is about, and which of the downloaded code's parts it runs. */
const ACTIONS: Record<Action, { node?: string; readsInputs?: true; runs: string[] }> = {
  applyFix: { node: NODE, readsInputs: true, runs: ["applyCapacityFix"] },
  saveInputs: { readsInputs: true, runs: ["saveInputs"] },
  addEntry: { node: NODE, runs: ["addEntry"] },
  addReader: { node: BROKER, runs: ["addConsumer", "sayConsumerAdded"] },
  addDeadLetterQueue: { node: BROKER, runs: ["addDeadLetterQueue"] },
  startStorm: { node: NODE, runs: ["createStormSimulation"] },
  sendTraffic: { node: SOURCE, runs: ["sendTraffic"] },
};
const changed = t("liveSession.askedChanged");
/** How what was asked for ends, and what the person is told. */
const ENDS: Record<string, { end(l: Live, action: Action): void; says: string }> = {
  "Free play was chosen": { end: (l) => void l.controller.selectSimulation(null), says: changed },
  "another simulation was chosen": {
    end: (l) => void l.controller.selectSimulation({ ...kafka.simulations![0], id: "another" }),
    says: changed,
  },
  "the component was deleted": {
    end: (l, action) => l.h.setNodes((nodes) => nodes.filter((n) => n.id !== ACTIONS[action].node)),
    says: changed,
  },
  "the inputs changed": {
    end: (l) => l.controller.setInputs({ ...l.controller.getState().inputs, traffic: 5 }),
    says: changed,
  },
  "slow motion started": {
    end: (l) => void (l.slowRef.current = { session: { active: true } } as SlowMotionView),
    says: t("planning.slowMotion"),
  },
  "a presentation started": { end: (l) => l.render({ presenting: true }), says: changed },
  "a recording started": { end: (l) => l.render({ capturing: true }), says: changed },
  "someone else's run was followed": {
    end: () => watchBridge.setFollower({ pace: (ms) => ms }),
    says: changed,
  },
  // The run hears of both later (useLiveDiagramChanges).
  "the document's value changed": {
    end: (l) => l.h.api.setNodeProps(NODE, { replicas: 3 }),
    says: changed,
  },
  "the simulation's value changed": {
    end: (l) => {
      const [first, ...rest] = l.h.api.getDiagram().simulations!;
      const setup = { ...first.setup, props: { ...first.setup?.props, [NODE]: { replicas: 3 } } };
      l.h.api.updateMeta({ simulations: [{ ...first, setup }, ...rest] });
    },
    says: changed,
  },
};
const applies = (action: Action, end: string) =>
  end.endsWith("value changed")
    ? action === "applyFix"
    : end === "the component was deleted"
      ? !!ACTIONS[action].node
      : end !== "the inputs changed" || !!ACTIONS[action].readsInputs;
const CASES = (Object.keys(ACTIONS) as Action[]).flatMap((action) =>
  Object.keys(ENDS)
    .filter((end) => applies(action, end))
    .map((end) => [action, end] as const),
);

const settle = async (what: "arrive" | "fail") => {
  await act(async () => {
    for (const download of net.pending.splice(0)) download[what]();
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(editsWaiting()).toBe(false);
};
const texts = () => net.said.mock.calls.map(([text]) => text);

it("has a row for every part of the downloaded code", async () => {
  const parts = Object.keys(await import("../liveEdits")).sort();
  expect(
    Object.values(ACTIONS)
      .flatMap((a) => a.runs)
      .sort(),
  ).toEqual(parts);
});

describe("what still holds happens", () => {
  it.each(Object.keys(ACTIONS) as Action[])("%s, when its code arrives", async (action) => {
    const l = live(action);
    const before = l.world();
    act(() => l.ask()[action]());
    expect(l.world()).toBe(before);
    await settle("arrive");
    expect(l.world()).not.toBe(before);
    expect(texts()).not.toContain(changed);
  });

  it.each(Object.keys(ACTIONS) as Action[])("%s, from Retry", async (action) => {
    const l = live(action);
    const before = l.world();
    act(() => l.ask()[action]());
    await settle("fail");
    expect(texts()).toEqual([t("ai.loadFailed")]);
    expect(l.world()).toBe(before);
    act(() => retryFailed());
    await settle("arrive");
    expect(l.world()).not.toBe(before);
  });
});

it("applies two fixes of the same name to two components", async () => {
  const l = live();
  const fix = (nodeId: string) => ({ label: "Apply", changes: [{ nodeId, key: "replicas", from: 1, to: 7 }] });
  act(() => {
    l.applyFix(fix(NODE) as unknown as CapacityFix);
    l.applyFix(fix("orders") as unknown as CapacityFix);
  });
  await settle("arrive");
  const { simulations } = l.h.api.getDiagram();
  expect(simulations![0].setup?.props).toMatchObject({ [NODE]: { replicas: 7 }, orders: { replicas: 7 } });
});

describe("what no longer holds is dropped, and said", () => {
  it.each(CASES)("%s: %s while it downloads", async (action, end) => {
    const l = live(action);
    act(() => l.ask()[action]());
    act(() => ENDS[end].end(l, action));
    const before = l.world();
    net.said.mockClear();
    await settle("arrive");
    expect(l.world()).toBe(before);
    expect(texts()).toEqual([ENDS[end].says]);
  });

  it.each(CASES)("%s: %s before Retry", async (action, end) => {
    const l = live(action);
    act(() => l.ask()[action]());
    await settle("fail");
    act(() => ENDS[end].end(l, action));
    const before = l.world();
    net.said.mockClear();
    act(() => retryFailed());
    // Said at once: nothing downloads for it, to fail and be offered again.
    expect(net.pending).toHaveLength(0);
    expect(texts()).toEqual([ENDS[end].says]);
    act(() => retryFailed());
    await settle("arrive");
    expect(l.world()).toBe(before);
    expect(texts()).toHaveLength(1);
  });

  it.each(Object.keys(ACTIONS) as Action[])("%s: Live was left", async (action) => {
    const l = live(action);
    act(() => l.ask()[action]());
    l.leave();
    const before = l.world();
    expect(texts()).toEqual([changed]);
    await settle("arrive");
    expect(l.world()).toBe(before);
    expect(texts()).toHaveLength(1);
  });

  it("saveInputs: Free play was chosen while the save itself waits for the run", async () => {
    const l = live();
    let save!: () => void;
    vi.spyOn(l.sync, "save").mockImplementation((run) => void (save = run));
    act(() => l.ask().saveInputs());
    await settle("arrive");
    act(() => void l.controller.selectSimulation(null));
    const before = l.world();
    act(() => save());
    expect(l.world()).toBe(before);
    expect(texts()).toEqual([changed]);
  });
});
