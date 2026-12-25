import { expect, it, vi } from "vitest";
import type { EditorApi } from "../editor/types";
import type { DiagramFile } from "../model/types";
import { createAttempt } from "./attempt";
import { challenges } from "./catalog";
import type { Verdict } from "./judge";
import { challengeStart } from "./rules";

const sale = challenges[0];
const start = challengeStart(sale);
const passed: Verdict = { kind: "played", solved: true, goals: [{ id: "packed", held: true }], replicas: 6 };

/** A canvas as the palette host publishes it, and a test that finishes when told to. */
function setup(initial: DiagramFile = start, fresh = true, challenge = sale) {
  let diagram = initial;
  let revision = 0;
  const identity = {};
  const listeners = new Set<() => void>();
  const edit = (next: DiagramFile) => {
    diagram = next;
    revision++;
    listeners.forEach((l) => l());
  };
  const applied = vi.fn(edit);
  const selected = vi.fn();
  const editor = {
    getDiagram: () => diagram,
    getDocumentVersion: () => ({ identity, revision }),
    applyDiagram: applied,
    getSelection: () => ({ nodeIds: ["packers"], edgeIds: [] }),
    select: selected,
  } as unknown as EditorApi;
  const runSimulation = vi.fn(() => true);
  const tests: { diagram: DiagramFile; finish(v: Verdict): Promise<void>; cancel: ReturnType<typeof vi.fn> }[] = [];
  const save = vi.fn();
  const onSolved = vi.fn();
  const attempt = createAttempt(challenge, {
    documentId: "sandbox",
    fresh,
    save,
    onSolved,
    host: {
      get: () => ({ canvas: { editor, documentId: "sandbox" } }) as never,
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
      runSimulation,
    },
    test: (_, tested) => {
      let finish!: (v: Verdict) => void;
      const done = new Promise<Verdict>((resolve) => (finish = resolve));
      const cancel = vi.fn();
      tests.push({ diagram: tested, cancel, finish: async (v) => (finish(v), await done, await Promise.resolve()) });
      return {
        restored: { diagram: tested, changed: { nodes: [], edges: [], run: false }, matched: [] },
        done,
        cancel,
      };
    },
  });
  const change = (props: Record<string, unknown>, extra: Partial<DiagramFile["nodes"][0]> = {}) =>
    edit({
      ...diagram,
      nodes: diagram.nodes.map((n) => (n.id === "packers" ? { ...n, ...extra, props: { ...n.props, ...props } } : n)),
    });
  attempt.connect();
  return { attempt, applied, selected, change, edit, tests, save, onSolved, runSimulation, now: attempt.getSnapshot };
}

it("tests the diagram on the canvas and records a solution", async () => {
  const s = setup();
  s.change({ replicas: 5 });
  expect(s.now()).toMatchObject({ edited: true, replicas: 6, locked: [] });
  s.attempt.test();
  expect(s.now().testing).toBe(true);
  await s.tests[0].finish(passed);
  expect(s.now()).toMatchObject({ testing: false, verdict: passed, stale: false });
  expect(s.onSolved).toHaveBeenCalledWith(6);
  expect(s.applied).not.toHaveBeenCalled();
});

it("says at once what can't change, and tests what it was, on the canvas too", () => {
  const s = setup();
  s.change({ latencyMs: 1, replicas: 4 });
  expect(s.now().locked).toEqual(["Packers"]);
  s.attempt.test();
  expect(s.applied).toHaveBeenCalledTimes(1);
  expect(s.selected).toHaveBeenCalledWith({ nodeIds: ["packers"], edgeIds: [] });
  expect(s.now()).toMatchObject({ locked: [], putBack: ["Packers"], testing: true, replicas: 5 });
  expect(s.tests[0].diagram.nodes.find((n) => n.id === "packers")!.props).toMatchObject({
    latencyMs: 400,
    replicas: 4,
  });
});

it("an edit stops the test; moving or naming a part doesn't", async () => {
  const s = setup();
  s.attempt.test();
  s.change({}, { x: 900, label: "The packers" });
  expect(s.now().testing).toBe(true);
  s.change({ replicas: 3 });
  expect(s.now().testing).toBe(false);
  expect(s.tests[0].cancel).toHaveBeenCalled();
  await s.tests[0].finish(passed);
  expect(s.now().verdict).toBeNull();
  expect(s.onSolved).not.toHaveBeenCalled();
});

it("keeps a result readable after an edit, says it's old, and takes that back with the edit", async () => {
  const s = setup();
  s.attempt.test();
  await s.tests[0].finish({ kind: "unfinished" });
  s.change({ replicas: 3 });
  expect(s.now()).toMatchObject({ verdict: { kind: "unfinished" }, stale: true });
  s.change({ replicas: 2 });
  expect(s.now().stale).toBe(false);
});

it("a stopped test leaves the result it had as it was, and one for an older diagram stays old", async () => {
  const s = setup();
  s.attempt.test();
  await s.tests[0].finish(passed);
  s.attempt.test();
  s.attempt.stop();
  expect(s.now()).toMatchObject({ testing: false, verdict: passed, stale: false });
  s.change({ replicas: 3 });
  s.attempt.test();
  s.attempt.stop();
  expect(s.now()).toMatchObject({ testing: false, stale: true });
  // The stopped test said nothing about this diagram, so the result stays old.
  s.change({}, { x: 900 });
  expect(s.now().stale).toBe(true);
  s.change({ replicas: 2 });
  expect(s.now().stale).toBe(false);
});

it("keeps an attempt, and forgets it back at the start", () => {
  const s = setup();
  expect(s.save).not.toHaveBeenCalled();
  s.change({ replicas: 3 });
  expect(s.save.mock.lastCall![0].nodes).toHaveLength(5);
  s.change({ replicas: 2 });
  expect(s.save).toHaveBeenLastCalledWith(null);
});

it("starts over from an attempt it opened with", () => {
  const before = structuredClone(start);
  before.nodes[3].props!.replicas = 4;
  const s = setup(before, false);
  expect(s.now()).toMatchObject({ edited: true, replicas: 5 });
  s.attempt.startOver();
  expect(s.now()).toMatchObject({ edited: false, replicas: 3, verdict: null });
  expect(s.save).toHaveBeenLastCalledWith(null);
});

it("plays the saved run in Live, or the one a goal failed at", () => {
  const s = setup();
  s.attempt.watch();
  expect(s.runSimulation).toHaveBeenLastCalledWith("challenge", "sandbox", undefined);
  s.attempt.watch(3);
  expect(s.runSimulation).toHaveBeenLastCalledWith("challenge", "sandbox", expect.objectContaining({ seed: 3 }));
  expect(s.now().watched).toBe(true);
});

it("in Live, a copy of a broken part breaks too, as it does in the test", () => {
  const mail = challenges.find((c) => c.id === "mail-is-down")!;
  const before = challengeStart(mail);
  const service = before.nodes.find((n) => n.id === "mail")!;
  const s = setup({ ...before, nodes: [...before.nodes, { ...service, id: "mail-2" }] }, false, mail);
  s.attempt.watch();
  const [, , draft] = s.runSimulation.mock.lastCall as unknown as [string, string, { timeline: { action: unknown }[] }];
  expect(JSON.stringify(draft.timeline)).toContain('"mail-2"');
});
