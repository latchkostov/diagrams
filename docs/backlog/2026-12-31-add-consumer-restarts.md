## Add a consumer without restarting: what is left

In Free play and in a saved simulation, the first reader of a topic or queue joins the run as it goes on
([how](../SIMULATION.md#a-component-joins-a-run)). The [plan](../research/live-additions.md) has the details of what still
restarts, and Live says so each time:

- **Shared runs**, on purpose. An addition that somebody misses, or gets in another order, leaves them with another run
  ([why](../research/live-additions.md#shared-runs)). A tried version is on the branch `live-add-shared` (#607).
- **A second reader**, in the same group or its own. Whose turn it is with a message already on its way isn't settled.
- **A connection drawn later**, for example from the new consumer to its database, and a consumer added together with one.
  It may have to stay a restart: no exact comparison is known.

Small ends from the reviews of #601 and #605:

- **A fix for one component can run out of budget because of another.** While it is tried, `planScaling`
  (`src/live/threadFixPlan.ts`) spends some on an autoscaled component that joined the run, which it can't advise on.
- **Undo clears the chart's earlier samples** (`#wayBack` in `src/live/controller.ts` resets the history). The run goes back to
  the moment before the addition, but its chart starts there.
