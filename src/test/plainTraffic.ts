import type { DiagramFile, Expectation, Simulation } from "../model/types";
import { createSimulationRun, sentBy } from "../sim/simulation";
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
  /** How many got lost at each place, of how many. */
  lost?: Record<string, { count: number; all: number }>;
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

/** What is sent, from where, how much, and until when: rates stop with the simulation, and a batch goes on to its end. */
function sends({ traffic, timeline = [], durationMs = Infinity }: Simulation) {
  const batch = ({ atMs = 0, spreadMs = 0 }) => (atMs <= durationMs ? atMs + spreadMs : 0);
  return [
    ...traffic.map(({ node, shape }) => {
      const count = sentBy(shape, shape.kind === "burst" ? Infinity : durationMs);
      if (shape.kind === "burst") return { node, count, endMs: batch(shape) };
      const fromMs = ("fromMs" in shape && shape.fromMs) || 0;
      const ms = shape.kind === "ramp" ? shape.stages.reduce((sum, s) => sum + s.durationMs, 0) : shape.durationMs;
      return { node, count, endMs: Math.min(durationMs, fromMs + ms) };
    }),
    ...timeline.flatMap(({ atMs, action }) =>
      action.do === "inject" ? [{ ...action, endMs: batch({ atMs, spreadMs: action.spreadMs }) }] : [],
    ),
  ];
}

/**
 * The same, but each message has the diagram to itself: about a hundred, from each place as large a part as it has, far
 * enough apart for any limit to recover.
 */
function lonely(diagram: DiagramFile, simulation: Simulation): Simulation {
  const all = sends(simulation).filter((s) => s.count > 0);
  const sum = all.reduce((total, s) => total + s.count, 0);
  const windows = [...JSON.stringify(diagram).matchAll(/"windowMs":(\d+)/g)].map((m) => Number(m[1]));
  const gapMs = 3000 + Math.max(0, ...windows);
  const most = gapMs > 10_000 ? 12 : 100;
  const traffic = all.flatMap(({ node, count }, i) => {
    const some = Math.max(6, Math.round((most * count) / sum));
    // Each in the middle of its own part of the time, so they come mixed.
    return Array.from({ length: some }, (_, k) => ({ id: `${i}-${k}`, node, at: (k + 0.5) / some }));
  });
  traffic.sort((a, b) => a.at - b.at);
  return {
    ...simulation,
    durationMs: gapMs * traffic.length,
    multipliers: {},
    expectations: undefined,
    timeline: undefined,
    traffic: traffic.map(({ id, node }, i) => ({ id, node, shape: { kind: "burst", count: 1, atMs: gapMs * i } })),
  };
}

/**
 * `says`: what the real one says, if that's known: whether it's the traffic's doing is only looked into where it matters.
 * Undefined: too much is sent at once for it to follow each message.
 */
export function plainly(diagram: DiagramFile, simulation: Simulation, says?: string): PlainReading | undefined {
  const run = createSimulationRun(diagram, { ...simulation, scale: 1 }, { messageBudget: { remaining: 250_000 } });
  const { engine } = run;
  const dot = resolveScale(simulation.scale);
  engine.tracer.setHistory(1000);
  run.restart();

  /**
   * Where a message a broker has should get to: behind a topic each group of readers, behind a queue any of them. Nobody
   * reads: it's kept, which is its end.
   */
  const groupsOf = new Map<string, Map<string, string[]>>();
  for (const { id, stencil } of diagram.nodes.filter((n) => /topic|queue/.test(n.stencil))) {
    const groups = new Map<string, string[]>();
    for (const e of diagram.edges.filter((edge) => edge.from === id)) {
      const group = stencil.includes("queue") ? "" : String(e.props?.group ?? e.id);
      groups.set(group, [...(groups.get(group) ?? []), e.to]);
    }
    groupsOf.set(id, groups);
  }
  /** Long ago nobody waited for an answer: what was sent was the receiver's affair. */
  const waits = !/^(p0|p1|p2|p3(-a\d)?)$/.test(diagram.planning?.revision ?? "p0");
  /** For each place a message should end at: how many should, and how many did. */
  const owed: Record<string, number> = {};
  const ended: Record<string, number> = {};
  const add = (to: Record<string, number>, place: string, count: number) => (to[place] = (to[place] ?? 0) + count);
  /** When each component finished a message, and turned one away. */
  const times = { processed: new Map<string, number[]>(), rejected: new Map<string, number[]>() };
  const note = (of: Map<string, number[]>, node: string, t: number) => of.set(node, [...(of.get(node) ?? []), t]);

  /** Journeys are kept for the last thousand messages, so those that have ended are counted as it goes. */
  const counted = new Set<number>();
  const shared = new Set(
    diagram.nodes.filter((n) => (n.props?.resources as { cpuMsPerMessage?: number })?.cpuMsPerMessage).map((n) => n.id),
  );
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
        strained ||= s.kind === "reject" || !!s.reason?.startsWith("breaker") || shared.has(s.node!);
        // Who sent it, or was given it straight, finishes it itself. A call is the caller's affair, tried again or not.
        const pushed = s.kind === "arrive" && diagram.edges.find((e) => e.id === s.edge);
        if (s.kind !== "emit" && !(pushed && (pushed.kind !== "sync" || !waits) && !groupsOf.has(pushed.from)))
          continue;
        add(owed, s.node!, 1);
        if (finished.some((f) => f.id === s.id && f.node === s.node)) add(ended, s.node!, 1);
      }
      for (const [broker, groups] of groupsOf) {
        const kept = finished.filter((s) => s.node === broker).length;
        for (const [group, readers] of groups) {
          const read = finished.filter((s) => readers.includes(s.node!)).length;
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
  /**
   * Whether anything ever waited, was turned away or wasn't even tried. Messages that share a processor slow each other
   * down without any of that: then it's enough that some got there.
   */
  let strained = false;
  /** What has just come is counted as waiting for a tick. */
  const before10 = places.map(() => 0);
  const expectations = (simulation.expectations ?? []).filter((e) => !onlyCounts(e));
  const readings = expectations.map((): number[] => []);
  const wait = (note = true) =>
    places.forEach(({ metric }, i) => {
      const now = engine.measure(metric) ?? 0;
      strained ||= now > 0 && before10[i] > 0;
      before10[i] = now;
      if (note) waiting[i].push(now);
    });
  /** Read more often while much is sent. */
  let [next, before] = [0, 0];
  const look = () => {
    wait();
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
  /** When the last of it is sent: a batch goes on to its end. */
  const sentMs = Math.max(0, ...sends(simulation).map((s) => s.endMs));
  /** How long after that something was still on its way. */
  let tookMs = 0;
  for (let ms = 10; overMs + ms <= Math.max(overMs, sentMs) + PLAY_ON_MS; ms += 10) {
    engine.step(10);
    wait(overMs + ms <= sentMs);
    follow(overMs + ms);
    // Nothing is planned any more, and what there is has ended, or is in a queue nobody reads.
    if (overMs + ms <= sentMs + 100 || ms % 100) continue;
    if (engine.tracer.recent().every((r) => r.done)) break;
    tookMs = overMs + ms - sentMs;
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
  let close = tookMs > 25_000;
  let piles = false;
  const ticks = Math.round(sentMs / 10);
  places.forEach(({ node }, i) => {
    const w = waiting[i];
    const means = Array.from({ length: 10 }, (_, k) => {
      const part = w.slice(Math.floor((ticks * (10 + k)) / 20), Math.floor((ticks * (11 + k)) / 20) + 1);
      return part.reduce((a, b) => a + b, 0) / part.length;
    });
    const grew = means[9] - means[0];
    // A jump isn't it, whether it comes early and stays, or comes at the end.
    const both = means[4] - means[0] > 2 && means[9] - means[5] > 2;
    if (both && means.every((m, k) => !k || m > means[k - 1])) {
      piles = true;
      why.push(`${node} piles up to ${w[ticks]}`);
      wrong.holds ??= why.at(-1);
    } else if (grew > 3) close = true;
  });

  const reading: PlainReading = { wrong, lost: {} };
  for (const [place, all] of Object.entries(owed)) reading.lost![place] = { all, count: all - (ended[place] ?? 0) };
  if (!why.length) {
    if (!close && !lost.length && !open) wrong.fails = "nothing was too much";
    // Or it was luck: one at a time some are lost, and here so few were sent that none may have been.
    const chance = /"(deadlineMs|failureRate|errorRate)":/.test(JSON.stringify(diagram));
    if (says === "holds" && chance && !wrong.holds) {
      const alone = plainly(diagram, lonely(diagram, simulation), "alone")?.lost ?? {};
      const hidden = Object.entries(alone).find(
        ([place, a]) => a.count >= 3 && (a.count / a.all) * (reading.lost![place]?.all ?? 0) < 3,
      );
      if (hidden) wrong.holds = `${hidden[0]} loses ${hidden[1].count} of ${hidden[1].all} one at a time`;
    }
    if (wrong.fails && !wrong.holds && (!chance || says === "holds")) reading.sure = "holds";
    return reading;
  }
  if (says === "holds" || says === "alone") return reading;
  if (!strained) {
    wrong.fails = "nothing waited, and nothing was turned away";
    return reading;
  }
  // What fails by itself, or because the simulation takes something down, isn't the traffic's doing. Without that it is.
  const calm = JSON.parse(JSON.stringify(diagram), (key, value) =>
    key === "failureRate" || key === "errorRate" ? 0 : value,
  ) as DiagramFile;
  const fails = JSON.stringify(calm) !== JSON.stringify(diagram);
  const outage =
    Object.values(simulation.setup?.status ?? {}).some((s) => s !== "up") ||
    !!simulation.timeline?.some((s) => BREAKS.includes(s.action.do));
  const unbroken: Simulation = {
    ...simulation,
    setup: { ...simulation.setup, status: {} },
    timeline: simulation.timeline?.filter((s) => !BREAKS.includes(s.action.do)),
  };
  // What only fails by chance and then plainly piles up is too much all the same.
  if (outage || (fails && !piles)) {
    if (plainly(calm, unbroken, says)?.wrong.fails) wrong.fails = "nothing is too much when nothing breaks";
  } else if (!piles) {
    // And so is what gets lost when it has the whole diagram to itself.
    const alone = plainly(diagram, lonely(diagram, simulation), "alone")?.lost ?? {};
    const same = lost.every((l) => {
      const a = alone[l.place] ?? { count: 0, all: 0 };
      // Twice the usual spread between two samples of the same.
      const both = (l.count + a.count) / (l.all + a.all);
      const spread = Math.sqrt(both * (1 - both) * (1 / l.all + 1 / Math.max(1, a.all)));
      return l.count / l.all - a.count / Math.max(1, a.all) <= 2 * spread;
    });
    // Unless it also had to wait for long: that may be the traffic's doing.
    if (same && !close) wrong.fails = "as many are lost one at a time";
    if (!same && !fails) reading.sure = "fails";
  } else if (!fails) reading.sure = "fails";
  return reading;
}
