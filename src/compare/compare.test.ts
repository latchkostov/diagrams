import { describe, expect, it } from "vitest";
import { toFlow } from "../canvas/convert";
import type { DiagramFile, Simulation } from "../model/types";
import { compareVersions, countEntries, withoutMoves, type Entry, type Line } from "./compare";
import { drawnTogether, markedOnCanvas } from "./drawn";
import { changeWords } from "./exportText";
import { shopAfter, shopBefore } from "../lab/compareFixture";

const bare = (s: string) => s.replace(/[\u2066-\u2069]/g, "");
const said = (l: Line) =>
  bare(
    l.item
      ? `${l.setting}: ${l.item}`
      : l.before !== undefined && l.after !== undefined
        ? `${l.setting}: ${l.before} → ${l.after}`
        : `${l.setting}: ${l.before === undefined ? `+${l.after}` : `-${l.before}`}`,
  );
const lines = (entries: Entry[]) => entries.flatMap((e) => e.lines.map((l) => `${bare(e.name)} | ${said(l)}`));
const base = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "T",
  nodes: [
    { id: "a", stencil: "generic.service", label: "Orders", x: 0, y: 0 },
    { id: "b", stencil: "kafka.topic", label: "Events", x: 300, y: 0 },
    { id: "c", stencil: "postgres", label: "Store", x: 600, y: 0 },
  ],
  edges: [
    { id: "ab", from: "a", to: "b" },
    { id: "bc", from: "b", to: "c" },
  ],
  ...over,
});
const node = (id: string, change: object, d = base()): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...change } : n)),
});
const edge = (id: string, change: object, d = base()): DiagramFile => ({
  ...d,
  edges: d.edges.map((e) => (e.id === id ? { ...e, ...change } : e)),
});
const diff = (a: DiagramFile, b: DiagramFile, guess?: boolean) => compareVersions(a, b, guess).entries;

describe("compareVersions", () => {
  it("reads the shop's changes in plain words", () => {
    const { entries } = compareVersions(shopBefore, shopAfter);
    expect(entries.map((e) => `${e.status} ${bare(e.name)}`)).toEqual([
      "added Invoices",
      "removed Basket cache",
      "changed Email sender",
      "changed Paid orders",
      "moved Shop website",
      "added Orders API → Invoices",
      "removed Orders API → Basket cache",
      "changed Shop website → Orders API",
      "changed Shop backend",
      "changed Peak on Fridays, 18:00",
      "changed Friday evening",
    ]);
    expect(lines(entries)).toMatchInlineSnapshot(`
      [
        "Basket cache | Boundary: -Backend",
        "Email sender | Replicas: 1 → 2",
        "Paid orders | Max deliveries: 3 → 5",
        "Shop website | Position: +moved",
        "Shop website → Orders API | Timeout: +2,000 ms",
        "Shop website → Orders API | Retries: +3 attempts",
        "Shop website → Orders API | Wait before retrying: +100 ms",
        "Shop website → Orders API | Increase the wait: +Exponential (×2)",
        "Shop website → Orders API | Retry on: +Timed out and Transient (5xx)",
        "Shop website → Orders API | Circuit breaker: Off → On",
        "Shop website → Orders API | Circuit breaker › Opens at: +40%",
        "Shop backend | Label: Backend → Shop backend",
        "Peak on Fridays, 18:00 | Text: Peak on Fridays → Peak on Fridays, 18:00",
        "Friday evening | Traffic from Shop website › Rate (/s): 20 → 50",
        "Friday evening | Expectation “No order is lost”: added",
        "Friday evening | Expectation “No order is lost” › Metric node: +Paid orders",
        "Friday evening | Expectation “No order is lost” › Metric: +dead-lettered",
        "Friday evening | Expectation “No order is lost” › Comparison: +==",
        "Friday evening | Expectation “No order is lost” › Value: +0",
      ]
    `);
  });

  it("says the opposite when the versions are swapped", () => {
    const there = compareVersions(shopBefore, shopAfter).entries;
    const back = compareVersions(shopAfter, shopBefore).entries;
    expect(back).toHaveLength(there.length);
    const a = countEntries(there);
    expect(countEntries(back)).toEqual({ ...a, added: a.removed, removed: a.added });
    expect(lines(back)).toContain("Paid orders | Max deliveries: 5 → 3");
  });

  it("finds nothing between a diagram and itself, or its defaults written out", () => {
    expect(diff(shopAfter, structuredClone(shopAfter))).toEqual([]);
    const spelled = edge("ab", { kind: "async", relation: "flow", props: {} }, node("a", { sublabel: "", x: 0.4 }));
    expect(diff(base(), spelled)).toEqual([]);
  });

  it("calls a moved, resized or reshaped thing moved, not changed", () => {
    const group = { id: "g", label: "Zone", x: 0, y: 0, width: 100, height: 100 };
    const note = { id: "n", kind: "note" as const, text: "Hi", x: 0, y: 300, width: 100, height: 60 };
    const a = base({ groups: [group], annotations: [note] });
    const b = edge(
      "ab",
      { sourceSide: "top", waypoints: [{ x: 10, y: 10 }] },
      node("a", { x: 40 }, { ...a, groups: [{ ...group, width: 200 }], annotations: [{ ...note, height: 90 }] }),
    );
    const entries = diff(a, b);
    expect(entries.map((e) => e.status)).toEqual(["moved", "moved", "moved", "moved"]);
    expect(lines(entries)).toEqual([
      "Orders | Position: +moved",
      "Orders → Events | From side: +Top",
      "Orders → Events | Route: +Shaped by hand · 1 bend",
      "Zone | Width: 100 → 200",
      "Hi | Height: 60 → 90",
    ]);
  });

  it("leaves positions out until moves are asked for", () => {
    const entries = diff(base(), node("a", { x: 40, label: "Orders API" }, node("b", { x: 390 })));
    expect(lines(withoutMoves(entries))).toEqual(["Orders API | Label: Orders → Orders API"]);
    expect(lines(entries)).toContain("Orders API | Position: +moved");
  });

  it("tells one move when the whole diagram moved together, and moves ghosts with it", () => {
    const all = (d: DiagramFile, by: number): DiagramFile => ({
      ...d,
      nodes: d.nodes.map((n) => ({ ...n, x: n.x + by })),
    });
    const next = all(base(), 500);
    const { entries, before } = compareVersions(base(), { ...next, nodes: next.nodes.slice(0, 2), edges: [] });
    expect(entries.map((e) => `${e.status} ${bare(e.name)}`)).toEqual([
      "moved The diagram itself",
      "removed Store",
      "removed Events → Store",
      "removed Orders → Events",
    ]);
    expect(before.nodes[2].x).toBe(1100);
  });

  it("says a rename, another stencil, a boundary and a connection's moved end", () => {
    const g = { id: "g", label: "Payments", x: -20, y: -20, width: 200, height: 200 };
    expect(
      lines(diff(base({ groups: [g] }), node("a", { label: "Orders API", group: "g" }, base({ groups: [g] })))),
    ).toEqual(["Orders API | Label: Orders → Orders API", "Orders API | Boundary: +Payments"]);
    expect(lines(diff(base(), node("c", { stencil: "mongodb" })))).toEqual(["Store | Stencil: PostgreSQL → MongoDB"]);
    expect(lines(diff(base(), edge("bc", { to: "a", kind: "sync" })))).toEqual([
      "Events → Orders | To: Store → Orders",
      "Events → Orders | Relationship: Message → Request",
    ]);
  });

  it("lists what the app doesn't know, never hides it", () => {
    const b = {
      ...node("a", { owner: "Team A", props: { region: "west", latencyMs: 20 } }),
      reviewed: true,
    } as DiagramFile;
    expect(lines(diff(base(), b))).toEqual([
      "The diagram itself | Other data › reviewed: +true",
      "Orders | Other data › owner: +Team A",
      "Orders | Latency: +20 ms",
      "Orders | Custom properties › region: +west",
    ]);
  });

  it("keeps a difference that rounds away in words", () => {
    const text = `${"x".repeat(200)}`;
    const [entry] = diff(node("a", { props: { cache: "odd" } }), node("a", { props: { cache: "other" } }));
    expect(entry.lines).toHaveLength(1);
    expect(diff(node("a", { description: `${text}1` }), node("a", { description: `${text}2` }))).toHaveLength(1);
  });

  it("matches rules by id, and says when only their order changed", () => {
    const rule = (id: string, path: string, weight = 1) => ({
      id,
      match: { methods: ["GET"], path: { kind: "exact", value: path } },
      targets: [{ edgeId: "ab", weight }],
    });
    const routed = (rules: object[]) => node("a", { stencil: "nginx", props: { routeTable: { rules } } });
    expect(
      lines(diff(routed([rule("1", "/a"), rule("2", "/b")]), routed([rule("2", "/b", 3), rule("1", "/a")]))),
    ).toEqual([
      "Orders | Route table › Rule 2: GET /b › Orders → Events › Weight: 1 → 3",
      "Orders | Route table › Order: GET /a and GET /b → GET /b and GET /a",
    ]);
    expect(lines(diff(routed([rule("1", "/a")]), routed([rule("1", "/a"), rule("2", "/b")])))).toEqual([
      "Orders | Route table › Rule 2: GET /b: added",
      "Orders | Route table › Rule 2: GET /b › Orders → Events: added",
      "Orders | Route table › Rule 2: GET /b › Orders → Events › Weight: +1",
    ]);
  });

  it("pairs timeline steps by what they do, so an inserted step doesn't change the rest", () => {
    const sim = (timeline: object[]) =>
      base({ simulations: [{ id: "s", title: "Drill", traffic: [], timeline } as never] });
    const down = { atMs: 5000, action: { do: "status", node: "b", status: "down" } };
    const up = { atMs: 9000, action: { do: "status", node: "b", status: "up" } };
    const slow = { atMs: 1000, action: { do: "fault", fault: { kind: "slow", node: "c", factor: 5 } } };
    expect(lines(diff(sim([down, up]), sim([slow, { ...down, atMs: 6000 }, up])))).toMatchInlineSnapshot(`
      [
        "Drill | At 5 sec: Events is down › Time (s): 5 → 6",
        "Drill | At 1 sec: Slow down: Store: added",
        "Drill | At 1 sec: Slow down: Store › Fault: +Slow down: Store (5×)",
      ]
    `);
  });

  it("words prices, checks and limits of the diagram", () => {
    const prices = (price: number) => ({
      currency: "EUR",
      asOf: "2026-12-01",
      stencils: { "aws.sqs": { requests: { price, per: 1_000_000 } } },
    });
    const a = base({ prices: prices(0.4) });
    const b = base({ prices: prices(0.5), direction: "TB", checks: { off: ["dead-letter"] } });
    expect(lines(diff(a, b))).toMatchInlineSnapshot(`
      [
        "The diagram itself | Flow direction: +Top → bottom",
        "The diagram itself | Checks turned off: +dead-letter",
        "The diagram itself | Prices › Amazon SQS › requests: €0.40 per 1,000,000 → €0.50 per 1,000,000",
      ]
    `);
  });
});

describe("what a reviewer could be misled by", () => {
  const sim = (over: object) => ({ id: "s", title: "Peak", traffic: [], ...over }) as Simulation;

  it("says nothing of a difference nobody can see", () => {
    const config = (kind: "sync" | "async") => edge("ab", { relation: "config", kind });
    expect(diff(config("async"), config("sync"))).toEqual([]);
    const plainSim = base({ simulations: [sim({})] });
    for (const empty of [{ timeline: [] }, { expectations: [] }, { setup: {} }])
      expect(diff(plainSim, base({ simulations: [sim(empty)] }))).toEqual([]);
    for (const empty of [{ queue: {} }, { api: {} }, { cache: {} }, { routeTable: {} }, { costInputs: {} }])
      expect(diff(base(), node("a", { props: empty }))).toEqual([]);
    expect(diff(base(), edge("ab", { props: { caller: { retry: {} } } }))).toEqual([]);
  });

  it("lists every setting of an added item, whatever its name happens to contain", () => {
    const expectation = {
      id: "x",
      label: "Orders keeps p95 under 2500",
      metric: { node: "a", field: "p95" },
      op: "<",
      value: 250,
    };
    const said = lines(
      diff(base({ simulations: [sim({})] }), base({ simulations: [sim({ expectations: [expectation] })] })),
    );
    const at = "Peak | Expectation “Orders keeps p95 under 2500”";
    expect(said).toEqual([
      `${at}: added`,
      `${at} › Metric node: +Orders`,
      `${at} › Metric: +latency p95 (ms)`,
      `${at} › Comparison: +<`,
      `${at} › Value: +250`,
    ]);
  });

  it("gives an added note's whole text, not only the line it's called by", () => {
    const note = {
      id: "n",
      kind: "note" as const,
      text: "Refunds\nTwo people approve",
      x: 0,
      y: 300,
      width: 9,
      height: 9,
    };
    expect(lines(diff(base(), base({ annotations: [note] })))).toEqual([
      "Refunds | Text: +Refunds ⏎ Two people approve",
    ]);
  });

  it("says a line bends elsewhere once, and that it's no longer shaped by hand", () => {
    const bent = (x: number) => edge("ab", { waypoints: [{ x, y: 10 }] });
    expect(lines(diff(bent(10), bent(90)))).toEqual(["Orders → Events | Route: +moved"]);
    const [{ lines: found, status }] = diff(bent(10), base());
    expect(found.map((l) => changeWords(l, status))).toEqual(["Shaped by hand · 1 bend → not set"]);
  });

  it("shows where two long texts differ", () => {
    const long = (end: string) => node("a", { description: `${"Takes orders. ".repeat(20)}${end}` });
    const [{ lines: found }] = diff(long("Slowly."), long("Quickly."));
    expect(found[0].before).toMatch(/^….*Slowly\.$/);
    expect(found[0].after).toMatch(/^….*Quickly\.$/);
  });

  it("goes by ids alone without mixing up things of different kinds", () => {
    const note = { id: "a", kind: "note" as const, text: "Hi", x: 0, y: 0, width: 90, height: 60 };
    const older = base({ edges: [] });
    const newer = { ...older, nodes: older.nodes.slice(1), annotations: [note] };
    const comparison = compareVersions(older, newer, false);
    expect(countEntries(comparison.entries)).toMatchObject({ added: 1, removed: 1 });
    expect(markedOnCanvas(comparison, comparison.entries).size).toBe(2);
    const ids = toFlow(drawnTogether(comparison)).nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(4);
  });

  it("says once that things are drawn in another order, and by the order they're drawn in", () => {
    const order = (layerOrder?: string[]) =>
      base({
        layerOrder,
        annotations: [{ id: "n", kind: "note", text: "Hi", x: 0, y: 0, width: 90, height: 60 }],
      });
    const once = ["The diagram itself | Drawing order: +changed"];
    expect(lines(diff(base(), base({ layerOrder: ["c", "b", "a"] })))).toEqual(once);
    expect(lines(diff(order(["a", "n", "b", "c"]), order(["a", "b", "n", "c"])))).toEqual(once);
    expect(diff(base(), base({ layerOrder: ["c", "b", "a"] }))[0].status).toBe("moved");
    // The order written out, or only what came and went differing, is no other order.
    expect(diff(order(), order(["a", "b", "c", "n"]))).toEqual([]);
    const without = { ...base({ edges: [] }), nodes: base().nodes.slice(1) };
    expect(diff(base({ edges: [], layerOrder: ["a", "b", "c"] }), without).map((e) => e.status)).toEqual(["removed"]);
  });

  it("draws what was removed behind everything that's there", () => {
    const note = (id: string) => ({ id, kind: "note" as const, text: id, x: 0, y: 0, width: 90, height: 60 });
    const older = base({ edges: [], annotations: [note("gone"), note("kept")] });
    for (const layerOrder of [undefined, ["kept", "c", "b"]]) {
      const newer = { ...older, nodes: older.nodes.slice(1), annotations: [note("kept")], layerOrder };
      const { nodes } = toFlow(drawnTogether(compareVersions(older, newer)));
      expect(
        nodes
          .slice(0, 2)
          .map((n) => n.id)
          .sort(),
      ).toEqual(["a", "gone"]);
      expect(nodes).toHaveLength(5);
    }
  });

  it("answers the same both ways when a connection's id was given to another one", () => {
    const older = base({ edges: [{ id: "e1", from: "a", to: "b" }] });
    const newer = base({
      edges: [
        { id: "e1", from: "b", to: "c" },
        { id: "e2", from: "a", to: "b" },
      ],
    });
    const there = compareVersions(older, newer);
    const back = compareVersions(newer, older);
    expect(countEntries(there.entries)).toEqual({ added: 1, removed: 0, changed: 0, moved: 0 });
    expect(countEntries(back.entries)).toEqual({ added: 0, removed: 1, changed: 0, moved: 0 });
    expect([there.guessed, back.guessed]).toEqual([1, 1]);
  });

  it("follows an expectation's consumer group when only ids changed", () => {
    const lag = (group: string, by: string) => ({
      id: "x",
      label: "Low lag",
      metric: { node: `${by}b`, field: "lag", group },
      op: "<" as const,
      value: 10,
    });
    const at = (by: string, props: object | undefined, group: string): DiagramFile =>
      ({
        ...base(),
        nodes: base().nodes.map((n) => ({ ...n, id: by + n.id })),
        edges: [{ id: `${by}bc`, from: `${by}b`, to: `${by}c`, props }],
        simulations: [sim({ expectations: [lag(group, by)] })],
      }) as DiagramFile;
    // Named after the connection, after the component it leads to, and by a person.
    expect(diff(at("", undefined, "bc"), at("x-", undefined, "x-bc"))).toEqual([]);
    const inferred = (group: string) => ({ group, groupOrigin: "inferred" });
    expect(diff(at("", inferred("c"), "c"), at("x-", inferred("x-c"), "x-c"))).toEqual([]);
    expect(diff(at("", { group: "billing" }, "billing"), at("x-", { group: "billing" }, "billing"))).toEqual([]);
  });
});

describe("matching without ids", () => {
  const renumbered = (d: DiagramFile): DiagramFile => {
    const to = (id: string) => `x-${id}`;
    return {
      ...d,
      nodes: d.nodes.map((n) => ({ ...n, id: to(n.id) })),
      edges: d.edges.map((e) => ({ ...e, id: to(e.id), from: to(e.from), to: to(e.to) })),
    };
  };

  it("pairs by name, kind and connections, and marks the guess", () => {
    const next = node("x-a", { props: { replicas: 4 } }, renumbered(base()));
    const { entries, guessed } = compareVersions(base(), next);
    expect(guessed).toBe(5);
    expect(lines(entries)).toEqual(["Orders | Replicas: +4"]);
    expect(entries[0].guessed).toBe(true);
  });

  it("pairs a renamed component by its neighbours", () => {
    const entries = diff(base(), node("x-b", { label: "Order events" }, renumbered(base())));
    expect(lines(entries)).toEqual(["Order events | Label: Events → Order events"]);
  });

  it("goes by id alone when asked to", () => {
    const { entries, guessed } = compareVersions(base(), renumbered(base()), false);
    expect(guessed).toBe(0);
    expect(countEntries(entries)).toEqual({ added: 5, removed: 5, changed: 0, moved: 0 });
  });

  it("doesn't guess between two of the same name", () => {
    const twins = base({
      nodes: [
        { id: "a", stencil: "generic.service", label: "Worker", x: 0, y: 0 },
        { id: "b", stencil: "generic.service", label: "Worker", x: 0, y: 200 },
      ],
      edges: [],
    });
    expect(countEntries(diff(twins, renumbered(twins)))).toMatchObject({ added: 2, removed: 2 });
  });

  it("doesn't trust an id two files number differently", () => {
    const d = base({ edges: [] });
    const swapped = { ...d, nodes: [{ ...d.nodes[0], id: "c" }, d.nodes[1], { ...d.nodes[2], id: "a" }] };
    const { entries } = compareVersions(d, swapped);
    expect(entries.filter((e) => e.status !== "moved")).toEqual([]);
  });

  it("carries references along: simulations, scaling and routes don't look changed", () => {
    const d = base({
      simulations: [
        {
          id: "s",
          title: "Peak",
          traffic: [{ id: "t", node: "a", shape: { kind: "burst", count: 5 } }],
          timeline: [{ atMs: 1, action: { do: "fault", fault: { kind: "link", edge: "ab", cut: true } } }],
          expectations: [{ id: "e", label: "ok", metric: { node: "c", field: "dropped" }, op: "==", value: 0 }],
          setup: { props: { b: { partitions: 2 } } },
        },
      ],
    });
    const next = renumbered(d);
    next.simulations = JSON.parse(
      JSON.stringify(d.simulations)
        .replace(/"(node|edge)":"(\w+)"/g, '"$1":"x-$2"')
        .replace('{"b":', '{"x-b":'),
    );
    expect(diff(d, next)).toEqual([]);
  });
});

it("compares 300 components with 50 changes in well under a second", () => {
  const many = (change: boolean): DiagramFile => ({
    format: "diagrams/v1",
    title: "Big",
    nodes: Array.from({ length: 300 }, (_, i) => ({
      id: `n${i}`,
      stencil: "generic.service",
      label: `Service ${i}`,
      x: (i % 20) * 200,
      y: Math.floor(i / 20) * 120,
      props: { latencyMs: change && i < 50 ? 30 : 20 },
    })),
    edges: Array.from({ length: 299 }, (_, i) => ({ id: `e${i}`, from: `n${i}`, to: `n${i + 1}` })),
  });
  const start = performance.now();
  expect(diff(many(false), many(true))).toHaveLength(50);
  expect(performance.now() - start).toBeLessThan(1000);
});

describe("a simulation as long as the format allows", () => {
  const steps = (edit: (i: number) => number): DiagramFile =>
    base({
      simulations: [
        {
          id: "s",
          title: "Long",
          traffic: [],
          timeline: Array.from({ length: 10_000 }, (_, i) => ({
            atMs: edit(i),
            action: { do: "inject" as const, node: i % 2 ? "a" : "b", count: 1 + (i % 7) },
          })),
        },
      ],
    });
  const timed = (a: DiagramFile, b: DiagramFile) => {
    // The first run also compiles; the fastest of a few is what the code takes.
    const runs = Array.from({ length: 4 }, () => {
      const start = performance.now();
      const entries = diff(a, b);
      return { ms: performance.now() - start, entries };
    });
    const ms = Math.min(...runs.map((r) => r.ms));
    if (process.env.TIMES) process.stderr.write(`10,000 steps: ${runs.map((r) => Math.round(r.ms)).join(", ")} ms\n`);
    return { ms, entries: runs[0].entries };
  };

  it("finds a few edited steps quickly", () => {
    const { ms, entries } = timed(
      steps((i) => i * 60),
      steps((i) => i * 60 + (i % 200 ? 0 : 7)),
    );
    expect(entries[0].lines).toHaveLength(50);
    expect(ms).toBeLessThan(200);
  });

  it("pairs every step when all of them were edited", () => {
    const { ms, entries } = timed(
      steps((i) => i * 60),
      steps((i) => i * 60 + 7),
    );
    expect(entries[0].lines).toHaveLength(10_000);
    expect(entries[0].lines.every((l) => !l.item)).toBe(true);
    expect(ms).toBeLessThan(1000);
  });
});

it("shows a consumer group someone named as they named it, even when a component goes by that id", () => {
  const at = (group: string) => base({ edges: [{ id: "e", from: "a", to: "b", kind: "async", props: { group } }] });
  const [entry] = diff(at("a"), at("billing"));
  expect(entry!.lines).toMatchObject([{ before: "a", after: "billing" }]);
});

it("takes a collapsed boundary for a way of looking at it, and draws everything expanded", () => {
  const at = (collapsed: boolean) => {
    const group = { id: "g", label: "Zone", x: 0, y: 0, width: 400, height: 200, ...(collapsed ? { collapsed } : {}) };
    return node("a", { group: "g" }, base({ groups: [group] }));
  };
  const c = compareVersions(at(true), at(false));
  expect(c.entries).toEqual([]);
  expect(compareVersions(at(false), at(true)).entries).toEqual([]);
  expect(JSON.stringify(drawnTogether(compareVersions(at(true), at(true))))).not.toContain("collapsed");
});

it("says nothing of review comments: they're about the diagram, not in it, and a copied list may go anywhere", () => {
  const comments = [
    {
      id: "t-1",
      target: "a",
      messages: [{ id: "m-1", by: "Mira", time: "2026-11-02T09:00:00.000Z", text: "Too slow" }],
    },
  ];
  expect(diff(base(), base({ comments }))).toEqual([]);
  const { before, after, entries } = compareVersions(base({ comments }), node("a", { label: "Sales" }));
  expect(entries.map((e) => e.kind)).toEqual(["nodes"]);
  expect(JSON.stringify([before, after, entries])).not.toMatch(/Mira|Too slow|comments/);
});
