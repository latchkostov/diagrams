import type { DiagramFile, Simulation } from "../model/types";
import { resolveNodeProps } from "../sim/defaults";
import { resolveMultiplier } from "../sim/units";
import { stencilRole } from "../stencils/roles";
import { FEW_ANSWERS } from "./compare";
import { peakTogether } from "./load";
import type { LoadPlan } from "./plan";
import type { Played } from "./play";
import type { Results } from "./results";

// What a client's measurement can say about one component's settings. Only when the time it waited was that component's
// alone: with anything behind it, nobody can tell from outside which one was slow.

/** The most a processing time with full variation (0 to 2 times its mean) can be at its p95, in means. */
const MAX_TAIL = 1.9;
/** With more than this share of its places taken, requests begin to wait for one another. */
const MAX_BUSY = 0.7;
/** Errors have times of their own: with more of them than this, the times aren't those of the work. */
const MAX_FAILED = 0.2;

export interface Change {
  setting: "latencyMs" | "jitter" | "failureRate";
  /** Undefined: nobody set it. */
  from?: number;
  to: number;
}
export interface Adoption {
  node: string;
  label: string;
  answers: number;
  changes: Change[];
}
/** Why nothing can be taken over from a source's numbers. */
export type NotAdopted =
  /** Something is behind it, so the time isn't its own. */
  | "behind"
  /** Its times are set per endpoint, by the simulation, or it's a kind of component without a processing time. */
  | "settings"
  /** Too few answers. */
  | "few"
  /** Requests may have waited there: they do in the simulation, or the slowest are too far from the median. */
  | "waits"
  /** Its client also calls others, or others call it. */
  | "mixed"
  /** The file doesn't say how long this component took, or its numbers don't add up. */
  | "file"
  /** The requests, or what's behind the components, aren't what they were in the test. */
  | "changed";

/** What a component has when nobody set it (src/sim/defaults.ts). */
const DEFAULT_JITTER = 0.2;

const rounded = (ms: number) => (ms < 10 ? Math.round(ms * 10) / 10 : Math.round(ms));
const share = (n: number) => Math.round(n * 1000) / 1000;
const numeric = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function adoptable(
  diagram: DiagramFile,
  simulation: Simulation,
  plan: LoadPlan,
  results: Results,
  played: Played,
): { adoptions: Adoption[]; refused: { node: string; label: string; why: NotAdopted }[] } {
  const adoptions: Adoption[] = [];
  const refused: { node: string; label: string; why: NotAdopted }[] = [];
  // Without times, the simulation can't tell a queue from slow work either. The comparison says what to do about it.
  if (!played.timed) return { adoptions, refused };
  const changed = !!results.own && results.own.plan !== plan.id;
  for (const target of plan.targets) {
    const refuse = (why: NotAdopted) => void refused.push({ node: target.node, label: target.label, why });
    const node = diagram.nodes.find((n) => n.id === target.node);
    if (!node) continue;
    if (changed) {
      refuse("changed");
      continue;
    }
    if (diagram.edges.some((e) => e.from === node.id && (e.relation ?? "flow") === "flow")) {
      refuse("behind");
      continue;
    }
    const props = node.props ?? {};
    const role = stencilRole(node.stencil);
    if (
      !["processor", "gateway", "store", "none"].includes(role) ||
      props.endpoints !== undefined ||
      props.api !== undefined ||
      props.cache !== undefined ||
      (props.autoscaling !== undefined && (props.autoscaling as { mode?: unknown } | null)?.mode !== "off") ||
      props.resources !== undefined ||
      // The connection has a time of its own, which is in the client's too.
      diagram.edges.some((e) => e.to === node.id && numeric(e.props?.networkDelayMs)) ||
      // The simulation would put its own value over the new one.
      simulation.setup?.props?.[node.id] !== undefined ||
      simulation.setup?.status?.[node.id] !== undefined
    ) {
      refuse("settings");
      continue;
    }
    const callers = plan.sources.filter((s) =>
      plan.scenarios.some((x) => x.source === s.tag && x.target === target.tag),
    );
    const alone = callers.every((s) => !plan.scenarios.some((x) => x.source === s.tag && x.target !== target.tag));
    if (!target.covered || !alone) {
      refuse("mixed");
      continue;
    }
    const tag = results.own ? [...results.own.targets].find(([, id]) => id === node.id)?.[0] : undefined;
    const measured = tag ? results.parts.get(tag) : undefined;
    if (!measured?.ends || measured.p50 === undefined || measured.p95 === undefined) {
      refuse("file");
      continue;
    }
    if (measured.requests < FEW_ANSWERS) {
      refuse("few");
      continue;
    }
    // Errors and timeouts have times of their own; with many of them these aren't the times of the work.
    const wrong = (measured.ends.timed_out + measured.ends.refused + measured.ends.not_accepted) / measured.requests;
    const failed = measured.ends.failed / measured.requests;
    // How many places its requests would take, if they really worked that long: at the plan's highest rate.
    const { concurrency, replicas } = resolveNodeProps(diagram, node);
    const loads = plan.scenarios.filter((x) => x.target === target.tag).map((x) => x.load);
    const running = Math.max(1, Math.round(replicas * resolveMultiplier(simulation.multipliers?.capacity)));
    const busy = (peakTogether(loads) * measured.p50) / 1000 / (concurrency * running);
    if (
      !(measured.p50 > 0) ||
      measured.p95 > measured.p50 * MAX_TAIL ||
      played.queued.includes(node.id) ||
      !(busy <= MAX_BUSY) ||
      wrong > 0.01 ||
      failed > MAX_FAILED
    ) {
      refuse("waits");
      continue;
    }
    const wanted: Change[] = [
      { setting: "latencyMs", from: numeric(props.latencyMs), to: rounded(measured.p50) },
      { setting: "jitter", from: numeric(props.jitter), to: share((measured.p95 / measured.p50 - 1) / 0.9) },
      ...(role === "processor"
        ? [{ setting: "failureRate" as const, from: numeric(props.failureRate), to: share(failed) }]
        : []),
    ];
    const changes = wanted.filter(({ setting, from, to }) =>
      setting === "latencyMs"
        ? from === undefined || Math.abs(to - from) > from * 0.05
        : setting === "jitter"
          ? Math.abs(to - (from ?? DEFAULT_JITTER)) > 0.05
          : Math.abs(to - (from ?? 0)) >= 0.005,
    );
    if (changes.length) adoptions.push({ node: node.id, label: target.label, answers: measured.requests, changes });
  }
  return { adoptions, refused };
}
