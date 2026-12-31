// Measures how easy diagrams are to follow. Not part of a normal run:
//   CROSSINGS=out.json pnpm exec vitest run --project unit src/test/crossings/report.test.ts --silent=false
//   CROSSINGS_ONLY=examples|small|medium|large|imports measures one part; run the parts side by side
//   CROSSINGS=out.json CROSSINGS_BEFORE=before.json …   prints both, side by side
// Tables and how to read them: docs/research/fewer-crossings.md.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { union } from "../../canvas/geometry/rect";
import { estimateCardSize } from "../../canvas/nodes/size";
import { fitGroups } from "../../ai/place";
import { placeWhole } from "../../ai/placeWhole";
import { toFlow } from "../../canvas/convert";
import { collapseAll, createProjection } from "../../canvas/summary/project";
import { autoLayout, pictureOf } from "../../editor/layouts";
import { costOf, fitZoom, follow } from "../../editor/fewestCrossings";
import { tidyLayout } from "../../editor/tidy";
import { importFiles, type ImportFile } from "../../interop/formats";
import { parseMermaid } from "../../interop/mermaid/read";
import { diagramToMermaid } from "../../interop/mermaid/write";
import type { DiagramFile } from "../../model/types";
import { measureDiagram, type Drawn } from "./measure";
import { composeFile, examples, randomDiagram, SIZES, traceFile } from "./samples";

/**
 * `cost` is what the app itself chooses layouts by, with every line routed, and `fit` the zoom at which it is on the
 * screen whole. Sides at cards are chosen by crossings only.
 */
type Row = Drawn & { cost: number; ms: number; strangers: number; unread: number; fit: number };
type Results = Record<string, Record<string, Row>>;
const out = process.env.CROSSINGS;

const sized = (d: DiagramFile) => d.nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
const moved = (d: DiagramFile, at: Map<string, { x: number; y: number }>): DiagramFile =>
  fitGroups({
    ...d,
    nodes: d.nodes.map((n) => ({ ...n, ...at.get(n.id) })),
    edges: d.edges.map(({ waypoints: _, ...e }) => e),
  });

const drawn = (d: DiagramFile, collapsed?: string[]) => {
  const at = new Map(d.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  if (collapsed) return { ...measureDiagram(d, collapsed), cost: 0, strangers: 0, unread: 0, fit: 0 };
  const picture = pictureOf(d)(at);
  const f = follow(picture, true);
  const all = union([...picture.nodes, ...(picture.groups ?? [])])!;
  const [strangers, unread] = [f.strangers, Math.round(f.unread * 10) / 10];
  const fit = Math.round(Math.min(1.25, fitZoom(all.width, all.height)) * 1000) / 1000;
  return { ...measureDiagram(d), cost: Math.round(costOf(f)), strangers, unread, fit };
};

/** The best of three, so a busy machine shows less. */
function timed<T>(run: () => T): [T, number] {
  let best = Infinity;
  let value!: T;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    value = run();
    best = Math.min(best, performance.now() - t0);
  }
  return [value, Math.round(best * 100) / 100];
}

function views(name: string, d: DiagramFile, add: (view: string, name: string, row: Row) => void) {
  const direction = d.direction ?? "LR";
  add("as drawn", name, { ...drawn(d), ms: 0 });
  const { nodes, edges } = toFlow(d);
  const all = collapseAll(nodes);
  const collapse = (view: string, key: string, ids: string[]) => {
    const [, ms] = timed(() =>
      createProjection()(nodes, edges, new Set(ids), direction, undefined, { captions: false }),
    );
    add(view, key, { ...drawn(d, ids), ms });
  };
  if (all.length) collapse("collapse all", name, all);
  if (nodes.length < 80) for (const g of d.groups ?? []) collapse("one collapsed", `${name}/${g.id}`, [g.id]);
  const [auto, autoMs] = timed(() => autoLayout(d));
  add("auto-layout", name, { ...drawn(moved(d, auto)), ms: autoMs });
  const [tidy, tidyMs] = timed(() => tidyLayout({ nodes: sized(d), edges: d.edges, direction, picture: pictureOf(d) }));
  if (tidy) add("tidy up", name, { ...drawn(moved(d, tidy)), ms: tidyMs });
  const ids = d.nodes.map((n) => n.id);
  const [placed, placedMs] = timed(() => placeWhole(d, ids, "full", [], ids));
  add("agents", name, { ...drawn(placed), ms: placedMs });
}

async function imports(add: (view: string, name: string, row: Row) => void) {
  for (const [name, d] of examples) {
    const back = parseMermaid(diagramToMermaid(d, { metadata: false }), d.title);
    if ("diagram" in back) add("mermaid", name, { ...drawn(back.diagram), ms: 0 });
  }
  const dir = "tests/fixtures/imports";
  const read = (d: string): ImportFile[] =>
    readdirSync(`${dir}/${d}`)
      .sort()
      .map((name) => ({ name, text: readFileSync(`${dir}/${d}/${name}`, "utf8") }));
  const cases: [string, string, ImportFile[]][] = [
    ["compose", "infrastructure", read("compose")],
    ["asyncapi", "infrastructure", read("asyncapi")],
    ["kubernetes", "infrastructure", read("k8s")],
    ...read("terraform").map((f): [string, string, ImportFile[]] => [f.name, "infrastructure", [f]]),
    ...read("traces").map((f): [string, string, ImportFile[]] => [f.name, "traces", [f]]),
  ];
  for (const n of [12, 24, 40])
    for (const seed of [1, 2, 3, 4]) {
      cases.push([`compose ${n} #${seed}`, "infrastructure", [{ name: "compose.yml", text: composeFile(n, seed) }]]);
      cases.push([`traces ${n} #${seed}`, "traces", [{ name: "zipkin.json", text: traceFile(n, seed) }]]);
    }
  for (const [name, view, files] of cases) {
    const o = await importFiles(files);
    if (o.ok === true) add(view, name, { ...drawn(o.diagram), ms: 0 });
    else console.warn(name, o);
  }
}

const COLUMNS = [
  "crossings",
  "crowded",
  "bends",
  "length",
  "throughCards",
  "throughLabels",
  "overlaps",
  "strangers",
  "unread",
  "cost",
] as const;
const total = (rows: Record<string, Row>, c: keyof Row) => Object.values(rows).reduce((n, r) => n + r[c], 0);

function table(now: Results, before?: Results): string {
  const lines = [
    "| View | Diagrams | Crossings | Crowded ends | Bends | Length (px) | Through cards | Through labels | Overlaps | In a wrong boundary | Names unread | Overall | Slowest (ms) | Better / worse |",
    "| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |",
  ];
  for (const [view, rows] of Object.entries(now)) {
    const old = before?.[view];
    const cell = (a: number | undefined, b: number) => (a === undefined || a === b ? `${b}` : `${a} → ${b}`);
    const slow = (r: Record<string, Row>) => Math.max(...Object.values(r).map((x) => x.ms));
    const diff = (sign: number) =>
      Object.entries(rows).filter(([n, r]) => old?.[n] && Math.sign(old[n].crossings - r.crossings) === sign).length;
    lines.push(
      `| ${[
        view,
        Object.keys(rows).length,
        ...COLUMNS.map((c) => cell(old && Math.round(total(old, c)), Math.round(total(rows, c)))),
        cell(old && slow(old), slow(rows)),
        old ? `${diff(1)} / ${diff(-1)}` : "",
      ].join(" | ")} |`,
    );
  }
  return lines.join("\n");
}

it.runIf(out)(
  "measures",
  async () => {
    const results: Results = {};
    const add = (view: string, name: string, row: Row) => void ((results[view] ??= {})[name] = row);
    const only = process.env.CROSSINGS_ONLY;
    const part = (name: string) => !only || only === name;
    if (part("examples")) for (const [name, d] of examples) views(name, d, (v, n, r) => add(`examples: ${v}`, n, r));
    for (const size of SIZES)
      if (part(size > 100 ? "large" : size > 50 ? "medium" : "small"))
        for (let seed = 1; seed <= (size > 100 ? 2 : 6); seed++)
          views(
            `#${seed}`,
            randomDiagram(size, seed, seed % 3 ? "LR" : "TB"),
            (v, n, r) => v !== "one collapsed" && add(`${size} components: ${v}`, n, r),
          );
    if (part("imports")) await imports((v, n, r) => add(`imports: ${v}`, n, r));
    writeFileSync(out!, JSON.stringify(results, null, 1));
    const old = process.env.CROSSINGS_BEFORE;
    const before = old && existsSync(old) ? (JSON.parse(readFileSync(old, "utf8")) as Results) : undefined;
    writeFileSync(out!.replace(/\.json$/, ".md"), table(results, before) + "\n");
    console.log("\n" + table(results, before));
  },
  600_000,
);
