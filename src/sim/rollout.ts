import type { DeployFault } from "../model/faults";
import { DEPLOY_DEFAULTS, deployKind } from "../model/deploy";
import type { DrillWindow } from "./drillReport";
import type { Node, Work } from "./engine/model";
import { beginWatch, createPace, inHand, slice, timed, tooSlow, type Pace, type Slower } from "./rolloutPace";

// A new version of a component going out (docs/research/deployments.md): two versions side by side on one node, and
// what replaces what, when. It comes with the scaling policies (./scalingRuntime.ts), so only a run that needs it has
// it; the engine keeps the state on the node, and with it in its checkpoints. No random numbers anywhere in here.

/** One version of a component's code. Work points at the one that handles it. */
export interface Version {
  factor: number;
  rate: number;
  /** Dots it finished, and how many of those it failed. */
  served: number;
  failed: number;
}
const OLD = 0;
const NEW = 1;
type Side = 0 | 1;

export type RolloutPhase = "canary" | "rolling" | "standby" | "watching" | "undoing" | "done" | "undone";
/** Why it was rolled back by itself, when that wasn't its errors. */
export type RolloutCause = "slow" | "stuck";
export interface Rollout {
  fault: DeployFault;
  /** No instances to replace: only traffic moves. */
  traffic: boolean;
  versions: [Version, Version];
  ready: [number, number];
  /** `from`: when they were started, for a deadline. */
  starts: { at: number; count: number; side: Side; from?: number }[];
  phase: RolloutPhase;
  /** Runs only while the component could run: an outage or a pause holds the rollout. */
  clock: number;
  /** On that clock: when the new version first took requests, and when watching it began. */
  servedAt?: number;
  watchedFrom?: number;
  /** A canary's step (the first is 0), and when that one had its share. */
  step?: number;
  stepAt?: number;
  /** All its work so far came from a queue, which knows no shares: a canary gets it by instance. */
  pulled?: boolean;
  /** How long both versions take: only with a limit for it. */
  pace?: Pace;
  cause?: RolloutCause;
  slower?: Slower;
  /** The new version's exact share of requests, where something shares them out. Absent: by instance. */
  weight?: number;
  credit: number;
  /** Instances taking work while the rollout decides how many; absent once it has ended. */
  serving?: number;
  /** Nothing is ready: the component is down until something is. */
  gap?: true;
  /** What the event log has still to say about it. */
  said: string[];
  /** Dots the component had failed when it began, and, once it ended, those of them the new version never had. */
  failedFrom: number;
  others?: number;
  /** Simulated time, for the story. */
  startedAt: number;
  noticedAt?: number;
  undoneAt?: number;
  endedAt?: number;
}

/** What a deployment's readout and its drill report both say about how it was judged. */
export interface Judged {
  /** Why it was rolled back by itself, when that wasn't its errors, and how much slower it was then. */
  cause?: RolloutCause;
  slower?: Slower;
  /** It is out, has a limit for being slow, and never had enough requests to be judged by it. */
  unjudged?: true;
}
export interface RolloutReadout extends Judged {
  strategy: DeployFault["strategy"];
  phase: RolloutPhase;
  /** Ready instances of each version, and new ones on their way. Zero for a component without instances. */
  old: number;
  fresh: number;
  starting: number;
  /** The new version's share of requests now, 0 to 1. */
  share: number;
  /** Requests the new version finished, and how many of those failed: dots in the engine, real requests in a real frame. */
  served: number;
  failed: number;
  /** Requests the component failed while it lasted that the new version never had, in the same units. */
  others: number;
  /** Nothing runs, and nothing but the rollout keeps it so. */
  gap?: true;
  /** A canary of several steps: which one it is at, from 1, and how many there are. */
  step?: { at: number; of: number };
  /** It is out, and slower or failing: nobody rolled it back. */
  bad?: true;
  startedAt: number;
  noticedAt?: number;
  undoneAt?: number;
  endedAt?: number;
}

const ended = (r: Rollout) => r.phase === "done" || r.phase === "undone";
const isBad = (v: Version) => v.rate > 0 || v.factor > 1;
const share = (r: Rollout, instances = false): number =>
  r.phase === "done"
    ? 1
    : r.phase === "undone"
      ? 0
      : r.weight !== undefined && !instances
        ? r.weight
        : r.ready[NEW] / (r.ready[OLD] + r.ready[NEW] || 1);

/** Whether a canary's share is one of instances, not of requests, for work that was `pulled` from a queue. */
const byInstance = (r: Rollout, pulled = false) => r.phase === "canary" && !r.traffic && pulled;
const judged = (r: Rollout): Judged => ({
  ...(r.cause && { cause: r.cause }),
  ...(r.slower && { slower: r.slower }),
  ...(r.phase === "done" && r.pace && !r.pace.judged && { unjudged: true as const }),
});

/** Starts a deployment on `node`. One already under way ends here: the version that serves more is the old one now. */
function deploy(node: Node, fault: DeployFault, now: number, responses: Node["responseLatency"]): void {
  const previous = node.rollout;
  const before = previous?.versions[share(previous) >= 0.5 ? NEW : OLD];
  const traffic = deployKind(node.stencil, node.role) === "traffic";
  node.rollout = {
    fault,
    traffic,
    versions: [
      { factor: before?.factor ?? 1, rate: before?.rate ?? 0, served: 0, failed: 0 },
      { factor: fault.factor ?? 1, rate: fault.rate ?? 0, served: 0, failed: 0 },
    ],
    ready: [previous?.gap ? 0 : node.replicas, 0],
    starts: [],
    phase: fault.strategy === "canary" ? "canary" : fault.strategy === "blue-green" || traffic ? "standby" : "rolling",
    clock: 0,
    ...(fault.strategy === "rolling" || fault.strategy === "all-at-once" ? {} : { weight: 0 }),
    ...(traffic ? { weight: 0 } : {}),
    credit: 0,
    ...(fault.rollbackSlower !== undefined && { pace: createPace(node, responses) }),
    ...(previous?.gap ? { gap: true as const } : {}),
    said: ["new version going out"],
    failedFrom: node.failed,
    startedAt: now,
  };
}

/**
 * Back to the old version: at once where it still stands at full size, or the way the new one went out. `count`: the
 * instances there are, which may have changed since the new version was out.
 */
function undo(r: Rollout, now: number, count = r.ready[NEW]): void {
  if (r.phase === "undoing" || r.phase === "undone") return;
  r.starts = [];
  if (r.phase === "done") r.ready = [0, count];
  // Undone on the tick it started, nothing has stopped or started yet. After a gap the old version still has to start.
  if (
    r.traffic ||
    (!r.clock && r.ready[OLD]) ||
    r.phase === "canary" ||
    (r.fault.strategy === "blue-green" && r.phase !== "done")
  ) {
    r.ready[NEW] = 0;
    finish(r, "undone", now);
    return;
  }
  if (r.noticedAt !== now) r.said.push("rolling back");
  r.phase = "undoing";
  r.weight = undefined;
  r.endedAt = undefined;
}

function finish(r: Rollout, phase: "done" | "undone", now: number) {
  r.phase = phase;
  r.weight = undefined;
  r.starts = [];
  r.endedAt = now;
  if (phase === "undone") r.undoneAt = now;
  r.said.push(phase === "done" ? "new version out" : "old version back");
}

const starting = (r: Rollout, side: Side) => r.starts.reduce((sum, s) => sum + (s.side === side ? s.count : 0), 0);
function cancel(r: Rollout, side: Side, count: number): number {
  for (let i = r.starts.length - 1; i >= 0 && count > 0; i--) {
    const s = r.starts[i];
    if (s.side !== side) continue;
    const n = Math.min(count, s.count);
    s.count -= n;
    count -= n;
  }
  r.starts = r.starts.filter((s) => s.count);
  return count;
}
/** Failures of the component that the new version never had. They stop counting when the deployment is over. */
const others = (node: Node, r: Rollout) => r.others ?? node.failed - r.failedFrom - r.versions[NEW].failed;
function settle(node: Node, r: Rollout) {
  if (ended(r) && !(r.phase === "done" && isBad(r.versions[NEW]))) r.others = others(node, r);
}

function start(r: Rollout, side: Side, count: number, startMs: number) {
  const { neverReady, deadlineMs } = r.fault;
  r.starts.push({
    at: side === NEW && neverReady ? Infinity : r.clock + startMs,
    count,
    side,
    ...(side === NEW && deadlineMs !== undefined && { from: r.clock }),
  });
}

/** Starts or stops instances of one version until `wanted` are there or on their way. */
function converge(r: Rollout, side: Side, wanted: number, startMs: number) {
  const missing = wanted - r.ready[side] - starting(r, side);
  if (missing > 0) start(r, side, missing, startMs);
  else if (missing < 0) r.ready[side] -= cancel(r, side, -missing);
}

/** Kubernetes' rolling update from the other version to `side`; all at once is the same with everything unavailable. */
function roll(r: Rollout, side: Side, wanted: number, startMs: number): boolean {
  const other = (1 - side) as Side;
  const all = r.fault.strategy === "all-at-once";
  const surge = all ? 0 : Math.ceil((wanted * (r.fault.surge ?? DEPLOY_DEFAULTS.surge)) / 100 - 1e-9);
  let missing = all ? wanted : Math.floor((wanted * (r.fault.unavailable ?? DEPLOY_DEFAULTS.unavailable)) / 100 + 1e-9);
  if (!surge && !missing) missing = 1;
  cancel(r, other, Infinity);
  for (let pass = 0; pass < 2; pass++) {
    const own = r.ready[side] + starting(r, side);
    const add = Math.min(wanted - own, wanted + surge - own - r.ready[other]);
    if (add > 0) start(r, side, add, startMs);
    r.ready[other] -= Math.max(0, Math.min(r.ready[other], r.ready[OLD] + r.ready[NEW] - (wanted - missing)));
  }
  // Scaled in half-way: the version coming in is over the number too, or over it with what is left of the other.
  const room = Math.max(0, Math.min(wanted, wanted + surge - r.ready[other]));
  if (r.ready[side] + starting(r, side) > room) converge(r, side, room, startMs);
  return r.ready[side] === wanted && !r.ready[other];
}

/**
 * Whether the new version is to be rolled back now, and what the event log says about it. `last`: it is about to get more
 * requests, or to stay, so it is judged by all there is.
 */
function judge(
  r: Rollout,
  watched: boolean,
  last: boolean,
  watchMs: number,
  held: () => ReturnType<typeof inHand>,
): string | undefined {
  const { rollbackAt, rollbackSlower, deadlineMs } = r.fault;
  const fresh = r.versions[NEW];
  // A function has no instances to wait for: its new version as a whole isn't ready, and takes no request.
  const from = r.traffic ? [r.fault.neverReady && 0] : r.starts.map((s) => s.from);
  if (deadlineMs !== undefined && from.some((at) => at !== undefined && r.clock - at >= deadlineMs)) {
    r.cause = "stuck";
    return "never ready, rolling back";
  }
  const over = r.pace && slice(r.pace, r.clock, watchMs);
  if (!watched) return;
  if (rollbackAt !== undefined && fresh.served > 0 && (fresh.failed / fresh.served) * 100 > rollbackAt)
    return "too many errors, rolling back";
  if (!r.pace || !(over || last)) return;
  r.slower = tooSlow(r.pace, r.clock, watchMs, rollbackSlower!, held());
  if (!r.slower) return;
  r.cause = "slow";
  return "too slow, rolling back";
}

/** Whether the engine should still call the deployment a fault: it is going out, or it stayed and is bad. */
const holds = (r: Rollout): boolean =>
  r.phase === "done" ? isBad(r.versions[NEW]) : r.phase !== "undoing" && r.phase !== "undone";

/**
 * One step of the simulation clock. `wanted`: how many instances the component should have, whatever their version.
 * Answers whether the deployment still counts as an active fault.
 */
function advance(
  r: Rollout,
  wanted: number,
  startMs: number | undefined,
  step: number,
  now: number,
  held: () => ReturnType<typeof inHand>,
): boolean {
  if (!ended(r)) move(r, wanted, startMs, step, now, held);
  // The component has its own number of instances again.
  if (ended(r)) r.serving = undefined;
  return holds(r);
}
function move(
  r: Rollout,
  wanted: number,
  startMs: number | undefined,
  step: number,
  now: number,
  held: () => ReturnType<typeof inHand>,
): void {
  r.clock += step;
  startMs = r.traffic ? 0 : (startMs ?? r.fault.startMs ?? DEPLOY_DEFAULTS.startMs);
  const watchMs = r.fault.watchMs ?? DEPLOY_DEFAULTS.watchMs;
  r.starts = r.starts.filter((s) => {
    if (s.at > r.clock) return true;
    r.ready[s.side] += s.count;
    return false;
  });
  const since = (at: number | undefined) => at !== undefined && r.clock - at >= watchMs;
  const watched = since(r.servedAt);
  // This step of a canary has been watched.
  const stepped = r.phase === "canary" && since(r.stepAt);
  if (r.phase !== "undoing") {
    const said = judge(r, watched, stepped || (r.phase === "watching" && since(r.watchedFrom)), watchMs, held);
    if (said) {
      r.noticedAt = now;
      r.said.push(said);
      undo(r, now);
      if (ended(r)) return;
    }
  }
  if (r.traffic && r.fault.neverReady && r.phase !== "undoing") return;
  // A phase that has nothing left to do makes way for the next one in the same step.
  if (r.phase === "canary") {
    const steps = r.fault.steps ?? [r.fault.share ?? DEPLOY_DEFAULTS.share];
    const last = (r.step ?? 0) >= steps.length - 1;
    if (stepped && !last) {
      r.step = (r.step ?? 0) + 1;
      r.stepAt = undefined;
    }
    const percent = steps[r.step ?? 0];
    if (!r.traffic) {
      converge(r, OLD, wanted, startMs);
      converge(r, NEW, wanted && Math.max(1, Math.round((wanted * percent) / 100)), startMs);
    }
    if (r.stepAt === undefined && (r.traffic || !starting(r, NEW))) {
      r.servedAt ??= r.clock;
      r.stepAt = r.clock;
      r.weight = percent / 100;
      if (r.step) r.said.push("next canary step");
    } else if (stepped && last) {
      r.phase = r.traffic ? "standby" : "rolling";
      if (!r.traffic) r.weight = undefined;
    }
  }
  if (r.phase === "standby") {
    if (!r.traffic) {
      converge(r, OLD, wanted, startMs);
      converge(r, NEW, wanted, startMs);
    }
    if (r.traffic || !starting(r, NEW)) {
      r.phase = "watching";
      r.weight = 1;
      r.watchedFrom = r.clock;
      r.servedAt ??= r.clock;
    }
  }
  if (r.phase === "rolling") {
    const out = roll(r, NEW, wanted, startMs);
    if (r.ready[NEW]) r.servedAt ??= r.clock;
    if (out) {
      r.phase = "watching";
      r.watchedFrom = r.clock;
      r.servedAt ??= r.clock;
    }
  } else if (r.phase === "watching" && !r.traffic) {
    converge(r, NEW, wanted, startMs);
    if (r.fault.strategy === "blue-green") converge(r, OLD, wanted, startMs);
  } else if (r.phase === "undoing" && roll(r, OLD, wanted, startMs)) finish(r, "undone", now);
  if (
    r.phase === "watching" &&
    // Nothing would come of watching on, unless the old set is what undoing it would use.
    ((r.fault.rollbackAt === undefined && !r.pace && r.fault.strategy !== "blue-green") ||
      r.clock - r.watchedFrom! >= watchMs)
  ) {
    r.ready[OLD] = 0;
    finish(r, "done", now);
  }
  if (r.pace && r.servedAt === r.clock) beginWatch(r.pace, r.clock);
  if (ended(r) || r.traffic) return;
  r.serving = r.weight === 0 ? r.ready[OLD] : r.phase === "watching" ? r.ready[NEW] : r.ready[OLD] + r.ready[NEW];
}

/**
 * One step of the deployment on `node`: how many instances take work now, and whether any does. `changes` collects the
 * nodes whose capacity changed, `told` hears the outcome, and `resize` gives a fleet this many instances at once.
 */
export function tick(
  node: Node,
  changes: Set<string>,
  step: number,
  now: number,
  multiplier: () => number,
  told: (node: Node, held: boolean) => void,
  resize: (count: number) => boolean,
  scale: number,
): void {
  const r = node.rollout!,
    f = node.fleet;
  if (
    (ended(r) && r.serving === undefined && !r.said.length) ||
    node.baseStatus !== "up" ||
    node.outages.size ||
    node.nodeOutage
  )
    return;
  const before = r.serving;
  const wanted = f?.desired ?? Math.max(1, Math.round(node.props.replicas * multiplier()));
  const held = advance(r, wanted, f && node.props.resources!.startup.delayMs, step, now, () =>
    inHand(node, r.versions[NEW], scale),
  );
  settle(node, r);
  const count = r.serving ?? wanted;
  if (f && !r.traffic && f.ready + f.starting !== count && resize(count)) {
    f.desired = wanted;
    changes.add(node.id);
  }
  if (r.serving !== before) changes.add(node.id);
  r.gap = (r.serving === 0 && wanted > 0) || undefined;
  told(node, held);
}

/** Starts a deployment, or rolls back the one that is there. */
export function apply(node: Node, fault: DeployFault, now: number, responses?: Node["responseLatency"]): void {
  if (fault.strategy !== "undo") return deploy(node, fault, now, responses);
  undo(node.rollout!, now, node.replicas);
  settle(node, node.rollout!);
}

/** The version that handles this attempt, in turn by their shares, and what it takes. */
export function take(r: Rollout, work: Work): void {
  // Work pulled from a queue passes no router: a canary gets it by instance.
  r.pulled = !!work.delivery && r.pulled !== false;
  r.credit += share(r, byInstance(r, !!work.delivery));
  const side = r.credit >= 1 - 1e-9 ? NEW : OLD;
  if (side) r.credit -= 1;
  const version = (work.version = r.versions[side]);
  const { factor } = version;
  const wait = work.waitRemaining ?? 0;
  if (r.pace) work.versionAt = r.clock + wait;
  if (factor === 1) return;
  work.remaining = wait + (work.remaining - wait) * factor;
  if (!work.cpuPerRequest) return;
  work.cpuPerRequest *= factor;
  if (work.logicalCpuRemaining !== undefined) work.logicalCpuRemaining *= factor;
  if (!work.cpuRemaining) return;
  const owed = work.cpuBacklog ?? 0;
  const cpu = owed + (work.cpuRemaining - owed) * factor;
  for (const part of work.cpuParts ?? []) part.cpu *= cpu / work.cpuRemaining;
  work.cpuRemaining = cpu;
}

/** A version is done with an attempt: `dots` of it, failed or not. */
export function handled(r: Rollout, work: Work, dots: number, failed = false): void {
  const version = work.version!;
  version.served += dots;
  if (failed) version.failed += dots;
  // A request that failed says nothing about how fast the version is. Nor does one an earlier deployment began.
  const side = r.versions.indexOf(version);
  if (r.pace && !failed && side >= 0 && work.versionAt !== undefined)
    timed(r.pace, side as Side, Math.max(0, r.clock - work.versionAt), dots);
  work.versionAt = undefined;
}

/** How much longer than the diagram says a request takes on average now, for pacing sampled work. */
export function pace(r: Rollout): number {
  const s = share(r);
  return r.versions[OLD].factor * (1 - s) + r.versions[NEW].factor * s;
}

export function readRollout(node: Node): RolloutReadout {
  const r = node.rollout!;
  const { served, failed } = r.versions[NEW];
  return {
    strategy: r.fault.strategy,
    phase: r.phase,
    old: r.traffic ? 0 : r.ready[OLD],
    fresh: r.traffic ? 0 : r.ready[NEW],
    starting: starting(r, r.phase === "undoing" ? OLD : NEW),
    share: share(r, byInstance(r, r.pulled)),
    served,
    failed,
    others: others(node, r),
    ...(r.gap && node.baseStatus === "up" && !node.outages.size && !node.nodeOutage ? { gap: true as const } : {}),
    ...(r.phase === "done" && isBad(r.versions[NEW]) ? { bad: true as const } : {}),
    ...(r.phase === "canary" && r.fault.steps && { step: { at: (r.step ?? 0) + 1, of: r.fault.steps.length } }),
    ...judged(r),
    startedAt: r.startedAt,
    ...(r.noticedAt === undefined ? {} : { noticedAt: r.noticedAt }),
    ...(r.undoneAt === undefined ? {} : { undoneAt: r.undoneAt }),
    ...(r.endedAt === undefined ? {} : { endedAt: r.endedAt }),
  };
}

/** Brings a drill window up to date with its deployment, if that is still the one there: its story, and its end. */
export function follow(
  window: DrillWindow,
  r: RolloutReadout | undefined,
  real: (dots: number) => number,
  p95: () => number | undefined,
): void {
  if (!r || r.startedAt !== window.startMs) return;
  const over = window.endMs !== undefined;
  // What the new version still had in hand when it was undone met it all the same. Once it was out and fine its story is
  // told, also when somebody rolls it back later.
  if (over && window.endMs !== r.undoneAt) return;
  const failed = real(r.failed);
  const { unjudged: _, ...before } = window.deploy ?? {};
  window.deploy = {
    ...before,
    served: real(r.served),
    failed,
    failedAll: failed + real(r.others),
    ...(r.noticedAt !== undefined && { noticedMs: r.noticedAt }),
    ...(r.undoneAt !== undefined && { undoneMs: r.undoneAt }),
    ...(r.phase === "done" && { outMs: r.endedAt }),
    ...(r.cause && { cause: r.cause }),
    ...(r.slower && { slower: r.slower }),
    ...(r.unjudged && { unjudged: r.unjudged }),
  };
  if (over || r.endedAt === undefined || r.bad) return;
  window.endMs = r.endedAt;
  window.p95During = p95();
}
