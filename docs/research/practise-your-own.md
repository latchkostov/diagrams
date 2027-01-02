# Practise an outage on your own diagram

Proposal 4 in [next-round-2027-2.md](next-round-2027-2.md). It takes the view of [on-call practice](on-call-practice.md) to any
diagram with traffic.

## What a person does

**Practise an outage** opens over the whole window. The app takes a copy of the diagram without its simulations, picks one
outage at random (a component down, a component five times slower, or a cut connection) and runs the diagram's own traffic. The
person reads the numbers, chooses a place and what's wrong with it, and then sees what it was.

It is a window over the editor and not a page of its own: another page would unmount the editor and lose its undo history. The
canvas in it is not a second `CanvasView`, because that one tells the palette, Checks and the docks that it is the canvas.

## Which outages are picked

Decided by playing them (`src/challenges/practice/choose.ts`, in workers), each with the run a person then gets: the same traffic and
seed. An outage is offered only when all of this holds every three seconds, from 32 seconds into the run, when a person comes in, to 119. Then the run begins again.

1. **It harms a caller:** somebody who waits for an answer has a tenth more of its requests fail, half or less of them handled while
   its own calls wait or fail, or an answer that takes twice as long and at least 100 ms longer. Where the model has no waiting
   callers, only a request that is not handled at all counts.
2. **The numbers on screen leave one cause, and it's this one.** Three rules, applied to every component and connection, from the
   numbers the panel shows, rounded as they are there, beside what they usually are:
   - Down: requests get across to it, it handles none where it usually does, and it has none in hand or in line and waits for nobody.
   - Slow: three times as much work in hand or in line as usual and at least five more, and not because more of it waits for others.
   - Cut: nothing gets across where something usually does, while the component before it works, waits or fails.
3. **A healthy run never looks like it.**
4. **No other outage leaves the same one cause.** One that isn't offered is played for its first 44 seconds for that.

5. **Its place has a name of its own** in the list. Two connections between the same two components, or two components with one name,
   read the same there, and the right answer would look wrong.

In doubt an outage is left out. When a diagram can't be played in 90 seconds none is offered, since one that wasn't played could look the
same as one that was.

"Usually" is the run without the outage at 32 seconds. The diagram's own traffic is steady, and rule 3 checks that the rest of the
healthy run stays like it.

## Where it could leak

Everything in the window reads from `SealedController` ([on-call practice](on-call-practice.md) lists what it removes). For a practice it
also says every component is up, and removes what was lost and where. Everything outside the window keeps the untouched diagram: the
address, title, palette, exports, shared sessions and what agents get through WebMCP. The fault is in no name, attribute or
announcement; `practice.heavy.test.ts` checks the engine's side for every example, and `tests/e2e/practise-outage.spec.ts` the page's.

Somebody who opens the browser's developer tools can find it. That is no concern of a practice.

## What a cut connection kept from a component

The engine counts what a cut connection loses as failures of the component it leads to, when that is a service. In a practice that would
blame a component that never got the request: "Failed: 400" and a red flash beside "Got across: 0". So a practice, its readings, its
marks and "Watch it go wrong" count none there. The engine doesn't say which failures are the cut's, so such a cut is only offered when
that component fails nothing in the healthy run; then they all are. The built-in cases don't show it: the one cut connection there
(Stuck bookings) has 0 at the far end from when a person comes in, which `evidence.heavy.test.ts` checks to the end of the run.

## Afterwards

What was done, Live's story of the run, and the first number of each
component that clearly changed, from the two runs at 32 seconds: half or less handled, a tenth more failed, twice as slow, or a line
that grew. These are measurements.
The story is of the same run, played again out of sight with the outage and without. What began before the outage isn't told, nor what
happens without it too. It gives no reasons, and doesn't explain a wrong answer.

## What the examples offer

On 2 January 2027, 30 of the 47 examples offer a practice, with 196 outages between them: 6.5 each on average, 95 with a component down,
3 slow and 98 cut. Few slowdowns are left because five times slower rarely harms a caller while there is room to spare.

- **The most:** branch-to-datacentre (19), outbox-saga-checkout (12), kafka-order-pipeline (12), contoso-dmz (12), aws-serverless-orders (12), webhook-ingestion (10).
- **None, because nothing sends traffic:** azure-service-bus-integration, cdc-analytics and cloud-run-timetable-api.
- **None that can be told for certain:** autoscaling-basics, blocking-call, nightly-batch-elt, observability-pipeline, one-bad-order, one-big-shop, partitions-vs-subscriptions, payments-ledger, rag-assistant, scale-on-busy-threads, shared-worker-pool, video-on-demand-pipeline, where-the-time-goes.
- **Too large to play in time:** black-friday-commerce (164 possible outages, over a second each). It would have 37. The app stops trying
  as soon as it sees that it won't be done in time.
