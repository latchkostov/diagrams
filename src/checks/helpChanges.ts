import { suggestedDeadlineMs } from "../sim/callPolicy";
import { resolveNodeProps } from "../sim/defaults";
import { RECOMMENDED_RETRY, recommendedQueue, recommendedRetry, retryIdempotency } from "../sim/resiliencePresets";
import { requestResponseMs } from "../sim/timing";
import { activeCall } from "../sim/topology";
import type { EdgeSimProps, QueuePolicy } from "../sim/types";
import { deployable } from "../model/deployable";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramEdge, DiagramFile, Simulation } from "../model/types";
import { fitsRef, isBroker, MAX_BATCH, type CheckContext } from "./context";
import { HELP_KINDS, type HelpChange, type HelpChoice, type HelpKind, type HelpSkip } from "./helpPlan";

// What would help?: which settings there are to change for one component's outage (docs/research/what-would-help.md).
// Each change is one setting, with the values the inspector's presets use, on every call into the component that lacks
// it, or on the component itself. Only what the engine plays, and never over what a person has set.

type Caller = NonNullable<EdgeSimProps["caller"]>;
type CallKind = "timeout" | "retry" | "breaker" | "fallback";
const FIELD = { timeout: "deadlineMs", retry: "retry", breaker: "breaker", fallback: "fallback" } as const;

const callerOf = (e: DiagramEdge): Caller => (e.props?.caller as Caller | undefined) ?? {};

/** The longest a normal reply is expected to take, for the calls into a component. */
function responseMs(ctx: CheckContext, node: string, calls: readonly DiagramEdge[]): number {
  const analysis = ctx.capacity();
  return Math.max(
    0,
    ...calls.map((e) =>
      requestResponseMs(
        analysis.resolved[node],
        analysis.nodes[node]?.waits,
        typeof e.props?.endpointId === "string" ? e.props.endpointId : undefined,
        Number(e.props?.networkDelayMs ?? 0),
      ),
    ),
  );
}

/** The changes to try for a component's outage, and the settings that aren't tried, with why. */
export function helpChanges(ctx: CheckContext, node: string, simulation: Simulation): HelpChoice {
  const { diagram } = ctx;
  const changes: HelpChange[] = [];
  const skipped: HelpChoice["skipped"] = [];
  const target = ctx.nodes.get(node);
  if (!target || !fitsRef(node)) return { changes, skipped };
  const since = (revision: "p3-w1" | "p3-w2") => revisionAtLeast(diagram.planning?.revision, revision);
  const methods = new Map(diagram.planning?.requestRoutes?.map((r) => [r.id, r.address.method]));
  const calls = ctx
    .incoming(node)
    .filter((e) => activeCall(ctx.role(e.from), e, ctx.role(e.from) === "store") && fitsRef(e.id))
    .map((e) => ctx.edges.get(e.id)!)
    .slice(0, MAX_BATCH);

  /** What a saved simulation sets itself: editing the diagram wouldn't change its run. */
  const own = (e: DiagramEdge, field: string) =>
    Object.hasOwn((simulation.setup?.edges?.[e.id]?.caller as object | undefined) ?? {}, field);
  const ownProp = (key: string) =>
    Object.hasOwn(simulation.setup?.props?.[node] ?? {}, key) ||
    !!simulation.timeline?.some(
      ({ action }) => action.do === "props" && action.node === node && Object.hasOwn(action.props, key),
    );

  /** One setting on the calls: what to give each, or why it's left as it is. */
  const onCalls = (
    kind: CallKind,
    give: (caller: Caller, e: DiagramEdge) => Partial<Caller> | HelpSkip,
    extra: Partial<HelpChange> = {},
  ) => {
    if (!calls.length) return;
    if (!since(kind === "timeout" ? "p3-w1" : "p3-w2")) return void skipped.push({ kind, why: "model" });
    const edits: HelpChange["edits"] = [];
    const left = new Set<HelpSkip>();
    for (const e of calls) {
      const caller = callerOf(e);
      const given = own(e, FIELD[kind]) ? "simulation" : give(caller, e);
      if (typeof given === "string") left.add(given);
      else edits.push({ id: e.id, props: { caller: { ...caller, ...given } } });
    }
    if (edits.length) changes.push({ kind, edits, ...extra, ...(edits.length < calls.length && { some: true }) });
    else skipped.push({ kind, why: (["unsafe", "simulation", "set"] as const).find((why) => left.has(why)) ?? "set" });
  };

  const response = calls.length && since("p3-w1") ? responseMs(ctx, node, calls) : 0;
  const deadlineMs = suggestedDeadlineMs(response);
  onCalls("timeout", (caller) => (caller.deadlineMs == null ? { deadlineMs } : "set"), { value: deadlineMs });

  const retried = (caller: Caller) => (caller.retry?.maxAttempts ?? 1) > 1;
  const unknown = (e: DiagramEdge) =>
    retryIdempotency(callerOf(e).retry, methods.get(String(e.props?.requestRouteId ?? ""))) === "unknown";
  const unlimited = calls.filter((e) => retried(callerOf(e)) && !callerOf(e).retry!.budget);
  onCalls(
    "retry",
    (caller, e) => {
      if (retried(caller))
        return caller.retry!.budget ? "set" : { retry: { ...caller.retry!, budget: { ...RECOMMENDED_RETRY.budget! } } };
      // Retries that have no limit yet get one first: starting others at the same time would be a second change.
      if (unlimited.length) return "set";
      const method = methods.get(String(e.props?.requestRouteId ?? ""));
      const safe = retryIdempotency(caller.retry, method);
      if (safe === false) return "unsafe";
      const preset = recommendedRetry(method);
      // The preset retries only refusals when it can't tell whether repeating is safe. An outage isn't one, so here it
      // also repeats what failed at once; the result says what that takes for granted.
      return {
        retry: {
          ...preset,
          ...(safe === "unknown" && { retryOn: ["throttled", "transient"] }),
          ...(caller.retry?.idempotent !== undefined && { idempotent: caller.retry.idempotent }),
        },
      };
    },
    unlimited.length
      ? { limitOnly: true }
      : calls.some((e) => unknown(e) && !retried(callerOf(e)) && !own(e, "retry"))
        ? { repeats: true }
        : {},
  );
  onCalls("breaker", (caller) => (caller.breaker ? "set" : { breaker: {} }));
  onCalls("fallback", (caller) => (caller.fallback ? "set" : { fallback: {} }));

  const props = resolveNodeProps(diagram, target, simulation.setup?.props?.[node]);
  // A managed allocation decides how many there are.
  if (deployable(target.stencil, ctx.role(node)) && !props.admission) {
    if (ownProp("replicas") || ownProp("autoscaling")) skipped.push({ kind: "replicas", why: "simulation" });
    else if (props.autoscaling?.mode === "on") skipped.push({ kind: "replicas", why: "scales" });
    else
      changes.push({
        kind: "replicas",
        edits: [{ id: node, props: { replicas: props.replicas + 1 } }],
        value: props.replicas + 1,
      });
    // Only what is pushed waits in its queue: a broker keeps what it delivers.
    const pushed = ctx.incoming(node).some((e) => !e.dlq && !e.deny && !isBroker(ctx, e.from));
    if (pushed) {
      const limited = props.queue?.limit !== undefined || props.queue?.maxWaitMs !== undefined;
      if (!since("p3-w2")) skipped.push({ kind: "queue", why: "model" });
      else if (ownProp("queue")) skipped.push({ kind: "queue", why: "simulation" });
      else if (limited) skipped.push({ kind: "queue", why: "set" });
      else {
        const analysis = ctx.capacity();
        const deadlines = calls.flatMap((e) => callerOf(e).deadlineMs ?? []);
        const queue = recommendedQueue(
          deadlines.length ? Math.min(...deadlines) : deadlineMs,
          response || requestResponseMs(analysis.resolved[node], analysis.nodes[node]?.waits),
          analysis.nodes[node].activeReplicas * props.concurrency,
          analysis.nodes[node].capacity,
        );
        if (queue)
          changes.push({
            kind: "queue",
            edits: [{ id: node, props: { queue: { ...(target.props?.queue as QueuePolicy | undefined), ...queue } } }],
            value: queue.maxWaitMs,
          });
      }
    }
  }
  const at = ({ kind }: { kind: HelpKind }) => HELP_KINDS.indexOf(kind);
  return { changes: changes.sort((a, b) => at(a) - at(b)), skipped: skipped.sort((a, b) => at(a) - at(b)) };
}

/** The diagram with a change made: what Try it makes of it too (src/checks/ui/tryHelp.ts sends the same edits). */
export function withChange(diagram: DiagramFile, { edits }: Pick<HelpChange, "edits">): DiagramFile {
  const props = new Map(edits.map((e) => [e.id, e.props]));
  const changed = <T extends { id: string; props?: Record<string, unknown> }>(item: T): T =>
    props.has(item.id) ? { ...item, props: { ...item.props, ...props.get(item.id) } } : item;
  return { ...diagram, nodes: diagram.nodes.map(changed), edges: diagram.edges.map(changed) };
}
