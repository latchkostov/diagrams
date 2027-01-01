## Add a consumer without restarting: what is left

In Free play, the first reader of a topic or queue joins the run as it goes on
([how](../SIMULATION.md#a-component-joins-a-run)). The [plan](../research/live-additions.md) has the details of what still restarts:

- **Saved simulations** (step 2). Seeking to before and after the addition, "Joins at 0:42" on its card, and the whole diagram
  for the story, reports, slow calls and size limits. Until then a new component restarts the run, and Live says so.
- **Shared runs** (step 3). Followers and people who join late need the addition at its moment.
- **A second reader**, in the same group or its own. Whose turn it is with a message already on its way isn't settled.
- **A connection drawn later**, for example from the new consumer to its database, and a consumer added together with one.
  It may have to stay a restart: no exact comparison is known.

Live has about 4 kB left under its size limit.
