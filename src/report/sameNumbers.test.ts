import { describe, expect, it } from "vitest";
import { capacityView, rankedNodes } from "../live/capacityView";
import { formatRate } from "../live/format";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { shop, source } from "../test/reportSource";
import { toHtml } from "./html";
import { toMarkdown } from "./markdown";
import { buildReport } from "./sections";

// Names in a diagram may differ only by a mark the report doesn't print. To the engines they are two, so the report's
// numbers have to be those of a diagram whose names differ visibly.

const node = (id: string, stencil: string, props: object): DiagramNode =>
  ({ id, stencil, label: `The ${id}`, x: 0, y: 0, props }) as DiagramNode;
const edge = (from: string, to: string, props: object = {}, kind: "sync" | "async" = "sync"): DiagramEdge =>
  ({ id: `${from}-${to}`, from, to, kind, props }) as DiagramEdge;
const diagram = (nodes: DiagramNode[], edges: DiagramEdge[], planning?: object): DiagramFile =>
  shop({ nodes, edges, ...(planning ? { planning: planning as DiagramFile["planning"] } : {}) });

const web = node("web", "client.browser", { ratePerSec: 100 });
const service = (id: string, props: object = {}) =>
  node(id, "service.node", { replicas: 1, concurrency: 4, latencyMs: 50, jitter: 0, ...props });
const quota = (id: string, amount: number, sharedGroup?: string) => ({
  id,
  unit: "requests",
  amount,
  windowMs: 1000,
  algorithm: "token-bucket",
  ...(sharedGroup ? { sharedGroup } : {}),
});
/** Half the requests are /a and half are /b. */
const routes = (one: string, two: string, address: [object, object] = [{}, {}]) => ({
  revision: "p3-a1",
  requestRoutes: [
    { id: one, address: { method: "GET", path: "/a", ...address[0] } },
    { id: two, address: { method: "GET", path: "/b", ...address[1] } },
  ],
});
const mixed = (one: string, two: string) =>
  node("web", "client.browser", {
    ratePerSec: 100,
    trafficMix: {
      mode: "shares",
      entries: [
        { routeId: one, share: 0.5 },
        { routeId: two, share: 0.5 },
      ],
    },
  });
const router = (matchA: object, matchB: object, ids = ["a", "b"], quotas?: [object, object]) =>
  node("door", "kong", {
    latencyMs: 5,
    jitter: 0,
    routeTable: {
      rules: [
        {
          id: ids[0],
          match: matchA,
          targets: [{ edgeId: "door-left", weight: 1 }],
          ...(quotas && { quotas: [quotas[0]] }),
        },
        {
          id: ids[1],
          match: matchB,
          targets: [{ edgeId: "door-right", weight: 1 }],
          ...(quotas && { quotas: [quotas[1]] }),
        },
      ],
    },
  });
const path = (value: string) => ({ path: { kind: "exact", value } });
const behindRouter = [edge("web", "door"), edge("door", "left"), edge("door", "right")];
const both = [service("left"), service("right")];

const PROBES: Record<string, DiagramFile> = {
  "request routes": diagram(
    [mixed("twin", "twin2"), router(path("/a"), path("/b")), ...both],
    behindRouter,
    routes("twin", "twin2"),
  ),
  "rules of a route table": diagram(
    [mixed("r1", "r2"), router(path("/a"), path("/b"), ["twin", "twin2"], [quota("q", 10), quota("q", 400)]), ...both],
    behindRouter,
    routes("r1", "r2"),
  ),
  "query fields": diagram(
    [mixed("r1", "r2"), router({ query: { twin: "x", twin2: "y" } }, path("/a")), ...both],
    behindRouter,
    routes("r1", "r2", [{ query: { twin: "x", twin2: "y" } }, { query: { twin: "z", twin2: "y" } }]),
  ),
  "cache rules": diagram(
    [
      mixed("r1", "r2"),
      node("cdn", "generic.cdn", {
        latencyMs: 5,
        jitter: 0,
        cache: {
          rules: [
            { id: "twin", match: path("/a"), policy: { ttlMs: 60_000, keys: 10, popularity: "even" } },
            { id: "twin2", match: path("/b"), policy: { noStore: true } },
          ],
        },
      }),
      service("origin"),
    ],
    [edge("web", "cdn"), edge("cdn", "origin")],
    { ...routes("r1", "r2"), revision: "p3-w3" },
  ),
  endpoints: diagram(
    [
      web,
      node("api", "service.node", {
        replicas: 1,
        concurrency: 4,
        latencyMs: 50,
        endpoints: [
          { id: "twin", method: "GET", path: "/a", behaviour: { maxInFlight: 2 } },
          { id: "twin2", method: "GET", path: "/b", behaviour: { maxInFlight: 0 } },
        ],
      }),
    ],
    [edge("web", "api", { endpointId: "twin" })],
    { revision: "p3-a1" },
  ),
  "consumer groups": diagram(
    [web, node("events", "kafka.topic", { partitions: 4 }), service("one"), service("two")],
    [
      edge("web", "events", {}, "async"),
      edge("events", "one", { group: "twin" }, "async"),
      edge("events", "two", { group: "twin2" }, "async"),
    ],
    { revision: "p3-a1" },
  ),
  "message types": diagram(
    [
      node("web", "client.browser", { ratePerSec: 100, messageType: "twin" }),
      node("events", "kafka.topic", { partitions: 4 }),
      service("one"),
      service("two"),
    ],
    [
      edge("web", "events", {}, "async"),
      edge("events", "one", { filter: ["twin"] }, "async"),
      edge("events", "two", { filter: ["twin2"] }, "async"),
    ],
  ),
  "shared quotas": diagram(
    [
      web,
      service("left", { api: { quotas: [quota("q", 40, "twin")] } }),
      service("right", { api: { quotas: [quota("q", 400, "twin2")] } }),
    ],
    [edge("web", "left"), edge("web", "right")],
    { revision: "p3-a1", sharedQuotas: [quota("twin", 40), quota("twin2", 400)] },
  ),
  "shared allocations": diagram(
    [
      web,
      service("left", { api: { sharedConcurrency: "twin" } }),
      service("right", { api: { sharedConcurrency: "twin2" } }),
    ],
    [edge("web", "left"), edge("web", "right")],
    {
      revision: "p3-a1",
      sharedAllocations: [
        { id: "twin", maxInFlight: 1 },
        { id: "twin2", maxInFlight: 40 },
      ],
    },
  ),
};

/** The engine refuses a header name with such a mark, so this one is only as the panel has it. */
const HEADERS = diagram(
  [mixed("r1", "r2"), router({ headers: { twin: "x", twin2: "y" } }, path("/a")), ...both],
  behindRouter,
  routes("r1", "r2", [{ headers: { twin: "x", twin2: "y" } }, { headers: { twin: "z", twin2: "y" } }]),
);

/** `twin2` as another name: everywhere, keys too. */
const named = (d: DiagramFile, name: string) => JSON.parse(JSON.stringify(d).replaceAll("twin2", name)) as DiagramFile;
const numbers = (d: DiagramFile) => {
  const [diagram, simulation] = source(d).workload;
  const view = capacityView(diagram, simulation);
  return {
    headline: view.headline,
    nodes: Object.values(view.nodes).map((n) => [n.id, n.offered, n.capacity, n.utilization, n.level, n.text]),
  };
};

/** Every row of the report's capacity table, with the numbers of Show capacity. */
function expectPanelsNumbers(d: DiagramFile, text: string) {
  const { diagram, workload } = source(d);
  const view = capacityView(...workload);
  expect(text).toContain(`**${view.headline}**`);
  const ranked = rankedNodes(diagram, view.nodes);
  expect(ranked.length).toBeGreaterThan(0);
  for (const n of ranked) {
    const row = text.split("\n").find((line) => line.startsWith(`| ${n.label} | ${formatRate(n.offered)} |`));
    expect(row, n.id).toBeDefined();
    if (!n.status && !n.noReader && Number.isFinite(n.utilization)) expect(row).toContain(formatRate(n.capacity));
  }
}

it("two header names that differ by a mark: the report's numbers are the panel's", () => {
  const marked = named(HEADERS, "twin\u202e");
  expect(numbers(marked)).not.toEqual(numbers(named(HEADERS, "twin")));
  expectPanelsNumbers(marked, toMarkdown(buildReport(source(marked))));
});

describe.each(Object.entries(PROBES))("two %s that differ by a mark", (_, plain) => {
  const marked = named(plain, "twin\u202e");

  it("matter: as one they would give other numbers", () => {
    let merged: unknown;
    try {
      merged = numbers(named(plain, "twin"));
    } catch {
      merged = "refused";
    }
    expect(merged).not.toEqual(numbers(plain));
  });

  it("stay two in the report, whose numbers are the panels'", () => {
    const text = toMarkdown(buildReport(source(marked)));
    expect(text).toBe(toMarkdown(buildReport(source(plain))).replaceAll("twin2", "twin"));
    expect(numbers(marked)).toEqual(numbers(plain));
    expectPanelsNumbers(marked, text);
    expect(toHtml(buildReport(source(marked)))).not.toMatch(/[\u202a-\u202e]/);
  });
});

it("shows a name as it's written, whatever else in the diagram is called that", () => {
  const d = shop({ groups: [{ id: "db\u202e", label: "Data", x: 0, y: 0, width: 900, height: 200 }] });
  d.nodes[1].label = "db\u202e";
  d.nodes[2].description = "\u202e\u2069";
  const text = toMarkdown(buildReport(source(d)));
  expect(text).toContain("| db | Node.js Service |");
  expect(text).not.toMatch(/db-2|unnamed|Notes on the diagram/);
});

it("calls a component by its id when its name has nothing to read", () => {
  const d = shop();
  d.nodes[1].label = "\u202e \u2067";
  expect(toMarkdown(buildReport(source(d)))).toContain("| api | Node.js Service |");
});
