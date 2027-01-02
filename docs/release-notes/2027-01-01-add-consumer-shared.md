## Add a consumer to a run you share, and nobody starts again

Adding the first consumer of a topic or queue no longer restarts a run that others watch with you. Until now it did so only in
your own runs.

- **It joins for everybody at the same moment.** Everyone sees the same numbers before and after it, also somebody who
  comes later, loses the connection for a while, or takes over the run.
- **Go back to the moment it joined, or later**, and the run goes on as it was. Go back further, or to before a change
  in Inputs & capacity that came after it, and it's a new run for everybody, with the consumer there from the start. Live says
  so. In a run of your own the consumer waits for its moment ("Joins at 42.0 s").

**What still restarts a shared run:** Undo of the addition, a consumer that the simulation sets something for, and all that
restarts a run of your own. If somebody who uses Live by themselves starts to share a run with such an addition in it, that
run starts over at the same moment, and then has the consumer from the start.

Everybody needs this version of the app. Who has an older copy open is asked to load the page again.

Also fixed in shared runs:

- **A change that got lost on the way** is noticed while the run is paused or over, too. Before, somebody could see another state
  than everyone else until the run went on.
- Somebody whose copy of the diagram was behind a new run could lose that run. Now it waits a few seconds for the change.

How it works: [A component joins a run](../SIMULATION.md#a-component-joins-a-run).
