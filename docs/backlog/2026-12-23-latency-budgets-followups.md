## Latency budgets: quick-add, round-trip attribution and gallery example

P11 v1 shipped `p50`/`p95` budget expectations, run-end budget reporting with async hop attribution
(`src/sim/latencyHops.ts`, `src/live/LatencyBudget.tsx`), and failed-budget reporting in Checks evidence.
Follow-ups:

- **Quick-add budget:** add a `p50`/`p95` budget directly from the node inspector or the action registry
  (`src/editor/actions.ts`) instead of opening the simulation expectations list by hand.
- **Round-trip attribution:** attribute sync request round-trip budgets (sources and awaited callers)
  across downstream sync callees, including call wait and reply time.
- **Gallery example:** add a runnable gallery showcase built around a latency budget and a slow hop, with
  parity goldens.
