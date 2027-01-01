import { isMonitoring } from "../../model/outageEligibility";
import { QUOTA_UNITS } from "../../model/admission";
import type { DiagramFile, Simulation } from "../../model/types";
import { cacheEnabled } from "../../model/caching";
import { revisionAtLeast } from "../../model/revisions";
import { resolveNodeProps } from "../../sim/defaults";
import { brokerRole, compileTopology } from "../../sim/topology";
import type { EdgeSimState, SimEngine, SimSnapshot } from "../../sim/types";
import { stencilRole } from "../../stencils/roles";

// What became of the messages in one run, for Try it in the simulation. Who answers for a message decides what is known:
// - given: sent by a source, pushed by a service, or put straight into a component. It has to finish there, or it's lost.
// - called: the caller answers for it. It tries again or is lost itself, so the caller's own books say what became of it.
// - read: a broker answers for it. It delivers again, or keeps it as a dead letter, and its books say so.
// A component that gets some of each can't tell which of them it lost: then anything unfinished rules "holds" out, and only
// what is certain counts as too much traffic.

/** Work shorter than this loses more than a tenth of its pace to the engine's 10 ms steps. */
const BRIEF_MS = 50;

/** A component's counters, in dots. */
export interface Counts {
  arrived: number;
  /** Turned away by one of its own limits. */
  refused: number;
  /** Given up, for any reason; in a diagram where something fails by itself, only because an answer came too late. */
  lost: number;
  /** Ran out of deliveries. */
  dead: number;
  /** Not finished, as far as its counters say. Any rules "holds" out. */
  gone: number;
  /** Lost for good, for certain. */
  sure: number;
  /** Of those, what isn't explained by something that fails by itself. */
  blamed: number;
  /** And of those, the ones that a full queue or another limit surely turned away: no answer came too late, no breaker was open. */
  turned: number;
}
/** Messages got to a component that nobody else answers for. */
export type Given = readonly { node: string; dots: number }[];

/** Why a component turned something away: one of its own limits. Not a request it has no route for, or can't read. */
const overLimit = (reason: string) =>
  reason === "concurrency" || reason.startsWith("shed: ") || QUOTA_UNITS.some((unit) => reason.endsWith(`: ${unit}`));

/** Whether a component, one of its endpoints or anything else in it fails so many of a hundred by itself. */
function failsItself(props: unknown): boolean {
  let fails = false;
  JSON.stringify(props, (key, value) => {
    fails ||= (key === "failureRate" || key === "errorRate") && value > 0;
    return value;
  });
  return fails;
}

/** Calls over a connection that failed in the end, after every attempt. */
export const failedCalls = (e: EdgeSimState | undefined) =>
  e?.calls ? (e.calls.requests === undefined ? e.calls.failed : e.calls.requests - (e.calls.succeeded ?? 0)) : 0;

/** `put`: components that something is sent from, or put straight into. */
export function createBooks(diagram: DiagramFile, { setup }: Simulation, put: ReadonlySet<string>, engine: SimEngine) {
  const topology = compileTopology(diagram);
  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const waits = revisionAtLeast(diagram.planning?.revision, "p3-w1");
  const calls = topology.edges.filter((e) => e.sync);
  const callIds = new Set(calls.map((e) => e.id));
  let itself: string | undefined;
  const nodes = diagram.nodes.flatMap((n) => {
    const role = roles.get(n.id)!;
    if (role === "none" || isMonitoring(n.stencil)) return [];
    const props = resolveNodeProps(diagram, n, setup?.props?.[n.id] ?? {});
    if (failsItself(props)) itself ??= n.id;
    const into = topology.edges.filter((e) => e.to === n.id && !e.deny);
    const called = into.filter((e) => e.sync && waits).length;
    const read = into.filter((e) => brokerRole(roles.get(e.from)!)).length;
    const given = into.length > called + read || put.has(n.id) || !into.length;
    const kinds = Number(given) + Number(called > 0) + Number(read > 0);
    return [
      {
        id: n.id,
        broker: brokerRole(role),
        /** Its replicas have only so much processor time each, and messages take some of it. */
        shares:
          !!props.resources?.cpuMsPerMessage && !!(props.resources.cpuLimitMilli ?? props.resources.availableCpuMilli),
        caches: cacheEnabled(diagram.planning, n.stencil, role, { ...n.props, ...setup?.props?.[n.id] }.cache),
        brief: role === "processor" && props.latencyMs > 0 && props.latencyMs < BRIEF_MS,
        into,
        gets: kinds > 1 ? "mixed" : given ? "given" : called ? "called" : "read",
      } as const,
    ];
  });
  const unread = nodes.filter((n) => n.broker && !topology.groups.get(n.id)?.length);
  /** `given`: what got to each component so far that came along no connection. `over`: nothing is under way any more. */
  const read = (given: Given, over: boolean) => {
    const { nodes: state, edges } = engine.snapshot();
    const late = engine.timeoutLosses(callIds);
    const counts = new Map<string, Counts>();
    const refusedAt = (id: string) =>
      Object.entries(state[id]?.rejectionReasons ?? {}).reduce((sum, [why, n]) => sum + (overLimit(why) ? n : 0), 0);
    /** Of so many lost there, those that can only be a limit's doing, there or at what it calls. */
    const turnedAway = (id: string, lost: number) => {
      if (!(lost > 0)) return 0;
      const reached = new Set([id, ...dependsOn(id)]);
      const cancelled = calls.reduce(
        (sum, e) => sum + (reached.has(e.from) ? (edges[e.id]?.calls?.shortCircuited ?? 0) : 0),
        0,
      );
      return Math.max(
        0,
        Math.min(
          lost - cancelled,
          [...reached].reduce((sum, to) => sum + refusedAt(to), 0),
        ),
      );
    };
    for (const { id, broker, into, gets } of nodes) {
      const n = state[id];
      if (!n) continue;
      const rejected = n.rejected ?? 0;
      const refused = refusedAt(id);
      // Refused for what it is: that's no limit.
      if (rejected - refused > 1e-6) itself ??= id;
      const arrived =
        into.reduce((sum, e) => sum + (edges[e.id]?.delivered ?? 0), 0) +
        given.reduce((sum, s) => sum + (s.node === id ? s.dots : 0), 0);
      const dead = broker ? n.deadLettered + n.dropped : 0;
      const unfinished = rejected + Math.max(n.dropped, n.failed);
      // Whatever became of it, if it wasn't finished, it's missing. (Each source rounds to a whole dot.)
      const missing = over ? arrived - n.processed : 0;
      const gone = broker
        ? dead
        : gets === "called"
          ? 0
          : gets === "read"
            ? n.dropped + rejected
            : Math.max(unfinished, missing > 1 + 1e-6 ? missing : 0);
      const sure = broker ? dead : gets === "given" ? unfinished : gets === "mixed" ? (n.shedLost ?? 0) : 0;
      const overdue = late[id] ?? 0;
      const blamed = !itself ? sure : broker ? 0 : Math.min(sure, refused + overdue);
      counts.set(id, {
        arrived,
        refused,
        lost: broker ? 0 : itself ? overdue : n.dropped,
        dead: itself ? 0 : dead,
        gone,
        sure,
        blamed,
        turned: broker ? 0 : itself ? Math.min(blamed, refused) : turnedAway(id, blamed - overdue),
      });
    }
    return counts;
  };
  /** What is under way anywhere. What nobody reads is kept, and that's its end. */
  const underWay = () => {
    const kept = unread.reduce((sum, { id }) => sum + (engine.measure({ node: id, field: "backlog" }) ?? 0), 0);
    const left = engine.metrics().inSystem - kept;
    return left < 1e-6 ? 0 : left;
  };
  /** These, and all that made them lose something in the end: what they called in vain, and who reads from them. */
  const behind = (lost: readonly string[]) => {
    const { edges } = engine.snapshot();
    const found = new Set(lost);
    for (const id of found)
      for (const e of topology.edges)
        if (e.from === id && (e.sync && waits ? failedCalls(edges[e.id]) > 1e-6 : brokerRole(roles.get(id)!)))
          found.add(e.to);
    return found;
  };
  /** All that a component calls or, for a broker, that reads from it, and what those call. */
  const dependsOn = (id: string, found = new Set<string>()): Set<string> => {
    for (const e of brokerRole(roles.get(id)!) ? topology.edges : calls)
      if (e.from === id && !found.has(e.to)) {
        found.add(e.to);
        dependsOn(e.to, found);
      }
    return found;
  };
  /**
   * Which steps surely made one message get lost, going by what changed while it was the only one: what a step failed or
   * turned away itself, or gave up waiting for. None where it may have been another.
   */
  const culprits = (lost: string, was: SimSnapshot, now: SimSnapshot) => {
    const found = new Set<string>();
    const seen = new Set<string>();
    const call = (edge: string) => {
      const of = ({ edges }: SimSnapshot) => {
        const e = edges[edge];
        return [
          failedCalls(e) - (e?.calls?.fallback ?? 0),
          e?.calls?.timedOut ?? 0,
          e?.calls?.failed ?? 0,
          e?.calls?.shortCircuited ?? 0,
        ];
      };
      const before = of(was);
      const [vain, late, failed, cancelled] = of(now).map((n, i) => n - before[i]);
      // Every attempt may have ended in its own way.
      return { vain, late: vain - (failed - late), answered: vain - late - cancelled };
    };
    const failures = (id: string) => {
      const of = (n?: SimSnapshot["nodes"][string]) => (n ? (n.rejected ?? 0) + Math.max(n.dropped, n.failed) : 0);
      return of(now.nodes[id]) - of(was.nodes[id]);
    };
    const visit = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (brokerRole(roles.get(id)!)) {
        const readers = new Set(
          topology.edges.filter((e) => e.from === id && !e.dlq && failures(e.to) > 1e-6).map((e) => e.to),
        );
        if (!readers.size) found.add(id);
        else if (readers.size === 1) visit([...readers][0]);
        return;
      }
      let own = failures(id);
      for (const e of waits ? calls.filter((c) => c.from === id) : []) {
        const { vain, late, answered } = call(e.id);
        own -= vain;
        if (late > 1e-6) found.add(id);
        if (answered > 1e-6) visit(e.to);
      }
      if (own > 1e-6) found.add(id);
    };
    visit(lost);
    return found;
  };
  return { engine, topology, nodes, calls, callIds, read, underWay, behind, dependsOn, culprits };
}
export type Books = ReturnType<typeof createBooks>;
