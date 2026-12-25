import { isBroker, type Call, type Edge, type Message, type Node, type Work } from "./engine/model";
import { fallbackDelay } from "./fallback";
import type { Family } from "./lineage";
import { latencyBucket } from "./latency";
import { STEP } from "./timing";

// Where the time of real calls went. The engine tells a CallPaths what happens to every message and call it handles
// (EngineOptions.paths, compiled only into the worker that uses it: luck.ts). When a call ends whose time falls where
// the asked percentile does, its whole time is split into parts by walking back from its end along whatever it was
// waiting for then: the call that answered last, before that the one this one waited for, down to the start. Each
// moment belongs to exactly one part, so the parts add up to the time the engine measured. docs/SIMULATION.md.

export type PartKind =
  | "queue" // waiting for a turn at `node`
  | "work" // `node` handling it
  | "connection" // waiting for a free connection of the pool on `edge`
  | "there" // the request on its way over `edge`
  | "back" // the reply on its way back over `edge`
  | "unanswered" // nobody answers on `edge`: the link is cut
  | "tries" // calls over `edge` that failed, and the pauses before trying again
  | "attempts" // `node` failed to handle it and started again, with the pauses between
  | "fallback" // the caller's own fallback for `edge`
  | "broker" // waiting in the queue or topic `node`
  | "other"; // can't be given to a step: see OtherReason

/**
 * Why time belongs to nothing in the design. `step`: the simulator moves in steps of 10 ms, so what arrives in one is
 * often taken up in the next. `paused`: `node` was paused. `unknown`: nothing here says what it was; no design is known
 * to cause it, and the parts still add up.
 */
export type OtherReason = "paused" | "step" | "unknown";

export interface PathPart {
  kind: PartKind;
  node?: string;
  edge?: string;
  reason?: OtherReason;
  ms: number;
}

/** The calls near a percentile, and what their time consisted of on average. The parts add up to `meanMs`. */
export interface PathReport {
  /** Calls, from the request to its answer; or messages, from their start until the component handled them. */
  how: "answer" | "path";
  /** Simulated calls followed: all whose time falls in the percentile's own bucket (latency.ts). */
  calls: number;
  fromMs: number;
  toMs: number;
  meanMs: number;
  /** In the order the time passed. */
  parts: PathPart[];
  /** Some of them waited for calls made at the same time, of which only the one that answered last is in `parts`. */
  together?: true;
}

type StayState = "queue" | "work" | "pause" | "calls" | "shared" | "over";
interface StayMark {
  at: number;
  state: StayState;
  join?: Join;
  /** shared: the fetch it waits for, which another request may have started. */
  stay?: Stay;
  /** queue: how often its component had given out turns when it began to wait (CallPaths.turn). */
  turns?: number;
  /** queue: it was passed over at least once, so it really waited for a turn. */
  waited?: boolean;
}
/** One message's time at one component, from its arrival. */
interface Stay {
  node: string;
  broker: boolean;
  from: number;
  /** What the message had travelled when it arrived. Travel isn't part of an asynchronous path's time. */
  travelMs: number;
  marks: StayMark[];
  /** The delivery failed: the time here is an attempt's. */
  failed?: true;
}
type BranchState = "connection" | "there" | "callee" | "back" | "unanswered" | "tries" | "fallback" | "shared";
interface Branch {
  edge: string;
  /** The connection's own network delay, each way. */
  delayMs: number;
  /** What the caller's own fallback takes. */
  fallbackMs: number;
  /** shared: `join` is the wait of `node`, which makes the call. */
  marks: { at: number; state: BranchState; stay?: Stay; join?: Join; node?: string }[];
  settled?: number;
}
interface Join {
  from: number;
  end?: number;
  branches: Map<string, Branch>;
}
interface Lifetime {
  /** The message this one is a copy of, and since when. */
  parent?: number;
  at: number;
  stays: Stay[];
}

/** A part without its length. */
type Of = Omit<PathPart, "ms">;
interface Span {
  from: number;
  to: number;
}
/** What the walks below know and collect. They run backwards, from the end of a call to its start. */
interface Walk {
  add: (of: Of, ms: number) => void;
  /** When a component was paused, in order. */
  pauses: (node: string) => readonly Span[];
  /** How often a component has given out turns. */
  turns: (node: string) => number;
  together?: true;
}

const EPS = 1e-6;
/** Shared fetches can wait for each other in long chains; the walk stops following them here. */
const MAX_DEPTH = 64;

/** Time at `node`, whose pauses are nobody's work and nobody's wait for a turn. */
function spend(walk: Walk, node: string, from: number, to: number, of: (ms: number) => Of): void {
  const pauses = walk.pauses(node);
  let cur = to;
  for (let i = pauses.length - 1; i >= 0 && cur - from > EPS; i--) {
    const a = Math.max(from, pauses[i].from);
    const b = Math.min(cur, pauses[i].to);
    if (b - a <= EPS) continue;
    if (cur - b > EPS) walk.add(of(cur - b), cur - b);
    walk.add({ kind: "other", node, reason: "paused" }, b - a);
    cur = a;
  }
  if (cur - from > EPS) walk.add(of(cur - from), cur - from);
}

/** Time at `node` that none of its marks explains. */
const gap = (walk: Walk, node: string, from: number, to: number): void =>
  spend(walk, node, from, to, (ms) =>
    ms <= STEP + EPS ? { kind: "other", reason: "step" } : { kind: "other", node, reason: "unknown" },
  );

function walkStay(stay: Stay, from: number, to: number, walk: Walk, depth: number): void {
  const { marks, node } = stay;
  // Everything before the last pause between two attempts was an attempt that failed.
  let restart = 0;
  marks.forEach((mark, i) => {
    if (mark.state === "pause" && mark.at < to - EPS) restart = i + 1;
  });
  const tried = restart ? Math.min(to, marks[restart]?.at ?? to) : from;
  for (let i = marks.length - 1; i >= restart; i--) {
    const { state, at, join, stay: other } = marks[i];
    const a = Math.max(from, tried, at);
    const b = Math.min(to, marks[i + 1]?.at ?? to);
    if (b - a <= EPS) continue;
    if (state === "calls" && join && depth < MAX_DEPTH) walkJoin(join, a, b, node, walk, depth + 1);
    else if (state === "shared" && other && depth < MAX_DEPTH) walkShared(other, a, b, node, walk, depth + 1);
    else if (state === "work") spend(walk, node, a, b, () => ({ kind: "work", node }));
    else if (state === "queue") {
      const waited = marks[i].waited ?? walk.turns(node) > marks[i].turns!;
      spend(walk, node, a, b, (ms) =>
        waited || ms > STEP + EPS ? { kind: "queue", node } : { kind: "other", reason: "step" },
      );
    } else gap(walk, node, a, b);
  }
  if (restart) spend(walk, node, from, tried, () => ({ kind: "attempts", node }));
  else gap(walk, node, from, stay.from);
}

/** A shared fetch, from when it began: until then its readers had only just joined. */
function walkShared(fetch: Stay, from: number, to: number, node: string, walk: Walk, depth: number): void {
  const start = Math.min(to, Math.max(from, fetch.from));
  if (to - start > EPS) walkStay(fetch, start, to, walk, depth);
  gap(walk, node, from, start);
}

/** The calls `node` waits for. */
function walkJoin(join: Join, from: number, to: number, node: string, walk: Walk, depth: number): void {
  const left = new Set(join.branches.values());
  let cur = to;
  while (cur - from > EPS) {
    let next: Branch | undefined;
    let settled = -Infinity;
    for (const branch of left) {
      const start = branch.marks[0]?.at ?? Infinity;
      if (start >= cur - EPS) continue;
      const end = branch.settled ?? Infinity;
      // The one that ended exactly now is what this moment waited for. Else the last still open, else the last to end.
      const rank = Math.abs(end - cur) <= EPS ? Infinity : end === Infinity ? Number.MAX_VALUE : end;
      if (!next || rank > settled) [next, settled] = [branch, rank];
    }
    if (!next) break;
    left.delete(next);
    const end = Math.min(cur, next.settled ?? cur);
    gap(walk, node, end, cur);
    const start = Math.max(from, next.marks[0].at);
    for (const other of left)
      if ((other.marks[0]?.at ?? Infinity) < end - EPS && (other.settled ?? Infinity) > start + EPS)
        walk.together = true;
    walkBranch(next, start, Math.max(start, end), node, walk, depth);
    cur = start;
  }
  gap(walk, node, from, cur);
}

/** One call `caller` made. */
function walkBranch(branch: Branch, from: number, to: number, caller: string, walk: Walk, depth: number): void {
  const { marks, edge, delayMs, fallbackMs } = branch;
  let first = 0;
  marks.forEach((mark, i) => {
    // A pause runs until the next try leaves. A fallback starts where the last failed try ended, and can take no time.
    if (mark.state === "tries" && mark.at < to - EPS) first = i + 1;
    else if (mark.state === "fallback" && mark.at <= to + EPS) first = i;
  });
  const tried = first ? Math.min(to, marks[first]?.at ?? to) : from;
  for (let i = marks.length - 1; i >= first; i--) {
    const { state, at, stay, join, node } = marks[i];
    const a = Math.max(from, tried, at);
    const b = Math.min(to, marks[i + 1]?.at ?? to);
    if (b - a <= EPS) continue;
    if (state === "callee" && stay && depth < MAX_DEPTH) walkStay(stay, a, b, walk, depth + 1);
    else if (state === "shared" && join && depth < MAX_DEPTH) walkJoin(join, a, b, node!, walk, depth + 1);
    else if (state === "callee" || state === "shared") gap(walk, caller, a, b);
    else {
      // What's due arrives in the simulator's next step.
      const due = state === "there" || state === "back" ? delayMs : state === "fallback" ? fallbackMs : b - a;
      const over = b - a - due;
      const late = over > EPS && over <= STEP + EPS ? over : 0;
      if (late) walk.add({ kind: "other", reason: "step" }, late);
      // A paused caller can't use its fallback. Nothing else on the way waits for the caller.
      if (state === "fallback") spend(walk, caller, a, b - late, () => ({ kind: state, edge }));
      else if (b - a - late > EPS) walk.add({ kind: state, edge }, b - a - late);
    }
  }
  if (first && tried - from > EPS) walk.add({ kind: "tries", edge }, tried - from);
}

/** What the asked budgets are about: a component, and the percentile the run on screen measured there. */
export interface PathTarget {
  node: string;
  ms: number;
}

interface Tally {
  calls: number;
  from: number;
  to: number;
  sum: number;
  parts: Map<string, PathPart & { order: number }>;
  together?: true;
}

/** Whether `message` is `call`'s try now: one it gave up on can still arrive after the next has left. */
function current(call: Call, edge: Edge, message: Message): boolean {
  const { attempt } = call.branches.get(edge.id) ?? {};
  // Without retries nothing counts the tries, and the message can carry the number of a call further up.
  return attempt === undefined || attempt === message.callAttempt;
}

export class CallPaths {
  #stays = new WeakMap<Work, Stay>();
  #joins = new WeakMap<Call, Join>();
  #lifetimes = new WeakMap<Family, Map<number, Lifetime>>();
  #tallies = new Map<string, Tally>();
  #buckets = new Map<string, Set<number>>();
  #pauses = new Map<string, Span[]>();
  #turns = new Map<string, number>();

  constructor(
    targets: readonly PathTarget[],
    /** Tests: every followed call, with what the engine measured and its own parts. */
    private readonly each?: (node: string, ms: number, parts: PathPart[], how: "answer" | "path") => void,
  ) {
    for (const { node, ms } of targets) {
      const buckets = this.#buckets.get(node) ?? new Set();
      this.#buckets.set(node, buckets.add(latencyBucket(ms)));
    }
  }

  /** The engine measures from here on (a drill's fault): calls that ended before don't count. Open ones go on. */
  reset(): void {
    this.#tallies.clear();
  }

  /** A component was paused, or goes on. */
  status(node: Node, at: number): void {
    const pauses = this.#pauses.get(node.id) ?? [];
    this.#pauses.set(node.id, pauses);
    const last = pauses.at(-1);
    if (node.status === "paused") pauses.push({ from: at, to: Infinity });
    else if (last?.to === Infinity) last.to = at;
  }

  /** The component has given out the turns it had: what still waits was passed over. */
  turn(node: Node): void {
    if (node.status === "up") this.#turns.set(node.id, this.#turnsOf(node.id) + 1);
  }

  #turnsOf(node: string): number {
    return this.#turns.get(node) ?? 0;
  }

  #push(stay: Stay, mark: StayMark): void {
    const last = stay.marks.at(-1);
    const turns = this.#turnsOf(stay.node);
    if (last?.state === "queue") last.waited = turns > last.turns!;
    if (mark.state === "queue") mark.turns = turns;
    stay.marks.push(mark);
  }

  #life(message: Message, at: number): Lifetime {
    let family = this.#lifetimes.get(message.family);
    if (!family) this.#lifetimes.set(message.family, (family = new Map()));
    let life = family.get(message.id);
    if (!life) family.set(message.id, (life = { at, stays: [] }));
    return life;
  }

  #stay(node: Node, work: Work, at: number): Stay {
    let stay = this.#stays.get(work);
    if (!stay) {
      stay = {
        node: node.id,
        broker: isBroker(node),
        from: at,
        travelMs: work.message.travelMs,
        marks: [],
      };
      this.#push(stay, { at, state: "queue" });
      this.#stays.set(work, stay);
      this.#life(work.message, at).stays.push(stay);
    }
    return stay;
  }

  /** `message` is a new copy of `parent`. */
  copied(message: Message, parent: number, at: number): void {
    this.#life(message, at).parent = parent;
  }

  /** Work reached its component; `call` is the one that waits for it, if any. */
  arrived(node: Node, work: Work, call: Call | undefined, at: number): void {
    const stay = this.#stay(node, work, at);
    const branch = call && work.via && this.#joins.get(call)?.branches.get(work.via.id);
    if (!branch || branch.settled !== undefined || branch.marks.at(-1)?.state !== "there") return;
    if (!current(call, work.via!, work.message)) return;
    branch.marks.push({ at, state: "callee", stay });
  }

  mark(node: Node, work: Work, state: Exclude<StayState, "calls" | "shared">, at: number): void {
    const stay = this.#stay(node, work, at);
    const last = stay.marks.at(-1)!;
    if (last.state === state || last.state === "over") return;
    this.#push(stay, { at, state });
  }

  /** The delivery failed: it goes back to its broker. */
  failed(node: Node, work: Work, at: number): void {
    this.#stay(node, work, at).failed = true;
    this.mark(node, work, "over", at);
  }

  /** `work` waits for `fetch`, which another request may have started. */
  shares(node: Node, work: Work, fetch: Work, at: number): void {
    this.#push(this.#stay(node, work, at), { at, state: "shared", stay: this.#stay(node, fetch, at) });
  }

  called(node: Node, call: Call, at: number): void {
    const join: Join = { from: at, branches: new Map() };
    this.#joins.set(call, join);
    this.#push(this.#stay(node, call.work, at), { at, state: "calls", join });
  }

  branch(call: Call, edge: Edge, state: Exclude<BranchState, "callee" | "shared">, at: number): void {
    const join = this.#joins.get(call);
    if (!join || join.end !== undefined) return;
    let branch = join.branches.get(edge.id);
    if (!branch) {
      const { id, networkDelayMs: delayMs, fallback } = edge;
      branch = { edge: id, delayMs, fallbackMs: fallback ? fallbackDelay(fallback) : 0, marks: [] };
      join.branches.set(id, branch);
    }
    if (branch.settled === undefined) branch.marks.push({ at, state });
  }

  /** The branch waits for the fetch another call already makes. */
  leases(call: Call, edge: Edge, owner: Call | undefined, at: number): void {
    this.branch(call, edge, "connection", at);
    const mark = this.#joins.get(call)?.branches.get(edge.id)?.marks.at(-1);
    if (mark) Object.assign(mark, { state: "shared", join: owner && this.#joins.get(owner), node: owner?.node.id });
  }

  /** The request was lost on a cut link. */
  lost(call: Call | undefined, edge: Edge, message: Message, at: number): void {
    if (call && current(call, edge, message)) this.branch(call, edge, "unanswered", at);
  }

  /** Its reply left, or never will (`cut`). */
  answered(work: Work, call: Call | undefined, cut: boolean, at: number): void {
    const branch = call && this.#joins.get(call)?.branches.get(work.via!.id);
    const last = branch?.marks.at(-1);
    if (branch && branch.settled === undefined && last?.state === "callee" && last.stay === this.#stays.get(work))
      branch.marks.push({ at, state: cut ? "unanswered" : "back" });
  }

  settled(call: Call, edge: Edge, at: number): void {
    const branch = this.#joins.get(call)?.branches.get(edge.id);
    if (branch) branch.settled ??= at;
  }

  joined(call: Call, at: number): void {
    const join = this.#joins.get(call);
    if (!join || join.end !== undefined) return;
    join.end = at;
    this.#push(this.#stay(call.node, call.work, at), { at, state: "queue" });
  }

  /** The engine measured `ms` for a call that ended at `to`: a source's call, or a component's answer. */
  answer(node: Node, work: Work, call: Call | undefined, ms: number, to: number): void {
    if (!this.#wants(node.id, ms)) return;
    this.#tally(node.id, ms, "answer", (walk) => {
      const join = call && this.#joins.get(call);
      if (join) walkJoin(join, to - ms, to, node.id, walk, 0);
      else walkStay(this.#stay(node, work, to), to - ms, to, walk, 0);
    });
  }

  /** The engine measured `ms` from a message's birth until `node` handled it, its travel left out. */
  path(node: Node, message: Message, ms: number, to: number): void {
    if (!this.#wants(node.id, ms)) return;
    this.#tally(node.id, ms, "path", (walk) => {
      const family = this.#lifetimes.get(message.family);
      const stays: Stay[] = [];
      let until = to;
      for (let id: number | undefined = message.id; id !== undefined;) {
        const life: Lifetime | undefined = family?.get(id);
        if (!life) break;
        for (const stay of life.stays) if (stay.from <= until + EPS) stays.push(stay);
        until = life.at;
        id = life.parent;
      }
      stays.sort((a, b) => b.from - a.from);
      let cur = to;
      let travelled = message.travelMs;
      for (const stay of stays) {
        // Between leaving here and arriving there: travel, which isn't counted, and waiting in a broker.
        const over = stay.marks.at(-1)!;
        const left = Math.min(cur, over.state === "over" ? over.at : cur);
        // A copy goes its own way: what became of this one later says nothing about it.
        const failed = stay.failed && over.at <= cur + EPS;
        const waited = cur - left - (travelled - stay.travelMs);
        const { node: id } = stay;
        if (waited > EPS)
          if (failed) walk.add({ kind: "attempts", node: id }, waited);
          else if (stay.broker) spend(walk, id, left, left + waited, () => ({ kind: "broker", node: id }));
          else gap(walk, id, left, left + waited);
        const from = Math.min(left, stay.from);
        if (failed) spend(walk, id, from, left, () => ({ kind: "attempts", node: id }));
        else if (stay.broker) spend(walk, id, from, left, () => ({ kind: "broker", node: id }));
        else if (left - from > EPS) walkStay(stay, from, left, walk, 0);
        cur = from;
        travelled = stay.travelMs;
      }
    });
  }

  #wants(node: string, ms: number): boolean {
    return !!this.each || !!this.#buckets.get(node)?.has(latencyBucket(ms));
  }

  #tally(node: string, ms: number, how: "answer" | "path", follow: (walk: Walk) => void): void {
    const parts: PathPart[] = [];
    const walk: Walk = {
      add: (of, part) => parts.push({ ...of, ms: part }),
      pauses: (id) => this.#pauses.get(id) ?? [],
      turns: (id) => this.#turnsOf(id),
    };
    follow(walk);
    parts.reverse();
    this.each?.(node, ms, parts, how);
    const key = JSON.stringify([node, how, latencyBucket(ms)]);
    let tally = this.#tallies.get(key);
    if (!tally) this.#tallies.set(key, (tally = { calls: 0, from: Infinity, to: 0, sum: 0, parts: new Map() }));
    tally.calls++;
    tally.from = Math.min(tally.from, ms);
    tally.to = Math.max(tally.to, ms);
    tally.sum += ms;
    tally.together ||= walk.together;
    parts.forEach((part, i) => {
      const id = JSON.stringify([part.kind, part.node, part.edge, part.reason]);
      const known = tally.parts.get(id);
      const order = (i + 1) / (parts.length + 1);
      if (known) {
        known.ms += part.ms;
        known.order += order * part.ms;
      } else tally.parts.set(id, { ...part, order: order * part.ms });
    });
  }

  /** What the calls near `target` consisted of; undefined when none ended there. */
  report({ node, ms }: PathTarget): PathReport | undefined {
    const at = (how: string) => this.#tallies.get(JSON.stringify([node, how, latencyBucket(ms)]));
    // As the readouts choose (engine/readouts.ts): a component that answers calls is measured by its answers.
    const answers = at("answer");
    const tally = answers ?? at("path");
    if (!tally) return undefined;
    const { calls } = tally;
    return {
      how: answers ? "answer" : "path",
      calls,
      fromMs: tally.from,
      toMs: tally.to,
      meanMs: tally.sum / calls,
      parts: [...tally.parts.values()]
        .sort((a, b) => a.order / a.ms - b.order / b.ms)
        .map(({ order: _order, ms: total, ...part }) => ({ ...part, ms: total / calls })),
      ...(tally.together && { together: true }),
    };
  }
}
