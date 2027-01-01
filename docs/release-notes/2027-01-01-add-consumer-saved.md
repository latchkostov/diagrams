## Add a consumer to a simulation that is running

Adding the first consumer of a topic or queue no longer starts a saved simulation again. It did so in Free play only.

- **The run goes on.** The consumer begins with what the topic kept, in the middle of a load step, an outage or a
  deployment. Try whether it would have caught up.
- **Go back and forth on the timeline.** Before the moment you added it, the consumer's card says "Joins at 42.0 s". After
  that, you see the same run again, number for number.
- **Undo** takes the run back to just before the addition.
- **The list of what happened** in the run has a line for it: "Order mailer joins the run".

Your saved simulation stays as it is. Play it again, and the consumer is there from the start.

**What still restarts the run:** every new component in a shared run, one that isn't the first reader, one that
the simulation itself names, an autoscaled one that it has settings for, and one you add after the run has ended.

The lesson "Backlog and lag" now says what happens: the run goes on, and the jobs that piled up are worked through.

How it works: [A component joins a run](../SIMULATION.md#a-component-joins-a-run).
