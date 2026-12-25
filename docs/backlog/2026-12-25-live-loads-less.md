## Live could load less at first

Found in the review of redelivery at the queue. Live's download has a limit of 126,300 B (gzip) and little room left.
Three parts come with it although they are only used on demand (bytes after minifying, before gzip):

- **Slow motion's code, about 7 kB gzip.** `src/live/slowmo/session.ts` (8,483 B), `controller.ts` (8,390 B) and
  `machine.ts` (4,289 B), 21.2 kB in all. `LiveSession.tsx` reaches it through `session/useTraceSpotlight.ts`. It is
  needed once somebody opens a trace in slow motion. The first click then waits for a download, so load it when a trace
  card opens.
- `src/sim/drillReport.ts` (4,621 B): when a drill ends.
- `src/live/session/useCapacityInputs.ts` (5,819 B): when Inputs opens.
