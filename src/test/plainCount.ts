import { createLuck } from "../checks/commonLuck";
import { outageSimulation, type OutageTarget } from "../checks/outagePlan";
import type { DiagramFile, Simulation } from "../model/types";
import { buildDrillSheet } from "../report/drillSheet";
import { toMarkdown } from "../report/markdown";
import { createSimulationRun } from "../sim/simulation";
import { drillSource } from "./drillSource";

// A second count of an outage, to check the drill sheet against. It only reads the engine's own counters twice a second
// in both runs and subtracts, component by component: no message is followed, and nothing that works the sheet out
// (src/checks/outageDamage.ts, outageTrouble.ts, outageMoments.ts) is used. The sheet itself is read back from its
// Markdown. The share that didn't arrive isn't counted here: outageSweep.heavy.test.ts and outageTargets.heavy.test.ts
// compare that with ordinary runs.

const STEP = 500;
const OUTAGE = 10_000;
/** Less than this is rounding. */
const SOME = 1e-5;
/** One message spared makes up for one that is hit this close to it. */
const SLACK = 1000;
const COUNTERS = ["rejected", "deadLettered", "timedOut", "shortCircuited"] as const;

interface Counted {
  /** Whose trouble, by reading: what went wrong there so far. */
  harm: Map<string, number[]>;
  waiting: Map<string, number[]>;
  /** By component, at the end. */
  lost: Map<string, number>;
  refused: Map<string, number>;
  aside: Map<string, number>;
  answers: Map<string, { samples: number; p95: number }[]>;
  scale: number;
}

interface Down {
  nodes: ReadonlySet<string>;
  /** The connection that is cut. */
  cut?: string;
}

function play(d: DiagramFile, simulation: Simulation, { nodes: down, cut }: Down, startMs?: number): Counted {
  const ids = d.nodes.map((n) => n.id);
  const from = new Map(d.edges.map((e) => [e.id, e.from]));
  const zero = () => new Map(ids.map((id) => [id, 0]));
  const series = () => new Map(ids.map((id) => [id, [] as number[]]));
  const [lost, dropped, answered] = [zero(), zero(), zero()];
  const add = (to: Map<string, number>, id: string, n: number) => to.set(id, (to.get(id) ?? 0) + n);
  const seed = simulation.seed ?? 1;
  const run = createSimulationRun(d, simulation, {
    seed,
    luck: createLuck(seed, { answered: (_, node, dots) => add(answered, node, dots) }),
    onLoss({ node, dots, connection, at = 0 }) {
      add(lost, node, dots);
      // What is down, and a cut, have nobody to notice it but whoever sent it there. The engine ends the
      // outage only after what else happens in that millisecond.
      const isOut =
        startMs !== undefined &&
        at >= startMs &&
        at <= startMs + OUTAGE &&
        (down.has(node) || (cut !== undefined && connection === cut));
      if (!isOut) add(dropped, node, dots);
      else if (connection !== undefined && !down.has(from.get(connection)!)) add(dropped, from.get(connection)!, dots);
    },
  });
  run.setTraceActions(false);
  const counted: Counted = {
    harm: series(),
    waiting: series(),
    lost,
    refused: zero(),
    aside: zero(),
    answers: new Map(ids.map((id) => [id, []])),
    scale: run.state().scale ?? 1,
  };
  const count = (node: string, field: (typeof COUNTERS)[number] | "backlog") =>
    run.engine.measure({ node, field }) ?? 0;
  for (let at = STEP; at <= simulation.durationMs!; at += STEP) {
    run.step(STEP);
    const { nodes } = run.engine.snapshot();
    for (const id of ids) {
      const own = COUNTERS.reduce((sum, field) => sum + count(id, field), 0) + run.engine.fallbackCalls(id);
      counted.harm.get(id)!.push(own - answered.get(id)! + dropped.get(id)!);
      counted.waiting.get(id)!.push(count(id, "backlog"));
      const { samples = 0, p95 = 0 } = nodes[id]?.latency ?? {};
      counted.answers.get(id)!.push({ samples, p95 });
    }
  }
  for (const id of ids) {
    counted.refused.set(id, count(id, "rejected") - answered.get(id)!);
    counted.aside.set(id, count(id, "deadLettered"));
  }
  return counted;
}

const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);

/** What a sheet says, read back: names are ids here. */
function readBack(text: string) {
  const plain = text.replace(/\\(?=[^\w\s])/g, "");
  const rows = plain.split("\n").flatMap((l) => {
    const cells = l.startsWith("| ") ? l.split(" | ").map((c) => c.replace(/^\| /, "").trim()) : [];
    return cells.length > 1 ? [[cells[0], cells[1]] as const] : [];
  });
  const number = (s: string) => Number(s.replace(/,/g, ""));
  const counted = (first: string) => {
    const value = rows.find(([label]) => label === first)?.[1];
    const [, more, usual] = /^([\d,]+)(?: more than the usual ([\d,]+))?$/.exec(value ?? "0")!;
    return { more: number(more), usual: number(usual ?? "0") };
  };
  const at = (what: RegExp) => {
    const row = rows.find(([first, says]) => /^[\d.]+ s$/.test(first) && what.test(says));
    return row && Number(row[0].slice(0, -2)) * 1000;
  };
  return {
    lost: counted("Messages lost"),
    aside: counted("Messages set aside in a dead-letter queue"),
    refused: counted("Messages turned away by a limit"),
    trouble: rows.find(([label]) => label === "Who has trouble")![1],
    /** From the start of the outage. Undefined: it never is. */
    normalMs: at(/not everything is/) === undefined ? at(/is back to normal/) : undefined,
  };
}

/** Everything a drill sheet says that the second count doesn't, for one outage. */
export function disagreements(diagram: DiagramFile, target: OutageTarget, simulation?: string): string[] {
  const d: DiagramFile = {
    ...diagram,
    nodes: diagram.nodes.map((n) => ({ ...n, label: n.id })),
    groups: diagram.groups?.map((g) => ({ ...g, label: g.id })),
  };
  const s = drillSource(d, target, { traffic: simulation ?? null });
  const { plan, outcome, moments } = s;
  const sheet = readBack(toMarkdown(buildDrillSheet(s)));
  const down: Down = {
    nodes: new Set(outcome.boundary?.down ?? (outcome.connection ? [] : [outcome.node])),
    cut: outcome.connection && outcome.node,
  };
  const usual = play(d, plan.simulation, down);
  const now = play(d, outageSimulation(plan, outcome), down, plan.startMs);
  const wrong: string[] = [];
  const check = (ok: boolean, what: string) => {
    if (!ok) wrong.push(what);
  };
  const start = plan.startMs / STEP;
  const end = plan.simulation.durationMs! / STEP;
  /** A counter as of a time, in readings from the start of the run. */
  const by = (all: readonly number[], reading: number) => (reading > 0 ? all[Math.min(reading, end) - 1] : 0);
  const named = new Map(moments.noticed.map(({ node, fromMs }) => [node, fromMs / STEP + start]));
  const over = sheet.normalMs === undefined ? undefined : sheet.normalMs / STEP + start;

  for (const { id } of d.nodes) {
    const [normally, today] = [usual.harm.get(id)!, now.harm.get(id)!];
    const more = (reading: number) => by(today, reading) - by(normally, reading);
    const first = named.get(id);
    // Nobody harmed is missing, and everybody named was harmed: at that time, and not before.
    check(first !== undefined || more(end) <= SOME, `${id} had ${more(end)} more and isn't named`);
    if (first !== undefined) {
      if (down.nodes.has(id)) check(first >= start + OUTAGE / STEP, `${id} is named while it is down`);
      check(first >= start, `${id} is named before the outage`);
      check(by(today, first) - by(today, first - 1) > SOME, `${id} is named at ${first}, and nothing happened then`);
      if (by(normally, end) === 0)
        check(more(first) > SOME && more(first - 1) <= SOME, `${id} wasn't first harmed at ${first}`);
    }
    if (over === undefined) continue;
    // No trouble once everything is back to normal, and no queue.
    const spared = by(normally, over) - by(normally, over - SLACK / STEP);
    check(more(end) - more(over) <= spared + SOME, `${id} had ${more(end) - more(over)} more after back to normal`);
    const [then, waits] = [usual.waiting.get(id)!, now.waiting.get(id)!];
    for (let r = over; r <= end; r++) {
      const around = Math.max(...[-2, -1, 0, 1, 2].map((i) => by(then, Math.max(start, r + i))));
      check(by(waits, r) - around <= Math.max(3, 0.1 * around), `${id} still has ${by(waits, r)} waiting at ${r}`);
    }
  }
  check(
    outcome.callers.every((id) => named.has(id)),
    "a caller of the ranking isn't on the sheet",
  );
  // The names on the sheet are all of them.
  check(
    named.size ? [...named.keys()].every((id) => sheet.trouble.includes(id)) : sheet.trouble === "Nobody else",
    `the sheet names ${sheet.trouble}`,
  );

  // Each number: how many more each component counts than normally, in real messages.
  for (const key of ["lost", "aside", "refused"] as const) {
    const extra = sum([...now[key]].map(([id, n]) => Math.max(0, n - usual[key].get(id)!)));
    const real = (dots: number) => Math.round(dots * now.scale);
    const expected = extra > SOME ? Math.max(1, real(extra)) : 0;
    check(sheet[key].more === expected, `${key}: ${sheet[key].more}, counted ${expected}`);
    if (sheet[key].more)
      check(sheet[key].usual === real(sum(usual[key].values())), `${key}: the usual isn't ${sheet[key].usual}`);
  }
  for (const q of moments.queues) {
    const most = (of: Counted) => Math.round(Math.max(...of.waiting.get(q.node)!.slice(start)) * now.scale);
    check(q.most === most(now) && q.usual === most(usual), `${q.node} has up to ${q.most}, normally ${q.usual}`);
  }
  for (const [id, all] of now.waiting) {
    const [most, normally] = [all, usual.waiting.get(id)!].map((of) => Math.max(...of.slice(start)));
    if (most - normally > Math.max(3, 0.1 * normally))
      check(
        moments.queues.some((q) => q.node === id),
        `${id} piles up to ${most}, and isn't on the sheet`,
      );
  }
  if (moments.answers) {
    const { node, before, during } = moments.answers;
    // The last reading of each that the next fault hasn't started again.
    const [first, last] = [start - 1, start + OUTAGE / STEP - 1].map((r) => now.answers.get(node)![r - 1]);
    check(first.p95 === before && last.p95 === during, `${node} answers in ${before} and ${during} ms`);
    check(Math.min(first.samples, last.samples) >= 20, `${node} has too few answers to say how long they take`);
  }
  return wrong;
}
