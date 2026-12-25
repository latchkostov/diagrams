import { newPlanningProps } from "../model/planning";
import { cacheCapable, cacheEnabled } from "../model/caching";
import type {
  DiagramEdge,
  DiagramFile,
  DiagramNode,
  Expectation,
  Simulation,
  SimRole,
  TimelineStep,
} from "../model/types";
import { activeCall, compileTopology, forwardingShare, type CompiledEdge } from "../sim/topology";
import { stencilRole } from "../stencils/roles";
import { equal } from "../tutorials/paths";
import type { Challenge, Goal, GoalCheck } from "./types";

// What keeps a challenge a puzzle (docs/research/challenges.md). `restore` puts the facts back: how much traffic comes,
// how long each part takes and what one instance does at once. `problems` finds the shortcuts numbers can't see.

/**
 * What a person may set on a part. An allow list, so a setting the app gets later is a fact until it's added here: one
 * that makes a part faster must not solve a challenge by accident. Autoscaling isn't yours: it needs to know how much
 * CPU the work takes, which would be a second say in how fast a part is.
 */
const YOURS = [
  "replicas",
  "partitions",
  "queue",
  "cache",
  "maxDeliveryCount",
  "deadLetter",
  "redeliveryMs",
  "retry",
  "retryBackoffMs",
  "healthChecks",
] as const;
/** And on a connection. Of the caller's settings, all but how long handling a reply takes. */
const YOUR_LINES = ["group", "groupOrigin", "dlq", "priority", "caller"] as const;

type Props = Record<string, unknown>;

/** `facts` with what may be changed taken from `now`. */
function merged(now: Props | undefined, facts: Props | undefined, yours: readonly string[]): Props | undefined {
  const out: Props = {};
  for (const [key, value] of Object.entries(facts ?? {})) if (!yours.includes(key)) out[key] = value;
  for (const key of yours) if (now?.[key] !== undefined) out[key] = now[key];
  return Object.keys(out).length ? out : undefined;
}

const callerOf = (props: Props | undefined) => props?.caller as Props | undefined;

/** What a part fresh from the stencils comes with. */
const fresh = (stencil: string, planning: DiagramFile["planning"]) =>
  newPlanningProps(stencilRole(stencil), planning, stencil);

function restoreNode(node: DiagramNode, start: DiagramFile, planning: DiagramFile["planning"]): DiagramNode {
  const own = start.nodes.find((n) => n.id === node.id);
  // A copy does the same work, so it's no faster. Any other new part works as one fresh from the stencils does.
  const model = own ?? start.nodes.find((n) => n.stencil === node.stencil);
  const props = merged(node.props, model ? model.props : fresh(node.stencil, planning), YOURS) ?? {};
  // The run empties this cache: without one there would be nothing to test.
  if (own?.props?.cache) props.cache ??= own.props.cache;
  const { props: _, ...rest } = node;
  return { ...rest, stencil: own?.stencil ?? node.stencil, ...(Object.keys(props).length ? { props } : {}) };
}

function restoreEdge(edge: DiagramEdge, start: DiagramFile): DiagramEdge {
  const own = start.edges.find((e) => e.id === edge.id);
  const props = merged(edge.props, own?.props, YOUR_LINES);
  const caller = callerOf(props);
  if (props && caller && "replyMs" in caller) {
    const { replyMs: _, ...rest } = caller;
    props.caller = rest;
    if (!Object.keys(rest).length) delete props.caller;
  }
  const { props: _, ...rest } = edge;
  return { ...rest, ...(props && Object.keys(props).length ? { props } : {}) };
}

/** A part of the starting diagram and its copies, told by their stencil. */
export function copiesOf(challenge: Challenge, part: string, diagram: DiagramFile): string[] {
  const { stencil } = challenge.start().nodes.find((n) => n.id === part)!;
  return diagram.nodes.filter((n) => n.stencil === stencil).map((n) => n.id);
}

/** A copy of a broken part is broken too, and a release makes the page out of date in every cache. */
function faults(challenge: Challenge, diagram: DiagramFile): TimelineStep[] | undefined {
  const { nodes, planning } = diagram;
  const caches = nodes.filter((n) => cacheEnabled(planning, n.stencil, stencilRole(n.stencil), n.props?.cache));
  return challenge.run.timeline?.flatMap((step): TimelineStep[] => {
    if (step.action.do !== "fault" || !("node" in step.action.fault)) return [step];
    const { fault } = step.action;
    const hit = fault.kind === "purge" ? caches.map((n) => n.id) : copiesOf(challenge, fault.node, diagram);
    return hit.map((node) => ({ ...step, action: { do: "fault" as const, fault: { ...fault, node } } }));
  });
}

/** What the run does to copies as well, which has to be said: the parts that break, and caches a release empties. */
export function alsoHit(challenge: Challenge): { broken: string[]; caches: boolean } {
  const { nodes } = challenge.start();
  const faults = (challenge.run.timeline ?? []).flatMap(({ action }) =>
    action.do === "fault" && "node" in action.fault ? [action.fault] : [],
  );
  const broken = new Set(faults.filter((f) => f.kind !== "purge").map((f) => f.node));
  return {
    broken: [...broken].map((id) => nodes.find((n) => n.id === id)!.label),
    caches: faults.some((f) => f.kind === "purge"),
  };
}

/** What a run watches for each check, in the goals' order. A check only the test can make has nothing to watch. */
export function watched(challenge: Challenge, diagram: DiagramFile) {
  const id = (goal: Goal, i: number, node?: string) => `${goal.id}-${i}${node ? `-${node}` : ""}`;
  return challenge.goals.flatMap((goal) =>
    goal.checks.map((check, i): { goal: Goal; check: GoalCheck; expectations: Expectation[] } => {
      const label = goal.label();
      let expectations: Expectation[] = [];
      if ("different" in check) {
        // The nearest Live can show: how much arrived, copies and all.
        const { at, atLeast } = check.different;
        expectations = [{ id: id(goal, i), label, metric: { node: at, field: "processed" }, op: ">=", value: atLeast }];
      } else if ("expect" in check) {
        const { expect, copies } = check;
        expectations = [{ ...expect, id: id(goal, i), label }];
        if (copies && "node" in expect.metric) {
          const { metric } = expect;
          for (const node of copiesOf(challenge, metric.node, diagram))
            if (node !== metric.node)
              expectations.push({ ...expect, metric: { ...metric, node }, id: id(goal, i, node), label });
        }
      }
      return { goal, check, expectations };
    }),
  );
}

/**
 * The challenge's run as a saved simulation: the one Live offers and, with other seeds, the one the test plays. In a
 * diagram with copies of a part, what happens to the part happens to them too.
 */
export function challengeRun(
  challenge: Challenge,
  seed: number = SEEDS[0],
  diagram: DiagramFile = challenge.start(),
): Simulation {
  const timeline = faults(challenge, diagram);
  return {
    id: "challenge",
    title: challenge.title(),
    seed,
    ...structuredClone(challenge.run),
    ...(timeline && { timeline }),
    expectations: watched(challenge, diagram).flatMap((w) => w.expectations),
  };
}
export const SEEDS = [1, 2, 3] as const;

/** The diagram a challenge opens with. */
export function challengeStart(challenge: Challenge): DiagramFile {
  return { ...challenge.start(), simulations: [challengeRun(challenge)] };
}

export interface Restored {
  /** The diagram the test plays: the person's own, with the facts as they were. */
  diagram: DiagramFile;
  /** What had to be put back: parts, connections, and the run. */
  changed: { nodes: string[]; edges: string[]; run: boolean };
  /** New parts nobody changed, which now work like the one they add to. Not a change to undo, but worth saying. */
  matched: string[];
}

const same = (a: object | undefined, b: object | undefined) => {
  const clean = (p: object | undefined) =>
    Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => v !== undefined));
  return equal(clean(a), clean(b));
};

/** The person's diagram with every fact of the problem put back, and what that changed. Changes nothing it's given. */
export function restore(challenge: Challenge, now: DiagramFile): Restored {
  const start = challengeStart(challenge);
  const run = start.simulations![0];
  const changed: Restored["changed"] = { nodes: [], edges: [], run: false };
  const matched: string[] = [];
  // All of it, not only the version: a file can bring addresses and quotas for parts that aren't there.
  const planning = start.planning!;
  const nodes = now.nodes.map((node) => {
    const next = restoreNode(node, start, planning);
    if (next.stencil === node.stencil && same(next.props, node.props)) return node;
    const facts = fresh(node.stencil, planning) as Props | undefined;
    const untouched = Object.entries(node.props ?? {}).every(
      ([key, value]) => (YOURS as readonly string[]).includes(key) || equal(value, facts?.[key]),
    );
    const added = untouched && !start.nodes.some((n) => n.id === node.id);
    (added ? matched : changed.nodes).push(node.id);
    return next;
  });
  const edges = now.edges.map((edge) => {
    const next = restoreEdge(edge, start);
    if (same(next.props, edge.props)) return edge;
    changed.edges.push(edge.id);
    return next;
  });
  const saved = now.simulations ?? [];
  const own = saved.find((s) => s.id === run.id);
  // Its words may be in another language than the one on screen now: only what plays counts.
  changed.run = !own || !equal(played(own), played(run)) || !same(now.planning, planning);
  const simulations = changed.run ? [run, ...saved.filter((s) => s.id !== run.id)] : saved;
  const any = matched.length > 0 || changed.run || changed.nodes.length > 0 || changed.edges.length > 0;
  return {
    diagram: any ? { ...now, format: start.format, planning, nodes, edges, simulations } : now,
    changed,
    matched,
  };
}

const played = ({ title: _, description: __, expectations, ...sim }: Simulation) => ({
  ...sim,
  expectations: expectations?.map(({ label: _, ...e }) => e),
});

/** The replicas of every service. Queues, databases, caches and gateways aren't counted. */
export const replicasOf = (diagram: DiagramFile): number =>
  diagram.nodes
    .filter((n) => stencilRole(n.stencil) === "processor")
    .reduce((sum, { props }) => {
      // As the engine reads it: whole, and never fewer than one.
      const replicas = props?.replicas;
      return sum + (typeof replicas === "number" && Number.isFinite(replicas) ? Math.max(1, Math.floor(replicas)) : 1);
    }, 0);

/** Why a diagram isn't an answer, whatever its numbers: the first thing to put right. */
export type RuleProblem =
  | { kind: "missing"; part: string }
  /** `by`: another kind of service that does this part's work instead. */
  | { kind: "around"; part: string; by?: string }
  | { kind: "unreached"; part: string; by?: Store }
  | { kind: "unasked"; from: string; to: string; why?(): string; by?: Store };
/** A store on the way, which answers by itself instead of asking on. `cache`: it would ask on if it had cache rules. */
export interface Store {
  label: string;
  cache: boolean;
}

interface Lines {
  role(id: string): SimRole;
  /** Every connection messages take. */
  flows: CompiledEdge[];
  /** Of those, the ones that wait for an answer. */
  requests: CompiledEdge[];
}
/**
 * Where messages go and who waits, by the engine's own rules (src/sim/topology.ts): a store answers by itself unless it
 * caches, and nobody waits for a queue's readers or on a dead-letter route.
 */
function linesOf(diagram: DiagramFile): Lines {
  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const role = (id: string) => roles.get(id)!;
  const caches = new Set(
    diagram.nodes.filter((n) => cacheEnabled(diagram.planning, n.stencil, role(n.id), n.props?.cache)).map((n) => n.id),
  );
  const { edges } = compileTopology(diagram);
  return {
    role,
    flows: edges.filter(
      (e) =>
        !e.deny &&
        // Only a broker sends anything along its dead-letter route.
        !(e.dlq && role(e.from) === "processor") &&
        forwardingShare(role(e.from), e, "", "output", undefined, undefined, caches.has(e.from)) > 0,
    ),
    requests: edges.filter((e) => activeCall(role(e.from), e, caches.has(e.from))),
  };
}
/**
 * Whether everyone who asks `from` waits for one of `targets`, through any number of parts. A service asks all it's
 * connected to, so one will do. A gateway asks one at a time, so each of its ways has to.
 */
function waitsFor(from: string, targets: ReadonlySet<string>, { role, flows, requests }: Lines): boolean {
  const known = new Map([...targets].map((id) => [id, true]));
  const waits = (id: string): boolean => {
    if (known.has(id)) return known.get(id)!;
    known.set(id, false); // Going round in a circle isn't an answer.
    const asked = requests.filter((e) => e.from === id);
    const answer =
      role(id) === "gateway"
        ? asked.length > 0 && flows.every((e) => e.from !== id || (asked.includes(e) && waits(e.to)))
        : asked.some((e) => waits(e.to));
    known.set(id, answer);
    return answer;
  };
  return waits(from);
}
/** `from` and everything its messages can get to over `lines`, going no further than a part `stop` names. */
function reach(from: string, lines: readonly CompiledEdge[], stop: (id: string) => boolean = () => false) {
  const seen = new Set([from]);
  // A Set's loop also visits what is added while it runs.
  for (const at of seen) if (at === from || !stop(at)) for (const e of lines) if (e.from === at) seen.add(e.to);
  return seen;
}
/** Every connection whose answer comes, at least in part, from `part` or a copy of it. */
export function answersFrom(challenge: Challenge, part: string, diagram: DiagramFile): string[] {
  const { requests } = linesOf(diagram);
  const copies = copiesOf(challenge, part, diagram);
  return requests.filter((e) => copies.some((id) => reach(e.to, requests).has(id))).map((e) => e.id);
}
/** Every connection into `part` or a copy of it. */
export function linesInto(challenge: Challenge, part: string, diagram: DiagramFile): string[] {
  const copies = new Set(copiesOf(challenge, part, diagram));
  return diagram.edges.filter((e) => copies.has(e.to)).map((e) => e.id);
}

export function problems(challenge: Challenge, diagram: DiagramFile): RuleProblem | null {
  const start = challenge.start();
  const { optional = [], through, asks = [] } = challenge.rules;
  const here = new Map(diagram.nodes.map((n) => [n.id, n]));
  for (const node of start.nodes)
    if (!here.has(node.id) && !optional.includes(node.id)) return { kind: "missing", part: node.label };

  const lines = linesOf(diagram);
  const { role, flows, requests } = lines;
  const label = (id: string) => here.get(id)?.label ?? start.nodes.find((n) => n.id === id)!.label;

  /** A store that `from` can get to, connected on to one of `targets`. It never asks them. */
  const answersItself = (from: string, targets: ReadonlySet<string>): { by?: Store } => {
    const id = [...reach(from, flows)].find(
      (id) =>
        role(id) === "store" &&
        diagram.edges.some(
          (e) => e.from === id && e.kind === "sync" && (targets.has(e.to) || waitsFor(e.to, targets, lines)),
        ),
    );
    return id === undefined ? {} : { by: { label: label(id), cache: cacheCapable(here.get(id)!.stencil, role(id)) } };
  };

  const sources = challenge.run.traffic.map(({ node }) => node);
  for (const { from, to, why } of asks) {
    const targets = new Set(copiesOf(challenge, to, diagram));
    // Of the part and its copies, the ones asked first: a copy nobody asks says nothing about the others.
    const copies = new Set(copiesOf(challenge, from, diagram));
    const asked = sources.flatMap((source) =>
      [...reach(source, requests, (id) => copies.has(id))].filter((id) => copies.has(id)),
    );
    const failing = (asked.length ? asked : [from]).find((id) => !waitsFor(id, targets, lines));
    if (failing === undefined) continue;
    return { kind: "unasked", from: label(failing), to: label(to), why, ...answersItself(failing, targets) };
  }

  for (const { part, to } of through) {
    const { stencil } = start.nodes.find((n) => n.id === part)!;
    const worker = (id: string) => here.get(id)!.stencil === stencil;
    const reaches = (id: string) => [...reach(id, flows)].some(worker);
    const known = new Set(start.nodes.map((n) => n.id));
    /** Among parts work goes through on the way around: a new service, which someone meant to do the same. */
    const around = (ids: Iterable<string>): RuleProblem => {
      const other = [...ids].find((id) => !known.has(id) && !worker(id) && role(id) === "processor");
      return { kind: "around", part: label(part), ...(other && { by: label(other) }) };
    };
    for (const source of sources) {
      if (!reaches(source))
        return {
          kind: "unreached",
          part: label(part),
          ...answersItself(source, new Set(copiesOf(challenge, part, diagram))),
        };
      const before = reach(source, flows, worker);
      if (to && before.has(to)) return around([...before].filter((id) => reach(id, flows, worker).has(to)));
      // A gateway or a queue sends each message one way: none of its ways may miss the part.
      for (const id of before) {
        if (worker(id) || !["gateway", "queue"].includes(role(id))) continue;
        const ways = flows.filter((e) => e.from === id && !e.dlq);
        const miss = ways.filter((e) => !reaches(e.to));
        if (miss.length && miss.length < ways.length) return around(miss.flatMap((e) => [...reach(e.to, flows)]));
      }
    }
  }
  return null;
}
