import type { DiagramFile, Expectation, Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import { resolveScale } from "../sim/units";

// A second, plain judge of How much can it take?, for checking the real one (src/live/tryTraffic/play.ts). One dot is one
// message, every 10 ms tick is read, and when the traffic is over it plays on for a minute. It follows each message's own
// journey and looks for the end it should have come to, whatever it was that kept it from there. It shares no code with
// the real one, and takes no counter of losses from the engine. Where it's a close thing it isn't sure, and says so.

export type Claim = "holds" | "fails";
export interface PlainReading {
  /** Claims about this run that are wrong, and why. */
  wrong: Partial<Record<Claim, string>>;
  /** The answer, where there's no doubt about it. */
  sure?: Claim;
}

/** Simulated time without new traffic, for what is still under way. */
const PLAY_ON_MS = 60_000;
/** The simulation itself takes things down or changes them. */
const BREAKS = ["status", "props", "fault"];
const COMPARE: Record<Expectation["op"], (a: number, b: number) => boolean> = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
};
/** Broken by more traffic alone, so it's no sign of anything: an exact count, or at most so many done. */
const onlyCounts = ({ metric, op, value }: Expectation) =>
  value > 0 && "node" in metric && metric.field === "processed" && !op.startsWith(">");

/** Undefined: too much is sent at once for it to follow each message. */
export function plainly(diagram: DiagramFile, simulation: Simulation): PlainReading | undefined {
  const run = createSimulationRun(diagram, { ...simulation, scale: 1 }, { messageBudget: { remaining: 250_000 } });
  const { engine } = run;
  const dot = resolveScale(simulation.scale);
  engine.tracer.setHistory(1000);
  run.restart();

  const from = (id: string) => diagram.edges.filter((e) => e.from === id);
  /**
   * Where a message a broker has should get to: behind a topic each group of readers, behind a queue any of them. Nobody
   * reads: it's kept, which is its end.
   */
  const groupsOf = new Map(
    diagram.nodes
      .filter((n) => /topic|queue/.test(n.stencil))
      .map((n) => [n.id, Map.groupBy(from(n.id), (e) => (n.stencil.includes("queue") ? "" : (e.group ?? e.to)))]),
  );
  /** For each place a message should end at: how many should, and how many did. */
  const owed: Record<string, number> = {};
  const ended: Record<string, number> = {};
  const add = (to: Record<string, number>, place: string, count: number) => (to[place] = (to[place] ?? 0) + count);
  /** When each component finished a message, and turned one away. */
  const times = { processed: new Map<string, number[]>(), rejected: new Map<string, number[]>() };
  const note = (of: Map<string, number[]>, node: string, t: number) => of.set(node, [...(of.get(node) ?? []), t]);

  /** Journeys are kept for the last thousand messages, so those that have ended are counted as it goes. */
  const counted = new Set<number>();
  let whole = true;
  let open = 0;
  const count = (all: boolean) => {
    const roots = engine.tracer.recent();
    // Full, and none left of those seen before: some may have gone in between.
    whole &&= roots.length < 1000 || counted.has(roots[0].rootId);
    for (const { rootId, done } of roots) {
      if (counted.has(rootId) || !(done || all)) continue;
      counted.add(rootId);
      if (!done) open++;
      const trace = engine.tracer.get(rootId)!;
      whole &&= !trace.truncated && !trace.partial;
      const finished = trace.steps.filter((s) => s.kind === "done");
      for (const s of finished) note(times.processed, s.node!, s.t);
      for (const s of trace.steps) {
        if (s.kind === "reject") note(times.rejected, s.node!, s.t);
        // Who sent it, or was given it straight, finishes it itself. A call is the caller's affair, tried again or not.
        const pushed = s.kind === "arrive" && diagram.edges.find((e) => e.id === s.edge);
        if (s.kind !== "emit" && !(pushed && pushed.kind !== "sync" && !groupsOf.has(pushed.from))) continue;
        add(owed, s.node!, 1);
        if (finished.some((f) => f.id === s.id && f.node === s.node)) add(ended, s.node!, 1);
      }
      for (const [broker, groups] of groupsOf) {
        const kept = finished.filter((s) => s.node === broker).length;
        for (const [group, readers] of groups) {
          const read = finished.filter((s) => readers.some((e) => e.to === s.node)).length;
          add(owed, `${broker} > ${group}`, kept);
          add(ended, `${broker} > ${group}`, Math.min(kept, read));
        }
      }
    }
    // The oldest goes first: one that is still on its way would be forgotten.
    whole &&= roots.length < 1000 || roots[0].done;
  };

  const places = diagram.nodes.flatMap((n): { node: string; metric: Expectation["metric"] }[] => {
    if (!groupsOf.has(n.id)) return [{ node: n.id, metric: { node: n.id, field: "backlog" } }];
    if (!groupsOf.get(n.id)!.size) return [];
    const groups = Object.keys(engine.snapshot().nodes[n.id].lag ?? {});
    return groups.map((group) => ({ node: n.id, metric: { node: n.id, field: "lag", group } }));
  });
  const waiting = places.map((): number[] => []);
  const expectations = (simulation.expectations ?? []).filter((e) => !onlyCounts(e));
  const readings = expectations.map((): number[] => []);
  /** Read more often while much is sent. */
  let [next, before] = [0, 0];
  const look = () => {
    places.forEach(({ metric }, i) => void waiting[i].push(engine.measure(metric) ?? 0));
    expectations.forEach(({ metric }, i) => void readings[i].push(engine.measure(metric) ?? NaN));
  };
  const follow = (ms: number) => {
    if (ms < next) return;
    count(false);
    next = ms + (counted.size - before > 50 ? 100 : 500);
    before = counted.size;
  };
  let state = run.state();
  look();
  while (!state.done) {
    if (state.waiting) run.resume();
    run.step(10);
    state = run.state();
    look();
    follow(state.time);
  }
  const overMs = state.time;
  let soon = places.map(() => 0);
  for (let ms = 10; ms <= PLAY_ON_MS && engine.metrics().inSystem > 0; ms += 10) {
    engine.step(10);
    if (ms === 1000) soon = places.map(({ metric }) => engine.measure(metric) ?? 0);
    follow(overMs + ms);
    // What only a queue nobody reads still has is done. (A batch may be spread over the first second.)
    if (ms % 500 === 0 && ms > 2000 && engine.tracer.recent().every((r) => r.done)) break;
  }
  count(true);
  if (!whole) return undefined;
  if (!counted.size) return { wrong: { holds: "nothing was sent", fails: "nothing was sent" } };
  const wrong: PlainReading["wrong"] = {};

  if (expectations.length) {
    const met = expectations.map((e, i) => {
      const { metric, when = "end", atMs = 0 } = e;
      const field = "node" in metric ? metric.field : "";
      const at = "node" in metric ? metric.node : "";
      const all = field === "processed" || field === "rejected" ? (times[field].get(at) ?? []) : undefined;
      const passes = readings[i].map((read, tick) => {
        const now = tick * 10;
        // A response time takes a request that had finished by then.
        if (/^p\d/.test(field) && !times.processed.get(at)?.some((t) => t <= now)) return undefined;
        return COMPARE[e.op](all ? all.filter((t) => t <= now).length : read, e.value);
      });
      if (when === "end") return passes.at(-1);
      if (when === "at") return passes[Math.ceil(atMs / 10)];
      const known = passes.filter((p) => p !== undefined);
      if (!known.length) return undefined;
      return when === "always" ? known.every(Boolean) : known.some(Boolean);
    });
    if (!met.includes(false)) wrong.fails = "no expectation failed";
    if (!met.every(Boolean)) wrong.holds = "not every expectation was met";
    return { wrong, sure: met.includes(false) ? "fails" : met.every(Boolean) ? "holds" : undefined };
  }

  const lost = Object.entries(owed)
    .map(([place, all]) => ({ place, all, count: all - (ended[place] ?? 0) }))
    .filter((l) => l.count > 0);
  const why = lost
    .filter((l) => l.count >= 3 && l.count / l.all > 0.01)
    .map((l) => `${l.count} of ${l.all} never got done at ${l.place}`);
  // With dots of several messages a loss of less than a few dots can't show, and the answer says so.
  const shows = lost.find((l) => l.count / l.all > 0.01 || dot === 1 || l.count >= 3 * dot);
  if (shows) wrong.holds = `${shows.count} of ${shows.all} never got done at ${shows.place}`;
  if (open) wrong.holds = `${open} are still under way a minute later`;

  // Ten slices of the last half of the time in which something is sent.
  let close = false;
  let piles = false;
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
  const ticks = Math.round(Math.min(overMs, Math.max(...sent)) / 10);
  places.forEach(({ node }, i) => {
    const w = waiting[i];
    const means = Array.from({ length: 10 }, (_, k) => {
      const part = w.slice(Math.floor((ticks * (10 + k)) / 20), Math.floor((ticks * (11 + k)) / 20) + 1);
      return part.reduce((a, b) => a + b, 0) / part.length;
    });
    const highest = Math.max(0, ...w.slice(0, Math.floor(ticks * 0.85) + 1));
    const grew = means[9] - means[0];
    // A jump that stays, and then hardly grows, isn't it.
    const pilesUp = means[9] - means[5] > 3 && means.every((m, k) => !k || m > means[k - 1]);
    if (pilesUp && grew > 5) {
      piles = true;
      why.push(`${node} piles up to ${w[ticks]}`);
      wrong.holds ??= why.at(-1);
    }
    // Far more than ever before, and still there a second after the run: it may go on.
    else if (w.at(-1)! > 2 * highest + 10 && soon[i] > 3)
      wrong.holds ??= `${node} ends at ${w.at(-1)}, and never had over ${highest}`;
    // Or only that it takes its time.
    else if (grew > 3 || w.at(-1)! > 3) close = true;
  });

  // What fails by chance, or because the simulation takes something down, isn't the traffic's doing. What only
  // fails by chance and then plainly piles up is.
  const calm: DiagramFile = {
    ...diagram,
    nodes: diagram.nodes.map((n) => (n.props?.failureRate ? { ...n, props: { ...n.props, failureRate: 0 } } : n)),
  };
  const unbroken: Simulation = {
    ...simulation,
    setup: { ...simulation.setup, status: {} },
    timeline: simulation.timeline?.filter((s) => !BREAKS.includes(s.action.do)),
  };
  const outage =
    Object.values(simulation.setup?.status ?? {}).some((s) => s !== "up") ||
    !!simulation.timeline?.some((s) => BREAKS.includes(s.action.do));
  const broken = outage || diagram.nodes.some((n) => n.props?.failureRate);
  if (!why.length) {
    if (!close && !lost.length && !open) wrong.fails = "nothing was too much";
  } else if (broken && !(piles && !outage) && plainly(calm, unbroken)?.wrong.fails)
    wrong.fails = "nothing is too much when nothing breaks";
  return {
    wrong,
    sure: wrong.fails && !wrong.holds ? "holds" : why.length && !broken ? "fails" : undefined,
  };
}
