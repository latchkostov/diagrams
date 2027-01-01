// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createProjection } from "../canvas/summary/project";
import { insides, TroubleInside } from "../canvas/summary/trouble";
import { toFlow } from "../canvas/convert";
import type { DiagramFile } from "../model/types";
import type { EdgeSimState, NodeSimState } from "../sim/types";
import * as readout from "./cacheReadout";
import { decorate } from "./chipInk";
import { LiveContext, type LiveUi } from "./context";
import { currentHealth, HealthWindow } from "./healthWindow";
import { HoverVerdict } from "./HoverReadout";
import { dockedNodeVitals, flowSummary, nodeHealthy, nodeSummary, requestSummary } from "./hoverSummary";
import { nodeProblems } from "./problems";

type Calls = NonNullable<EdgeSimState["calls"]>;
const node = (patch: Partial<NodeSimState> = {}): NodeSimState => ({
  id: "api",
  role: "processor",
  status: "up",
  backlog: 0,
  lag: {},
  inFlight: 0,
  processed: 0,
  failed: 0,
  dropped: 0,
  deadLettered: 0,
  throughput: 30,
  ...patch,
});
const threads = (busy: boolean) => ({ slots: 4, working: busy ? 4 : 3, waiting: 0, queued: 0, waitingOn: [] });
const calls = (patch: Partial<Calls> = {}): Calls => ({
  inFlight: 0,
  held: 0,
  timedOut: 0,
  failed: 0,
  succeeded: 0,
  late: 0,
  ...patch,
});
const edges = [{ id: "call", from: "api" }];

/** A run of `seconds`, a look a second: what each look finds wrong. */
function play(
  seconds: number,
  at: (second: number) => { api?: Partial<NodeSimState>; call?: Partial<Calls> },
  over?: number,
) {
  const health = new HealthWindow();
  return Array.from({ length: seconds + 1 }, (_, second) => {
    const { api, call } = at(second);
    const n = node({ processed: 30 * second, ...api });
    const c = calls({ succeeded: 30 * second, ...call });
    health.observe(
      {
        time: second * 1000,
        nodes: { api: n },
        edges: { call: { id: "call", delivered: 0, active: 0, calls: c } },
      } as Parameters<HealthWindow["observe"]>[0],
      0,
      edges,
      second === over,
    );
    return { n, c, keys: nodeSummary(n, [c]).problems.map((p) => p.key) };
  });
}
const flips = (looks: ReturnType<typeof play>, from = 0) =>
  looks.slice(from).filter(({ keys }, i, all) => i > 0 && !keys.length !== !all[i - 1].keys.length).length;

describe("a verdict settles", () => {
  it("threads that are all busy every other second need attention throughout, not every other second", () => {
    const looks = play(40, (second) => ({ api: { backlog: 3, threads: threads(second < 30 && second % 2 === 0) } }));
    expect(looks[20].keys).toEqual(["threads"]);
    // Last busy at 28 s: three seconds later it is over.
    expect([looks[30].keys, looks[31].keys]).toEqual([["threads"], []]);
    expect(flips(looks)).toBe(2);
  });
  it("threads that are all busy for a moment now and then are at work, not in trouble", () => {
    const looks = play(40, (second) => ({ api: { backlog: 3, threads: threads(second % 5 === 4) } }));
    expect(flips(looks, 10)).toBe(0);
    expect(looks[39].keys).toEqual([]);
  });
  it("one look at busy threads is no trouble yet, and a third of the looks doesn't keep it going", () => {
    const once = play(20, (second) => ({ api: { backlog: 3, threads: threads(second === 1) } }));
    expect(once.filter(({ keys }) => keys.length)).toEqual([]);
    const looks = play(60, (second) => ({ api: { backlog: 3, threads: threads(second < 15 || second % 3 === 0) } }));
    expect(looks[14].keys).toEqual(["threads"]);
    expect(looks.slice(25).filter(({ keys }) => keys.length)).toEqual([]);
    expect(flips(looks)).toBe(2);
  });
  it("holds by the run's time, however far apart the looks are", () => {
    const health = new HealthWindow();
    const at = (time: number, busy: boolean) => {
      const n = node({ processed: time, backlog: 3, threads: threads(busy) });
      health.observe({ time, nodes: { api: n }, edges: {} }, 0);
      return nodeSummary(n, []).problems.length > 0;
    };
    for (let time = 0; time <= 10_000; time += 1000) at(time, true);
    expect([12_500, 15_000].map((time) => at(time, false))).toEqual([true, false]);
  });
  const full = { backlog: 3, threads: threads(true) };
  const idle = { backlog: 0, threads: { ...threads(false), working: 0 } };
  it("threads are no longer busy at once without replicas", () => {
    const none = { backlog: 3, threads: { ...threads(false), slots: 0 } };
    const looks = play(20, (second) => ({ api: second < 15 ? full : none }));
    expect([looks[14].keys, looks[15].keys]).toEqual([["threads"], []]);
  });
  it.each<[string, (second: number) => Partial<NodeSimState>, string, string]>([
    [
      "threads",
      (second) => (second < 15 ? full : idle),
      "All 4 threads are busy; new work waits.",
      "All threads were busy a moment ago.",
    ],
    [
      "waiting",
      (second) => ({ backlog: second < 15 ? 40 * second : 0 }),
      "Queue is growing: work is arriving faster than it finishes.",
      "Work piled up until a moment ago.",
    ],
  ])("%s: says what was, not what its numbers contradict, and ends with the run", (key, api, now, lately) => {
    const ends = (over?: number) => play(15, (second) => ({ api: api(second) }), over).slice(14);
    const [then, held] = ends();
    expect([then, held].map(({ n }) => nodeSummary(n, []).problems)).toEqual(
      [now, lately].map((text) => [expect.objectContaining({ key, text })]),
    );
    expect(nodeSummary(then.n, []).vitals.some((v) => v.bad)).toBe(true);
    expect(nodeSummary(held.n, []).vitals.some((v) => v.bad)).toBe(false);
    expect(ends(15)[1].keys).toEqual([]);
  });
  it("no sentence contradicts the numbers beside it, whatever they become", () => {
    const wrong: string[] = [];
    let said = 0;
    for (const held of [true, false])
      for (const later of [500, 1000, 2000])
        for (const slots of [0, 4, 8])
          for (const working of [0, 1, 4, 8])
            for (const waiting of [0, 1, 4])
              for (const backlog of [0, 20, 559, 560, 700])
                for (const over of [true, false]) {
                  if (working + waiting > slots) continue;
                  const health = new HealthWindow();
                  const look = (time: number, api: Partial<NodeSimState>, ends = false) => {
                    const n = node(api);
                    health.observe({ time, nodes: { api: n }, edges: {} }, 0, [], ends);
                    return n;
                  };
                  // Before: a full pool and a queue that grew to 560, or four free threads and a queue that stood at 900.
                  for (let s = 0; s <= 14; s++)
                    look(s * 1000, held ? { backlog: 40 * s, threads: threads(true) } : { ...idle, backlog: 900 });
                  const pool = { ...threads(true), slots, working, waiting };
                  const { problems, vitals } = nodeSummary(look(14_000 + later, { backlog, threads: pool }, over), []);
                  const text = (key: string) => problems.find((p) => p.key === key)?.text;
                  const [busy, queue] = [text("threads"), text("waiting")];
                  const full = slots > 0 && working + waiting === slots;
                  const grows = held && backlog >= 560;
                  const red = dockedNodeVitals(look(14_000 + later, { backlog, threads: pool }, over));
                  const checks = {
                    "busy now, and work waits":
                      busy === `All ${slots} threads are busy; new work waits.` && !(full && backlog),
                    "busy now": busy === `All ${slots} threads are busy.` && !(full && !backlog),
                    "busy before": busy === "All threads were busy a moment ago." && (full || !held || !slots),
                    "other words":
                      !!busy &&
                      !/^All (\d threads are busy(; new work waits)?|threads were busy a moment ago)\.$/.test(busy),
                    "ended, yet held": !!busy && over && !(full && waiting + backlog),
                    "red threads": !!vitals.find((v) => v.key === "threads")!.bad !== (!!busy && full),
                    "growing now": !!queue?.startsWith("Queue is growing") && !grows,
                    "grew before": !!queue?.startsWith("Work piled up") && !held,
                    "red queue": [vitals, red].some((all) =>
                      all.some((v) => /queue|backlog/.test(v.key) && v.bad && !grows),
                    ),
                  };
                  if (busy || queue) said++;
                  for (const [check, fails] of Object.entries(checks))
                    if (fails)
                      wrong.push(
                        `${check}: ${JSON.stringify({ working, waiting, backlog, slots, held, over, later })}`,
                      );
                }
    expect(wrong).toEqual([]);
    expect(said).toBeGreaterThan(100);
  });
  it.each([
    ["none are sent again either", 0],
    ["late retries are still sent", 30],
  ])("retries add to nothing once there are no requests, when %s", (_, windowAttempts) => {
    const looks = play(20, (second) => ({
      call: {
        windowRetried: 20,
        ...(second < 15 ? { windowRequests: 10, windowAttempts: 30 } : { windowRequests: 0, windowAttempts }),
      },
    }));
    const said = ({ n, c }: (typeof looks)[number]) =>
      [nodeSummary(n), requestSummary(c, undefined, true, 0)].map(({ problems }) => problems.map((p) => p.text));
    expect(said(looks[14])).toEqual(Array(2).fill(["Retries amplify the load to 3.0× the original requests."]));
    expect(said(looks[15])).toEqual([[], []]);
  });
  it("a queue that grows in steps keeps growing between them", () => {
    const looks = play(40, (second) => ({ api: { backlog: 40 * Math.floor(second / 3) } }));
    expect(flips(looks)).toBe(1);
  });
  it("one failing request every twelve seconds keeps needing attention", () => {
    const looks = play(60, (second) => {
      const lost = Math.floor(second / 12);
      return { api: { processed: 0, failed: lost, dropped: lost }, call: { succeeded: 0 } };
    });
    expect(flips(looks, 12)).toBe(0);
    expect(looks[60].keys).toContain("loss");
  });
  it("and lets go within twenty seconds of the last one", () => {
    const looks = play(40, (second) => ({ api: { processed: 0, failed: +(second > 0), dropped: +(second > 0) } }));
    expect(looks[20].keys).toContain("loss");
    for (const second of [21, 22, 23, 24]) expect(looks[second].keys).toEqual([]);
  });
});

it("with little traffic a fallback's answers count as long as the failures they made good", () => {
  const looks = play(40, (second) => {
    const gone = +(second > 0);
    return {
      api: { processed: gone, degraded: gone },
      call: { succeeded: 0, failed: gone, unanswered: 0, fallback: gone, windowFallback: +(second > 0 && second < 11) },
    };
  });
  for (const second of [5, 15, 20, 21]) {
    const { n, c } = looks[second];
    const places = [nodeSummary(n).degraded, requestSummary(c, undefined, true, 0).degraded];
    expect(places, `${second} s`).toEqual(Array(2).fill(second < 21));
  }
});

it("replays that judge recovery read the last ten seconds and nothing that settles", () => {
  const strict = new HealthWindow(false);
  const looks = Array.from({ length: 21 }, (_, second) => {
    const n = node({ processed: 0, dropped: +(second > 0), backlog: 40 * Math.min(second, 10) });
    strict.observe({ time: second * 1000, nodes: { api: n }, edges: {} }, 0);
    return currentHealth(n);
  });
  expect([10, 11, 12].map((second) => looks[second].growing)).toEqual([true, true, false]);
  expect([10, 11].map((second) => looks[second].dropped)).toEqual([1, 0]);
});

describe("every place agrees", () => {
  const shop: DiagramFile = {
    format: "diagrams/v1",
    title: "Shop",
    groups: [{ id: "orders", label: "Orders", x: 0, y: 0, width: 600, height: 500 }],
    nodes: [{ id: "api", stencil: "service.node", label: "API", x: 100, y: 200, group: "orders" }],
    edges: [],
  };
  const flow = toFlow(shop).nodes;
  const inside = insides(flow, createProjection()(flow, [], new Set(["orders"]))!);

  it.each<[string, Partial<NodeSimState>, Partial<Calls>, "failing" | "stressed" | null]>([
    ["nothing wrong", {}, {}, null],
    ["busy threads", { threads: threads(true), backlog: 3 }, {}, "stressed"],
    ["busy threads that keep up", { threads: threads(true) }, {}, null],
    ["a few failed attempts", { failed: 2 }, {}, "failing"],
    ["a caller whose requests time out", {}, { timedOut: 5, failed: 5 }, "failing"],
    ["retries that add load", {}, { windowRequests: 100, windowAttempts: 300, windowRetried: 200 }, "stressed"],
    ["a standby taking over", { failingOver: true }, {}, "stressed"],
    ["a topic nobody reads", { role: "topic", noConsumer: true, backlog: 900 }, {}, null],
    ["lost messages", { dropped: 3 }, {}, "failing"],
    ["requests over a limit", { rejected: 3 }, {}, "failing"],
    ["a full queue's refusals", { rejected: 3, shed: 3 }, {}, "failing"],
  ])("%s", (_, api, call, attention) => {
    const { n, c, keys } = play(12, (second) => (second > 3 ? { api, call } : {})).at(-1)!;
    const tile = document.createElement("div");
    tile.dataset.id = "api";
    const snapshot = { time: 12_000, nodes: { api: n }, edges: {} };
    decorate(
      { nodes: [tile], edges: [], pills: [], sections: [] } as unknown as Parameters<typeof decorate>[0],
      { snapshot, health: snapshot } as unknown as Parameters<typeof decorate>[1],
      new Map(),
    );
    const card = new TroubleInside().read(snapshot, inside, nodeProblems).get("orders");
    expect({
      tile: tile.dataset.liveTrouble ?? null,
      boundary: !card ? null : card.bad ? "failing" : "stressed",
    }).toEqual({
      tile: attention,
      boundary: attention,
    });
    expect(keys.length > 0).toBe(!!attention);
    expect(c).toBeDefined();
  });

  it("a connection that leads to a component in trouble is not called healthy, whatever it carries", () => {
    const sent = { id: "sent", delivered: 9, active: 0 };
    const [lost] = [play(3, (second) => ({ api: { dropped: second } })).at(-1)!];
    const say = (kind: "flow" | "dependency", to: NodeSimState) =>
      flowSummary(kind, sent, to, "API").problems.map((p) => p.text.replace(/[\u2066-\u2069]/g, ""));
    expect(say("flow", lost.n)).toEqual(["API: 3 messages lost."]);
    expect(say("flow", node({ status: "down" }))[0]).toMatch(/^API: /);
    // Slow is not failing, and a dependency carries nothing.
    expect(say("flow", node({ status: "paused" }))).toEqual([]);
    expect(say("dependency", node({ status: "down" }))).toEqual([]);
  });
});

it("says what its verdict is about: the last ten seconds, or the run's last ones once it is over", () => {
  const { n } = play(30, (second) => ({ api: { dropped: +(second > 3) } })).at(-1)!;
  expect(nodeSummary(n, []).problems).toEqual([]);
  expect(n.dropped).toBe(1);
  expect(nodeHealthy(n)).toBe("Handling 30/s; no failures or losses in the last 10 seconds.");
  const verdict = (done: boolean) =>
    renderToStaticMarkup(
      <LiveContext.Provider value={{ controller: { getState: () => ({ run: { done } }) } } as unknown as LiveUi}>
        <HoverVerdict summary={nodeSummary(n, [])} healthy={nodeHealthy(n)} />
      </LiveContext.Provider>,
    );
  expect(verdict(false)).not.toContain("When the run ended");
  expect(verdict(true)).toContain("When the run ended: Handling 30/s");
});

it("judges a component once per look at the run, however many places ask, and not again while it stands still", () => {
  const verdicts = vi.spyOn(readout, "cacheReadout");
  try {
    const { n } = play(3, () => ({ api: { failed: 1 } })).at(-1)!;
    const first = nodeProblems(n);
    verdicts.mockClear();
    for (let look = 0; look < 80; look++) expect(nodeProblems(n)).toBe(first);
    expect(verdicts).not.toHaveBeenCalled();
    // The same component looked at again is judged again.
    new HealthWindow().observe({ time: 0, nodes: { api: n }, edges: {} }, 0);
    expect(nodeProblems(n)).toEqual([]);
  } finally {
    verdicts.mockRestore();
  }
});
