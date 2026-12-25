import { it } from "vitest";
import { layoutDiagram } from "../../ai/skill/layout";
import { toFlow } from "../../canvas/convert";
import { auditLayout, countViolations } from "../../canvas/geometry/audit";
import { Router } from "../../canvas/geometry/router";
import { canvasInput, measureDiagram } from "./measure";
import { examples } from "./samples";
import type { DiagramFile } from "../../model/types";
it.runIf(process.env.TRY4)("agents", () => {
  for (const [name, d] of examples) {
    if (!d.groups?.length) continue;
    const t = performance.now();
    const r = layoutDiagram(structuredClone(d), { force: true });
    const ms = performance.now() - t;
    if (!r.ok) continue;
    const out = r.diagram as unknown as DiagramFile;
    const { nodes, edges } = toFlow(out);
    const input = canvasInput(nodes, edges, d.direction ?? "LR");
    const routes = new Router().route(input);
    const v = countViolations(
      auditLayout({
        nodes: input.nodes,
        groups: input.groups?.map((g) => ({ id: g.id, header: g.header })),
        edges: input.edges.map((e) => ({ ...e, points: routes.get(e.id)!.points })),
      }),
    );
    const m = measureDiagram(out);
    console.log(
      "AG",
      name,
      `n${d.nodes.length} e${d.edges.length} g${d.groups.length}${d.annotations?.some((a) => a.group) ? " annotated" : ""}`,
      `x${m.crossings} len${m.length}`,
      `${ms.toFixed(0)}ms`,
      JSON.stringify(Object.fromEntries(Object.entries(v).filter(([, n]) => n))),
      [...routes.values()].filter((r) => !r.ok).length,
    );
  }
});
