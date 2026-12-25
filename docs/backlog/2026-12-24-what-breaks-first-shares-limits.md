## What breaks first: where a share is still a few points off

Found when the shares were compared with ordinary runs (`src/checks/outageSweep.heavy.test.ts`). None is large in the
public examples.

- **A saturated queue with a limit** reads about 4 points low: the few messages it takes in after the outage make up for
  as many that were in it before.
- **A message that goes to two places** is short of what it delivers in all, not per place. One that no longer arrives at
  the first store but does at the second, where it normally doesn't, counts as unharmed.
- **A message with an early and a late arrival** (its caller's answer now, the last step 20 s later) and lost on the way:
  when the run ends before the late one would have come, only the early one counts as missing, but the message still weighs
  both. A component both ways depend on, in a run that ends during the late arrivals, read 32% to 48% instead of 55%.
- **Two components in random systems** of the second round's comparison: 33% where ordinary runs say 28.6%, and 95% where
  they say 100%. The first version gives the same shares.
