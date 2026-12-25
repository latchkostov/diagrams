import { newPlanningProps } from "../model/planning";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { equal } from "../tutorials/paths";
import type { Challenge } from "./types";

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

/** The challenge's run as a saved simulation: the one Live offers and, with other seeds, the one the test plays. */
export const challengeRun = (challenge: Challenge, seed: number = SEEDS[0]): Simulation => ({
  id: "challenge",
  title: challenge.title(),
  seed,
  ...structuredClone(challenge.run),
  expectations: challenge.goals.flatMap((goal) =>
    goal.checks.map(({ expect }, i) => ({ ...expect, id: `${goal.id}-${i}`, label: goal.label() })),
  ),
});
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

const same = (a: Props | undefined, b: Props | undefined) => {
  const clean = (p: Props | undefined) =>
    Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => v !== undefined));
  return equal(clean(a), clean(b));
};

/** The person's diagram with every fact of the problem put back, and what that changed. Changes nothing it's given. */
export function restore(challenge: Challenge, now: DiagramFile): Restored {
  const start = challengeStart(challenge);
  const run = start.simulations![0];
  const changed: Restored["changed"] = { nodes: [], edges: [], run: false };
  const matched: string[] = [];
  const planning = { ...now.planning, revision: start.planning!.revision };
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
  changed.run = !own || !equal(played(own), played(run)) || now.planning?.revision !== planning.revision;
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
    .reduce((sum, n) => sum + (Number(n.props?.replicas ?? 1) || 0), 0);

/** Why a diagram isn't an answer, whatever its numbers: the first thing to put right. */
export type RuleProblem =
  | { kind: "missing"; part: string }
  | { kind: "around"; part: string }
  | { kind: "unreached"; part: string }
  | { kind: "unasked"; from: string; to: string };

export function problems(challenge: Challenge, diagram: DiagramFile): RuleProblem | null {
  const start = challenge.start();
  const { optional = [], through, asks = [] } = challenge.rules;
  const here = new Map(diagram.nodes.map((n) => [n.id, n]));
  for (const node of start.nodes)
    if (!here.has(node.id) && !optional.includes(node.id)) return { kind: "missing", part: node.label };

  const flows = diagram.edges.filter(
    (e) => (!e.relation || e.relation === "flow") && here.has(e.from) && here.has(e.to),
  );
  /** `from` and everything its messages can get to over `lines`, going no further than a part `stop` names. */
  const reach = (from: string, lines: readonly DiagramEdge[], stop: (id: string) => boolean = () => false) => {
    const seen = new Set([from]);
    // A Set's loop also visits what is added while it runs.
    for (const at of seen) if (at === from || !stop(at)) for (const e of lines) if (e.from === at) seen.add(e.to);
    return seen;
  };
  const role = (id: string) => stencilRole(here.get(id)!.stencil);
  const label = (id: string) => here.get(id)?.label ?? start.nodes.find((n) => n.id === id)!.label;

  const requests = flows.filter((e) => e.kind === "sync" && !["queue", "topic", "stream"].includes(role(e.to)));
  for (const { from, to } of asks)
    if (!reach(from, requests).has(to)) return { kind: "unasked", from: label(from), to: label(to) };

  for (const { part, to } of through) {
    const { stencil } = start.nodes.find((n) => n.id === part)!;
    const worker = (id: string) => here.get(id)!.stencil === stencil;
    const reaches = (id: string) => [...reach(id, flows)].some(worker);
    for (const { node: source } of challenge.run.traffic) {
      if (!reaches(source)) return { kind: "unreached", part: label(part) };
      const before = reach(source, flows, worker);
      if (to && before.has(to)) return { kind: "around", part: label(part) };
      // A gateway or a queue sends each message one way: none of its ways may miss the part.
      for (const id of before) {
        if (worker(id) || !["gateway", "queue"].includes(role(id))) continue;
        const ways = flows.filter((e) => e.from === id && !e.props?.dlq);
        if (ways.some((e) => reaches(e.to)) && !ways.every((e) => reaches(e.to)))
          return { kind: "around", part: label(part) };
      }
    }
  }
  return null;
}
