## The story of a run: follow-ups

Left out of the [first version](../SIMULATIONS.md#the-story-of-a-run).

- **Keep the list open after a jump**, so somebody can step from line to line. Today End brings it back.
- **Jump back without losing what was done by hand.** Going back on the timeline drops later actions, so those lines are plain
  words. Keeping the actions would help the timeline too.
- **When it got better:** a queue that is empty again, and threads that are free again. Only faults tell their end.
- **How a deployment went.** The story says that a version starts going out; the drill report has the rest.
- **Retries that add less than double.** They need a limit that is as easy to defend.
- **Changes made by setting a property** in the timeline (a longer time per request, a failure rate) aren't told as faults.
- **A fault on a component that fails by itself** isn't told: the fault replaces its own failure rate, which can even be higher.
- **Something paused from the start** and started later isn't told.
- **Agents.** `simulate` could return the same moments.
- **Translate the new messages** (`runStory`). They show in English until then.
