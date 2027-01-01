## Add a consumer without restarting the run

Checked on 2026-12-31: **Add a consumer** in Live still starts the run again at 0 s, as any new component or connection does, and
Live says so ("The diagram changed, so the simulation restarted."). `structuralKey` (`src/live/controller.ts`) differs, so `updateDiagram`
builds a new engine. What the topic kept is gone, so nobody sees the new consumer work off the backlog.

It isn't a small fix. To keep the run going:

- **The engine** has to take nodes and connections while it runs. `load` (`src/sim/engine.ts`) compiles the topology, routes, groups,
  fault index and budgets at once, and clears everything that is under way.
- **Checkpoints** belong to one topology, so a seek to before the edit needs the diagram as it was then.
- **A run's origin** holds one diagram. Checks, the reports of deployments by hand and the slow calls play the run again from it, so an
  edit has to become one of its controls.
- **Shared runs** send `reload` for such an edit. Followers would need it as an edit at a moment, as `patch` is.

Start with additions only (a component and its connections). Removing something that has messages in it is harder.
