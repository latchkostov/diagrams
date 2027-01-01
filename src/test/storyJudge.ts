import type { Fault } from "../model/faults";
import type { DiagramFile } from "../model/types";
import { CallPaths } from "../sim/callPath";
import { resolveNodeProps } from "../sim/defaults";
import { dispatchReplayControl, type VerificationContext } from "../sim/replayControls";
import { createSimulationRun } from "../sim/simulation";
import type { SimulationRun } from "../sim/types";
import { stencilRole } from "../stencils/roles";
import type { StoryMoment } from "../live/storyFacts";

// A second judge for the story of a run: it plays the run by itself, writes down the engine's whole state after every
// step, and decides each line from those lists, with plain loops and no regard for time or memory. It shares no code with
// src/live/storyFacts.ts and storyRules.ts, so a mistake has to be made twice to get through.

interface Moment {
  at: number;
  status: Record<string, string>;
  faults: readonly Fault[];
  /** Per component: requests or messages that wait there. */
  backlog: Record<string, number>;
  threads: Record<string, { slots: number; working: number; waiting: number } | undefined>;
  /** Real calls that left during it: which call, over which connection. */
  sent: { call: object; edge: string; pair: string; count: number }[];
  /** Every component's own settings. */
  settings: Record<string, string>;
  /** What the engine makes of them: how long the work takes, in ms or CPU ms, slowed or not, and its own failures. */
  work: Record<string, number>;
  fails: Record<string, number>;
  purged: string[];
  released: string[];
}

/**
 * Plays the run a step at a time and calls `each` when everything that happened in a step is done: what was done by hand
 * in it, then the notes that pause there are passed, with what waits behind them. Ends at `untilMs`.
 */
function steps(
  { origin, controls }: VerificationContext,
  untilMs: number,
  paths: CallPaths | undefined,
  each: (run: SimulationRun) => void,
): SimulationRun {
  const run = createSimulationRun(origin.diagram, origin.simulation, { paths });
  run.setTraceActions(false);
  run.engine.setTraffic(origin.initialTraffic);
  const target = {
    engine: run.engine,
    resume: () => run.resume(),
    inject: run.inject.bind(run),
    setMultipliers: run.setMultipliers.bind(run),
    extend: run.extend.bind(run),
  };
  let next = 0;
  for (;;) {
    const at = run.state().time;
    for (;;) {
      // Nothing that was done by hand once the run had ended belongs to it.
      while (next < controls.length && controls[next].time <= at && !run.state().done)
        dispatchReplayControl(controls[next++].op, target);
      if (!run.state().waiting) break;
      run.resume();
    }
    each(run);
    if (run.state().done || at >= untilMs) return run;
    run.step(10);
  }
}

/** What the engine has counted at a moment, when the run is simply played up to it. */
export const stateAt = (context: VerificationContext, atMs: number) =>
  steps(context, atMs, undefined, () => {}).units.realSnapshot();

/** With the engine's own defaults (src/sim/defaults.ts), which a judge has no business guessing. */
function efforts(
  d: DiagramFile,
  engine: SimulationRun["engine"],
  faults: readonly Fault[],
): Pick<Moment, "work" | "fails"> {
  const work: Record<string, number> = {};
  const fails: Record<string, number> = {};
  for (const n of d.nodes) {
    const p = resolveNodeProps(d, n, engine.effectiveProps(n.id));
    const apis = [p.admission?.api, ...(p.admission?.endpoints ?? []).map((e) => e.behaviour)];
    const slow = faults.find((f) => f.kind === "slow" && f.node === n.id) as { factor: number } | undefined;
    const ms =
      p.latencyMs + (p.resources?.cpuMsPerMessage ?? 0) + apis.reduce((sum, a) => sum + (a?.latencyMs ?? 0), 0);
    work[n.id] = ms * (slow?.factor ?? 1);
    fails[n.id] = p.failureRate + apis.reduce((sum, a) => sum + (a?.errorRate ?? 0), 0);
  }
  return { work, fails };
}

/** Everything that was in the run at some time. */
const inAll = ({ origin: { diagram: d }, controls }: VerificationContext): DiagramFile => {
  const later = controls.flatMap(({ op }) => (op.kind === "extend" ? [op] : []));
  return {
    ...d,
    nodes: [...d.nodes, ...later.flatMap((op) => op.nodes)],
    edges: [...d.edges, ...later.flatMap((op) => op.edges)],
  };
};

/** The run, a state per step. */
export function watchRun(context: VerificationContext, untilMs: number): Moment[] {
  const scale = context.origin.simulation.scale ?? 1;
  let sent: Moment["sent"] = [];
  const paths = new CallPaths([]);
  paths.branch = (call, edge, state) => {
    if (state !== "there") return;
    const branch = call.branches.get(edge.id)!;
    const count = branch.represented ?? call.work.message.represented ?? scale;
    sent.push({ call, edge: edge.id, pair: `${edge.from.id}>${edge.to.id}`, count });
  };
  const moments: Moment[] = [];
  steps(context, untilMs, paths, (run) => {
    const { engine } = run;
    const at = run.state().time;
    const frame = engine.frame();
    const ids = Object.keys(frame.nodes);
    const faults = frame.faults ?? [];
    // The engine's own log has every purge; a deployment is there while it is out.
    const events = engine.snapshot().events.filter((e) => e.time === at);
    const was = moments.at(-1)?.faults.map((f) => JSON.stringify(f)) ?? [];
    moments.push({
      at,
      status: Object.fromEntries(ids.map((id) => [id, frame.nodes[id].status])),
      faults,
      backlog: Object.fromEntries(ids.map((id) => [id, (engine.measure({ node: id, field: "backlog" }) ?? 0) * scale])),
      threads: Object.fromEntries(
        ids.map((id) => {
          const { threads } = frame.nodes[id];
          return [id, threads && { slots: threads.slots, working: threads.working, waiting: threads.waiting }];
        }),
      ),
      sent,
      ...efforts(inAll(context), engine, faults),
      settings: Object.fromEntries(ids.map((id) => [id, JSON.stringify(engine.effectiveProps(id)) ?? ""])),
      purged: events.filter((e) => /\(cache (purge|deploy)\)$/.test(e.text)).map((e) => e.nodeId),
      released: faults.flatMap((f) => (f.kind === "deploy" && !was.includes(JSON.stringify(f)) ? [f.node] : [])),
    });
    sent = [];
  });
  return moments;
}

const EPS = 1e-6;
const role = (d: DiagramFile, id: string) => stencilRole(d.nodes.find((n) => n.id === id)!.stencil);
const isQueue = (d: DiagramFile, id: string) => ["queue", "topic", "stream"].includes(role(d, id));
const into = (d: DiagramFile, id: string) =>
  d.edges.filter((e) => e.to === id && (!e.relation || e.relation === "flow") && !e.props?.dlq);

/** When a queue grew, as [from, to]. */
function growths(moments: readonly Moment[], node: string, scale: number): [number, number][] {
  const end = moments.at(-1)!.at;
  const slices: { low: number; last: number; near: number; end: number }[] = [];
  const clear = (level: number) => Math.max(10, 3 * scale, level / 5) / 5;
  for (let to = 2000; to <= end; to += 2000) {
    const inside = moments.filter((m) => (m.at > to - 2000 || to === 2000) && m.at <= to);
    const low = Math.min(...inside.map((m) => m.backlog[node]));
    const near = inside.filter((m) => m.backlog[node] <= low + clear(low) + EPS).at(-1)!.at;
    slices.push({ low, end: to, near, last: inside.at(-1)!.backlog[node] });
  }
  const rises = (i: number) => slices[i + 1].low >= slices[i].low + clear(slices[i].low) - EPS;
  const found: [number, number][] = [];
  for (let from = 0; from < slices.length; from++) {
    if (from > 0 && rises(from - 1)) continue;
    let to = from;
    while (to + 1 < slices.length && rises(to)) to++;
    // From the start of the run on, the first slice is one of the five if it grew itself.
    const grew = from === 0 && slices[0].last > slices[0].low + clear(slices[0].low) + EPS;
    const needed = grew ? 4 : 5;
    if (to - from < needed) continue;
    const steps = Array.from({ length: needed }, (_, i) => slices[from + i + 1].low - slices[from + i].low);
    const first = steps.findIndex((s) => s >= Math.max(...steps) / 10);
    found.push([slices[from + first].near, slices[to].end]);
  }
  return found;
}

function firstFull(d: DiagramFile, moments: readonly Moment[], node: string, scale: number): number | undefined {
  const sources = into(d, node).map((e) => e.from);
  const queues = sources.length && sources.every((id) => isQueue(d, id)) ? sources : [];
  const grew = queues.flatMap((id) => growths(moments, id, scale));
  for (let i = 0; i + 200 < moments.length; i++) {
    const t = moments[i].threads[node];
    if (!t || t.slots <= 0 || t.waiting < t.slots - EPS) continue;
    let [waited, had, held, fine] = [0, 0, false, true];
    for (let j = i; j <= i + 200 && fine; j++) {
      const now = moments[j].threads[node];
      const waits = (id: string) => moments[j].backlog[id] > EPS;
      if (!now || (now.working + now.waiting < now.slots - EPS && !waits(node) && !queues.some(waits))) fine = false;
      else {
        waited += now.waiting;
        had += now.slots;
        held ||= waits(node);
      }
    }
    if (!fine || waited < 0.8 * had - EPS) continue;
    const [from, to] = [moments[i].at, moments[i + 200].at];
    if (held || grew.some(([a, b]) => a <= to && b >= from)) return from;
  }
}

/** Per connection and call, every time it left, in order. All but the first are retries. */
function retriesOf(moments: readonly Moment[], pair: string): { first: number[]; again: number[] } {
  const sends = new Map<object, string[]>();
  const first = moments.map(() => 0);
  const again = moments.map(() => 0);
  moments.forEach((m, i) => {
    for (const s of m.sent) {
      if (s.pair !== pair) continue;
      const before = sends.get(s.call) ?? [];
      (before.includes(s.edge) ? again : first)[i] += s.count;
      sends.set(s.call, [...before, s.edge]);
    }
  });
  return { first, again };
}

function firstDoubled(moments: readonly Moment[], pair: string, scale: number): number | undefined {
  const { first, again } = retriesOf(moments, pair);
  const lastTen = (list: number[], i: number) => list.slice(Math.max(0, i - 999), i + 1).reduce((a, b) => a + b, 0);
  if (!again.some(Boolean)) return;
  let most = 0;
  for (let i = 0; i < moments.length; i++) {
    if (first[i] || again[i]) most = Math.max(most, lastTen(first, i));
    if (again[i] && lastTen(again, i) >= Math.max(10, 3 * scale, most) - EPS) return moments[i].at;
  }
}

const say = (at: number, ...parts: unknown[]) => [at, ...parts].join(" ");
/** The judge's own list, in the same words as `plain` has for a story. */
export function judge(context: VerificationContext, untilMs: number): string[] {
  const { simulation } = context.origin;
  const d = inAll(context);
  const scale = simulation.scale ?? 1;
  const moments = watchRun(context, untilMs);
  // Nothing waits at what isn't there yet.
  for (const m of moments) for (const { id } of d.nodes) m.backlog[id] ??= 0;
  const lines: string[] = [];
  const members = (group: string): string[] => [
    ...d.nodes.filter((n) => n.group === group).map((n) => n.id),
    ...(d.groups ?? []).filter((g) => g.group === group).flatMap((g) => members(g.id)),
  ];
  // Where something was told to begin. Its end is told if that was in the same stretch of moments without normal ones.
  const begun = new Map<string, number[]>();
  const begins = (what: string, i: number) => void begun.set(what, [...(begun.get(what) ?? []), i]);
  const wasTold = (what: string, i: number, normal: (m: Moment) => boolean) => {
    let from = i - 1;
    while (from >= 0 && !normal(moments[from])) from--;
    return (begun.get(what) ?? []).some((at) => at > from && at < i);
  };
  // Down by itself at the start, whatever its boundary does: the same start without any outage of a boundary.
  const outage = (f?: Fault) => f?.kind === "boundary";
  const ownStart = () =>
    steps(
      {
        ...context,
        origin: {
          ...context.origin,
          simulation: {
            ...simulation,
            timeline: simulation.timeline?.filter(({ action }) => !(action.do === "fault" && outage(action.fault))),
          },
        },
        controls: context.controls.filter(({ op }) => !(op.kind === "fault" && outage(op.fault))),
      },
      0,
      undefined,
      () => {},
    ).engine.frame().nodes;
  moments.forEach((m, i) => {
    const was = moments[i - 1] as Moment | undefined;
    const status = (id: string, x = was) => x?.status[id] ?? "up";
    const has = (x: Moment | undefined, kind: Fault["kind"], id: string) =>
      x?.faults.find((f) => f.kind === kind && ("boundary" in f ? f.boundary : "edge" in f ? f.edge : f.node) === id);
    const hidden = new Set<string>();
    for (const g of d.groups ?? []) {
      const [before, now] = [!!has(was, "boundary", g.id), !!has(m, "boundary", g.id)];
      if (before === now) continue;
      const inside = members(g.id);
      if (!inside.some((id) => status(id) !== m.status[id])) continue;
      if (now) begins(`outage ${g.id}`, i);
      else if (!wasTold(`outage ${g.id}`, i, (x) => !has(x, "boundary", g.id))) continue;
      inside.forEach((id) => hidden.add(id));
      lines.push(say(m.at, "boundary", g.id, now));
    }
    for (const { time, op } of context.controls)
      if (op.kind === "extend" && time === m.at && time < untilMs)
        for (const n of op.nodes) lines.push(say(m.at, "join", n.id));
    for (const n of d.nodes) {
      const now = m.status[n.id];
      if (!now) continue;
      if (!was) {
        if (now === "down" && (!hidden.has(n.id) || ownStart()[n.id].status === "down")) {
          begins(`status ${n.id}`, i);
          lines.push(say(m.at, "status", n.id, "down"));
        }
      } else if (!hidden.has(n.id) && now !== status(n.id)) {
        if (now !== "up") begins(`status ${n.id}`, i);
        if (now !== "up" || wasTold(`status ${n.id}`, i, (x) => x.status[n.id] === "up"))
          lines.push(say(m.at, "status", n.id, now));
      }
      const factor = (x?: Moment) => (has(x, "slow", n.id) as { factor: number } | undefined)?.factor ?? 1;
      const rate = (x?: Moment) => (has(x, "fail", n.id) as { rate: number } | undefined)?.rate ?? 0;
      if (now !== "up" || ["source", "queue", "topic", "stream"].includes(role(d, n.id))) continue;
      if (has(was, "deploy", n.id) || has(m, "deploy", n.id)) continue;
      if (was && was.settings[n.id] !== m.settings[n.id]) continue;
      // The settings are the same, so the work before was this much, also at the very start.
      const [before, after] = [was ? was.work[n.id] : m.work[n.id] / factor(m), m.work[n.id]];
      if (after > before || (after < before && wasTold(`slow ${n.id}`, i, (x) => factor(x) === 1))) {
        begins(`slow ${n.id}`, i);
        const how = factor(m) === 1 ? "ends" : factor(was) === 1 ? "begins" : "changes";
        lines.push(say(m.at, "slow", n.id, factor(m), how));
      }
      if (rate(was) !== rate(m) && !m.fails[n.id]) {
        const starts = !rate(was);
        if (starts) begins(`fail ${n.id}`, i);
        if (starts || (!rate(m) && wasTold(`fail ${n.id}`, i, (x) => !rate(x))))
          lines.push(say(m.at, "fail", n.id, rate(m)));
      }
    }
    for (const e of d.edges)
      if (!!has(was, "link", e.id) !== !!has(m, "link", e.id))
        lines.push(say(m.at, "link", e.id, !!has(m, "link", e.id)));
    for (const id of new Set(m.purged)) lines.push(say(m.at, "purge", id));
    for (const id of new Set(m.released)) lines.push(say(m.at, "release", id));
  });
  for (const n of d.nodes) {
    const kind = role(d, n.id);
    const parked = d.edges.some((e) => e.to === n.id && e.props?.dlq);
    if (kind === "processor" || kind === "gateway" || (isQueue(d, n.id) && !parked)) {
      const [grew] = growths(moments, n.id, scale);
      if (grew) lines.push(say(grew[0], "queue", n.id));
    }
    const full = kind === "processor" ? firstFull(d, moments, n.id, scale) : undefined;
    if (full !== undefined) lines.push(say(full, "threads", n.id));
  }
  for (const pair of new Set(moments.flatMap((m) => m.sent.map((s) => s.pair)))) {
    const at = firstDoubled(moments, pair, scale);
    if (at !== undefined) lines.push(say(at, "retries", pair));
  }
  return lines;
}

/** A story in the judge's words. */
export const plain = (moments: readonly StoryMoment[]): string[] =>
  moments.map((m) => {
    switch (m.kind) {
      case "status":
        return say(m.atMs, m.kind, m.node, m.status);
      case "boundary":
        return say(m.atMs, m.kind, m.boundary, m.down);
      case "slow":
        return say(m.atMs, m.kind, m.node, m.factor, m.factor === 1 ? "ends" : m.again ? "changes" : "begins");
      case "fail":
        return say(m.atMs, m.kind, m.node, m.rate);
      case "link":
        return say(m.atMs, m.kind, m.edge, m.cut);
      case "retries":
        return say(m.atMs, m.kind, `${m.from}>${m.to}`);
      default:
        return say(m.atMs, m.kind, m.node);
    }
  });
