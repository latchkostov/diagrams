import { arrivalsOf } from "../checks/arrivals";
import { buildContext } from "../checks/context";
import { damage, watch, type Account } from "../checks/outageDamage";
import {
  outageSimulation,
  targetsOf,
  type OutageOutcome,
  type OutagePlan,
  type OutageTarget,
} from "../checks/outagePlan";
import { sweepOutages, type SweepOptions } from "../checks/outageSweep";
import { STEP } from "../sim/timing";
import type { DiagramEdge, DiagramFile, DiagramNode, TrafficShape } from "../model/types";

// Small diagrams for the tests of What breaks first, and what their outages did.

export const node = (id: string, stencil: string, props?: Record<string, unknown>): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  ...(props ? { props } : {}),
});
export const edge = (
  from: string,
  to: string,
  kind: "sync" | "async" = "sync",
  props?: DiagramEdge["props"],
): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind,
  ...(props ? { props } : {}),
});

/** Fast enough that nothing queues until something is down. */
export const fast = { latencyMs: 10, concurrency: 20 };

const steady = (ratePerSec: number): TrafficShape => ({ kind: "constant", ratePerSec, durationMs: 60_000 });

/** The diagram's own rates (or other traffic, by source) as a simulation "s" with a seed of its own. */
export const seeded = (d: DiagramFile, seed: number, shapes?: Record<string, TrafficShape>): DiagramFile => ({
  ...d,
  simulations: [
    {
      id: "s",
      title: "S",
      seed,
      durationMs: 30_000,
      traffic: Object.entries(
        shapes ??
          Object.fromEntries(
            d.nodes.flatMap(({ id, props }) =>
              typeof props?.ratePerSec === "number" ? [[id, steady(props.ratePerSec)]] : [],
            ),
          ),
      ).map(([id, shape]) => ({ id, node: id, shape })),
    },
  ],
});
export const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

/** Components only, unless asked for the rest. */
export function sweep(d: DiagramFile, opts: SweepOptions = {}) {
  const it = sweepOutages(d, { wallMs: Infinity, componentsOnly: true, ...opts });
  let plan: OutagePlan | undefined;
  const outcomes: OutageOutcome[] = [];
  for (;;) {
    const next = it.next();
    if (next.done)
      return { plan: plan!, outcomes, end: next.value, by: (id: string) => outcomes.find((o) => o.node === id)! };
    if (next.value.kind === "plan") plan = next.value.plan;
    if (next.value.kind === "outcome") outcomes.push(next.value.outcome);
  }
}

/** Only the plan, without taking anything down. */
export function planOf(d: DiagramFile, simulation?: string): OutagePlan {
  for (const step of sweepOutages(d, { wallMs: Infinity, simulation, componentsOnly: true }))
    if (step.kind === "plan") return step.plan;
  throw new Error("Nothing to play");
}

/** Everything the sweep would take down or cut, without doing it. */
export function outageTargets(d: DiagramFile, simulation?: string): OutageTarget[] {
  for (const step of sweepOutages(d, { wallMs: Infinity, simulation }))
    if (step.kind === "plan") return targetsOf(step.plan);
  return [];
}

/** Some of an account's messages, by number, as if they were all there were. */
const only = (account: Account, messages: readonly number[]): Account => {
  const some = <T>(all: readonly T[]) => messages.map((i) => all[i]);
  return {
    ...account,
    messages: some(account.messages),
    arrived: some(account.arrived),
    lost: some(account.lost),
    done: some(account.done),
    still: some(account.still),
    stillBy: some(account.stillBy),
    visits: new Map(
      [...account.visits].map(([id, { first, last, met }]) => [
        id,
        {
          first: Uint16Array.from(messages, (i) => first[i] ?? 0),
          last: Uint16Array.from(messages, (i) => last[i] ?? 0),
          met: Uint8Array.from(messages, (i) => met[i] ?? 0),
        },
      ]),
    ),
  };
};

/** Message by message, what the diagram's traffic comes to with nothing down, and what each outage does to it. */
export function accounts(d: DiagramFile, simulation?: string) {
  const plan = planOf(d, simulation);
  const ctx = buildContext(d);
  const ends = arrivalsOf(ctx, plan.simulation);
  const play = (down?: string) => {
    const { run, read, account } = watch(
      ctx,
      ends,
      down ? outageSimulation(plan, down) : plan.simulation,
      plan.startMs,
    );
    for (let at = 0; at < plan.simulation.durationMs!;) {
      run.step(STEP);
      read((at += STEP));
    }
    return account();
  };
  const normal = play();
  /** The numbers of the messages one source sent. */
  const from = (source: string) => normal.messages.flatMap(({ kind }, i) => (kind.includes(`"${source}"`) ? [i] : []));
  /** What became of some messages: where and when each arrived and was lost, and when it was done. */
  const stories = (of: Account, messages: readonly number[]) =>
    JSON.stringify(messages.map((i) => [of.arrived[i], of.lost[i], of.done[i]]));
  /** What an outage did to all messages, or to some of them. */
  const harm = (down: string, now = play(down), messages?: readonly number[]) =>
    messages
      ? damage(only(normal, messages), only(now, messages), plan, down, ends.leads)
      : damage(normal, now, plan, down, ends.leads);
  return { plan, play, normal, from, stories, harm };
}
