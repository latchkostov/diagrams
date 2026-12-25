# Monthly use and cost hints

**Inputs & capacity → Monthly use** answers three questions about a drawing: what it would use in a month, which
component drives the bill, and what a change does to it. It works without any price. Prices are typed by you.

## What it counts

The traffic playback would settle at: rates, retries, fan-out, cache hits, deliveries, failures and dead letters. A
month is 730 hours: the numbers say what would be used **if this traffic ran all month**. Spikes count at their base
rate, ramps at their last stage, bursts not at all.

All of it comes from one analysis with the real response times of gateways and stores, so an attempt that times out is
counted at the store and billed at the function alike. Only the instances and "More arrives than it can handle" come from
the analysis behind **Show capacity**, because those are what the panel shows beside them. Instances are the diagram's replicas, or what
autoscaling settles at. Show capacity's own rates can differ from the ones here: it takes plain gateways and stores to
answer at once, passes on what fails, doesn't follow dead letters, and shares a queue between its readers by what they
can take ([to fix there](backlog/2026-12-24-show-capacity-gaps.md)).

Each row can show its working: `40/s × 2.628 million seconds × 3 attempts`. When a number can't be known the row says
why (no traffic, a loop, a memory size nobody typed). It never shows 0 for "don't know".

A function is billed until it returns, so the time its calls take counts too: the response time of gateways and
stores, and of services behind them. That holds for calls that don't block a thread, and in files whose planning
revision doesn't play waiting. Where a vendor bills a run for at least so long, a run is a whole batch.

**Failures.** An attempt fails by the component's failure rate or its API's error rate, and from `p3-w1` when a call it
makes fails. A queue delivers a failed message again, up to its limit, to any of its readers. What fails for good isn't
passed on. A caller tries again only what its policy retries: a call that a deny rule stops, or that no rule of a gateway
takes (404), fails once and for all, and a fallback doesn't answer it.

**Gateways** send each request where their rules do, by weight, and pass on the failures of the targets they chose: a
canary with 5% of the traffic makes 5% of the requests fail, not half of them.

**Dead letters** are arrivals like any other. What fails every delivery moves along the dead-letter connection, if its
filters take it, and whatever comes next is counted: the queue's own receives, a function that reads it, that queue's
dead-letter queue in turn, or the way back into the main queue. Each row shows them on a line of their own,
**Dead-lettered**.

**Loops.** A way back that lets part of the messages through again settles, and is counted. One that lets all of them
through never does, and the rows say the diagram has a loop that can't be worked out. One pass along the diagram settles
everything but what comes back; from a few of those the analysis works out where a loop is heading (Anderson's method,
`src/cost/loops.ts`), so one that lets 99.99% back takes no longer than one that lets half back. It gives up after 16
passes that bring it no closer, which besides true endless loops only happens with loops in a row that would multiply the
traffic to more than about 100 billion messages a second. Services and functions that wait for each other are a loop as
well, even when a filter means that one of the calls is never made.

A row says **More arrives than it can handle** without being opened, and a queue, topic or stream says it of its readers:
its number counts traffic that wouldn't be served. Machines billed by the hour cost the same either way, so they don't
say it.

### What it doesn't count, and says so

Playback does more than this counts. Every setting a file can have is in the table in `src/cost/counted.ts`, with one of
three answers: it's counted, it isn't and a row whose number it changes says so, or it has no effect on how many messages
go where or how long a component works. A test fails when the file format gets a setting the table doesn't have.

| The row says                                       | When                                                                                                                                                                                                                                     |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **More arrives than it can handle** (always shown) | More comes than its quotas, requests at a time, concurrency, instances, stream partitions or throughput allow                                                                                                                            |
| **… than its readers can take** (always shown)     | The same, for a queue, topic or stream                                                                                                                                                                                                   |
| **Something on the way gets more…** (always shown) | A component before or behind it is full, or has no room left once it waits for its calls (which Show capacity doesn't count). A full reader affects its own consumer group and what it passes on, not the other groups                   |
| **A circuit breaker would open** (always shown)    | The failures, timeouts and slow answers counted would open a breaker. The callee then gets far fewer calls, and the caller returns sooner. Slow means the share of answers past `slowCallMs`, not the average                            |
| **It's down or paused…** (always shown)            | A simulation starts with it down                                                                                                                                                                                                         |
| Close to its limit                                 | It would turn some away at busy moments, though not on average                                                                                                                                                                           |
| Calls take about as long as their timeout          | Some answer in time and others don't: work varies (`jitter`), or a call further on is made only some of the time                                                                                                                         |
| Runs differ in length                              | A run that fails early or skips a call is shorter, and one that waits for the slowest of several calls is longer than their averages say. Also when work varies around the least time a vendor bills. Shown where GB-seconds are counted |
| When one of several calls fails                    | In playback the first call to fail for good ends the retries of the others                                                                                                                                                               |
| How much the cache answers is an estimate          | It is, or gets its traffic through, a cache                                                                                                                                                                                              |

Whether answers are too slow, and how much runs differ, comes from 400 drawn reply times per component, with the same
`jitter`, retries and 10 ms clock as playback. The draws are fixed, so the same diagram always gives the same notes.

Outages, changes and load spikes on a simulation's timeline aren't counted either. The panel says that once, at the top.

How each kind of component is billed, with the vendor page and the day it was read, is in
[planning-model.md](research/planning-model.md#p12-in-detail-how-each-component-is-billed). A component without a rule
is listed under **not counted**.

**Not in the number:** storage, network traffic, free allowances, discounts, tiers, tax, support, and quiet hours. Only
a CDN's traffic and Pub/Sub's are counted, once a message size is set, because their price lists bill by it.

### Where playback differs

`src/cost/playback.heavy.test.ts` runs 180 random diagrams, which between them use every setting the table calls counted,
and compares every connection, attempt, failure and dead letter with the report, and how long components work. It skips
only what a row is uncertain about, and checks that "full" components do pile up. These differences are known and left as
they are:

- **Readers of one queue that fail differently.** In playback a message that comes back at once goes to the reader whose
  turn is next, which with little traffic is always the other one. The report lets any reader take it, as real queues do.
  A gateway's turns come in a fixed order too, so a call that is retried at once gets its other target.
- **A slow reader beside a quick one.** The report gives each reader its turns until it's full. In playback a reader that
  is busy at its turn misses it, so one close to its limit gets less and the others more.
- **Timeouts go by the average response time.** A service that sometimes fails quickly and is otherwise too slow counts
  as too slow every time; the row says so.
- **What a cache's origin fails** isn't counted against the cache, nor is a failed call made after a miss.
- **A call's way there and back.** Playback draws it, for at least 10 ms each way, and holds the caller meanwhile. A
  function that takes one message at a time from each partition and calls something can fall behind there when it has
  little time to spare. The report leaves that time out.
- **A reader that retries in place without any work of its own** (0 ms) gets stuck in playback
  ([to fix there](backlog/2026-12-24-in-place-retry-stuck.md)).

## Prices

The app ships no prices, looks none up and converts no currency. Click **Add price** on a line, type what the vendor
quotes for the unit shown (per 1,000,000 requests, each instance hour) and press Enter. One price serves every
component of the same kind. **Prices I type here are for this component only** makes an exception for one.

- The total says "about", the day the prices were typed (the oldest one), how many components aren't fully priced and how
  many are priced in another currency.
  A component is fully priced when every line its vendor bills has a price. A CDN needs one for the GB it sends, once a
  message size is set. An SNS topic that only feeds SQS and Lambda needs none for deliveries: those are free.
- Quantities are in the unit of the vendor's page (per vCPU-second for Cloud Run, per vCPU-hour for Fargate, per TiB for
  Pub/Sub), so type the price as it's printed. A pasted "$0.20" or "1e-6" reads too. Another currency's sign doesn't.
- A price of 0 is a price. An empty field removes it.
- Changing the currency relabels the numbers. Nothing is converted.
- A component whose own prices are in another currency is shown but never added to the total.
- A component whose stencil changed ignores the prices typed for the old kind, and says so.
- Pasting a component into another diagram brings its own prices, never the first diagram's list.

**Compare with** sets the current run against the panel as you opened it, or against another saved simulation, both at
today's prices.

## In the file

Everything is optional. A file without prices is unchanged, byte for byte.

```json
{
  "prices": {
    "currency": "EUR",
    "asOf": "2026-12-24",
    "note": "Our contract, eu-west-1",
    "stencils": { "aws.lambda": { "requests": { "price": 0.2, "per": 1000000 } } }
  },
  "nodes": [{ "id": "resize", "stencil": "aws.lambda", "props": { "costInputs": { "memoryMB": 512, "batch": 10 } } }]
}
```

`per` is written with every price, so a later version that shows another unit can't change what a price means.
`costInputs` on a node holds what only it knows: `memoryMB`, `batch` (messages taken at a time), `writePercent`,
`inputTokens`, `outputTokens`, and its own `prices` (with `for`, the stencil they were typed for). Edit together treats
`prices` as one value: if two people type a price in the same moment, the later edit wins.

Prices travel with the file: exports, share links and rooms carry them. Mermaid is the exception: like every other
property of a component, `costInputs` (memory, batch sizes, a component's own prices) isn't in a Mermaid file, while the
diagram's price list is. A simulation's setup can change one cost input of a component and keeps its others. Agents read the same rows with
`describe_diagram`'s `cost` option and write prices with `set_meta`.

## In the code

| File                                       | What it does                                              |
| ------------------------------------------ | --------------------------------------------------------- |
| `src/cost/rules.ts`                        | How each stencil is billed: drivers, units, message sizes |
| `src/cost/traffic.ts`                      | The steady rates, failures, deliveries and dead letters   |
| `src/cost/loops.ts`                        | The order to work in, and where a loop is heading         |
| `src/cost/unsure.ts`                       | What isn't counted, and which rows it changes             |
| `src/cost/counted.ts`                      | Every setting of a file, and what this does with it       |
| `src/cost/usage.ts`                        | Rates into monthly quantities and costs, with the working |
| `src/model/prices.ts`                      | The file fields and their bounds                          |
| `src/cost/edit.ts`                         | What typing or removing a price does to the file          |
| `src/cost/MonthlyUse.tsx`, `NodeCost.tsx`  | The panel's section and the inspector's                   |
| `src/cost/rowEditing.tsx`, `PriceList.tsx` | Typing prices; an exported HTML file leaves these out     |

The analysis runs again only when something it reads has changed: not for a position, a name or a price. The panel, what
it's compared with and the inspector share the result (`trafficOf`).

When the file format gets a setting: add it to `counted.ts`. If it's counted, make `fixtures/randomSetup.ts` use it.

To add a rule: read the vendor's own page, add it to `rules.ts` with its source, add the row to planning-model.md, and
add a bill worked out by hand to `bills.test.ts`, with the price as the page quotes it. No amounts of money go in the
code.
