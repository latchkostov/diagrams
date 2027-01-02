import { HealthWindow } from "../../live/healthWindow";
import { flowEdges } from "../../model/relations";
import { canProbeEdge } from "../../model/outageEligibility";
import type { DiagramFile } from "../../model/types";
import { createHeadlessRun } from "../../sim/headless";
import { stencilRole } from "../../stencils/roles";
import { Crossings, measures, type Measure } from "../measures";
import { allFaults, LOOKS, practiceRun, sameCause, sparedBy, type PracticeFault } from "./run";

// Which faults a practice may pick (docs/research/practise-your-own.md). It plays them, and keeps one only when a caller
// clearly notices it, and the numbers on screen leave it as the one cause: for as long as the practice goes on, and
// with no other fault that leaves the same one. In doubt it's left out. Only a worker and tests import this.

/** What the panel shows at every component and connection, as it's rounded there. */
export type Picture = Record<string, Record<string, number>>;

const shown = ({ kind, value }: Measure) =>
  kind === "count" ? Math.round(value) : kind === "rate" && value < 0.05 ? 0 : value;

/** Plays one fault, or none, and looks at those moments. */
export function* pictures(
  diagram: DiagramFile,
  fault: PracticeFault | undefined,
  looks: readonly number[],
): Generator<Picture, void, void> {
  const run = createHeadlessRun(diagram, practiceRun(diagram, fault), { remaining: Infinity });
  const health = new HealthWindow();
  const crossings = new Crossings();
  const spared = sparedBy(diagram, fault);
  let snapshot = run.units.realSnapshot();
  const see = () => {
    snapshot = run.units.realSnapshot();
    const own = spared === undefined ? undefined : snapshot.nodes[spared];
    if (own) own.failed = 0;
    health.observe(snapshot, 0, diagram.edges);
    crossings.observe({ snapshot });
  };
  see();
  for (const at of looks) {
    while (snapshot.time < at) {
      run.step(1_000);
      see();
    }
    yield Object.fromEntries(
      [...diagram.nodes, ...diagram.edges].map(({ id }) => [
        id,
        Object.fromEntries(measures(diagram, { snapshot }, crossings, id).map((m) => [m.key, shown(m)])),
      ]),
    );
  }
}

/** So much more work than usual stands out: three times as much, and this many more. */
const TIMES = 3;
const MORE = 5;
const num = (picture: Picture, id: string, key: string) => picture[id]?.[key] ?? 0;
const grew = (was: number, is: number) => is >= TIMES * was && is - was >= MORE;
/** What a component has to do itself, and what it only waits for. */
function work(numbers: Record<string, number> = {}) {
  const waiting = Object.keys(numbers).reduce((sum, key) => sum + (key.startsWith("waiting-") ? numbers[key] : 0), 0);
  return { own: Math.max(0, (numbers.busy ?? 0) - waiting), waiting, line: numbers.line ?? 0 };
}

/**
 * Everything the numbers allow as a cause, beside what they usually are: a person sees both, and nothing else here knows
 * what was done.
 * - Down: requests get across to it, and it handles none, has none in hand or in line, and waits for nobody that fails.
 * - Slow: far more work in hand or in line than usual, and not because it waits longer for others.
 * - Cut: the component before it is at work, or waits, and nothing gets across.
 */
export function causes(diagram: DiagramFile, picture: Picture, usual: Picture): PracticeFault[] {
  const see = (id: string, key: string) => num(picture, id, key);
  const edges = flowEdges(diagram.edges);
  const stencil = new Map(diagram.nodes.map((n) => [n.id, n.stencil]));
  return [
    ...diagram.nodes.flatMap(({ id, stencil }): PracticeFault[] => {
      const role = stencilRole(stencil);
      if (!picture[id] || role === "source" || role === "none") return [];
      const idle = num(usual, id, "rate") && !see(id, "rate") && !see(id, "busy") && !see(id, "line");
      const asked = edges.some((e) => e.to === id && see(e.id, "across"));
      const passedOn = edges.some((e) => e.from === id && (see(e.id, "failed") || see(e.id, "out")));
      const [was, is] = [work(usual[id]), work(picture[id])];
      // What waits in a queue says something about who reads it.
      const piled = grew(was.own, is.own) || (role !== "queue" && grew(was.line, is.line));
      return [
        ...(idle && asked && !passedOn ? [{ kind: "node", node: id, down: true } as const] : []),
        ...(piled && !grew(was.waiting, is.waiting) ? [{ kind: "slow", node: id, factor: 5 } as const] : []),
      ];
    }),
    ...edges
      .filter(
        (e) =>
          canProbeEdge(e, stencil.get(e.to)) &&
          num(usual, e.id, "across") &&
          !see(e.id, "across") &&
          (see(e.from, "rate") || see(e.id, "out") || see(e.id, "failed")),
      )
      .map((e): PracticeFault => ({ kind: "link", edge: e.id, cut: true })),
  ];
}

/** How many looks an outage that isn't offered gets: what it could be taken for shows early. */
const EARLY = 5;
const SHARE = 0.1;
const SLOWER_MS = 100;

/**
 * Whether somebody who waits for an answer is clearly worse off: a source, or a component that sends requests. One that
 * only has less to do isn't.
 */
export function hurts(diagram: DiagramFile, fault: PracticeFault, before: Picture, after: Picture): boolean {
  const at = fault.kind === "link" ? undefined : fault.node;
  const requests = flowEdges(diagram.edges).filter((e) => e.kind === "sync");
  /** The engine has the caller wait for these. Other requests are handled, or they aren't: nobody hears of it. */
  const waited = (id: string) => num(before, id, "out") || num(after, id, "out") || num(after, id, "failed");
  return requests.some((e) => {
    if (!num(before, e.id, "across") || e.from === at) return false;
    const was = (key: string) => num(before, e.from, key);
    const is = (key: string) => num(after, e.from, key);
    if (!waited(e.id) && (fault.kind === "link" ? e.id === fault.edge : fault.kind === "node" && e.to === at))
      return fault.kind === "link" || num(after, e.id, "across") > 0;
    return (
      // Ten seconds of requests, as the failures are counted.
      is("failed") - was("failed") >= Math.max(1, SHARE * was("rate") * 10) ||
      (is("rate") <= was("rate") / 2 && (num(after, e.id, "out") > 0 || num(after, e.id, "failed") > 0)) ||
      (was("time") > 0 && is("time") >= 2 * was("time") && is("time") - was("time") >= SLOWER_MS)
    );
  });
}

/** What playing one fault says. */
export interface Tried {
  fault: PracticeFault;
  /** The one cause its numbers leave at some moment, whether or not that's right: no other fault may leave the same. */
  leaves: PracticeFault[];
  /** It may be picked as far as this fault alone goes: what a person first sees, and the same moment without it. */
  fits?: { before: Picture; after: Picture };
}

/** Plays a share of the faults: every `of`-th, from `part`. The caller puts the shares together (`offered`). */
export function* tryFaults(diagram: DiagramFile, part = 0, of = 1): Generator<Tried, void, void> {
  const normal = [...pictures(diagram, undefined, LOOKS)];
  // What a person has beside the numbers all the time (./PractiseDialog.tsx).
  const usual = normal[0];
  // What looks wrong when nothing is, can't be told from the real thing.
  const always = normal.flatMap((picture) => causes(diagram, picture, usual));
  for (const [i, fault] of allFaults(diagram).entries()) {
    if (i % of !== part) continue;
    const leaves: PracticeFault[] = [];
    const seen: Picture[] = [];
    const spared = sparedBy(diagram, fault);
    let fits =
      !always.some((f) => sameCause(f, fault)) &&
      // It fails some by itself: then nobody can say which of them the cut made.
      (spared === undefined || normal.every((picture) => !num(picture, spared, "failed")));
    for (const picture of pictures(diagram, fault, LOOKS)) {
      const found = causes(diagram, picture, usual);
      if (found.length === 1 && !leaves.some((f) => sameCause(f, found[0]))) leaves.push(found[0]);
      fits &&= found.length === 1 && sameCause(found[0], fault) && hurts(diagram, fault, normal[seen.length], picture);
      // One that won't be picked only matters for what it could be taken for, early on and a while later.
      if (seen.push(picture) >= EARLY && !fits) break;
    }
    yield { fault, leaves, ...(fits && { fits: { before: usual, after: seen[0] } }) };
  }
}
