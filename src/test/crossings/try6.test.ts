import { it } from "vitest";
import { toFlow } from "../../canvas/convert";
import { collapseAll, createProjection } from "../../canvas/summary/project";
import { measureFlow } from "./measure";
import { examples, randomDiagram } from "./samples";
import type { DiagramFile } from "../../model/types";
it.runIf(process.env.TRY6)(
  "sides",
  () => {
    const rnd: [string, DiagramFile][] = [];
    for (const n of [10, 25, 50, 100])
      for (let s = 1; s <= 5; s++) rnd.push([`r${n}-${s}`, randomDiagram(n, s, s % 3 ? "LR" : "TB")]);
    const one = examples.flatMap(([n, d]): [string, DiagramFile, string[]][] =>
      (d.groups ?? []).map((g) => [`${n}/${g.id}`, d, [g.id]]),
    );
    const all = (l: [string, DiagramFile][]) =>
      l
        .map(([n, d]): [string, DiagramFile, string[]] => [n, d, collapseAll(toFlow(d).nodes)])
        .filter((x) => x[2].length);
    for (const [name, list] of Object.entries({ all: all(examples), one, random: all(rnd) })) {
      let [b, a, better, worse, ms, slow, big] = [0, 0, 0, 0, 0, 0, 0];
      const per: string[] = [];
      for (const [id, d, ids] of list) {
        const flow = toFlow(d);
        const dir = d.direction ?? "LR";
        const s = createProjection()(flow.nodes, flow.edges, new Set(ids), dir);
        if (!s) continue;
        const run = () =>
          createProjection()(flow.nodes, flow.edges, new Set(ids), dir, undefined, { captions: false })!;
        run();
        const t = performance.now();
        const next = run();
        const took = performance.now() - t;
        ms += took;
        if (took > slow) {
          slow = took;
          big = s.edges.length;
        }
        const before = measureFlow(s.nodes, s.edges, dir).crossings;
        const after = measureFlow(next.nodes, next.edges, dir).crossings;
        b += before;
        a += after;
        if (after < before) better++;
        if (after > before) worse++;
        if (after !== before && name !== "one") per.push(`${id} ${before}>${after}`);
      }
      console.log(
        "SD",
        name,
        `${b}>${a} (${better}+ ${worse}-) avg ${(ms / list.length).toFixed(1)}ms max ${slow.toFixed(1)}@${big}`,
        per.join(", "),
      );
    }
  },
  120_000,
);
