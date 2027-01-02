## What would help?: follow-ups

Left out of the [first version](../research/what-would-help.md).

- **Overloaded components.** More traffic than it can take, beside being down or 5× slower. And slowdowns of a component whose
  outage loses nothing: it has no row to ask from.
- **Play the slowdown in Live** from its list, as an outage has.
- **Pairs of changes**, such as a retry with a breaker, and more than one value of a setting.
- **Whole boundaries.** Whose settings would be tried? They have several components and callers.
- **One rule for paired runs.** Compare how they run (`src/compare/runs/judge.ts`) and slowdowns (`src/checks/helpPlan.ts`) both
  ask that every run of one lies beyond every run of the other. The comparison itself could be one function.
- **"Messages lost" of what a queue delivers again.** What breaks first? counts each failed attempt as lost, also when a queue
  then delivers the message again and all of them arrive: 0% missing beside "106 messages lost". Its notes say that retries
  count, but the row reads as a loss.
- **Agents.** `rank_outages` could answer the same question with the same words.
- **Translate the new messages** of `whatHelps`. They show in English until then.
- **The ranking's own count of fallback answers.** What breaks first? counts requests that completed with a stand-in, over the
  normal run. A caller that always uses one fallback and then a second too is listed with 0 requests
  (`src/checks/outageSweep.ts`). What would help? counts the answers.
- **The endpoint's method in the other retry checks.** `src/checks/resilienceFindings.ts` and `src/ai/resilience.ts` read a
  request's method from its route only, so a call to a POST endpoint without a route counts as "not known".
- **A browser test of a view-only guest** in a room. That they get the results without **Try it** is covered by a component
  test only.
