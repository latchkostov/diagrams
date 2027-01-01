import { suggestedDeadlineMs } from "../sim/callPolicy";
import type { CapacityAnalysis } from "../sim/capacity";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { RECOMMENDED_RETRY, recommendedQueue, recommendedRetry, retryIdempotency } from "../sim/resiliencePresets";
import { requestResponseMs } from "../sim/timing";
import { activeCall, simulationEdges, type CompiledEdge } from "../sim/topology";
import type { EdgeSimProps, QueuePolicy } from "../sim/types";
import { resolveMultiplier } from "../sim/units";
import { deployable } from "../model/deployable";
import { resourceBudgetExceeded } from "../model/resourceBudget";
import { revisionAtLeast } from "../model/revisions";
import { SIM_LIMITS } from "../model/simLimits";
import type { DiagramEdge, DiagramFile, Simulation } from "../model/types";
import { isBroker, type CheckContext } from "./context";
import { HELP_KINDS, withChange, type HelpChange, type HelpChoice, type HelpKind, type HelpLeft } from "./helpPlan";

// What would help?: which settings there are to change for one component's outage (docs/research/what-would-help.md).
// Each change is one setting, with the values the inspector's presets use, on every call into the component that lacks
// it, or on the component itself. Only what the engine plays, and never over what a person has set. What a setting is
// now comes from what the engine makes of the diagram with this simulation (`analysis`, `simulationEdges`).

type Caller = NonNullable<EdgeSimProps["caller"]>;
type CallKind = "timeout" | "retry" | "breaker" | "fallback";
const FIELD = { timeout: "deadlineMs", retry: "retry", breaker: "breaker", fallback: "fallback" } as const;

const callerOf = (e: DiagramEdge): Caller => (e.props?.caller as Caller | undefined) ?? {};

/** A call into the component: as the engine compiles it, as the diagram has it, and as this simulation plays it. */
interface Call {
  compiled: CompiledEdge;
  edge: DiagramEdge;
  played: Caller;
}

/** The longest a normal reply is expected to take, for the calls into a component. */
const responseMs = (analysis: CapacityAnalysis, node: string, calls: readonly Call[]): number =>
  Math.max(
    0,
    ...calls.map(({ compiled, edge }) =>
      requestResponseMs(
        analysis.resolved[node],
        analysis.nodes[node]?.waits,
        compiled.endpointId,
        Number(edge.props?.networkDelayMs ?? 0),
      ),
    ),
  );

/** The changes to try for a component's outage, and the settings that aren't tried, with why. */
export function helpChanges(ctx: CheckContext, node: string, simulation: Simulation): HelpChoice {
  const { diagram } = ctx;
  const changes: HelpChange[] = [];
  const skipped: HelpChoice["skipped"] = [];
  const target = ctx.nodes.get(node);
  if (!target) return { changes, skipped };
  const since = (revision: "p3-w1" | "p3-w2") => revisionAtLeast(diagram.planning?.revision, revision);
  const analysis = analyzePlanningCapacity(diagram, simulation);
  const props = analysis.resolved[node];
  const played = new Map(simulationEdges(diagram, simulation).edges.map((e) => [e.id, callerOf(e)]));
  const calls: Call[] = ctx
    .incoming(node)
    .filter((e) => activeCall(ctx.role(e.from), e, ctx.role(e.from) === "store"))
    .map((e) => ({ compiled: e, edge: ctx.edges.get(e.id)!, played: played.get(e.id)! }));

  /** What a saved simulation sets itself: editing the diagram wouldn't change its run. */
  const own = ({ edge }: Call, kind: CallKind) =>
    Object.hasOwn((simulation.setup?.edges?.[edge.id]?.caller as object | undefined) ?? {}, FIELD[kind]);
  const ownProp = (key: string) =>
    Object.hasOwn(simulation.setup?.props?.[node] ?? {}, key) ||
    !!simulation.timeline?.some(
      ({ action }) => action.do === "props" && action.node === node && Object.hasOwn(action.props, key),
    );

  /** One setting on the calls: what to give each, or why it's left as it is. */
  const onCalls = (
    kind: CallKind,
    give: (caller: Caller, call: Call) => Partial<Caller> | HelpLeft,
    extra: Partial<HelpChange> = {},
  ) => {
    if (!calls.length) return;
    if (!since(kind === "timeout" ? "p3-w1" : "p3-w2")) return void skipped.push({ kind, why: "model" });
    const edits: HelpChange["edits"] = [];
    const reasons = new Map<HelpLeft, string[]>();
    for (const call of calls) {
      const { id } = call.edge;
      const caller = callerOf(call.edge);
      const given = own(call, kind) ? "simulation" : give(caller, call);
      if (typeof given === "string") reasons.set(given, [...(reasons.get(given) ?? []), id]);
      else edits.push({ id, props: { caller: { ...caller, ...given } } });
    }
    const left = [...reasons].map(([why, edges]) => ({ why, edges }));
    if (edits.length) changes.push({ kind, edits, ...extra, ...(left.length && { left }) });
    else skipped.push({ kind, why: (["unsafe", "simulation"] as const).find((why) => reasons.has(why)) ?? "set" });
  };

  const response = calls.length && since("p3-w1") ? responseMs(analysis, node, calls) : 0;
  const deadlineMs = suggestedDeadlineMs(response);
  onCalls("timeout", (caller) => (caller.deadlineMs == null ? { deadlineMs } : "set"), { value: deadlineMs });

  // The endpoint that is called says more than the route a request came by.
  const routes = new Map(diagram.planning?.requestRoutes?.map((r) => [r.id, r.address.method]));
  const endpoints = new Map(props.admission?.endpoints.map((e) => [e.id, e.method]));
  const methodOf = ({ compiled, edge }: Call): string | undefined =>
    endpoints.get(compiled.endpointId ?? "") ?? routes.get(String(edge.props?.requestRouteId ?? ""));
  const safety = (call: Call) => retryIdempotency(callerOf(call.edge).retry, methodOf(call));
  const retried = (caller: Caller) => (caller.retry?.maxAttempts ?? 1) > 1;
  // Retries the simulation sets itself stay as they are, so they are no reason to leave the other calls alone.
  const open = calls.filter((call) => !own(call, "retry"));
  const unlimited = open.some(({ edge }) => retried(callerOf(edge)) && !callerOf(edge).retry!.budget);
  onCalls(
    "retry",
    (caller, call) => {
      if (retried(caller))
        return caller.retry!.budget ? "set" : { retry: { ...caller.retry!, budget: { ...RECOMMENDED_RETRY.budget! } } };
      // Retries that have no limit yet get one first: starting others at the same time would be a second change.
      if (unlimited) return "bare";
      const safe = safety(call);
      if (safe === false) return "unsafe";
      // The preset retries only refusals when it can't tell whether repeating is safe. An outage isn't one, so here it
      // also repeats what failed at once; the result says what that takes for granted.
      return {
        retry: {
          ...recommendedRetry(methodOf(call)),
          ...(safe === "unknown" && { retryOn: ["throttled", "transient"] }),
          ...(caller.retry?.idempotent !== undefined && { idempotent: caller.retry.idempotent }),
        },
      };
    },
    unlimited
      ? { limitOnly: true }
      : open.some((call) => !retried(callerOf(call.edge)) && safety(call) === "unknown")
        ? { repeats: true }
        : {},
  );
  onCalls("breaker", (caller) => (caller.breaker ? "set" : { breaker: {} }));
  onCalls("fallback", (caller) => (caller.fallback ? "set" : { fallback: {} }));

  // A managed allocation decides how many there are.
  if (deployable(target.stencil, ctx.role(node)) && !props.admission) {
    if (ownProp("replicas") || ownProp("autoscaling")) skipped.push({ kind: "replicas", why: "simulation" });
    else if (props.autoscaling?.mode === "on") skipped.push({ kind: "replicas", why: "scales" });
    else {
      const more = oneMore(diagram, node, simulation, props.replicas, analysis.nodes[node].replicas);
      if (more) changes.push({ kind: "replicas", ...more });
      else skipped.push({ kind: "replicas", why: "most" });
    }
    // Only what is pushed waits in its queue: a broker keeps what it delivers.
    const pushed = ctx.incoming(node).some((e) => !e.dlq && !e.deny && !isBroker(ctx, e.from));
    if (pushed) {
      const limited = props.queue?.limit !== undefined || props.queue?.maxWaitMs !== undefined;
      if (!since("p3-w2")) skipped.push({ kind: "queue", why: "model" });
      else if (ownProp("queue")) skipped.push({ kind: "queue", why: "simulation" });
      else if (limited) skipped.push({ kind: "queue", why: "set" });
      else {
        const deadlines = calls.flatMap((call) => call.played.deadlineMs ?? []);
        const queue = recommendedQueue(
          deadlines.length ? Math.min(...deadlines) : deadlineMs,
          response || requestResponseMs(props, analysis.nodes[node].waits),
          analysis.nodes[node].activeReplicas * props.concurrency,
          analysis.nodes[node].capacity,
        );
        // What a person chose about it, such as its order, stays: only the limits are new.
        if (queue)
          changes.push({
            kind: "queue",
            edits: [{ id: node, props: { queue: { ...queue, ...(target.props?.queue as QueuePolicy | undefined) } } }],
            value: queue.maxWaitMs,
          });
      }
    }
  }
  const at = ({ kind }: { kind: HelpKind }) => HELP_KINDS.indexOf(kind);
  return { changes: changes.sort((a, b) => at(a) - at(b)), skipped: skipped.sort((a, b) => at(a) - at(b)) };
}

/**
 * The smallest number of replicas with which more of them run than now. A simulation's Capacity × decides how many of
 * the diagram's replicas run, so one more in the diagram can run none more, or two. Undefined: the file can't hold it.
 */
function oneMore(
  diagram: DiagramFile,
  node: string,
  simulation: Simulation,
  replicas: number,
  running: number,
): Pick<HelpChange, "edits" | "value" | "setTo"> | undefined {
  const needed = Math.ceil((running + 0.5) / resolveMultiplier(simulation.multipliers?.capacity));
  const least = Math.max(Math.floor(replicas) + 1, needed);
  // What runs is the engine's to say: dividing can come out just short of it.
  for (let setTo = least; setTo <= Math.min(least + 1, SIM_LIMITS.count); setTo++) {
    const edits = [{ id: node, props: { replicas: setTo } }];
    const changed = withChange(diagram, { edits });
    if (resourceBudgetExceeded(changed)) return;
    const value = analyzePlanningCapacity(changed, simulation).nodes[node].replicas;
    if (value > running) return { edits, value, ...(value !== setTo && { setTo }) };
  }
}
