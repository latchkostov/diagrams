import type { DiagramFile, Simulation, TrafficProfile } from "../../model/types";
import type { Quota } from "../../model/admission";
import { createSimulationRun } from "../../sim/simulation";
import { createBooks, type Given } from "./books";

// The lightest load there is, for Try it in the simulation: one message at a time, each sent when the one before is done.
// What is lost even then isn't the traffic's doing, whatever the reason: a deadline that is shorter than the work, a request
// that costs more than a whole budget, a breaker that takes normal answers for slow ones.

/** At most so often each kind of message, and so many in all; and not for longer than this, simulated. */
const ALONE = { rounds: 20, messages: 100, ms: 300_000, eachMs: 30_000 };
/** Rate limits get time to fill up again between two messages, but not more than this. */
const REFILL_MS = 60_000;

/** The share of what got to each component that was lost there for good, and would be put down to the traffic. */
export function* lostAlone(
  diagram: DiagramFile,
  simulation: Simulation,
  sent: readonly Pick<TrafficProfile, "node" | "messageType">[],
  quotas: readonly Quota[],
): Generator<void, ReadonlyMap<string, number>, void> {
  const run = createSimulationRun(diagram, {
    ...simulation,
    durationMs: undefined,
    scale: 1,
    multipliers: undefined,
    traffic: [],
    timeline: [],
    expectations: [],
  });
  run.setTraceActions(false);
  const { engine } = run;
  const books = createBooks(diagram, simulation, new Set(sent.map((s) => s.node)), engine);
  const refillMs = Math.min(REFILL_MS, Math.max(0, ...quotas.map((q) => q.windowMs / Math.max(1, q.amount)))) + 100;
  const given: Given[number][] = [];
  const rounds = Math.max(1, Math.min(ALONE.rounds, Math.floor(ALONE.messages / sent.length)));
  let ms = 0;
  for (let round = 0; round < rounds && ms < ALONE.ms; round++)
    for (const { node, messageType } of sent) {
      engine.inject(node, 1, { type: messageType });
      given.push({ node, dots: 1 });
      const from = ms;
      do {
        engine.step(10);
        ms += 10;
        if ((ms - from) % 1000 === 0) yield;
      } while (ms - from < refillMs || (ms - from < ALONE.eachMs && books.underWay() > 0));
    }
  return new Map([...books.read(given, false)].map(([id, n]) => [id, n.arrived ? n.blamed / n.arrived : 0]));
}
