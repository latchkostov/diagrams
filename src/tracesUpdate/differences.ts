import type { ImportComponent, ImportGraph, ImportLink } from "../interop/infra/graph";
import { ENOUGH } from "../interop/traces/measure";
import { readPath, tracedOf, type TracedPath } from "../interop/traces/traced";
import { managedKind } from "../model/admissionPresets";
import { SIM_LIMITS } from "../model/simLimits";
import type { DiagramEdge, DiagramNode } from "../model/types";
import { roleOf } from "./match";

// What a file measured beside what a component or connection has now, setting by setting
// (docs/research/traces-update.md § Differences).

/** Where a difference belongs: a real one, one with a value someone typed, or one that chance explains. */
export type Weight = "measured" | "hand" | "close";

export interface Difference {
  path: TracedPath;
  before: number | undefined;
  after: number;
  weight: Weight;
  /** A rate from a file that may hold only a part of the traffic, over one nobody measured. */
  partial?: true;
}

/** What a file leaves out because it's the usual value. */
const USUAL: Partial<Record<TracedPath, number>> = {
  failureRate: 0,
  "api.errorRate": 0,
  share: 1,
  replicas: 1,
};
const DEFAULT_CONCURRENCY = 4;
/** Three figures, as the import writes them. */
const round = (n: number) => (n > 0 ? Number(n.toPrecision(3)) : 0);
/** What rounding to three figures alone can make of one value. */
const ROUNDING = 0.006;

/** The standard error of a share, never none: no failures in 60 requests still allows some. */
const errorOfShare = (share: number, n: number) => {
  const p = (Math.min(1, share) * n + 1) / (n + 2);
  return Math.sqrt((p * (1 - p)) / n);
};
const together = (...errors: number[]) => Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0));

function weigh(
  props: Record<string, unknown> | undefined,
  path: TracedPath,
  after: number | undefined,
  /** Requests it rests on now; the ones before come from the note. */
  calls: number,
  /** The standard error of a value from `n` requests. */
  errorOf: (value: number, n: number) => number,
): Difference | undefined {
  if (after === undefined) return undefined;
  const before = readPath(props, path);
  if ((before ?? USUAL[path]) === after) return undefined;
  const traced = tracedOf(props);
  const measured = traced?.set?.[path];
  const was = before ?? USUAL[path];
  // A note with only a name in it says nothing of the values.
  const known = !!traced && (!!traced.calls || Object.keys(traced.set ?? {}).length > 0);
  const byHand = known && (measured ?? USUAL[path]) !== was;
  const chance =
    was === undefined
      ? 0
      : 2 * together(errorOf(after, calls), !byHand && traced?.calls ? errorOf(was, traced.calls) : 0) +
        ROUNDING * Math.max(after, was);
  // Nothing was set: a first measurement isn't a change that chance could explain, but it may rest on very little.
  const close = calls < ENOUGH || (was !== undefined && Math.abs(after - was) <= chance);
  return { path, before, after, weight: close ? "close" : byHand ? "hand" : "measured" };
}

/** What the file measured of one component, in the settings its kind has in the diagram. */
export function nodeDifferences(n: DiagramNode, c: ImportComponent, graph: ImportGraph): Difference[] {
  const role = roleOf(n);
  const calls = c.sample?.calls ?? 0;
  if (!calls) return [];
  const props = n.props;
  const out: (Difference | undefined)[] = [];
  const { rates } = graph.coverage ?? { rates: "none" };
  if (role === "source") {
    const rate = readPath(c.props, "ratePerSec") ?? c.measured?.ratePerSec;
    if (rates === "none" || props?.trafficMix) return [];
    const d = weigh(props, "ratePerSec", rate, calls, (r, count) => r / Math.sqrt(count));
    // The file may hold a hundredth of the traffic. Over a rate that was measured the same way, that's no worse.
    if (d && rates !== "all" && rates !== "scaled" && d.before !== undefined && !tracedOf(props)?.set?.ratePerSec)
      d.partial = true;
    return d ? [d] : [];
  }
  if (role !== "processor" && role !== "gateway" && role !== "store" && role !== "sink") return [];
  const ms = readPath(c.props, "latencyMs") ?? readPath(c.props, "api.latencyMs");
  const spread = c.sample?.spread ?? 0;
  // The old times lay as far apart as the new ones do, for all anyone knows.
  const errorOfTime = (value: number, count: number) => (ms ? (spread / ms) * value : spread) / Math.sqrt(count);
  const failed = c.measured?.errorRate === undefined ? undefined : round(c.measured.errorRate);
  if (role === "sink") {
    out.push(weigh(props, "api.latencyMs", ms, calls, errorOfTime));
    out.push(weigh(props, "api.errorRate", failed, calls, errorOfShare));
  } else {
    out.push(weigh(props, "latencyMs", ms, calls, errorOfTime));
    // How far times lie apart is a rough figure from any sample.
    if (role !== "store")
      out.push(weigh(props, "jitter", readPath(c.props, "jitter"), calls, (_, count) => 0.05 + 1 / Math.sqrt(count)));
  }
  if (role === "processor") {
    out.push(weigh(props, "failureRate", failed, calls, errorOfShare));
    const instances = c.sample?.instances && Math.min(SIM_LIMITS.count, c.sample.instances);
    if (!props?.autoscaling) out.push(weigh(props, "replicas", instances, calls, () => 0));
    out.push(roomFor(n, c, calls));
  }
  return out.filter((d) => d !== undefined);
}

/**
 * Requests at once isn't measured: the import makes room for the load it measured. So it only grows, and only where
 * nobody chose it.
 */
function roomFor(n: DiagramNode, c: ImportComponent, calls: number): Difference | undefined {
  const needed = readPath(c.props, "concurrency");
  const before = readPath(n.props, "concurrency");
  if (needed === undefined || managedKind(n.stencil) || needed <= (before ?? DEFAULT_CONCURRENCY)) return undefined;
  if (before !== undefined && tracedOf(n.props)?.set?.concurrency !== before) return undefined;
  const close = calls < ENOUGH || needed < 1.25 * (before ?? DEFAULT_CONCURRENCY);
  return { path: "concurrency", before, after: needed, weight: close ? "close" : "measured" };
}

export interface EdgeDifference {
  differences: Difference[];
  /** "×3" now, where it's told by the traces: calls for each request. */
  label?: string;
  weight?: Weight;
}

const TIMES = /^×\d+(?:[.,]\d+)?$/;

/** What the file measured of one connection out of `from`. */
export function edgeDifferences(e: DiagramEdge, l: ImportLink, from?: DiagramNode): EdgeDifference {
  if (!l.sample?.requests) return { differences: [] };
  const { requests, perRequest } = l.sample;
  const share = readPath(l.props, "share") ?? 1;
  // Where the address of a request decides which way it goes, no share does.
  const routed = from?.props?.routeTable !== undefined || e.props?.requestFilter !== undefined;
  const d = routed ? undefined : weigh(e.props, "share", share, requests, errorOfShare);
  const differences = d ? [d] : [];
  const now = l.label && TIMES.test(l.label) ? l.label : undefined;
  const had = e.label && TIMES.test(e.label) ? e.label : undefined;
  // A label someone wrote says more than a number.
  if (now === had || (e.label && !had) || (!now && !had)) return { differences };
  const times = (s: string | undefined) => (s ? Number(s.slice(1).replace(",", ".")) : 1);
  const close =
    requests < ENOUGH ||
    Math.abs(times(now) - times(had)) <= 2 * Math.sqrt(perRequest / requests) + ROUNDING * perRequest;
  return { differences, label: now ?? "", weight: close ? "close" : "measured" };
}
