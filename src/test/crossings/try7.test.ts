import { it } from "vitest";
import { toFlow } from "../../canvas/convert";
import { collapseAll, createProjection } from "../../canvas/summary/project";
import { Router } from "../../canvas/geometry/router";
import { warm } from "../../canvas/edges/useEdgeRoute";
import { canvasInput } from "./measure";
import { examples, randomDiagram } from "./samples";
import type { DiagramFile } from "../../model/types";
it.runIf(process.env.TRY7)("net", () => {
  const cards = (n: number): DiagramFile => {
    const d = randomDiagram(n, 1);
    return { ...d, groups: d.nodes.map((x) => ({ id: `g${x.id}`, label: x.label, tone: "neutral", x: x.x * 2 - 40, y: x.y * 2 - 56, width: 300, height: 170 })), nodes: d.nodes.map((x) => ({ ...x, x: x.x * 2, y: x.y * 2, group: `g${x.id}` })) } as DiagramFile;
  };
  const cases: [string, DiagramFile, string[]?][] = [["40 cards", cards(40)], ["100 cards", cards(100)], ["1 of 100", randomDiagram(100, 1), ["p0"]], ...examples.filter(([n]) => /black|deliv|video|payments-l|aws-s/.test(n))];
  for (const [name, d, ids] of cases) {
    const f = toFlow(d);
    const set = new Set(ids ?? collapseAll(f.nodes));
    const dir = d.direction ?? "LR";
    const cold: number[] = [], total: number[] = [], again: number[] = [];
    let lines = 0;
    for (let i = 0; i < 9; i++) {
      let t = performance.now();
      const s = createProjection()(f.nodes, f.edges, set, dir)!;
      new Router().route(canvasInput(s.nodes, s.edges, dir));
      cold.push(performance.now() - t);
      lines = s.edges.length;
      t = performance.now();
      const p = createProjection();
      const w = p(f.nodes, f.edges, set, dir, undefined, { captions: false })!;
      (warm.router ?? new Router()).route(canvasInput(w.nodes, w.edges, dir));
      total.push(performance.now() - t);
      t = performance.now();
      p([...f.nodes], [...f.edges], set, dir, undefined, { captions: false });
      again.push(performance.now() - t);
    }
    const m = (x: number[]) => x.sort((a, b) => a - b)[4].toFixed(1);
    console.log("NT", name, set.size, "cards", lines, "lines: before", m(cold), "now", m(total), "unchanged", m(again));
  }
}, 100_000);
