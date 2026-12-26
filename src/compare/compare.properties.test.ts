import { describe, expect, it } from "vitest";
import { shopAfter, shopBefore } from "../lab/compareFixture";
import { prng } from "../lab/generators";
import type { DiagramFile } from "../model/types";
import { compareVersions, countEntries, type Comparison, type Entry, type Line, type Status } from "./compare";

// What must hold whatever two versions are compared: over the app's own examples and the shop, each edited at random.

const examples = import.meta.glob<DiagramFile>("../examples/*.json", { eager: true, import: "default" });
const sources = [shopBefore, shopAfter, ...Object.values(examples).filter((d) => Array.isArray(d.nodes))];

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- edits files freely

/** The diagram with a few random edits: what people, tools and agents do to a file, sensible or not. */
function edited(source: DiagramFile, seed: number): DiagramFile {
  const random = prng(seed);
  const d: Loose = structuredClone(source);
  const pick = <T>(list: readonly T[] | undefined): T | undefined => list?.[Math.floor(random() * list.length)];
  const lists = ["nodes", "edges", "groups", "annotations", "simulations"].filter((k) => d[k]?.length);
  const sim = () => pick<Loose>(d.simulations);
  const edits: (() => void)[] = [
    // Things come, go, and take each other's ids.
    () => {
      const [gone] = d.nodes.splice(Math.floor(random() * d.nodes.length), 1);
      // As the canvas and every import have it: no connection ends on nothing.
      if (gone) d.edges = d.edges.filter((e: Loose) => e.from !== gone.id && e.to !== gone.id);
    },
    () => void d.edges.splice(Math.floor(random() * d.edges.length), 1),
    () => void d.nodes.push({ id: `new${seed}`, stencil: "postgres", label: "New store", x: 5, y: 5 }),
    () => {
      const [a, b] = [pick<Loose>(d.edges), pick<Loose>(d.edges)];
      if (a && b) [a.id, b.id] = [b.id, a.id];
    },
    () => {
      const [a, b] = [pick<Loose>(d.edges), pick<Loose>(d.nodes)];
      if (a && b) {
        d.edges.push({ ...a, id: `${a.id}-again` });
        a.to = b.id;
      }
    },
    () => {
      const [a, b] = [pick<Loose>(d.nodes), pick<Loose>(d.nodes)];
      if (a && b) [a.label, b.label] = [b.label, a.label];
    },
    () => {
      const ids = new Set(lists.flatMap((list) => (d[list] ?? []).map((item: Loose) => item.id)));
      const refer = (v: unknown) => {
        if (!v || typeof v !== "object") return;
        for (const [key, x] of Object.entries(v))
          if (["edgeId", "node", "group", "onMiss"].includes(key) && ids.has(x)) (v as Loose)[key] = `${x}~`;
          else refer(x);
      };
      for (const item of [...d.nodes, ...d.edges]) refer(item.props);
      for (const list of lists) for (const item of d[list] ?? []) item.id = `${item.id}~`;
      for (const e of d.edges) [e.from, e.to] = [`${e.from}~`, `${e.to}~`];
      for (const list of ["nodes", "groups", "annotations"])
        for (const item of d[list] ?? []) if (item.group) item.group = `${item.group}~`;
      delete d.simulations;
      delete d.layerOrder;
    },
    // Things change, some only in ways that say nothing.
    () => Object.assign(pick<Loose>(d.nodes) ?? {}, { label: `Renamed ${seed}` }),
    () => Object.assign(pick<Loose>(d.nodes) ?? {}, { stencil: "mongodb" }),
    () => Object.assign(pick<Loose>(d.nodes) ?? {}, { x: Math.floor(random() * 900) }),
    () => {
      const n = pick<Loose>(d.nodes);
      if (n)
        n.props = {
          ...n.props,
          ...pick([{ replicas: 1 }, { replicas: 7 }, { queue: {} }, { cache: {} }, { odd: seed }]),
        };
    },
    () => {
      const e = pick<Loose>(d.edges);
      if (e)
        e.props = {
          ...e.props,
          ...pick([{ caller: {} }, { caller: { retry: {} } }, { travelMs: 300 }, { share: 0.5 }]),
        };
    },
    () => Object.assign(pick<Loose>(d.edges) ?? {}, { relation: pick(["config", "telemetry"]) }),
    () => Object.assign(pick<Loose>(d.edges) ?? {}, { kind: pick(["sync", "async"]) }),
    () => Object.assign(pick<Loose>(d.edges) ?? {}, { waypoints: pick([[], [{ x: 1, y: 2 }], [{ x: 9, y: 2 }]]) }),
    () => Object.assign(pick<Loose>(d.groups) ?? {}, { label: `Zone ${seed}`, borderRadius: pick([20, 8]) }),
    () => Object.assign(pick<Loose>(d.annotations) ?? {}, { text: `Note ${seed}\nand more` }),
    () => Object.assign(d, pick([{ direction: "LR" }, { direction: "TB" }, { checks: { off: [] } }, { odd: [seed] }])),
    () => void (d.layerOrder = d.nodes.map((n: Loose) => n.id).reverse()),
    () => void d.nodes.reverse(),
    // Simulations: steps and expectations are matched by content.
    () => Object.assign(sim() ?? {}, pick([{ timeline: [] }, { expectations: [] }, { setup: {} }, { scale: 4 }])),
    () => {
      const steps: Loose[] | undefined = sim()?.timeline;
      for (const step of steps ?? []) if (random() < 0.5) step.atMs += pick([100, 1000])!;
      if (random() < 0.3) steps?.reverse();
    },
    () => {
      const s = sim();
      const step = pick<Loose>(s?.timeline);
      if (s && step) s.timeline = [{ ...step, atMs: 1 }, ...s.timeline, { ...step, atMs: step.atMs + 1 }];
    },
    () => void sim()?.expectations?.pop(),
  ];
  for (let i = 0; i < 1 + Math.floor(random() * 5); i++) pick(edits)!();
  return d as DiagramFile;
}

const SEEDS = Number(process.env.SEEDS ?? 4);
const pairs = sources.flatMap((d, i) =>
  Array.from({ length: SEEDS }, (_, s) => ({
    title: `${d.title} ${i * SEEDS + s}`,
    older: edited(d, 2 * (i * SEEDS + s) + 1),
    newer: edited(d, 2 * (i * SEEDS + s) + 2),
  })),
);

const OPPOSITE = { added: "removed", removed: "added", changed: "changed", moved: "moved", unseen: "unseen" } as const;
/** What a comparison says, whichever version it calls things by: `turned` reads it as if it were swapped. */
function told({ entries }: Comparison, turned: boolean): string[] {
  const line = (l: Line) => {
    const [was, is] = turned ? [l.after, l.before] : [l.before, l.after];
    const said = l.once ? ["once", l.after] : [was, is];
    const item = l.item && turned ? OPPOSITE[l.item] : l.item;
    // The headings above a setting may name the version they're from ("Rule 2" was rule 1).
    return JSON.stringify([l.setting.split(" › ").at(-1), item ?? "", ...said.map((x) => x ?? null)]);
  };
  const entry = (e: Entry) =>
    [e.kind, (turned ? OPPOSITE[e.status] : e.status) satisfies Status, !!e.guessed, ...e.lines.map(line).sort()].join(
      " | ",
    );
  return entries.map(entry).sort();
}

describe("any two versions", { timeout: 60_000 }, () => {
  it("never lists a change without saying what it is, or one that reads the same before and after", () => {
    for (const { title, older, newer } of pairs)
      for (const { status, name, lines } of compareVersions(older, newer).entries) {
        if (status === "changed" || status === "moved") expect(lines.length, `${title}: ${name}`).toBeGreaterThan(0);
        for (const l of lines)
          if (l.before !== undefined) expect(l.before, `${title}: ${name}, ${l.setting}`).not.toBe(l.after);
      }
  });

  it.each([true, false])("says the opposite when swapped (matching by name: %s)", (guess) => {
    for (const { title, older, newer } of pairs) {
      const there = compareVersions(older, newer, guess);
      const back = compareVersions(newer, older, guess);
      expect(told(back, true), title).toEqual(told(there, false));
      const { added, removed, ...rest } = countEntries(there.entries);
      expect(countEntries(back.entries), title).toEqual({ ...rest, added: removed, removed: added });
      expect(back.guessed, title).toBe(there.guessed);
    }
  });

  it("finds nothing between a diagram and itself", () => {
    for (const { title, older } of pairs)
      expect(compareVersions(older, structuredClone(older)).entries, title).toEqual([]);
  });
});
