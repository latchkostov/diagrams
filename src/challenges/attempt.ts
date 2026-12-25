import { t } from "../i18n";
import type { EditorApi } from "../editor/types";
import type { DiagramFile, Simulation } from "../model/types";
import { paletteHost } from "../palette/host";
import { startTest, type Test, type Verdict } from "./judge";
import { challengeRun, challengeStart, replicasOf, restore, SEEDS, type Restored } from "./rules";
import type { Challenge } from "./types";

// One attempt at a challenge: watches the canvas, says what was changed that can't be, and tests it. The panel
// (./ChallengePanel.tsx) only draws this.

export interface AttemptState {
  /** The canvas is there to test and to watch. */
  ready: boolean;
  /** The replicas in use now. */
  replicas: number;
  /** The diagram isn't the one the challenge starts with. */
  edited: boolean;
  /** The names of what was changed and is part of the problem. */
  locked: string[];
  watched: boolean;
  testing: boolean;
  verdict: Verdict | null;
  /** The verdict is about an earlier diagram. */
  stale: boolean;
  /** What the last test or watch put back, and the new parts it made work like the one they add to. */
  putBack: string[];
  matched: string[];
}

type Host = Pick<typeof paletteHost, "get" | "subscribe" | "runSimulation">;

/** What a diagram does, without how it looks: moving or naming a part doesn't make a result old. */
const behaviour = ({ nodes, edges, planning, simulations }: DiagramFile) =>
  JSON.stringify([
    nodes.map(({ id, stencil, props }) => [id, stencil, props]),
    edges.map(({ id, from, to, kind, relation, props }) => [id, from, to, kind, relation, props]),
    planning,
    simulations?.map(({ title: _, description: __, ...run }) => run),
  ]);

function names({ nodes, edges, run }: Restored["changed"], diagram: DiagramFile): string[] {
  const label = (id: string) => diagram.nodes.find((n) => n.id === id)?.label || id;
  const lines = diagram.edges.filter((e) => edges.includes(e.id));
  return [
    ...nodes.map(label),
    ...lines.map((e) => e.label || `${label(e.from)} → ${label(e.to)}`),
    ...(run ? [t("challenge.theTest")] : []),
  ];
}

export function createAttempt(
  challenge: Challenge,
  {
    documentId,
    fresh,
    save,
    onSolved,
    host = paletteHost,
    test = startTest,
  }: {
    /** The sandbox's: a canvas that is still closing publishes too. */
    documentId: string;
    /** The canvas opens with the challenge's own diagram, not with an attempt from before. */
    fresh: boolean;
    /** The diagram changed: keep it, or forget it (null: as it started). */
    save(diagram: DiagramFile | null): void;
    onSolved(replicas: number): void;
    host?: Host;
    test?: typeof startTest;
  },
) {
  const start = challengeStart(challenge);
  let state: AttemptState = {
    ready: false,
    replicas: replicasOf(start),
    edited: false,
    locked: [],
    watched: false,
    testing: false,
    verdict: null,
    stale: false,
    putBack: [],
    matched: [],
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<AttemptState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };

  let seen: { identity: object; revision: number } | undefined;
  let running: Test | undefined;
  /** The behaviour last put to the test, and the one the verdict is about: a stopped test has none. */
  let tested = "";
  let judged = "";
  /** The start as the canvas has it (it fills in what a file may leave out), once it has been on the canvas. */
  let opened: string | undefined;

  const editor = (): EditorApi | undefined => {
    const canvas = host.get().canvas;
    return canvas?.documentId === documentId ? canvas.editor : undefined;
  };
  const stop = () => {
    running?.cancel();
    running = undefined;
  };

  function observe() {
    const ed = editor();
    if (!ed) return;
    const version = ed.getDocumentVersion();
    if (seen && seen.identity === version.identity && seen.revision === version.revision) return;
    const first = !seen;
    seen = { ...version };
    const diagram = ed.getDiagram();
    const now = behaviour(diagram);
    if (first && fresh) opened ??= now;
    const { changed } = restore(challenge, diagram);
    const same = now === tested;
    if (running && !same) stop();
    const edited = now !== opened;
    set({
      ready: true,
      replicas: replicasOf(diagram),
      edited,
      locked: names(changed, diagram),
      testing: !!running,
      stale: !!state.verdict && now !== judged,
      ...(same ? {} : { putBack: [], matched: [] }),
    });
    if (!first) save(edited ? diagram : null);
  }

  /** Puts the facts back on the canvas, as one step Undo takes back: what you see is what gets played. */
  function settle(ed: EditorApi): DiagramFile {
    const diagram = ed.getDiagram();
    const restored = restore(challenge, diagram);
    if (restored.diagram === diagram) return diagram;
    // Whoever changed a field is looking at it: it's still open, with the value it had.
    const selection = ed.getSelection();
    ed.applyDiagram(restored.diagram);
    ed.select(selection);
    observe();
    set({
      putBack: names(restored.changed, diagram),
      matched: names({ nodes: restored.matched, edges: [], run: false }, diagram),
    });
    return ed.getDiagram();
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    connect(): () => void {
      const off = host.subscribe(observe);
      observe();
      return () => {
        off();
        stop();
        if (state.testing) set({ testing: false });
      };
    },
    /** Plays the challenge's run in Live, with the seed a goal failed at. */
    watch(seed: number = SEEDS[0]) {
      const ed = editor();
      if (!ed) return;
      // The saved run knows the parts the challenge starts with. Copies share their trouble, as in the test.
      const run = challengeRun(challenge, seed, settle(ed));
      const saved = run.timeline?.length === challenge.run.timeline?.length && seed === SEEDS[0];
      const draft: Simulation | undefined = saved ? undefined : run;
      if (host.runSimulation("challenge", documentId, draft)) set({ watched: true });
    },
    putBack() {
      const ed = editor();
      if (ed) settle(ed);
    },
    startOver() {
      const ed = editor();
      if (!ed) return;
      stop();
      ed.applyDiagram(start);
      opened = behaviour(ed.getDiagram());
      seen = undefined;
      observe();
      save(null);
      set({ verdict: null, stale: false, testing: false, watched: false, putBack: [], matched: [] });
    },
    test() {
      const ed = editor();
      if (!ed) return;
      stop();
      const diagram = settle(ed);
      const about = (tested = behaviour(diagram));
      const mine = test(challenge, diagram);
      running = mine;
      set({ testing: true });
      void mine.done.then((verdict) => {
        if (running !== mine) return;
        running = undefined;
        judged = about;
        set({ testing: false, verdict, stale: false });
        if (verdict.kind === "played" && verdict.solved) onSolved(verdict.replicas);
      });
    },
    stop() {
      stop();
      set({ testing: false });
    },
  };
}
export type Attempt = ReturnType<typeof createAttempt>;
