// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSimulationSetting } from "../canvas/inspector/useSimulationSetting";
import { cacheFixture } from "../lab/cacheFixture";
import { sheddingFixture } from "../lab/resilienceFixture";
import type { LiveUi } from "../live/context";
import { LiveController } from "../live/controller";
import { planningHost } from "../live/planningHost";
import { LiveSync } from "../live/session/liveSync";
import { applyThreadFix } from "../live/threadFixes";
import type { CacheTable } from "../model/caching";
import { hpaLesson } from "../model/autoscalingLessons";
import { installScalingRuntime, requireScalingRuntime } from "../sim/scalingBridge";
import { editorHarness } from "../test/editorHarness";
import { nodeCachePolicy } from "./cachePolicy";
import { effectiveCallerPolicy } from "./callerPolicy";

// Settings edited while the document's changes are still on their way to the run (src/live/session/liveSync.ts).

vi.mock("../sim/scalingBridge", async (original) => ({
  ...(await original<typeof import("../sim/scalingBridge")>()),
  loadScaling: () => new Promise(() => {}),
}));
const policies = requireScalingRuntime();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  installScalingRuntime(undefined);
});
afterEach(() => {
  installScalingRuntime(policies);
  vi.unstubAllGlobals();
});

const table = (ttlMs: number): CacheTable => ({ rules: [], default: { ttlMs, keys: 1 } });

function live(saved: boolean) {
  const diagram = sheddingFixture();
  diagram.nodes.push({ ...cacheFixture().nodes[1], id: "cache" });
  const h = editorHarness(diagram);
  h.deps.setMeta = (update) => {
    h.deps.meta = typeof update === "function" ? update(h.deps.meta) : update;
    h.commit();
  };
  h.deps.history.replace = (next) => {
    h.setNodes(next.nodes);
    h.setEdges(next.edges);
    h.deps.meta = next.meta;
    h.commit();
  };
  const controller = new LiveController(diagram, { replayDelayMs: 0 });
  const run = diagram.simulations![0];
  controller.selectSimulation(saved ? run : null);
  const sync = new LiveSync(controller);
  const draft: { id?: string } = {};
  /** What the session's effects do once the editor's change is on screen. */
  const commit = () => {
    sync.diagram(() => h.api.getDiagram());
    sync.simulations(h.api.getDiagram().simulations!, () => draft.id);
  };
  commit();
  const stop = planningHost.publish({ controller, slowmo: { active: false } } as LiveUi);
  const root = createRoot(document.createElement("div"));
  let setting!: ReturnType<typeof useSimulationSetting>;
  function Probe() {
    setting = useSimulationSetting(h.api, "node", "partner", "queue");
    return null;
  }
  const queue = async () => {
    await act(() => root.render(<Probe key={Math.random()} />));
    return setting;
  };
  const end = async () => {
    await act(() => root.unmount());
    stop();
    sync.dispose();
    controller.dispose();
  };
  return { h, controller, run, draft, commit, queue, end };
}

it.each([true, false])(
  "settings stay editable while an edit waits, and the next edit keeps the one before (saved simulation: %s)",
  async (saved) => {
    const { h, controller, commit, queue, end } = live(saved);
    try {
      const before = controller.getState();
      h.api.setNodeProps("partner", { autoscaling: hpaLesson() });
      commit();
      const caller = () => effectiveCallerPolicy(h.api, "call")!;
      const cache = () => nodeCachePolicy(h.api, "cache")!;
      const edits: [() => unknown, () => unknown, unknown][] = [
        [() => caller().set({ deadlineMs: 321 }), () => caller().caller?.deadlineMs, 321],
        [() => caller().set({ replyMs: 7 }), () => caller().caller?.replyMs, 7],
        [() => cache().set(table(2_000)), () => cache().table, table(2_000)],
      ];
      for (const [set] of edits) {
        expect(caller().editable && cache().editable).toBe(true);
        set();
        commit();
      }
      const policy = { limit: 9, whenFull: "reject-new", order: "fifo" };
      expect((await queue()).editable).toBe(true);
      await act(async () => (await queue()).set(policy));
      commit();
      applyThreadFix(
        { editor: h.api, controller, interaction: null },
        {
          kind: "scale-threads",
          changes: [{ node: "partner", props: { concurrency: 13 } }],
        } as unknown as Parameters<typeof applyThreadFix>[1],
        "Add threads",
      );
      commit();
      // Every one of them is there, and the run is as it was: it waits.
      for (const [, read, value] of edits) expect(read()).toEqual(value);
      expect((await queue()).value).toEqual(policy);
      expect(controller.getState().simulation).toBe(before.simulation);
      expect(controller.currentDiagram.nodes.some((n) => n.props?.autoscaling)).toBe(false);
      // Scaling turned off again: nothing waits, and the run has them all.
      h.api.setNodeProps("partner", { autoscaling: undefined });
      commit();
      expect(controller.documentWaits()).toBe(false);
      for (const [, read, value] of edits) expect(read()).toEqual(value);
      expect((await queue()).value).toEqual(policy);
      expect(controller.effectiveProps("partner")).toMatchObject({ queue: policy, concurrency: 13 });
      const doc = h.api.getDiagram();
      expect(controller.getState().simulation).toEqual(saved ? doc.simulations![0] : null);
    } finally {
      await end();
    }
  },
);

it("an unsaved draft's settings stay its own while the document waits", async () => {
  const { h, controller, run, draft, commit, queue, end } = live(true);
  try {
    draft.id = run.id;
    controller.selectSimulation({ ...run, durationMs: 9_000 });
    h.api.setNodeProps("partner", { autoscaling: hpaLesson() });
    commit();
    expect(effectiveCallerPolicy(h.api, "call")!.editable).toBe(false);
    expect(nodeCachePolicy(h.api, "cache")!.editable).toBe(false);
    expect((await queue()).editable).toBe(false);
  } finally {
    await end();
  }
});
