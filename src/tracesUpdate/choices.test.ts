import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactFlowInstance } from "@xyflow/react";
import { toFlow } from "../canvas/convert";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import { HistoryController } from "../editor/historyController";
import { present } from "../editor/history";
import { createEditor, type EditorDeps } from "../editor/useEditor";
import type { ImportGraph } from "../interop/infra/graph";
import { parseNative, serializeNative, validateDiagram } from "../interop/native";
import { importTraces } from "../interop/traces/import";
import { readTraces } from "../interop/traces/graph";
import * as toasts from "../interop/ui/toast";
import { prng } from "../lab/generators";
import { SHOP, systemTraces, type Call } from "../lab/systemTraces";
import { editorHarness } from "../test/editorHarness";
import type { DiagramFile } from "../model/types";
import { matchParts, roleOf, type Choice } from "./match";
import { applyRows, pickedOf, planUpdate, touch, type Plan, type Touched } from "./plan";

// Rules that hold whatever a person ticks and however they match, on every public example and trace fixture.

const EXAMPLES = join(process.cwd(), "src", "examples");
const FIXTURES = join(process.cwd(), "tests", "fixtures", "imports", "traces");
/** The public ones: this folder's own files, and none of a folder in it. */
const examples = readdirSync(EXAMPLES).filter((name) => name.endsWith(".json"));
const files = ["collector.jsonl", "shop.jaeger.json", "shop.otlp.json", "shop.tempo.json", "shop.zipkin.json"];
const fixture = (name: string) => [{ name, text: readFileSync(join(FIXTURES, name), "utf8") }];
const fixtures = files.map((name) => readTraces(fixture(name)));

const read = (text: string): DiagramFile => {
  const result = parseNative(text);
  if (!result.ok) throw new Error(result.error);
  return result.diagram;
};
const example = (name: string) => read(readFileSync(join(EXAMPLES, name), "utf8"));
const importedFrom = (name: string): DiagramFile => {
  const outcome = importTraces(fixture(name));
  if (outcome.ok !== true) throw new Error("not imported");
  return outcome.diagram;
};

/** Traces of a part of a diagram, by its own names: some of its components and connections aren't in them. */
function tracesOf(d: DiagramFile, random: () => number, seed: number): ImportGraph {
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const walk = (id: string, depth: number): Call => {
    const out = depth ? d.edges.filter((e) => e.from === id && nodes.has(e.to) && random() < 0.7).slice(0, 3) : [];
    return {
      to: nodes.get(id)!.label || id,
      ms: 1 + Math.floor(random() * 80),
      fails: random() < 0.2 ? 0.2 : 0,
      share: random() < 0.3 ? 0.5 : 1,
      calls: out.map((e) =>
        roleOf(nodes.get(e.to)!) === "store"
          ? { to: "postgresql", db: nodes.get(e.to)!.label || e.to, ms: 2 }
          : walk(e.to, depth - 1),
      ),
    };
  };
  const starts = d.nodes.filter((n) => ["processor", "gateway"].includes(roleOf(n)));
  const entry = starts.length ? walk(starts[Math.floor(random() * starts.length)].id, 4) : SHOP;
  return readTraces([{ name: "t.json", text: systemTraces({ entry, requests: 60, seconds: 20, seed }) }]);
}

/** One person at the comparison: what they matched and ticked so far. */
class Session {
  choices = new Map<string, Choice>();
  touched: Touched = new Map();
  plan!: Plan;
  /** What they ticked to be removed, and didn't untick since. */
  readonly asked = new Set<string>();
  constructor(
    readonly d: DiagramFile,
    readonly graph: ImportGraph,
    readonly random: () => number,
  ) {
    this.match();
  }
  match() {
    this.plan = planUpdate(this.d, this.graph, matchParts(this.d, this.graph, this.choices));
  }
  get picked() {
    return pickedOf(this.plan, this.touched);
  }
  get chosen() {
    const { picked } = this;
    return this.plan.rows.filter((r) => picked.has(r.key));
  }
  pick<T>(list: readonly T[]) {
    return list[Math.floor(this.random() * list.length)];
  }
  tick(keys: readonly string[], on: boolean) {
    this.touched = touch(this.plan, this.touched, keys, on);
    for (const r of this.plan.rows)
      if (r.change.do === "remove" && keys.includes(r.key)) {
        if (on) this.asked.add(`${r.change.of}:${r.change.id}`);
        else this.asked.delete(`${r.change.of}:${r.change.id}`);
      }
  }
  /** Anything a person can do there. */
  step() {
    const { rows } = this.plan;
    const what = this.random();
    if (what < 0.35) {
      const { key } = this.pick(matchParts(this.d, this.graph).parts);
      const to = this.random();
      this.choices.set(key, to < 0.25 ? "new" : to < 0.5 ? "out" : { node: this.pick(this.d.nodes).id });
      this.match();
    } else if (rows.length && what < 0.9) {
      const { key } = this.pick(rows);
      this.tick([key], !this.picked.has(key));
    } else if (rows.length) {
      const { group } = this.pick(rows);
      const all = rows.filter((r) => r.group === group).map((r) => r.key);
      this.tick(all, this.random() < 0.6);
    }
  }
  removals() {
    return this.chosen.flatMap((r) => (r.change.do === "remove" ? [`${r.change.of}:${r.change.id}`] : []));
  }
}

/** The real editor over the real history, and its canvas. */
function canvasOf(d: DiagramFile) {
  let flow = toFlow(d);
  const history = new HistoryController(flow, 0);
  const rf = { getNodes: () => flow.nodes, getEdges: () => flow.edges } as ReactFlowInstance<FlowNode, DiagramFlowEdge>;
  const show = (next: typeof flow) => {
    flow = next;
    editor.updateDeps(rf, { ...deps, meta: flow.meta });
  };
  const deps = {
    meta: flow.meta,
    history: {
      replace: (next: typeof flow, merge?: string, before?: typeof flow) => {
        if (before) history.commit(before, undefined, 1000);
        history.commit(next, merge, 2000);
        show(next);
      },
    },
  } as unknown as EditorDeps;
  const editor = createEditor(rf, deps);
  return {
    editor: editor.api,
    undo: () => show(history.step("undo", { nodes: [], edges: [] }) ?? present(history.history).value),
  };
}

/** What names something that isn't there. Saved simulations and comments keep theirs, as after any deletion. */
function dangling(d: DiagramFile): string[] {
  const nodes = new Set(d.nodes.map((n) => n.id));
  const edges = new Set(d.edges.map((e) => e.id));
  const groups = new Set((d.groups ?? []).map((g) => g.id));
  const notes = new Set((d.annotations ?? []).map((a) => a.id));
  const all = new Set([...nodes, ...edges, ...groups, ...notes]);
  const named: [string, string | undefined, ReadonlySet<string>][] = [
    ...d.edges.flatMap((e): [string, string, ReadonlySet<string>][] => [
      ["from", e.from, new Set([...nodes, ...notes])],
      ["to", e.to, new Set([...nodes, ...notes])],
    ]),
    ...d.nodes.map((n): [string, string | undefined, ReadonlySet<string>] => ["group", n.group, groups]),
    ...(d.layerOrder ?? []).map((id): [string, string, ReadonlySet<string>] => ["layer", id, all]),
    ...(d.checks?.ignore ?? []).map((i): [string, string, ReadonlySet<string>] => ["ignore", i.target, all]),
  ];
  // Route tables, wherever they are.
  const visit = (v: unknown): void => {
    if (typeof v !== "object" || v === null) return;
    if ("edgeId" in v) named.push(["route", String(v.edgeId), edges]);
    Object.values(v).forEach(visit);
  };
  visit([d.nodes, d.simulations]);
  return named.flatMap(([what, id, known]) => (id === undefined || known.has(id) ? [] : [`${what} ${id}`]));
}

const SIMULATION = /^Simulation ".*" refers to missing/;

/** Whatever is ticked: a valid file with nothing left over, and one step to undo. */
function check(s: Session) {
  const { d, graph, chosen } = s;
  const canvas = canvasOf(d);
  const before = serializeNative(canvas.editor.getDiagram());
  const next = applyRows(canvas.editor.getDiagram(), graph, chosen);
  const result = validateDiagram(structuredClone(next));
  expect(result).toMatchObject({ ok: true });
  expect(result.ok && result.warnings.filter((w) => !SIMULATION.test(w))).toEqual([]);
  expect(dangling(next)).toEqual([]);
  canvas.editor.applyDiagram(next, { merge: "traces:1" });
  const after = serializeNative(canvas.editor.getDiagram());
  // The app changes nothing when it opens the file again.
  expect(read(after)).toEqual(JSON.parse(after));
  if (after !== before) canvas.undo();
  expect(serializeNative(canvas.editor.getDiagram())).toBe(before);
}

describe.each([
  ...examples.map((name) => [name, () => example(name)] as const),
  ...files.map((name) => [name, () => importedFrom(name)] as const),
])("%s", (name, open) => {
  const d = open();
  const seed = [...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 100_000, 7);

  it("no removal is ticked that nobody ticked, and any choice gives a valid file that one Undo takes back", () => {
    const random = prng(seed);
    const graphs = [tracesOf(d, random, seed), tracesOf(d, random, seed + 1), fixtures[seed % fixtures.length]];
    for (const graph of graphs) {
      const s = new Session(d, graph, random);
      expect(s.removals()).toEqual([]);
      check(s);
      for (let i = 0; i < 24; i++) {
        s.step();
        for (const id of s.removals()) expect(s.asked).toContain(id);
        if (i % 6 === 5) check(s);
      }
    }
  });
});

describe("a removal does what deleting it on the canvas does", () => {
  afterEach(() => void vi.restoreAllMocks());
  const wanted = /"(?:routeTable|autoscaling|onMiss|layerOrder|ignore)":/;
  const some = examples.filter((name) => wanted.test(readFileSync(join(EXAMPLES, name), "utf8")));

  it.each(some)("%s", async (name) => {
    const d = example(name);
    const toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
    const random = prng(3);
    // With every component left out of the file, or found in it: each component, then each connection.
    const nothing = new Session(d, readTraces([{ name: "t.json", text: systemTraces({ entry: SHOP }) }]), random);
    for (const p of matchParts(d, nothing.graph).parts) nothing.choices.set(p.key, "new");
    nothing.match();
    const sessions = [nothing, ...[1, 2, 3].map((seed) => new Session(d, tracesOf(d, random, seed), random))];
    const seen = new Set<string>();
    for (const { plan, graph } of sessions) {
      const refused = plan.removals.refused(new Set());
      for (const r of plan.rows) {
        if (r.change.do !== "remove" || seen.has(r.key)) continue;
        seen.add(r.key);
        const { of, id } = r.change;
        const h = editorHarness(d);
        const before = serializeNative(h.api.getDiagram());
        toast.mockClear();
        h.api.deleteElements(of === "nodes" ? { nodeIds: [id] } : { edgeIds: [id] });
        const asIs = serializeNative(h.api.getDiagram());
        if (asIs === before) {
          await vi.dynamicImportSettled();
          const offer = toast.mock.calls.at(-1)?.[1]?.action;
          expect([r.key, refused.has(r.key)]).toEqual([r.key, !offer]);
          // A router's own table can only be left in a saved simulation: that one uses it.
          if (offer) expect([r.key, !!r.routed || !!r.simulations]).toEqual([r.key, true]);
          else expect(refused.get(r.key)!.because).not.toBe("other");
          if (!offer) continue;
          offer.run!();
        } else expect([r.key, refused.has(r.key), !!r.routed]).toEqual([r.key, false, false]);
        const mine = editorHarness(applyRows(editorHarness(d).api.getDiagram(), graph, [r])).api.getDiagram();
        expect(serializeNative(mine)).toBe(serializeNative(h.api.getDiagram()));
      }
    }
    expect(seen.size).toBeGreaterThan(0);
  });
});
