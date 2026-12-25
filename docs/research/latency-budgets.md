# Latency budgets, second round

Plan for the rest of P11. The first round shows, at the end of a run, whether a saved p50 or p95 expectation was met,
and names the slowest hops on asynchronous paths.

## What people get

1. **Set a budget where the time is shown.** A component's or connection's context menu, Ctrl+K, and the response-time
   section in Live's details open one small dialog: "p95 must stay under … ms". Saving adds an ordinary expectation.
2. **Where a request's time goes, there and back.** When a budget is checked at the end of a run, each row can say which
   parts the slow calls consisted of: waiting for a turn, the work, waiting for a free connection, the way there and
   back, retries, a fallback, each downstream call.
3. **An example** of a budget missed because of one slow hop, and the change that brings it back.
4. **Inspector fields stay in place** when findings and other late content arrive above them.

## Decisions

### Setting a budget

- One dialog, loaded when it's opened. No new permanent control.
- It goes into the simulation chosen in Live, or else the first saved one. With more than one, a select shows which.
- In free play, a new simulation is offered first and the saved ones can be chosen. With no saved simulation there is
  only the new one. Saving makes it from the diagram's own rates (or free play's), together with the budget: one Undo
  step.
- The value starts from what Live measures now, with 10% room, and the dialog says so. With nothing measured it's empty.
- A budget for the same component and percentile in that simulation is opened for editing instead of added twice.
- A connection has no percentile of its own in the simulation, so the budget is measured at the component it leads to,
  and the dialog says so. Components without a measured time (brokers, notes) don't offer the action.
- File format: nothing new. It's an `Expectation` as the simulation panel writes it.

### Where the time goes

- **Real calls, not averages.** The finished run is played again off screen with the same seed and the same changes made
  by hand, in a worker, and the calls whose time is nearest the percentile are followed. The replay must measure the same
  percentile as the run on screen. If it doesn't, nothing is shown rather than something else.
- **The parts add up.** Walk back from the moment the call ended along what it was waiting for: the call that answered
  last, before that the one it waited for, down to the start. Calls made at the same time count once, along the last to
  answer, so the parts are the critical path and their sum is the measured time.
- Time that can't be given to a step has its own part with a reason: the simulator's 10 ms step, or a component that was
  paused when its answer came.
- The report says which calls the numbers are from: how many, and from which time to which.
- The engine's recording is compiled only into the worker. Live, the canvas and the skill's viewer don't carry it.
- The replay is limited in time and messages. Past the limit, the report keeps what the first round shows.

## Edge cases

- Timed-out calls: the source measures them until the deadline. The callee may still work; that isn't counted.
- A request answered by a fallback counts the failed attempts, then the fallback's own time.
- Changes of the design while it runs can't be replayed: no breakdown.

## Left out

- A budget for one connection as such. It needs a new metric in the file format.
- Following calls while the run is still going.
