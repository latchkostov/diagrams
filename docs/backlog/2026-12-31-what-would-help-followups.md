## What would help?: follow-ups

Left out of the [first version](../research/what-would-help.md).

- **Overloaded components.** More traffic than it can take, beside being down or 5× slower. And slowdowns of a component whose
  outage loses nothing: it has no row to ask from.
- **Play the slowdown in Live** from its list, as an outage has.
- **Pairs of changes**, such as a retry with a breaker, and more than one value of a setting.
- **Whole boundaries.** Whose settings would be tried? They have several components and callers.
- **One rule for paired runs.** Compare how they run (`src/compare/runs/judge.ts`) and slowdowns (`src/checks/helpPlan.ts`) both
  ask that every run of one lies beyond every run of the other. The comparison itself could be one function.
- **One worker goes on after the other ruled a change out.** In a large diagram two share the runs. Once a run of one rules a
  difference out, the other still plays its own runs of that change, which can only add the lowest and highest to its line.
- **Connections folded into "about the same as an outage".** In the ranking they are only names, so What would help? for them
  starts from the connection's own menu (**What breaks if this is cut?**).
- **The largest diagrams may need Try the rest.** With eight runs, an outage in Black Friday commerce takes 48 s in one worker, of the
  60 s there are, and 11 s in two.
- **How many more or fewer.** Where the percentage has no room for it, a line says only that less or more arrives. It could say where,
  and how many.
- **The percentage is worked out three times** when a source waits: for all arrivals, the answers, and the rest (`outageDamage.ts`). The
  first is only needed for what still waits at the end.
- **Bigger dots, fewer messages.** In a sampled run every second pair has dots twice as big, which can take the second run below the 20
  messages it needs, after the first has shown a result. It then ends with "too few messages".
- **Stand-ins of a change that isn't a fallback.** One more of them is enough for the line, as in "63 answers were stand-ins (53
  before)" under a breaker.
- **Agents.** `rank_outages` could answer the same question with the same words.
- **Translate the new messages** of `whatHelps`. They show in English until then.
- **The ranking's own count of fallback answers.** What breaks first? counts requests that completed with a stand-in, over the
  normal run. A caller that always uses one fallback and then a second too is listed with 0 requests
  (`src/checks/outageSweep.ts`). What would help? counts the answers.
- **The endpoint's method in the other retry checks.** `src/checks/resilienceFindings.ts` and `src/ai/resilience.ts` read a
  request's method from its route only, so a call to a POST endpoint without a route counts as "not known".
- **A browser test of a view-only guest** in a room. That they get the results without **Try it** is covered by a component
  test only.
- **Copies in the ranking's percentage.** What breaks first? counts each delivery, so copies from retries and redelivery can hide part
  of a loss: a review found 1% where 133 of 300 shipments were lost. What would help? counts without them and shows no such
  percentage as a difference, but the line on what the slowdown does by itself still has it. `placesOf` (`src/checks/outageDamage.ts`)
  could be the percentage's own count.
- **"Can't tell" in sampled runs.** A queue divides each dot among its consumers. Where those call something or pass it on, What would
  help? takes that for a message that several had, and says nothing of any change. One dot for one message would do it (scale 1).
- **A dot split in two.** In a sampled run a limit can let part of a dot through. A copy of that part, asked again, counts as the other
  part, up to one dot.
