## Dependency outages (roadmap item 2, part 1)

### What changed

- **Node outage** (`{ "kind": "node", "node": "payments-db", "down": true }`)
  is a new fault overlay for one node. It holds the node down over its own
  status, the way a boundary outage does for its members, so restoring it
  reveals whatever status the node had underneath (paused, for example).
- **Dependency outage** joins the drill presets in **Add step**. It targets the
  data store, outside dependency or model API that something calls first, then
  one something sends to, then the rest in diagram order. It adds a window: the
  outage, plus a restore step 10 seconds later.
- Losses at the downed node are attributed to the fault and planned
  (`intentional: "down"`), as for boundary outages, so Checks don't report the
  outage itself as a design problem.
- **Restore** in the node's Live menu and in the trouble callout clears a node
  outage. A boundary outage still has to be restored first.

### Chrome budget

Nothing new outside existing controls. The preset is one more entry in the
existing **Add step** menu, and **Node outage** is one more option in the step
editor's Fault kind select. The Live menu's **Take down** stays a status change:
the tutorial and existing tests depend on it, and a fault is what a saved drill
replays.

### Findings

- The preset adds its outage 2 seconds after the last step. With a short burst
  from **Simulate from here**, the outage can land after traffic has stopped.
  Showing that clearly is part of the drill report.
- Callers see the outage through what's already modelled: `callee-down`
  outcomes, timeouts, retries, breakers and health-checked routing. There is no
  fallback response, so a caller with no alternative can only fail or time out
  ([backlog](../backlog/2026-12-23-caller-fallbacks.md)).
- Next: the run-end drill report, which summarises each fault window: losses,
  caller failures, latency before, during and after, and recovery time.
