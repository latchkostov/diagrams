import fc from "fast-check";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { autoscalingFixture } from "../../lab/autoscalingFixture";
import { hpaLesson } from "../../model/autoscalingLessons";
import type { DiagramFile, Simulation } from "../../model/types";
import { snapshotDigest } from "../../sim/digest";
import { installCacheRuntime, needsRuntimes, requireCacheRuntime } from "../../sim/cache/cacheBridge";
import { installScalingRuntime, requireScalingRuntime } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { LiveSync, type Chosen } from "./liveSync";
import { useLiveCommands } from "./useLiveCommands";

// The one door into this person's run (./liveSync.ts), with the session's real commands and a real controller: a
// session whose scaling policies come late ends as one that had them from the start.

/** The download's attempts, and the notices on screen, as src/lib/lazyLoad.tsx keeps them. */
const page = vi.hoisted(() => ({
  attempts: [] as { resolve(): void; reject(error: Error): void }[],
  failures: new Set<() => void>(),
  notices: 0,
}));
vi.mock("../runtimeLoad", () => ({
  loadRuntimes: () => new Promise<void>((resolve, reject) => page.attempts.push({ resolve, reject })),
}));
vi.mock("../../lib/lazyLoad", async (original) => ({
  ...(await original<typeof import("../../lib/lazyLoad")>()),
  loadFailed(retry: () => void) {
    page.failures.add(retry);
    page.notices++;
  },
  loadRecovered(retry: () => void) {
    if (page.failures.delete(retry) && !page.failures.size) page.notices = 0;
  },
}));

const policies = requireScalingRuntime();
const caches = requireCacheRuntime();
/** What the page has downloaded by now: the scaling policies and the cache runtime, or neither. */
function have(both: boolean) {
  installScalingRuntime(both ? policies : undefined);
  installCacheRuntime(both ? caches : undefined);
}
const settled = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};
const on = { autoscaling: hpaLesson() };
const cached = { cache: { rules: [], default: { ttlMs: 5000 } } };
const withWorker = (d: DiagramFile, props: Record<string, unknown>, id = "worker"): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});
const lesson = autoscalingFixture();
const plain = withWorker(
  {
    ...lesson,
    planning: { revision: "p4-w3" },
    nodes: [...lesson.nodes, { id: "cdn", stencil: "generic.cdn", label: "CDN", x: 260, y: 180 }],
    edges: [
      { id: "requests", from: "source", to: "cdn", kind: "sync", props: { travelMs: 10 } },
      { id: "misses", from: "cdn", to: "worker", kind: "sync", props: { travelMs: 10 } },
    ],
  },
  { autoscaling: { mode: "off" } },
);
const sim = (id: string, extra: Partial<Simulation> = {}): Simulation => ({
  id,
  title: id,
  seed: 7,
  durationMs: 60_000,
  traffic: [],
  ...extra,
});
const scaled = (id: string) => sim(id, { setup: { props: { worker: on } } });
const caching = (id: string) => sim(id, { setup: { props: { cdn: cached } } });
const later = (id: string) =>
  sim(id, { timeline: [{ atMs: 5_000, action: { do: "props", node: "worker", props: on } }] });

function session() {
  const controller = new LiveController(plain, { replayDelayMs: 0 });
  controller.setTraffic(true);
  controller.setPlaying(true);
  const sync = new LiveSync(controller);
  const simsRef = { current: [sim("a"), sim("b")] as Simulation[] };
  const draftRef: { current: Simulation | null } = { current: null };
  const slowRef: { current: { session: { active: boolean } } | null } = { current: null };
  const setTrace = vi.fn();
  /** The choices made, and which of them the run took. */
  const choices: { id: string | null; applied: boolean }[] = [];
  let last: Chosen = () => null;
  const choose = sync.choose.bind(sync);
  sync.choose = (chosen, run) => {
    const wanted = (last = chosen)();
    // Nothing to run (what's shown runs already): only what waited goes.
    const made = { id: wanted?.id ?? null, applied: wanted === undefined };
    choices.push(made);
    choose(chosen, (s) => {
      made.applied = true;
      run(s);
    });
  };
  let commands!: ReturnType<typeof useLiveCommands>;
  /** The document's own list: the session's (simsRef) follows once it's on screen. */
  let saved: Simulation[] | undefined;
  function Session() {
    commands = useLiveCommands({
      session: {
        getDiagram: () => plain,
        simsRef,
        draftRef,
        setDraft: () => {},
        controller,
        sync,
        setTrace,
        flash() {},
      },
      spotlight: { slowRef },
      setCapacityError: () => {},
      editor: {
        getDiagram: () => ({ ...plain, simulations: saved ?? simsRef.current }),
        updateMeta: (meta: { simulations: Simulation[] }) => void (saved = meta.simulations),
      },
    } as unknown as Parameters<typeof useLiveCommands>[0]);
    return null;
  }
  renderToStaticMarkup(<Session />);
  /** The last choice, as it would run now. */
  const wanted = () => last();
  const s = { wanted, controller, sync, simsRef, draftRef, slowRef, setTrace, choices, commands, doc: plain };
  sync.simulations(simsRef.current, () => draftRef.current?.id);
  return s;
}
type Session = ReturnType<typeof session>;

type Op =
  | { do: "diagram"; diagram: number }
  | { do: "simulations"; list: number }
  | { do: "select"; id: string | null }
  | { do: "show"; id: string }
  | { do: "draft"; sim: number }
  | { do: "save"; sim: number }
  | { do: "follow"; on: boolean }
  | { do: "fail" }
  | { do: "retry" };

const DIAGRAMS = [
  plain,
  withWorker(plain, { failureRate: 0.2 }),
  { ...plain, nodes: plain.nodes.map((n) => ({ ...n, label: n.label + "!" })) },
  withWorker(plain, on),
  withWorker(plain, { ...on, failureRate: 0.1 }),
  withWorker(plain, cached, "cdn"),
  { ...plain, simulations: [caching("a")] },
];
const LISTS = [
  [sim("a"), sim("b")],
  [sim("a", { seed: 9 }), scaled("b")],
  [scaled("a"), later("b")],
  [sim("b")],
  [scaled("a")],
  [caching("a"), sim("b")],
];
const none = { nodes: [] };
const DRAFTS = [sim("a"), scaled("a"), later("b"), sim("new"), scaled("new"), caching("a"), caching("new")];

/** The room's guard (src/collab/room/watch.ts): while following, this person's own changes are turned away. */
function guard(s: Session, following: boolean) {
  const own = s.controller as unknown as Record<string, unknown>;
  for (const name of ["selectSimulation", "setTraffic", "setPlaying"]) {
    if (following) own[name] = () => (name === "selectSimulation" ? "rejected" : undefined);
    else Reflect.deleteProperty(own, name);
  }
}

/**
 * Saved simulations that tell when the run takes them (it looks for its own in them), rather than a later list; or
 * that delete none that runs (`keep`): those of a list the run never took.
 */
class List extends Array<Simulation> {
  static get [Symbol.species]() {
    return Array;
  }
  constructor(
    private readonly took: (() => void) | undefined,
    list: readonly Simulation[],
    private readonly keep?: Simulation | null,
  ) {
    super(...list);
  }
  override find(test: (s: Simulation, i: number, all: Simulation[]) => unknown) {
    this.took?.();
    return super.find(test) ?? this.keep ?? undefined;
  }
}

function apply(s: Session, op: Op, took?: () => void, replaced = false) {
  const list = () => new List(took, s.simsRef.current, replaced ? s.controller.getState().simulation : null);
  switch (op.do) {
    case "diagram":
      s.doc = DIAGRAMS[op.diagram];
      return s.sync.diagram(() => s.doc);
    case "simulations":
      s.simsRef.current = LISTS[op.list];
      return s.sync.simulations(list(), () => s.draftRef.current?.id);
    case "select":
      return s.commands.selectSimulation(op.id);
    case "show":
      return s.commands.showSimulation(sim(op.id));
    case "draft":
      return s.commands.runDraft(DRAFTS[op.sim]);
    case "save":
      s.commands.saveSimulation(DRAFTS[op.sim]);
      return s.sync.simulations(list(), () => s.draftRef.current?.id);
    case "follow":
      guard(s, op.on);
      return s.sync.setFollowing(op.on);
    case "fail":
      return page.attempts.pop()?.reject(new Error("offline"));
    case "retry": {
      const all = [...page.failures];
      page.failures.clear();
      page.notices = 0;
      for (const retry of all) retry();
    }
  }
}

function endOf({ controller: c, draftRef }: Session) {
  const { simulation, inputs, traffic, playing } = c.getState();
  c.restart();
  c.setPlaying(true);
  for (let i = 0; i < 80; i++) c.advance(250);
  const { snapshot, draws } = c.digestInputs();
  return {
    diagram: c.currentDiagram,
    simulation,
    inputs,
    traffic,
    playing,
    draft: draftRef.current,
    run: snapshotDigest(snapshot, draws),
  };
}

beforeEach(() => {
  page.attempts.length = 0;
  page.failures.clear();
  page.notices = 0;
});
afterEach(async () => {
  // Whatever still waits lets go, so the next test starts its own attempt.
  for (const attempt of page.attempts.splice(0)) attempt.resolve();
  await settled();
  have(true);
});

const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant("diagram" as const), diagram: fc.nat(DIAGRAMS.length - 1) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("simulations" as const), list: fc.nat(LISTS.length - 1) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("select" as const), id: fc.constantFrom("a", "b", null) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("show" as const), id: fc.constantFrom("a", "b") }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("draft" as const), sim: fc.nat(DRAFTS.length - 1) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("save" as const), sim: fc.nat(DRAFTS.length - 1) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("follow" as const), on: fc.boolean() }) },
  { weight: 3, arbitrary: fc.constant({ do: "fail" as const }) },
  { weight: 1, arbitrary: fc.constant({ do: "retry" as const }) },
);

describe("the one door into a session's run", () => {
  it("any order of edits, choices, following and failed downloads ends as with the policies there from the start", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 14 }), async (ops) => {
        for (const attempt of page.attempts.splice(0)) attempt.resolve();
        await settled();
        page.failures.clear();
        page.notices = 0;
        have(false);
        const late = session();
        /** Which op made each choice. */
        const madeBy: number[] = [];
        const gone: string[][] = [];
        /** The lists of simulations the run took: one replaced while it waited was never made. */
        const taken = new Set<number>();
        /** The last choice, while it can still run. */
        let open: Session["choices"][number] | undefined;
        for (const [i, o] of ops.entries()) {
          const made = late.choices.length;
          apply(late, o, () => taken.add(i));
          if (late.choices.length > made) madeBy.push(i);
          gone.push(late.simsRef.current.map((s) => s.id));
          await settled();
          expect(page.notices).toBeLessThanOrEqual(1);
          // Nothing waits that needs nothing: not the policies, and not a change it doesn't build on.
          if (late.choices.length > made) open = late.choices.at(-1);
          if (open?.applied || (o.do === "follow" && o.on)) open = undefined;
          if (!open || needsRuntimes(late.doc, [])) continue;
          const wanted = late.wanted();
          if (wanted === undefined) open = undefined;
          else expect(needsRuntimes(none, wanted ? [wanted] : [])).toBe(true);
        }
        apply(late, { do: "follow", on: false });
        have(true);
        for (const attempt of page.attempts.splice(0)) attempt.resolve();
        await settled();
        // A notice can still be up for what waits: Retry gets it.
        apply(late, { do: "retry" });
        for (const attempt of page.attempts.splice(0)) attempt.resolve();
        await settled();
        expect(page.notices).toBe(0);
        expect(late.controller.documentWaits()).toBe(false);

        // A choice the run never took was replaced by a newer one, or by following, or its simulation was deleted.
        const never = new Set<number>();
        late.choices.forEach((choice, k) => {
          if (choice.applied) return;
          never.add(madeBy[k]);
          const after = ops.slice(madeBy[k] + 1);
          expect(
            k < late.choices.length - 1 ||
              after.some((o) => o.do === "follow" && o.on) ||
              gone.slice(madeBy[k] + 1).some((ids) => !ids.includes(choice.id!)),
          ).toBe(true);
        });
        const ready = session();
        ops.forEach((o, i) => {
          if (never.has(i) || o.do === "fail" || o.do === "retry") return;
          const replaced =
            !taken.has(i) && ops.slice(i + 1).some((next) => next.do === "simulations" || next.do === "save");
          apply(ready, o, undefined, replaced);
        });
        apply(ready, { do: "follow", on: false });
        expect(endOf(late)).toEqual(endOf(ready));
      }),
      { numRuns: 300, seed: 20261224 },
    );
  }, 60_000);

  const failed = async () => {
    page.attempts.pop()!.reject(new Error("offline"));
    await settled();
  };
  const arrive = async () => {
    have(true);
    page.attempts.pop()!.resolve();
    await settled();
  };

  it("a chosen simulation that has to wait changes nothing of the session until it runs", async () => {
    have(false);
    const s = session();
    s.simsRef.current = [sim("a"), scaled("b")];
    s.controller.setPlaying(false);
    const { controller } = s;
    for (const choose of [
      () => s.commands.selectSimulation("b"),
      () => s.commands.showSimulation(scaled("b")),
      () => s.commands.runDraft(scaled("new")),
    ]) {
      choose();
      expect(controller.getState()).toMatchObject({ simulation: null, traffic: true, playing: false });
      expect(s.draftRef.current).toBeNull();
      expect(s.setTrace).not.toHaveBeenCalled();
    }
    // The draft was the last: a failure offers Retry, choosing again tries again, and it runs.
    await failed();
    expect(page.notices).toBe(1);
    s.commands.runDraft(scaled("new"));
    expect(page.notices).toBe(0);
    await arrive();
    expect(controller.getState()).toMatchObject({ simulation: { id: "new" }, traffic: false, playing: true });
    expect(s.draftRef.current?.id).toBe("new");
    expect(s.setTrace).toHaveBeenCalledOnce();
  });

  it("caching waits as scaling does, wherever it comes from, and nothing runs without it", async () => {
    const edits: ((s: Session) => void)[] = [
      (s) => s.sync.diagram(() => withWorker(plain, cached, "cdn")),
      (s) => s.sync.diagram(() => ({ ...plain, simulations: [caching("a")] })),
      (s) => s.commands.runDraft(caching("new")),
      (s) => {
        s.commands.selectSimulation("a");
        s.sync.simulations([caching("a")], () => undefined);
      },
    ];
    for (const edit of edits) {
      have(false);
      // Only the cache's is missing: the policies are here.
      installScalingRuntime(policies);
      const s = session();
      edit(s);
      expect(page.attempts).toHaveLength(1);
      const before = s.controller.currentDiagram;
      expect(before).toBe(plain);
      expect(s.controller.getState().simulation?.setup).toBeUndefined();
      for (let i = 0; i < 4; i++) s.controller.advance(250);
      await arrive();
      const { simulation } = s.controller.getState();
      expect(s.controller.currentDiagram !== plain || simulation?.setup !== undefined).toBe(true);
      for (let i = 0; i < 4; i++) s.controller.advance(250);
      s.sync.dispose();
    }
    have(false);
    installScalingRuntime(policies);
    const { controller } = session();
    expect(() => controller.updateDiagram(withWorker(plain, cached, "cdn"))).toThrow("Cache runtime");
    expect(controller.currentDiagram).toBe(plain);
  });

  it("a simulation the run refuses changes nothing of the session either", () => {
    const s = session();
    s.simsRef.current = [sim("bad", { durationMs: -1, setup: { props: { worker: { concurrency: -5 } } } })];
    const refuse = vi.spyOn(s.controller, "selectSimulation").mockReturnValue("rejected");
    s.commands.selectSimulation("bad");
    expect(refuse).toHaveBeenCalledOnce();
    expect(s.controller.getState().traffic).toBe(true);
    expect(s.setTrace).not.toHaveBeenCalled();
  });

  it("the notice goes when scaling is turned off again, the simulation is deleted, or following starts", async () => {
    have(false);
    const s = session();
    const waits: [() => void, () => void][] = [
      [() => s.sync.diagram(() => DIAGRAMS[3]), () => s.sync.diagram(() => plain)],
      [
        () => {
          s.simsRef.current = [scaled("a")];
          s.commands.selectSimulation("a");
        },
        () => {
          s.simsRef.current = [];
          s.sync.simulations([], () => undefined);
        },
      ],
      [() => s.sync.diagram(() => DIAGRAMS[3]), () => s.sync.setFollowing(true)],
    ];
    for (const [start, end] of waits) {
      start();
      await failed();
      expect(page.notices).toBe(1);
      end();
      expect(page.notices).toBe(0);
    }
  });

  it("edits while offline, and a diagram and a simulation both waiting, show one notice and one attempt", async () => {
    have(false);
    const s = session();
    s.commands.selectSimulation("a");
    s.sync.diagram(() => DIAGRAMS[3]);
    s.sync.simulations([scaled("a")], () => undefined);
    expect(page.attempts).toHaveLength(1);
    await failed();
    s.sync.diagram(() => DIAGRAMS[4]);
    s.sync.simulations([later("a")], () => undefined);
    await settled();
    expect(page.notices).toBe(1);
    expect(page.attempts).toHaveLength(0);
  });

  it("a simulation edit that needs nothing doesn't overtake a diagram edit that waits, from the inspector either", async () => {
    have(false);
    const s = session();
    s.commands.selectSimulation("a");
    const ops: string[] = [];
    s.controller.onOp((e) => ops.push(e.op.kind));
    s.sync.diagram(() => DIAGRAMS[3]);
    const edited = sim("a", { seed: 3 });
    s.controller.editBase(edited);
    s.sync.simulations([edited], () => undefined);
    expect(ops).toEqual([]);
    await arrive();
    expect(ops).toEqual(["reload", "base"]);
    expect(s.controller.getState().simulation).toEqual(edited);
  });

  it("nor one that only waits for a quiet moment", async () => {
    vi.useFakeTimers();
    try {
      const s = session();
      s.commands.selectSimulation("a");
      const ops: string[] = [];
      s.controller.onOp((e) => ops.push(e.op.kind));
      const cancel = s.sync.diagram(() => DIAGRAMS[2], undefined, 200);
      expect(s.controller.documentWaits()).toBe(true);
      const edited = sim("a", { seed: 3 });
      s.controller.editBase(edited);
      expect(ops).toEqual([]);
      s.sync.simulations([edited], () => undefined);
      expect(ops).toEqual(["reload", "base"]);
      expect(s.controller.documentWaits()).toBe(false);
      cancel();
    } finally {
      vi.useRealTimers();
    }
  });

  it("another choice doesn't wait for an edit of the simulation it leaves; coming back, the edit is there", async () => {
    have(false);
    for (const next of ["b", null]) {
      const s = session();
      s.commands.selectSimulation("a");
      const edited = scaled("a");
      s.simsRef.current = [edited, sim("b")];
      s.sync.simulations(s.simsRef.current, () => undefined);
      await failed();
      expect(page.notices).toBe(1);
      s.commands.selectSimulation(next);
      expect(s.controller.getState().simulation?.id ?? null).toBe(next);
      expect(page.notices).toBe(0);
      expect(s.controller.documentWaits()).toBe(false);
      s.commands.selectSimulation("a");
      expect(s.controller.getState().simulation?.id ?? null).toBe(next);
      page.attempts.splice(0, page.attempts.length - 1);
      await arrive();
      expect(s.controller.getState().simulation).toEqual(edited);
      have(false);
      s.sync.dispose();
    }
  });

  it("unless the run refuses it, or a save of its Inputs comes first", async () => {
    have(false);
    const s = session();
    s.commands.selectSimulation("a");
    const edited = scaled("a");
    s.simsRef.current = [edited, sim("b")];
    s.sync.simulations(s.simsRef.current, () => undefined);
    const refuse = vi.spyOn(s.controller, "selectSimulation").mockReturnValueOnce("rejected");
    s.commands.selectSimulation("b");
    expect(refuse).toHaveBeenCalledOnce();
    expect(s.controller.documentWaits()).toBe(true);
    const saved = vi.fn(() => expect(s.controller.getState().simulation).toEqual(edited));
    s.sync.save(saved);
    s.commands.selectSimulation("b");
    expect(s.controller.getState().simulation?.id).toBe("a");
    await arrive();
    expect(saved).toHaveBeenCalledOnce();
    expect(s.controller.getState().simulation?.id).toBe("b");
  });

  it.each(["Play in the panel", "Play this outage"])(
    "a draft saved while it waits is the saved one when it runs: %s",
    async (way) => {
      have(false);
      const s = session();
      const draft = scaled("new");
      if (way === "Play this outage") s.commands.selectSimulation(draft.id, draft);
      else s.commands.runDraft(draft);
      expect(s.commands.saveSimulation(structuredClone(draft))).toBe(true);
      const list = () => s.sync.simulations(s.simsRef.current, () => s.draftRef.current?.id);
      list();
      await arrive();
      expect(s.controller.getState().simulation).toEqual(draft);
      expect(s.draftRef.current).toBeNull();
      // So later edits, and Undo, reach the run.
      const edited = { ...draft, seed: 99 };
      s.simsRef.current = [edited];
      list();
      expect(s.controller.getState().simulation).toEqual(edited);
      s.simsRef.current = [];
      list();
      expect(s.controller.getState().simulation).toBeNull();
    },
  );

  it("a waiting draft that's saved runs even if the policies arrive before the save is on screen", async () => {
    have(false);
    const s = session();
    const draft = scaled("new");
    s.commands.runDraft(draft);
    expect(s.commands.saveSimulation(structuredClone(draft))).toBe(true);
    await arrive();
    expect(s.controller.getState().simulation).toEqual(draft);
    expect(s.draftRef.current).toBeNull();
  });

  it("while following, a simulation that's shown already asks for nothing", () => {
    const s = session();
    s.commands.selectSimulation("a");
    s.sync.setFollowing(true);
    const select = vi.spyOn(s.controller, "selectSimulation").mockReturnValue("rejected");
    s.commands.showSimulation(sim("a"));
    expect(select).not.toHaveBeenCalled();
    s.commands.showSimulation(sim("b"));
    expect(select).toHaveBeenCalledOnce();
  });

  it("a choice right after an edit doesn't overtake it, though canvas edits wait for a quiet moment", async () => {
    vi.useFakeTimers();
    try {
      const s = session();
      const ops: string[] = [];
      s.controller.onOp((e) => ops.push(e.op.kind));
      const cancel = s.sync.diagram(() => DIAGRAMS[1], undefined, 200);
      expect(ops).toEqual([]);
      s.commands.selectSimulation("a");
      expect(ops.slice(0, 2)).toEqual(["patch", "select"]);
      const taken = ops.length;
      vi.advanceTimersByTime(500);
      expect(ops).toHaveLength(taken);
      cancel();
      // On its own, it's taken once it's quiet; and one that turns scaling on keeps a choice made at once waiting.
      s.sync.diagram(() => DIAGRAMS[2], undefined, 200);
      vi.advanceTimersByTime(200);
      expect(ops.at(-1)).toBe("reload");
      have(false);
      s.sync.diagram(() => DIAGRAMS[3], undefined, 200);
      s.commands.selectSimulation("b");
      expect(s.controller.getState().simulation?.id).toBe("a");
      await arrive();
      expect(s.controller.getState().simulation?.id).toBe("b");
      expect(s.controller.currentDiagram).toBe(DIAGRAMS[3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saving Inputs waits behind the document, then saves once", async () => {
    have(false);
    const s = session();
    const save = vi.fn();
    s.sync.diagram(() => DIAGRAMS[3]);
    s.sync.save(save);
    expect(save).not.toHaveBeenCalled();
    await arrive();
    expect(save).toHaveBeenCalledOnce();
    s.sync.save(save);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("an outage played from What breaks first waits like any choice, and stays an unsaved draft", async () => {
    have(false);
    const s = session();
    s.commands.selectSimulation("a");
    s.setTrace.mockClear();
    const running = s.controller.getState();
    s.sync.diagram(() => DIAGRAMS[3]);
    const outage = sim("outage-worker", {
      timeline: [{ atMs: 5_000, action: { do: "fault", fault: { kind: "node", node: "worker", down: true } } }],
    });
    s.commands.selectSimulation(outage.id, outage);
    expect(s.controller.getState()).toBe(running);
    expect(s.draftRef.current).toBeNull();
    expect(s.setTrace).not.toHaveBeenCalled();
    await arrive();
    expect(s.controller.getState()).toMatchObject({ simulation: outage, playing: true, traffic: false });
    expect(s.controller.currentDiagram).toBe(DIAGRAMS[3]);
    expect(s.draftRef.current).toEqual(outage);
    // The document's list doesn't have it, and a change of that list leaves it running.
    s.sync.simulations([sim("a")], () => s.draftRef.current?.id);
    expect(s.controller.getState().simulation).toEqual(outage);
  });

  it("slow motion that started meanwhile keeps its run", async () => {
    have(false);
    const s = session();
    s.commands.runDraft(scaled("new"));
    s.slowRef.current = { session: { active: true } };
    await arrive();
    expect(s.controller.getState()).toMatchObject({ simulation: null, traffic: true });
  });

  it("a session mounted twice, as React does in development, still takes what it was asked before", async () => {
    have(false);
    const s = session();
    // Play this outage: the choice is made while Live mounts, before its policies are here.
    const end = s.sync.mount();
    s.sync.diagram(() => DIAGRAMS[3]);
    s.commands.runDraft(scaled("new"));
    end();
    const endForGood = s.sync.mount();
    await arrive();
    expect(s.controller.currentDiagram).toBe(DIAGRAMS[3]);
    expect(s.controller.getState().simulation?.id).toBe("new");
    endForGood();
  });

  it("a session that ended takes nothing", async () => {
    have(false);
    const s = session();
    s.sync.diagram(() => DIAGRAMS[3]);
    s.commands.runDraft(scaled("new"));
    s.sync.dispose();
    await arrive();
    expect(s.controller.currentDiagram).toBe(plain);
    expect(s.controller.getState().simulation).toBeNull();
  });
});
