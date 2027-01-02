import { createLuck, type Sent } from "../checks/commonLuck";
import { outageSimulation, type OutageTarget } from "../checks/outagePlan";
import type { DiagramFile, Simulation } from "../model/types";
import { buildDrillSheet } from "../report/drillSheet";
import { toMarkdown } from "../report/markdown";
import { createSimulationRun } from "../sim/simulation";
import { stencilRole } from "../stencils/roles";
import { drillSource } from "./drillSource";

// A second judge of an outage. It plays both runs itself, reads the engine's state after every one of its steps, and works
// out from that alone who had trouble, when first and when last, whether and when everything was back to normal, the most
// that waited, and the totals. The definitions are those of
// src/checks/outageTrouble.ts, written out again in another way: nothing that the sheet is made with is used, and none
// of its numbers are taken over. Then it reads the finished sheet back from its Markdown, and compares.
// The share that didn't arrive isn't judged here: outageSweep.heavy.test.ts and outageTargets.heavy.test.ts compare it with
// ordinary runs.

/** The engine's own step. */
const TICK = 10;
const OUTAGE = 1000;
/** A second. What goes wrong this much sooner or later in the other run is the same. */
const SAME = 100;
/** The sheet says tenths of a second: by then it has happened. */
const shown = (ticks: number) => Math.ceil(ticks / 10) * 10;
const ROUNDING = 1e-5;

/** Something lost: when, by which tick it was told, and whether it had got there or met something down. */
interface Drop {
  at: number;
  told: number;
  what: string;
  node: string;
  along?: string;
  gotThere: boolean;
  dots: number;
}

/** One run, by tick from the start. Index 0 is the start itself. */
interface Seen {
  /** By component: everything that went wrong there so far. */
  wrong: Record<string, number[]>;
  waiting: Record<string, number[]>;
  /** By message: the tick at which nothing of it was on its way any more. */
  done: number[];
  /** By component: requests that a fallback completed, and calls it answered. */
  stoodIn: Record<string, { requests: number; calls: number }>;
  messages: readonly Sent[];
  /** By message: where it was handled and by which tick, and where what is left of it is at the end. */
  handled: Map<string, number>[];
  left: Set<string>[];
  totals: { lost: number; deadLettered: number; refused: number };
  /** How many messages had an attempt that failed. */
  failed: number;
  scale: number;
  drops: readonly Drop[];
}

function play(
  d: DiagramFile,
  simulation: Simulation,
  out?: { down: readonly string[]; cut?: string; from: number; usual: Seen },
): Seen {
  const ids = d.nodes.map((n) => n.id);
  const each = <T>(value: () => T): Record<string, T> => Object.fromEntries(ids.map((id) => [id, value()]));
  const seed = simulation.seed ?? 1;
  let answered = 0;
  const luck = createLuck(seed, { answered: (_, dots) => (answered += dots) });
  const drops: Drop[] = [];
  let lost = 0;
  const failed = new Set<number>();
  let now = 0;
  const handled: Map<string, number>[] = [];
  const run = createSimulationRun(d, simulation, {
    seed,
    luck,
    onHandled({ origin, node }) {
      if (origin !== undefined) {
        const first = (handled[origin] ??= new Map());
        if (!first.has(node)) first.set(node, now);
      }
    },
    onLoss({ node, dots, connection, intentional, origin, at = 0 }) {
      lost += dots;
      if (origin !== undefined) failed.add(origin);
      const what = JSON.stringify([origin, at, node, connection]);
      drops.push({ at, told: now, what, node, along: connection, gotThere: intentional !== "down", dots });
    },
  });
  const read = (node: string, field: "rejected" | "deadLettered" | "timedOut" | "shortCircuited" | "backlog") =>
    run.engine.measure({ node, field }) ?? 0;
  const seen: Seen = {
    wrong: each(() => [0]),
    waiting: each(() => [0]),
    done: [],
    stoodIn: {},
    messages: luck.messages,
    handled,
    left: [],
    totals: { lost: 0, deadLettered: 0, refused: 0 },
    failed: 0,
    scale: run.state().scale ?? 1,
    drops,
  };
  const ticks = simulation.durationMs! / TICK;
  for (let tick = 1; tick <= ticks; tick++) {
    now = tick;
    run.step(TICK);
    for (const id of ids) {
      seen.wrong[id].push(
        read(id, "rejected") +
          read(id, "deadLettered") +
          read(id, "timedOut") +
          read(id, "shortCircuited") +
          run.engine.fallbackCalls(id),
      );
      seen.waiting[id].push(read(id, "backlog"));
    }
    luck.messages.forEach(({ family }, i) => {
      if (family.alive === family.parked) seen.done[i] ??= tick;
    });
  }
  run.engine.whereabouts!((origin, node) => {
    if (origin !== undefined) (seen.left[origin] ??= new Set()).add(node);
  });
  // A loss is told once nobody answered for it, which can be later than when it happened. One from before the outage
  // that there isn't with nothing down came about when it was told.
  const before = new Set(out?.usual.drops.map(({ what }) => what));
  for (const { at, told, what, node, along, gotThere, dots } of drops) {
    const made = out && at <= out.from * TICK && !before.has(what);
    const tick = made ? told : Math.max(1, Math.ceil(at / TICK));
    // In the millisecond in which it goes down, something can have gone wrong just before that.
    const then = out && tick <= out.from + OUTAGE && (tick > out.from || (at === out.from * TICK && !gotThere));
    // Nobody is there to see it, or it never got there: then it's for whoever sent it, unless that is down too.
    const unseen = then && (out.down.includes(node) || (!gotThere && along === out.cut));
    const who = unseen ? d.edges.find((e) => e.id === along)?.from : node;
    if (who === undefined || (unseen && out.down.includes(who))) continue;
    for (let i = tick; i <= ticks; i++) seen.wrong[who][i] += dots;
  }
  for (const id of ids)
    seen.stoodIn[id] = {
      requests: run.engine.measure({ node: id, field: "degraded" }) ?? 0,
      calls: run.engine.fallbackCalls(id),
    };
  const all = (field: "rejected" | "deadLettered") => ids.reduce((sum, id) => sum + read(id, field), 0);
  seen.totals = { lost, deadLettered: all("deadLettered"), refused: all("rejected") - answered };
  seen.failed = failed.size;
  return seen;
}

/**
 * What each source says of its answers by a tick, with those of that tick. A fault starts the count again in the very tick
 * it happens in: so one that is due then is put off by a tick.
 */
function answersBy(d: DiagramFile, simulation: Simulation, tick: number) {
  const at = tick * TICK;
  const seed = simulation.seed ?? 1;
  const run = createSimulationRun(
    d,
    {
      ...simulation,
      timeline: simulation.timeline?.map((step) =>
        step.action.do === "fault" && step.atMs === at ? { ...step, atMs: at + TICK } : step,
      ),
    },
    { seed, luck: createLuck(seed) },
  );
  for (let i = 0; i < tick; i++) run.step(TICK);
  const { nodes } = run.engine.snapshot();
  return (id: string) => nodes[id]?.latency ?? { samples: 0, p95: 0 };
}

/** A dead-letter queue, or another that nobody reads: it keeps what it gets, which is no backlog. */
const keeps = (d: DiagramFile, { id, stencil }: DiagramFile["nodes"][number]) =>
  ["queue", "topic", "stream"].includes(stencilRole(stencil)) && !d.edges.some((e) => e.from === id);

/**
 * The ticks at which more goes wrong than in the other run can make up for, a second sooner or later. How much can't be
 * made up for up to a tick is the worst of all stretches before it: what goes wrong only now in one, less what goes
 * wrong only in the other run in that stretch and a second around it, and the worst of what comes before that second.
 * Where that grows is trouble.
 */
function trouble(now: readonly number[], usual: readonly number[]): number[] {
  const more = now.map((all, i) => (i ? all - now[i - 1] - (usual[i] - usual[i - 1]) : 0));
  /** How much only the other run has up to and with each tick. */
  const spare = more.map(() => 0);
  more.forEach((n, i) => (spare[i] = (spare[i - 1] ?? 0) + (n < -ROUNDING ? -n : 0)));
  const only = more.flatMap((n, i) => (n > ROUNDING ? [i] : []));
  const worst: number[] = [];
  return only.filter((to, j) => {
    let most = worst[j - 1] ?? 0;
    let before = j;
    for (let i = j, sum = 0; i >= 0; i--) {
      sum += more[only[i]];
      while (before >= 0 && only[before] + SAME >= only[i] - SAME) before--;
      const around = spare[Math.min(spare.length - 1, to + SAME)] - (spare[only[i] - SAME - 1] ?? 0);
      most = Math.max(most, sum - around + (worst[before] ?? 0));
    }
    worst[j] = most;
    return most > (worst[j - 1] ?? 0) + ROUNDING;
  });
}

/**
 * Messages that one run still has on the way to a component where they had been in the other by a second before the end,
 * less the reverse.
 */
function heldUp(d: DiagramFile, now: Seen, usual: Seen, until: number): number {
  const next = (from: ReadonlySet<string>): ReadonlySet<string> => {
    const all = new Set([...from, ...d.edges.flatMap((e) => (from.has(e.from) ? [e.to] : []))]);
    return all.size > from.size ? next(all) : all;
  };
  const behind = (a: Seen, b: Seen) =>
    a.messages.filter((_, i) => {
      const can = a.left[i] && next(a.left[i]);
      return can && [...(b.handled[i] ?? [])].some(([id, at]) => at <= until && can.has(id) && !a.handled[i]?.has(id));
    }).length;
  return behind(now, usual) - behind(usual, now);
}

/** Ticks from coming back until it's all normal again, or that it isn't at the end, or that nobody can tell. */
function recovery(
  d: DiagramFile,
  now: Seen,
  usual: Seen,
  back: number,
  troubled: readonly number[],
): number | "never" | "unknown" {
  const end = now.waiting[d.nodes[0].id].length - 1;
  const bad = new Set(troubled.filter((at) => at > back));
  for (const node of d.nodes) {
    if (keeps(d, node)) continue;
    const [waits, normal] = [now.waiting[node.id], usual.waiting[node.id]];
    for (let i = back + 1; i <= end; i++) {
      if (waits[i] <= 3) continue;
      const normally = Math.max(...normal.slice(Math.max(0, i - SAME), i + SAME + 1));
      if (waits[i] - normally > Math.max(3, normally / 10)) bad.add(i);
    }
  }
  usual.done.forEach((due, message) => {
    for (let i = Math.max(back, due + SAME) + 1; i <= now.done[message]; i++) bad.add(i);
  });
  // What is still on its way isn't done yet, but that alone isn't trouble: others can be sooner instead.
  const certain = new Set(bad);
  usual.done.forEach((due, message) => {
    if (now.done[message] === undefined) for (let i = Math.max(back, due + SAME) + 1; i <= end; i++) bad.add(i);
  });
  const moments = [back, ...[...bad].sort((a, b) => a - b)];
  /** Not done at the end in one run, and in the other by a second before. */
  const late = (a: Seen, b: Seen) =>
    a.messages.filter((_, i) => a.done[i] === undefined && b.done[i] < end - SAME).length;
  const hasAny = (after: number, upTo: number) => [...certain].some((at) => at > after && at <= upTo);
  if (hasAny(end - SAME, end) && hasAny(end - 2 * SAME, end - SAME)) return "never";
  if (late(now, usual) > late(usual, now) || heldUp(d, now, usual, end - SAME) > 3) return "never";
  const last = moments.at(-1)!;
  // Calm for less than a second, or for less than it was once before it went wrong again, isn't over.
  const pauses = moments.slice(1).map((at, i) => at - moments[i]);
  return last === back ? 0 : end - last < Math.max(SAME, ...pauses) ? "unknown" : last - back;
}

/** A sheet's Markdown, read back. Components are called Q0Q, Q1Q and so on. */
function readBack(text: string) {
  const rows = text
    .replace(/\\(?=[^\w\s])/g, "")
    .split("\n")
    .filter((l) => l.startsWith("| "))
    .map((l) => l.slice(2).split(" | "));
  const value = (first: string) => rows.find(([label]) => label === first)?.[1].trim();
  const numbers = (s = "") => [...s.matchAll(/\d[\d,.]*/g)].map(([n]) => Number(n.replace(/,/g, "")));
  const components = (s = "") => [...s.matchAll(/Q(\d+)Q/g)].map(([, i]) => Number(i));
  const timed = (what: RegExp) =>
    rows.flatMap(([at, says]) => {
      const seconds = /^([\d.]+) s$/.exec(at)?.[1];
      return seconds && what.test(says) ? [{ tick: Math.round((Number(seconds) * 1000) / TICK), says }] : [];
    });
  return { value, numbers, components, timed, rows };
}

/** Everything a drill sheet, or the ranking's row, says about an outage that the judge doesn't find. */
export function disagreements(diagram: DiagramFile, target: OutageTarget, simulation?: string): string[] {
  const d: DiagramFile = {
    ...diagram,
    nodes: diagram.nodes.map((n, i) => ({ ...n, label: `Q${i}Q` })),
    groups: diagram.groups?.map((g) => ({ ...g, label: "Group" })),
  };
  const s = drillSource(d, target, { traffic: simulation ?? null });
  const { plan, outcome } = s;
  const sheet = readBack(toMarkdown(buildDrillSheet(s)));
  const start = plan.startMs / TICK;
  const back = start + OUTAGE;
  const usual = play(d, plan.simulation);
  const out = outageSimulation(plan, outcome);
  const now = play(d, out, {
    down: outcome.boundary?.down ?? (outcome.connection ? [] : [outcome.node]),
    cut: outcome.connection && outcome.node,
    from: start,
    usual,
  });
  const wrong: string[] = [];
  const same = (what: string, says: unknown, judged: unknown) => {
    if (JSON.stringify(says) !== JSON.stringify(judged))
      wrong.push(`${what}: says ${JSON.stringify(says)}, judged ${JSON.stringify(judged)}`);
  };

  // What it was played with: as many as were started at each, and nobody who started none.
  const sent = d.nodes
    .map(({ id }, i) => ({ i, count: now.scale * usual.messages.filter((m) => JSON.parse(m.kind)[0] === id).length }))
    .filter(({ count }) => count)
    .sort((a, b) => b.count - a.count);
  const text = toMarkdown(buildDrillSheet(s)).replace(/[\u2066-\u2069]/g, "");
  const traffic = /Traffic assumed: (.*?), in ([\d.]+) s/.exec(text);
  const named = [...(traffic?.[1] ?? "").matchAll(/([\d,]+) messages? from Q(\d+)Q/g)];
  const number = (of = "") => Number(of.replace(/,/g, ""));
  same(
    "what each source sent",
    named.map(([, count]) => number(count)),
    sent.slice(0, 3).map(({ count }) => count),
  );
  same(
    "what a source sent",
    named.filter(([, count, i]) => sent.find((of) => of.i === Number(i))?.count !== number(count)).length,
    0,
  );
  const others = /([\d,]+) messages? from \d+ other/.exec(traffic?.[1] ?? "")?.[1];
  const unnamed = sent.slice(3).reduce((sum, { count }) => sum + count, 0);
  same("what the others sent", number(others), unnamed);
  same("in how long", Number(traffic?.[2]), plan.simulation.durationMs! / 1000);

  // Who, and since when.
  const since = new Map<number, number[]>();
  const troubled: number[] = [];
  d.nodes.forEach(({ id }, i) => {
    const all = trouble(now.wrong[id], usual.wrong[id]);
    troubled.push(...all);
    if (!all.length) return;
    const first = shown(all[0] - start);
    since.set(first, [...(since.get(first) ?? []), i]);
  });
  const ordered = [...since].sort(([a], [b]) => a - b);
  const everybody = ordered.flatMap(([, who]) => who).sort((a, b) => a - b);
  same(
    "who has trouble",
    sheet.components(sheet.value("Who has trouble")).sort((a, b) => a - b),
    everybody,
  );
  const callers = outcome.callers.map((id) => d.nodes.findIndex((n) => n.id === id));
  same(
    "callers that had no trouble",
    callers.filter((i) => !everybody.includes(i)),
    [],
  );
  if (ordered.some(([tick]) => tick < 0)) wrong.push("trouble before the outage");
  const firsts = sheet.timed(/^First trouble/);
  const rest = sheet.timed(/^From here on/);
  same(
    "first trouble",
    [...firsts, ...rest].map(({ tick }) => tick),
    ordered.slice(0, firsts.length + rest.length).map(([tick]) => tick),
  );
  same("moments of trouble left out", !rest.length && firsts.length < ordered.length, false);
  for (const [i, { says }] of [...firsts, ...rest].entries()) {
    const then = i < firsts.length ? ordered[i]?.[1] : ordered.slice(i).flatMap(([, who]) => who);
    const listed = sheet.components(says);
    same(
      "named too soon, or too late",
      listed.filter((who) => !then?.includes(who)),
      [],
    );
    same(
      "how many at once",
      listed.length + (/(\d+) more/.exec(says) ? Number(/(\d+) more/.exec(says)![1]) : 0),
      then?.length,
    );
  }

  // Until when: the sheet and the ranking say the same, one of three things.
  const recovered = recovery(d, now, usual, back, troubled);
  const isKnown = typeof recovered === "number";
  const over = sheet.timed(/is back to normal( at once)?$/).filter(({ says }) => !says.includes("can't tell"));
  const ends = (what: RegExp) => sheet.timed(what).length;
  same(
    "back to normal",
    over.map(({ tick }) => tick - OUTAGE),
    isKnown ? [shown(recovered)] : [],
  );
  same("not back to normal", ends(/Not back to normal/), recovered === "never" ? 1 : 0);
  same("can't tell", ends(/can't tell/), recovered === "unknown" ? 1 : 0);
  same(
    "the ranking's recovery",
    outcome.recoveredMs,
    isKnown ? shown(recovered) * TICK : recovered === "never" ? null : recovered,
  );

  // In the order in which it happens.
  const last = troubled.length ? shown(Math.max(...troubled) - start) : undefined;
  same("last trouble", s.moments.lastMs, last === undefined ? undefined : last * TICK);
  const moments = [0, ...firsts.map(({ tick }) => tick), ...(last === undefined ? [] : [last])];
  const order = [...moments, ...over.map(({ tick }) => tick)];
  same(
    "the order of the moments",
    order,
    [...order].sort((a, b) => a - b),
  );

  // How much: in all, over normal.
  const real = (dots: number) => (dots > ROUNDING ? Math.max(1, Math.round(dots * now.scale)) : 0);
  // Every attempt that failed is counted here. Which of them are lost messages is tested in src/checks/outageTries.test.ts:
  // no more than had one, and where none are, the attempts are what the ranking and the sheet say.
  const { lost, attempts = 0 } = outcome;
  const { usual: anyway } = s.moments;
  const failed = [real(now.totals.lost - usual.totals.lost), real(usual.totals.lost)];
  same("more messages lost than had an attempt that failed", lost > real(now.failed), false);
  if (!lost) same("the ranking's attempts that failed", attempts, failed[0]);
  if (!anyway.lost) same("the attempts that fail anyway", anyway.attempts ?? 0, failed[1]);
  const onlyTries = !lost && !anyway.lost && !!(attempts || anyway.attempts);
  const [more, before] = onlyTries ? failed : [lost, anyway.lost];
  same(
    "messages lost",
    sheet.numbers(sheet.value(onlyTries ? "Attempts that failed" : "Messages lost")),
    before ? (more ? [more, before] : [before]) : [more],
  );
  for (const [key, label] of [
    ["deadLettered", "Messages set aside in a dead-letter queue"],
    ["refused", "Messages turned away by a limit"],
  ] as const) {
    const [more, before] = [real(now.totals[key] - usual.totals[key]), real(usual.totals[key])];
    same(`the ranking's ${key}`, outcome[key], more);
    if (more) same(label, sheet.numbers(sheet.value(label)), before ? [more, before] : [more]);
    else same(label, sheet.value(label), undefined);
  }

  // How many are still on their way at the end: only where it isn't back to normal, as some always are.
  const open = (of: Seen) => of.messages.filter((_, i) => of.done[i] === undefined).length;
  const [left, usually] = [real(open(now) - open(usual)), real(open(usual))];
  same(
    "still on their way",
    sheet.numbers(sheet.value("Messages still on their way at the end")),
    isKnown ? [] : [left, usually].filter(Boolean),
  );

  // Who answers from a fallback, and how many requests more.
  const stoodIn = d.nodes.flatMap(({ id }, i) => {
    const [more, calls] = (["requests", "calls"] as const).map((of) => now.stoodIn[id][of] - usual.stoodIn[id][of]);
    return calls > ROUNDING && more > ROUNDING ? [[i, real(more)]] : [];
  });
  const answering = sheet.value("Who answers from a fallback") ?? "";
  same("who answers from a fallback", sheet.numbers(answering.replace(/Q(\d+)Q/g, "$1")), stoodIn.flat());

  // How much waits where, and when it's most: the four where that is furthest from normal, or fewer.
  const fullest = sheet.timed(/^Most waiting/);
  for (const { tick, says } of fullest) {
    const all = now.waiting[d.nodes[sheet.components(says)[0]].id].slice(start + 1);
    same(`when most wait: ${says}`, tick, shown(all.indexOf(Math.max(...all)) + 1));
  }
  /** How many more wait at their fullest. What is under a tenth of the most isn't on the sheet, unless it's still there. */
  const extra = d.nodes.map((node) => {
    const [most, normally] = [now, usual].map((of) => Math.max(...of.waiting[node.id].slice(start + 1)));
    return keeps(d, node) || most - normally <= Math.max(3, normally / 10) ? 0 : most - normally;
  });
  const isLeft = (id: string) => {
    const [most, normally] = [now, usual].map((of) => of.waiting[id].at(-1)!);
    return most - normally > Math.max(3, normally / 10);
  };
  const piles = d.nodes.filter((_, i) => sheet.value(`Messages waiting at Q${i}Q`) !== undefined);
  same("moments when most wait", fullest.length, Math.min(4, piles.length));
  d.nodes.forEach((node, i) => {
    const { id } = node;
    const says = sheet.value(`Messages waiting at Q${i}Q`);
    const [most, normally] = [now, usual].map((of) => Math.max(...of.waiting[id].slice(start + 1)));
    if (!extra[i] || (extra[i] * 10 < Math.max(...extra) && !isLeft(id))) same(`waiting at ${id}`, says, undefined);
    else same(`waiting at ${id}`, sheet.numbers(says), normally ? [real(most), real(normally)] : [real(most)]);
  });

  // How long answers take, before and during.
  const label = sheet.rows.find(([first]) => /^95 of 100/.test(first));
  const answers = [answersBy(d, out, start), answersBy(d, out, back)];
  const told = d.nodes.flatMap(({ id, stencil }, i) => {
    const [before, during] = answers.map((of) => of(id));
    const enough = before.samples >= 20 && during.samples >= 20 && stencilRole(stencil) === "source";
    return enough ? [{ i, before: Math.round(before.p95), during: Math.round(during.p95) }] : [];
  });
  const slowest = Math.max(...told.map((t) => t.during));
  if (!told.length) same("how long answers take", label, undefined);
  else {
    const one = told.find((t) => t.i === sheet.components(label?.[0])[0]);
    same("how long answers take", sheet.numbers(label?.[1]), one && [one.before, one.during]);
    same("the slowest answers", one?.during, slowest);
  }
  return wrong;
}
