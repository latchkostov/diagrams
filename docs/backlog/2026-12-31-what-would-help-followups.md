## What would help?: follow-ups

Left out of the [first version](../research/what-would-help.md).

- **Slow and overloaded components.** An outage refuses calls at once and takes every replica down, so timeouts, replicas
  and queue limits seldom show a difference. Replaying a component that is slow would show what they are for.
- **Pairs of changes**, such as a retry with a breaker, and more than one value of a setting.
- **Whole boundaries and cut connections.** A cut connection is where a timeout matters most: nobody is told.
- **Agents.** `rank_outages` could answer the same question with the same words.
- **Translate the new messages** (`whatHelps`, and `whatBreaks.help` and `whatBreaks.helpHint`). They show in English until
  then.
- **The ranking's own count of fallback answers.** What breaks first? counts requests that completed with a stand-in, over the
  normal run. A caller that always uses one fallback and then a second too is listed with 0 requests
  (`src/checks/outageSweep.ts`). What would help? counts the answers.
- **The endpoint's method in the other retry checks.** `src/checks/resilienceFindings.ts` and `src/ai/resilience.ts` read a
  request's method from its route only, so a call to a POST endpoint without a route counts as "not known".
- **A browser test of a view-only guest** in a room. That they get the results without **Try it** is covered by a component
  test only.
