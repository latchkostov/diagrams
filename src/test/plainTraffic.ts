import type { DiagramFile, Expectation, Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";

// A second, plain judge of How much can it take?, for checking the real one (src/live/tryTraffic/play.ts). One dot is one
// message, every 10 ms tick is read, and what arrived, was turned away or was lost is counted from the messages' own
// journeys, one by one. It shares no code with the real one. It doesn't say what the answer is, only which answers would
// be wrong: where it's a close thing, none is.

export type Claim = "holds" | "fails";
export interface PlainReading {
  /** Claims about this run that are wrong, and why. */
  wrong: Partial<Record<Claim, string>>;
  /** What was plainly too much. */
  why: string[];
  /** Per component: messages that got there, and that it turned away. */
  arrived: Record<string, number>;
  refused: Record<string, number>;
}

/** A component's own limits, as the engine words them. */
const LIMIT = /^shed: |^concurrency$|: (requests|tokens|inputTokens|outputTokens|costPoints|bytes)$/;
/** How a broker words that it gave a message up. */
const UNDELIVERED = /delivery limit|^skipped after/;
/** The simulation itself takes things down or changes them. */
const BREAKS = ["status", "props", "fault"];

/** `judged`: the ids of the expectations that decide; none, and it's about losses and what piles up. */
export function plainly(
  diagram: DiagramFile,
  simulation: Simulation,
  judged: readonly string[],
): PlainReading | undefined {
  const finished: { node: string; at: number }[] = [];
  let at = 0;
  const run = createSimulationRun(
    diagram,
    { ...simulation, scale: 1 },
    { onProcessed: (node) => finished.push({ node, at }), messageBudget: { remaining: 250_000 } },
  );
  const { tracer } = run.engine;
  tracer.setHistory(1000);
  run.restart();
  const arrived: Record<string, number> = {};
  const refused: Record<string, number> = {};
  const failed: Record<string, number> = {};
  const dead: Record<string, number> = {};
  const add = (to: Record<string, number>, node: string) => (to[node] = (to[node] ?? 0) + 1);
  /** Journeys are kept for the last thousand messages, so those that have ended are counted as it goes. */
  const counted = new Set<number>();
  let whole = true;
  const count = (all: boolean) => {
    const roots = tracer.recent();
    // Full, and none left of those seen before: some may have gone in between.
    whole &&= roots.length < 1000 || counted.has(roots[0].rootId);
    for (const { rootId, done } of roots) {
      if (counted.has(rootId) || !(done || all)) continue;
      counted.add(rootId);
      const trace = tracer.get(rootId)!;
      whole &&= !trace.truncated && !trace.partial;
      const spared: Record<string, number> = {};
      for (const s of trace.steps) if (s.kind === "recover") add(spared, s.node!);
      for (const { kind, node = "", reason = "" } of trace.steps) {
        if (kind === "emit" || kind === "arrive") add(arrived, node);
        if (kind === "reject" && LIMIT.test(reason)) add(refused, node);
        if (kind === "deadletter" || (kind === "drop" && UNDELIVERED.test(reason))) add(dead, node);
        if (kind === "drop" && reason === "processing failed" && !(spared[node] && spared[node]--)) add(failed, node);
      }
    }
    // The oldest goes first: one that is still on its way would be forgotten.
    whole &&= roots.length < 1000 || roots[0].done;
  };
  /** Read more often while much is sent. */
  let [next, before] = [0, 0];
  const places = diagram.nodes.flatMap((n): { node: string; metric: Expectation["metric"] }[] => {
    const groups = Object.keys(run.engine.snapshot().nodes[n.id]?.lag ?? {});
    // A queue nobody reads keeps what it gets.
    if (/topic|queue/.test(n.stencil) && !diagram.edges.some((e) => e.from === n.id)) return [];
    return groups.length
      ? groups.map((group) => ({ node: n.id, metric: { node: n.id, field: "lag", group } }))
      : [{ node: n.id, metric: { node: n.id, field: "backlog" } }];
  });
  const waiting = places.map((): number[] => []);
  const decided = new Map<string, { pass: boolean; at: number }>();
  const look = () => {
    const state = run.state();
    places.forEach(({ metric }, i) => void waiting[i].push(run.engine.measure(metric) ?? 0));
    for (const e of state.expectations)
      if (e.status !== "pending" && decided.get(e.id)?.pass !== (e.status === "pass"))
        decided.set(e.id, { pass: e.status === "pass", at: state.time });
    return state;
  };
  let state = look();
  while (!state.done) {
    if (state.waiting) run.resume();
    at = state.time + 10;
    run.step(10);
    state = look();
    if (state.time < next) continue;
    count(false);
    next = state.time + (counted.size - before > 50 ? 100 : 500);
    before = counted.size;
  }
  count(true);
  if (!whole) return undefined;

  const wrong: PlainReading["wrong"] = {};
  const why: string[] = [];
  const reading = { wrong, why, arrived, refused };
  if (!counted.size) {
    wrong.holds = wrong.fails = "nothing was sent";
    return reading;
  }

  if (judged.length) {
    const met = judged.map((id) => {
      const { metric } = simulation.expectations!.find((e) => e.id === id)!;
      const d = decided.get(id);
      const timed = "node" in metric && (metric.field === "p50" || metric.field === "p95");
      // A response time takes a request that had finished by then.
      return d && (!timed || finished.some((f) => f.node === metric.node && f.at <= d.at)) ? d.pass : undefined;
    });
    if (met.includes(false)) why.push("an expectation isn't met");
    else wrong.fails = "no expectation failed";
    if (!met.every(Boolean)) wrong.holds = "not every expectation was met";
    return reading;
  }

  /** Something that may be too much, or may not. */
  let close = false;
  const share = (of: Record<string, number>, what: string) => {
    for (const [node, count] of Object.entries(of))
      if (count >= 3 && count / arrived[node] > 0.01) why.push(`${node} ${what} ${count} of ${arrived[node]}`);
  };
  share(refused, "turned away");
  // Where nothing fails at random or is turned away, only an answer that came too late fails a caller's work, or its
  // deliveries. Otherwise a plain judge can't tell which it was.
  const random = diagram.nodes.some((n) => n.props?.failureRate);
  if (random || Object.keys(refused).length)
    close = [...Object.values(failed), ...Object.values(dead)].some((n) => n >= 3);
  else {
    share(failed, "gave up on");
    share(dead, "ran out of deliveries for");
  }

  // Ten slices of the last half of the time in which something is sent.
  const sent = [
    ...simulation.traffic.map(({ shape }) =>
      shape.kind === "burst"
        ? (shape.atMs ?? 0) + (shape.spreadMs ?? 0)
        : shape.kind === "ramp"
          ? shape.stages.reduce((sum, s) => sum + s.durationMs, shape.fromMs ?? 0)
          : (("fromMs" in shape && shape.fromMs) || 0) + shape.durationMs,
    ),
    ...(simulation.timeline ?? []).map((s) => (s.action.do === "inject" ? s.atMs + (s.action.spreadMs ?? 0) : 0)),
  ];
  const ticks = Math.round(Math.min(state.time, Math.max(...sent)) / 10);
  places.forEach(({ node }, i) => {
    const w = waiting[i];
    const means = Array.from({ length: 10 }, (_, k) => {
      const part = w.slice(Math.floor((ticks * (10 + k)) / 20), Math.floor((ticks * (11 + k)) / 20) + 1);
      return part.reduce((a, b) => a + b, 0) / part.length;
    });
    const highest = (from: number, to: number) => Math.max(0, ...w.slice(Math.floor(from), Math.floor(to) + 1));
    const before = highest(0, ticks * 0.85);
    const grew = means[9] - means[0];
    if (means.every((m, k) => !k || m > means[k - 1]) && grew > 5) why.push(`${node} piles up to ${w[ticks]}`);
    // Far more than ever before, and still there when the run ends: it may go on.
    else if (w.at(-1)! > 2 * before + 10) wrong.holds = `${node} ends at ${w.at(-1)}, and never had over ${before}`;
    // It did grow: unless it plainly stopped, where at that pace at least three more would have shown, that's close.
    else if (grew > 3 && (grew * 0.17 < 3 || highest(ticks * 0.92, ticks) > highest(0, ticks * 0.92))) close = true;
  });

  if (!why.length) {
    if (!close) wrong.fails = "nothing was too much";
    return reading;
  }
  wrong.holds = why.join(", ");
  const broken =
    Object.values(simulation.setup?.status ?? {}).some((s) => s !== "up") ||
    !!simulation.timeline?.some((s) => BREAKS.includes(s.action.do));
  if (broken) {
    // Whose fault is it? It's the simulation's own, if without that all is well.
    const whole = plainly(
      diagram,
      {
        ...simulation,
        setup: { ...simulation.setup, status: {} },
        timeline: simulation.timeline?.filter((s) => !BREAKS.includes(s.action.do)),
      },
      judged,
    );
    if (whole?.wrong.fails) wrong.fails = "without the outage all is well";
  }
  return reading;
}
