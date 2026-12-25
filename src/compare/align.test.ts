import { expect, it } from "vitest";
import { prng } from "../lab/generators";
import type { DiagramFile } from "../model/types";
import { align, compareVersions, countEntries } from "./compare";

type Pair = [number | undefined, number | undefined];
const sorted = (pairs: readonly Pair[]) => pairs.map(([i, j]) => `${i ?? "-"}:${j ?? "-"}`).sort();
const turned = (pairs: readonly Pair[]) => sorted(pairs.map(([i, j]): Pair => [j, i]));

it("pairs two lists the same way round and back, whatever their lengths", () => {
  const random = prng(11);
  const int = (n: number) => Math.floor(random() * n);
  for (let run = 0; run < 120; run++) {
    // Every tenth run is long enough that not everything is compared with everything.
    const size = run % 10 ? int(12) : 150 + int(700);
    const item = () => ({
      at: int(run % 3 ? 5 : 100_000),
      do: ["note", "props", "fault"][int(3)],
      text: `t${int(9)}`,
      by: int(3),
    });
    const old = Array.from({ length: size }, item);
    const next = old.flatMap((x) => (random() < 0.15 ? [] : [random() < 0.5 ? x : { ...x, at: x.at + 1 }]));
    next.splice(int(next.length + 1), 0, ...Array.from({ length: int(run % 10 ? 6 : 900) }, item));
    const there = align(old, next);
    expect(sorted(there), `run ${run}: ${old.length} and ${next.length}`).toEqual(turned(align(next, old)));
    // Each thing is told of once.
    expect(there.flatMap(([i]) => i ?? []).sort((a, b) => a - b)).toEqual(old.map((_, i) => i));
    expect(there.flatMap(([, j]) => j ?? []).sort((a, b) => a - b)).toEqual(next.map((_, j) => j));
  }
});

it("says the opposite when a long timeline is swapped with a longer one", () => {
  const at = (count: number, from: number): DiagramFile => ({
    format: "diagrams/v1",
    title: "T",
    nodes: [{ id: "a", stencil: "generic.service", label: "Orders", x: 0, y: 0 }],
    edges: [],
    simulations: [
      {
        id: "s",
        title: "Peak",
        traffic: [],
        timeline: Array.from({ length: count }, (_, i) => ({
          atMs: (i + from) * 1000 + (from ? 1 : 0),
          action: { do: "note" as const, text: `Step ${i + from}` },
        })),
      },
    ],
  });
  const long = at(1000, 0);
  // Edited in every step, with 80 new ones before them.
  const short = {
    ...long,
    simulations: long.simulations!.map((s) => ({
      ...s,
      timeline: [...at(80, 5000).simulations![0].timeline!, ...at(320, 1).simulations![0].timeline!],
    })),
  };
  const items = (a: DiagramFile, b: DiagramFile) => {
    const lines = compareVersions(a, b).entries.flatMap((e) => e.lines);
    return [lines.filter((l) => l.item === "added").length, lines.filter((l) => l.item === "removed").length];
  };
  expect(items(short, long)).toEqual(items(long, short).reverse());
  expect(countEntries(compareVersions(short, long).entries)).toEqual(
    countEntries(compareVersions(long, short).entries),
  );
});
