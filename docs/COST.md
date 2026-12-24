# Monthly use and cost hints

**Inputs & capacity → Monthly use** answers three questions about a drawing: what it would use in a month, which
component drives the bill, and what a change does to it. It works without any price. Prices are typed by you.

## What it counts

The rates, retries, instances and warnings come from the analysis behind **Show capacity**
(`src/sim/capacityPlanning.ts`), so the two agree, and retries, fan-out, cache hits and shares count. A month is 730 hours: the numbers say what would be used
**if this traffic ran all month**. Spikes count at their base rate, ramps at their last stage, bursts not at all.
Instances are the diagram's replicas, or what autoscaling settles at for this traffic.

Each row can show its working: `40/s × 2.628 million seconds × 3 attempts`. When a number can't be known the row says
why (no traffic, a loop, a memory size nobody typed). It never shows 0 for "don't know".

A function is billed until it returns, so the time its calls take counts too: the response time of gateways and
stores, and of services behind them. That holds for calls that don't block a thread, and in files whose planning
revision doesn't play waiting. Only this billed time uses those response times: Show capacity leaves out how long plain
gateways and stores take, so its warnings don't count them either
([to fix for both](backlog/2026-12-24-show-capacity-gaps.md)). Where a vendor bills a run for at least so long, a run is
a whole batch.

**Dead letters** are arrivals like any other (Show capacity doesn't follow them yet). What fails every delivery moves along the dead-letter connection, and
whatever comes next is counted: the queue's own receives, a function that reads it, that queue's dead-letter queue in
turn, or the way back into the main queue. Each row shows them on a line of their own, **Dead-lettered**. A way back
that lets every message through again never settles, and the row says so.

A row says **More arrives than it can handle** without being opened, and a queue, topic or stream says it of its readers:
its number counts traffic that wouldn't be served. Machines billed by the hour cost the same either way, so they don't
say it.

How each kind of component is billed, with the vendor page and the day it was read, is in
[planning-model.md](research/planning-model.md#p12-in-detail-how-each-component-is-billed). A component without a rule
is listed under **not counted**.

**Not in the number:** storage, network traffic without a message size, free allowances, discounts, tiers, tax,
support, and quiet hours. Failed messages that a queue delivers again are counted at that queue and its reader, not in
the services the reader calls on each attempt.

## Prices

The app ships no prices, looks none up and converts no currency. Click **Add price** on a line, type what the vendor
quotes for the unit shown (per 1,000,000 requests, each instance hour) and press Enter. One price serves every
component of the same kind. **Prices I type here are for this component only** makes an exception for one.

- The total says "about", the day the prices were typed (the oldest one), and how many components aren't fully priced.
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

| File                                      | What it does                                              |
| ----------------------------------------- | --------------------------------------------------------- |
| `src/cost/rules.ts`                       | How each stencil is billed: drivers, units, message sizes |
| `src/cost/usage.ts`                       | Rates into monthly quantities and costs, with the working |
| `src/model/prices.ts`                     | The file fields and their bounds                          |
| `src/cost/edit.ts`                        | What typing or removing a price does to the file          |
| `src/cost/MonthlyUse.tsx`, `NodeCost.tsx` | The panel's section and the inspector's                   |

To add a rule: read the vendor's own page, add it to `rules.ts` with its source, add the row to planning-model.md, and
add a bill worked out by hand to `bills.test.ts`, with the price as the page quotes it. No amounts of money go in the
code.
