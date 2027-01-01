# Live health, proven fixes and run summaries

Owner decisions of 31 December 2026, checked against the app before anything was changed.

## What was already there

- **Health.** One window (`src/live/healthWindow.ts`): failures, timeouts, losses and refusals of the last ten simulated
  seconds, the state now, and a queue that keeps growing (by more than 10 messages, three dots or 20% in the window).
  Totals stay under Outcomes, **Since restart**. Pausing keeps the window, seeking back restores it, a restart empties it.
- **Fixes.** The callout already offered only the first change that a same-seed replay of the run proved
  (`confirmedResilienceFix`, `confirmedCacheFix`, `confirmedThreadFix`), applied as one Undo step.
- **An example.** _A cache stampede_ (`cache-stampede`, **TTL only**) already ended in a proven fix.

## What was missing

Playing every public simulation, and a few made-up runs, showed these:

| Case               | Before                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| Flicker            | "All threads busy" was read at one instant: the stampede's origin changed its mind up to 148 times  |
| Little traffic     | One failing request every 12 s: attention for 10 s, healthy for 2 s, and so on                      |
| Every place agrees | A card said "Needs attention" for busy threads, retries or a failover; its tile and boundary didn't |
| Connections        | A message connection to a component that was down, or losing messages, said "Healthy"               |
| Pills              | Calls that failed without a timeout looked fine                                                     |
| Words              | "No failures or losses recorded" after earlier losses; the same words once the run had ended        |
| The fix            | Nothing said what the replay measured, or that changes were replayed and none worked                |
| Run summaries      | "Payments failed in…" and "order-status requests" on anyone's diagram of that shape                 |

## What changed

- **The window and the growth rule are the same.** What has a threshold now needs more to start than to stay: busy threads
  half the window to start and two fifths to stay, retries 1.2 attempts a request and under 1.1 to end. Busy threads and growth end three seconds
  after their rule last held. With at most three messages finished in twenty seconds, those twenty count.
- **Words never contradict the numbers beside them.** Ending a hold as soon as a pool or queue was empty brought up to 16
  quick changes back, so while the run goes on the words change instead ("All threads were busy a moment ago"). Without
  replicas or requests, and at the end of a run unless the pool is full and something waits, it ends at once.
- **A collapsed boundary is red for what its tile is red for.** It used to ignore failures and refusals under a tenth of the
  attempts, and showed timeouts as amber.
- **Replays judge recovery as before**, by ten seconds and nothing that settles.
- **Busy threads need attention only while something waits**: queued work, or a call that holds a thread. A full pool that
  keeps up said "new work waits" when none did.
- **One function decides** (`nodeProblems` in `src/live/problems.ts`); cards, the inspector, tiles and collapsed boundaries
  ask it. A topic nobody reads is no problem anywhere: it keeps its messages. A queue nobody reads is one while it grows.
- **The callout** shows what the replay measured without the change and with it, and what the change costs. When changes
  were replayed to the end and none worked it says so. When none could be replayed it claims nothing.
- **Run summaries** say what was measured, with the names in the diagram.

## Which change is offered

The smallest first, and the first proven one wins: for retries jitter, then a budget, a breaker, a queue limit, two attempts
(each keeps those before it); for a cache one fetch per item, then stale copies; for threads a scaler that is already there,
then a timeout, then not holding the thread. The budgets for replays are as they were. _A retry storm_ at its full 300
requests a second is over them, so it still shows events and no claim.
