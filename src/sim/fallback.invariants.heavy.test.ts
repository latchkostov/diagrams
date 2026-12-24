import fc from "fast-check";
import { expect, it } from "vitest";
import { propertyRuns } from "../test/fastCheck";
import { recoveryWorkMs } from "../test/resilienceRecovery";
import { arbResilienceDiagram } from "../test/resilienceScenarios";
import { createEngine } from "./engine";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import type { EdgeSimProps } from "./types";

const transition = fc.record({
  tier: fc.nat({ max: 3 }),
  status: fc.constantFrom("paused" as const, "down" as const, "up" as const, "shrink" as const),
  ticks: fc.integer({ min: 1, max: 40 }),
});

it("F1–F5 hold across nested, partial and sampled calls, faults, drains and checkpoint replay", () => {
  fc.assert(
    fc.property(
      arbResilienceDiagram,
      fc.array(fc.option(fc.record({ latencyMs: fc.integer({ min: 0, max: 200 }) }), { nil: undefined }), {
        minLength: 1,
        maxLength: 4,
      }),
      fc.array(transition, { maxLength: 8 }),
      ({ diagram, scale }, fallbacks, transitions) => {
        let calls = 0;
        for (const edge of diagram.edges) {
          const caller = edge.props?.caller as EdgeSimProps["caller"];
          const fallback = fallbacks[calls % fallbacks.length];
          if (caller) calls++;
          if (caller && fallback) caller.fallback = fallback;
        }
        const tiers = diagram.nodes.filter((n) => n.id.startsWith("tier")).map((n) => n.id);
        const e = createEngine({
          seed: 7,
          scale,
          maxParticles: 0,
          verifyResilience: assertResilienceInvariants,
          verifyLedger: assertLedgerInvariants,
          verifyOutcomes: assertOutcomeInvariants,
        });
        const apply = (from: number, to: number) => {
          for (const { tier, status, ticks } of transitions.slice(from, to)) {
            const id = tiers[tier % tiers.length];
            if (status === "shrink") e.setNodeProps(id, { replicas: 1 });
            else e.setNodeStatus(id, status);
            e.step(ticks * 10);
          }
        };
        const half = transitions.length >> 1;
        const finish = () => {
          apply(half, transitions.length);
          for (const id of tiers) {
            e.setNodeStatus(id, "up");
            e.setNodeProps(id, { failureRate: 0 });
          }
          const seconds = Math.ceil(recoveryWorkMs(diagram, scale) / 1000) + 5;
          for (let i = 0; i < seconds && e.metrics().inSystem; i++) e.step(1000);
          return e.snapshot();
        };
        e.load(diagram);
        e.inject("source", 4);
        apply(0, half);
        const cp = e.checkpoint();
        const expected = finish();
        expect(expected.inSystem).toBe(0);
        for (const edge of Object.values(expected.edges)) expect(edge.calls?.held ?? 0).toBe(0);
        e.restore(cp);
        expect(finish()).toEqual(expected);
      },
    ),
    { numRuns: propertyRuns(30) },
  );
});
