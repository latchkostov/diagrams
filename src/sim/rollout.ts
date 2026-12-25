import type { DeployFault } from "../model/faults";
import { DEPLOY_DEFAULTS, deployKind } from "../model/deploy";
import type { DrillWindow } from "./drillReport";
import type { Node, Work } from "./engine/model";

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
export interface Rollout {
  fault: DeployFault;
  /** No instances to replace: only traffic moves. */
  traffic: boolean;
  versions: [Version, Version];
  ready: [number, number];
  starts: { at: number; count: number; side: Side }[];
  phase: RolloutPhase;
  /** Runs only while the component could run: an outage or a pause holds the rollout. */
  clock: number;
  /** On that clock: when the new version first took requests, and when watching it began. */
  servedAt?: number;
  watchedFrom?: number;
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

export interface RolloutReadout {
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
  /** It is out, and slower or failing: nobody rolled it back. */
  bad?: true;
  startedAt: number;
  noticedAt?: number;
  undoneAt?: number;
  endedAt?: number;
}

const ended = (r: Rollout) => r.phase === "done" || r.phase === "undone";
const isBad = (v: Version) => v.rate > 0 || v.factor > 1;
const share = (r: Rollout, byInstance = false): number =>
  r.phase === "done"
    ? 1
    : r.phase === "undone"
      ? 0
      : r.weight !== undefined && !byInstance
        ? r.weight
        : r.ready[NEW] / (r.ready[OLD] + r.ready[NEW] || 1);

/** Starts a deployment on `node`. One already under way ends here: the version that serves more is the old one now. */
function deploy(node: Node, fault: DeployFault, now: number): void {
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
  if (r.traffic || r.phase === "canary" || (r.fault.strategy === "blue-green" && r.phase !== "done")) {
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

/** Starts or stops instances of one version until `wanted` are there or on their way. */
function converge(r: Rollout, side: Side, wanted: number, startMs: number) {
  const missing = wanted - r.ready[side] - starting(r, side);
  if (missing > 0) r.starts.push({ at: r.clock + startMs, count: missing, side });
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
    if (add > 0) r.starts.push({ at: r.clock + startMs, count: add, side });
    r.ready[other] -= Math.max(0, Math.min(r.ready[other], r.ready[OLD] + r.ready[NEW] - (wanted - missing)));
  }
  // Scaled in half-way: the version coming in is over the number too, or over it with what is left of the other.
  const room = Math.max(0, Math.min(wanted, wanted + surge - r.ready[other]));
  if (r.ready[side] + starting(r, side) > room) converge(r, side, room, startMs);
  return r.ready[side] === wanted && !r.ready[other];
}

/** Whether the engine should still call the deployment a fault: it is going out, or it stayed and is bad. */
const holds = (r: Rollout): boolean =>
  r.phase === "done" ? isBad(r.versions[NEW]) : r.phase !== "undoing" && r.phase !== "undone";

/**
 * One step of the simulation clock. `wanted`: how many instances the component should have, whatever their version.
 * Answers whether the deployment still counts as an active fault.
 */
function advance(r: Rollout, wanted: number, startMs: number | undefined, step: number, now: number): boolean {
  if (!ended(r)) move(r, wanted, startMs, step, now);
  // The component has its own number of instances again.
  if (ended(r)) r.serving = undefined;
  return holds(r);
}
function move(r: Rollout, wanted: number, startMs: number | undefined, step: number, now: number): void {
  r.clock += step;
  startMs = r.traffic ? 0 : (startMs ?? r.fault.startMs ?? DEPLOY_DEFAULTS.startMs);
  const watchMs = r.fault.watchMs ?? DEPLOY_DEFAULTS.watchMs;
  r.starts = r.starts.filter((s) => {
    if (s.at > r.clock) return true;
    r.ready[s.side] += s.count;
    return false;
  });
  const fresh = r.versions[NEW];
  const watched = r.servedAt !== undefined && r.clock - r.servedAt >= watchMs;
  if (
    r.phase !== "undoing" &&
    watched &&
    r.fault.rollbackAt !== undefined &&
    fresh.served > 0 &&
    (fresh.failed / fresh.served) * 100 > r.fault.rollbackAt
  ) {
    r.noticedAt = now;
    r.said.push("too many errors, rolling back");
    undo(r, now);
    if (ended(r)) return;
  }
  const count = Math.max(1, Math.round((wanted * (r.fault.share ?? DEPLOY_DEFAULTS.share)) / 100));
  // A phase that has nothing left to do makes way for the next one in the same step.
  if (r.phase === "canary") {
    if (!r.traffic) {
      converge(r, OLD, wanted, startMs);
      converge(r, NEW, wanted && count, startMs);
    }
    if (r.servedAt === undefined && (r.traffic || !starting(r, NEW))) {
      r.servedAt = r.clock;
      r.weight = (r.fault.share ?? DEPLOY_DEFAULTS.share) / 100;
    } else if (watched) {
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
    ((r.fault.rollbackAt === undefined && r.fault.strategy !== "blue-green") || r.clock - r.watchedFrom! >= watchMs)
  ) {
    r.ready[OLD] = 0;
    finish(r, "done", now);
  }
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
  const held = advance(r, wanted, f && node.props.resources!.startup.delayMs, step, now);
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
export function apply(node: Node, fault: DeployFault, now: number): void {
  if (fault.strategy !== "undo") return deploy(node, fault, now);
  undo(node.rollout!, now, node.replicas);
  settle(node, node.rollout!);
}

/** The version that handles this attempt, in turn by their shares, and what it takes. */
export function take(r: Rollout, work: Work): void {
  // Work pulled from a queue passes no router: a canary gets it by instance.
  r.credit += share(r, r.phase === "canary" && !r.traffic && !!work.delivery);
  const side = r.credit >= 1 - 1e-9 ? NEW : OLD;
  if (side) r.credit -= 1;
  const version = (work.version = r.versions[side]);
  const { factor } = version;
  if (factor === 1) return;
  const wait = work.waitRemaining ?? 0;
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
    share: share(r),
    served,
    failed,
    others: others(node, r),
    ...(r.gap && node.baseStatus === "up" && !node.outages.size && !node.nodeOutage ? { gap: true as const } : {}),
    ...(r.phase === "done" && isBad(r.versions[NEW]) ? { bad: true as const } : {}),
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
  window.deploy = {
    ...window.deploy,
    served: real(r.served),
    failed,
    failedAll: failed + real(r.others),
    ...(r.noticedAt !== undefined && { noticedMs: r.noticedAt }),
    ...(r.undoneAt !== undefined && { undoneMs: r.undoneAt }),
    ...(r.phase === "done" && { outMs: r.endedAt }),
  };
  if (over || r.endedAt === undefined || r.bad) return;
  window.endMs = r.endedAt;
  window.p95During = p95();
}
