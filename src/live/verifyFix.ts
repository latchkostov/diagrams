import { confirmedCacheFix } from "./cacheFixPlan";
import type { Measured, TroubleAction } from "./observedTrouble";
import { confirmedResilienceFix } from "./resilienceFixPlan";
import { confirmedThreadFix, type ThreadFixRequest } from "./threadFixPlan";

/**
 * The callout's question, answered in the Checks worker: the first change that a same-seed replay of this run proves,
 * with what the run measured without it and with it. Each plan tries its changes smallest first, so the first proven
 * one is the smallest that works. When none is, `events` says how many were replayed to the end and didn't solve it,
 * and nothing at all when none was (refused, over budget, nothing to compare with): that proves nothing either way.
 */
export function verifyFix({ context, trouble, time }: ThreadFixRequest): TroubleAction | undefined {
  const { action } = trouble;
  let tried = 0;
  let measured: Measured | undefined;
  const failed = () => void tried++;
  const fix =
    action.kind === "cache"
      ? confirmedCacheFix({
          ...{ context, time, failed, node: action.node, rule: action.rule, item: action.item, edge: action.edge },
          proven: (before, after) => (measured = { before: before.maxFetches, after: after.maxFetches }),
        })
      : action.kind === "resilience"
        ? confirmedResilienceFix({
            ...{ context, time, failed, edge: action.edge },
            proven: (before, after) => (measured = { before: before.integral, after: after.integral }),
          })
        : confirmedThreadFix(
            { context, trouble, time },
            { failed, proven: (before, after, peak) => (measured = { before, after, ...(peak ? { peak } : {}) }) },
          );
  if (!fix) return tried ? { kind: "events", node: trouble.node, tried } : undefined;
  if (!measured) return fix;
  const [before, after] = [Math.round(measured.before), Math.round(measured.after)];
  // A change can be proven by something else, such as a goal it meets: a number that got no better isn't said.
  return (fix.kind === "resilience" ? after > before : after < before)
    ? { ...fix, measured: { ...measured, before, after } }
    : fix;
}
