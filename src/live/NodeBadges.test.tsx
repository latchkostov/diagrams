import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { LiveState } from "./controller";
import { waitingFixture } from "../lab/waitingFixture";

const nodes = vi.hoisted(() => [] as unknown[]);
const pills = vi.hoisted(() => vi.fn(() => null));
vi.mock("./lazyWaitingVisuals", () => ({ CallPill: pills, CallPills: pills, ThreadMeter: () => null }));
vi.mock("@xyflow/react", () => ({
  useNodes: () => nodes,
  useStore: (select: (s: object) => unknown) => select({ transform: [0, 0, 1], domNode: null }),
  useStoreApi: () => ({ getState: () => ({ transform: [0, 0, 1] }) }),
}));
vi.mock("./context", () => ({
  useLive: () => ({ controller: { currentDiagram: waitingFixture(), queuedCalls: () => 0 } }),
}));
vi.mock("../canvas/DiagramContext", () => ({ useDiagram: () => ({ editing: null }) }));
vi.mock("../canvas/interaction", () => ({ useInteraction: () => null }));

import { HealthWindow } from "./healthWindow";
import { requestSummary } from "./hoverSummary";
import { NodeBadges } from "./NodeBadges";

it("never mounts call-pill consumers for idle Request snapshots", () => {
  const state = {
    inputs: {},
    configuration: {},
    snapshot: {
      nodes: {},
      edges: Object.fromEntries(
        Array.from({ length: 1500 }, (_, i) => [
          `request-${i}`,
          { calls: { held: 0, inFlight: 0, failed: 0, late: 0 } },
        ]),
      ),
    },
  } as unknown as LiveState;
  renderToStaticMarkup(<NodeBadges state={state} presenting={false} />);
  expect(pills).not.toHaveBeenCalled();
});

it("counts terminal losses once and excludes failed attempts that recovered", () => {
  nodes.push({
    id: "caller",
    type: "diagram",
    data: { stencil: "generic.service", label: "Caller" },
    position: { x: 0, y: 0 },
  });
  try {
    const sample: import("../sim/types").NodeSimState = {
      id: "caller",
      role: "processor",
      status: "up",
      processed: 1,
      inFlight: 0,
      throughput: 1,
      backlog: 0,
      failed: 12,
      dropped: 5,
      deadLettered: 2,
      lag: {},
      fleet: { ready: 1, starting: 2, desired: 3, draining: 0, history: [] },
    };
    const state = {
      inputs: {},
      configuration: {},
      snapshot: { nodes: { caller: sample }, edges: {} },
    } as unknown as LiveState;
    const health = new HealthWindow();
    health.observe(
      { ...state.snapshot, time: 0, nodes: { caller: { ...state.snapshot.nodes.caller, dropped: 0 } } } as Parameters<
        HealthWindow["observe"]
      >[0],
      0,
    );
    health.observe({ ...state.snapshot, time: 1000 }, 0);
    const html = renderToStaticMarkup(<NodeBadges state={state} presenting={false} />);
    expect(html).toContain('data-processed="1"');
    expect(html).toContain('data-failed="12"');
    expect(html).toContain('data-status="up"');
    expect(html).toContain('data-ready="1"');
    expect(html).toContain('data-starting="2"');
    expect(html).toContain('data-desired="3"');
    expect(html).toContain('data-testid="node-alert-caller">Lost 5</div>');
    expect(html).toMatch(/class="lv-alert is-lost"[^>]*data-testid="node-alert-caller"/);
    const healthy = {
      ...state,
      snapshot: { ...state.snapshot, nodes: { caller: { ...state.snapshot.nodes.caller, dropped: 0 } } },
    };
    expect(renderToStaticMarkup(<NodeBadges state={healthy} presenting={false} />)).toMatch(
      /class="lv-alert is-processed"[^>]*data-testid="node-processed-caller"/,
    );
    for (let time = 2000; time <= 12000; time += 1000) health.observe({ ...state.snapshot, time }, 0);
    expect(sample.dropped).toBe(5);
    expect(sample.deadLettered).toBe(2);
    expect(renderToStaticMarkup(<NodeBadges state={state} presenting={false} />)).not.toContain(
      'data-testid="node-alert-caller"',
    );
  } finally {
    nodes.length = 0;
  }
});

it("gives a pill to a connection whose calls fail without timing out, with nothing in flight", () => {
  pills.mockClear();
  const call = waitingFixture().edges.find((e) => e.kind === "sync")!.id;
  const health = new HealthWindow();
  const edges = (failed: number) => ({
    [call]: {
      id: call,
      active: 0,
      delivered: 0,
      calls: { held: 0, inFlight: 0, timedOut: 0, late: 0, succeeded: 9, failed },
    },
  });
  health.observe({ time: 0, nodes: {}, edges: edges(0) }, 0);
  const snapshot = { time: 1000, nodes: {}, edges: edges(3) };
  health.observe(snapshot, 0);
  const state = { inputs: {}, configuration: {}, snapshot } as unknown as LiveState;
  renderToStaticMarkup(<NodeBadges state={state} presenting={false} />);
  expect(pills).toHaveBeenCalledWith(
    expect.objectContaining({ calls: [expect.objectContaining({ id: call, unanswered: 3, timedOut: 0 })] }),
    undefined,
  );
});

it("with hardly any traffic a pill counts a fallback's answers as long as the cards do", () => {
  const call = waitingFixture().edges.find((e) => e.kind === "sync")!.id;
  const health = new HealthWindow();
  const shown = [5, 15, 25].map((until) => {
    let snapshot!: Parameters<HealthWindow["observe"]>[0];
    for (let second = until - 5; second <= until; second++) {
      const gone = +(second > 0);
      const windowFallback = +(second > 0 && second < 11);
      const calls = { held: 0, inFlight: 0, timedOut: 0, late: 0, failed: gone, succeeded: 0, unanswered: 0 };
      const edge = { id: call, active: 0, delivered: 0, calls: { ...calls, fallback: gone, windowFallback } };
      snapshot = { time: second * 1000, nodes: {}, edges: { [call]: edge } };
      health.observe(snapshot, 0);
    }
    pills.mockClear();
    renderToStaticMarkup(
      <NodeBadges state={{ inputs: {}, configuration: {}, snapshot } as unknown as LiveState} presenting={false} />,
    );
    const [given] = pills.mock.calls as unknown as [{ calls: { windowFallback: number; unanswered: number }[] }][];
    return [
      given?.[0].calls.map(({ windowFallback, unanswered }) => [windowFallback, unanswered]),
      requestSummary(snapshot.edges[call].calls, undefined, true, 0).degraded,
    ];
  });
  expect(shown).toEqual([
    [[[1, 0]], true],
    [[[1, 0]], true],
    [undefined, false],
  ]);
});
