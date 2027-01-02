# Live view: simulation semantics

The live view animates messages flowing through any diagram, driven only by the diagram itself:
each node's stencil `simRole`, edge direction and `kind`, plus optional `props`. API: `src/sim/types.ts`.

## Caching

New diagrams use `p4-w6` (see [Failure, retry, dead-letter](#failure-retry-dead-letter)); caching needs `p3-w3` or later. An edge CDN or cache store's ordered `props.cache.rules` matches request
addresses and types; the first match wins, then optional Default. A storing policy sets `ttlMs`,
item count (`keys`) and popularity (Even, Gentle, Typical or Steep). `noStore: true` passes through.
Only GET/HEAD Requests store. Routing denials and rate limits run first, including for cache hits.
Expected hit ratio and origin offload derive from traffic rate, reuse, fetch time and lifetime;
they are estimates, not observed measurements or configurable hit percentages.

`coalesce` collapses tracked misses to one real origin fetch per item. An optional
`staleWhileRevalidateMs` serves stale copies while one refresh runs. Hard `purge` empties copies;
soft purge retains them as expired, so a stale window can serve them during refresh. Neither
cancels an in-flight fetch. Runs start warm; a purge at 0 ms starts cold. Purges reset latency windows.

For cache-aside, a service first calls its cache, then a sibling origin Request whose
`caller.onMiss` names the unconditional cache connection. Only misses call the origin; success
implicitly writes back. A reader joining another caller's fetch starts its own origin deadline when
it joins. This applies to both a service's `onMiss` request and a read-through cache that joins
the same fetch. On expiry the reader uses its own fallback or fails. Only the fetch owner
uses origin connections, counts attempts, retries or feeds the breaker. Other readers can still
receive the fill. A fetch enters the cache window and starts its latency clock when the origin call
starts. Its recorded size stays fixed across scale changes. Caller thread holds include the miss share.
All replicas share one cache. There are no per-location caches, eviction, storage limits or stale-if-error
guarantees.
Statistical tail warm-up and soft purge are approximations; stores report rate and never queue.

Checks use one Cold cache probe per caching node (at most three): configured free-play traffic,
hard purge at 5 s, replay to 20 s. They flag harmful hot-item expiry, failure to recover within
10 s when cold demand exceeds capacity, short lifetimes and non-cacheable methods. Unrun probes
are counted in `notChecked.cache`. Same-seed replays confirm policy fixes. The stampede ladder
never scales the origin or silently changes freshness; cold-capacity sizing may add replicas.

## Replicas, real units and sampling

### Caching sampling gaps (W3)

Cache outcomes apply to whole awaited dots. At scale N, pass-through origin misses arrive in lumps of N real requests, so windows are noisier and pools smaller than a dot quantise. Only the hottest 256 items per rule (4,096 per diagram) can be tracked. At scale greater than one, an item also needs at least 50 planned dots per TTL. Automatic scale preserves that threshold for each rule's hottest item where possible.

Untracked items use the same renewal formula as analysis with a measured request rate and fetch time. They show average misses rather than individual expiry herds. An item with a real herd can still be statistical at coarse scales. The statistical tail assumes steady random arrivals; cold warm-up is an approximation. During traffic changes its ten-second rate window lags. Analysis assumes Poisson arrivals, while Live uses regular arrivals with seeded item draws. Agreement is promised in steady state, not during ramps.

Statistical bands with positive planned demand retain that formula between healthy sampled fills, even when those fills are farther apart than a TTL. Unplanned injections keep fill-bounded expiry. A pending fill starts a progress clock using the measured mean fetch duration (or the planned duration before measurements). Successful fills advance it; new arrivals cannot. If pending fills stop making progress by that clock, or a fill fails, hits are bounded by the last successful fill's TTL. This is a rule-wide approximation, not per-item expiry tracking; a successful fill can restore the statistical band while other fetches remain pending.

Expiry and fills resolve on ten-millisecond ticks. All replicas share one cache; there are no per-location caches. Stores still accept unlimited parallel work, so an origin store's load appears as request rate rather than queueing pain.

With `coalesce: true`, a tracked item's first miss starts one cache-owned fetch representing exactly one real request at any scale. All shopper dots remain whole and park off-thread, including the first. A leader dot of N requests counts one miss and N − 1 coalesced requests. Origin deadlines, pools, retries and breakers apply to that fetch. A failure fails every waiter; a shopper's own deadline leaves its waiter parked, so completion is a late reply and a successful fetch still fills. Statistical items do not coalesce.

`itemFetches` is the most real origin fetches in flight for one tracked item now. The lightning pill appears only above `max(20, 4 × scale)` fetches or waiters. A herd with a rising origin backlog or doubled source p95 takes precedence over thread trouble. The fix ladder tries **One fetch per item**, then **Serve stale while refreshing**: a bounded same-seed replay must observe two further expiries with at most one fetch, backlog within pre-herd backlog plus origin threads, and p95 within 1.2× its pre-herd value. Insufficient or refused evidence offers Events; a later expiry may supply a measurable baseline. Scaling and longer TTLs are excluded. Many CDNs collapse requests like this by default; new rules leave it off for teaching.

Replicas multiply a service's available parallel slots; they do not multiply an API account's
shared limit. Live can represent several real requests with one animated dot to keep large runs
responsive. The dot's first request follows the logical timeline: local work, calls, replies and
one final outcome. A separate resource ledger keeps capacity occupied for the rest of the requests
represented by that dot. A reply can therefore arrive while some represented capacity is still busy.

Counts and capacity readouts use real requests. Thread meters can show fractional dots because a
dot may hold only part of a pool. Shrinking a pool preserves work already admitted, just as scale 1
does: occupancy may temporarily exceed the new limit, and further admission waits for room.
Pausing freezes capacity holds. Recovery reacquires capacity through the same allocator as new work,
so it cannot invent extra threads, connections or shared API slots.

**Known gaps.** Sampling is an approximation, especially with very small pools or work shorter than
the simulation's 10 ms tick. It can substantially understate throughput for queue workers, managed
API admission, unequal pools with fractional leftover room, and even equal one-slot services doing
1 ms of local work. Calls that combine a connection pool with a timeout can also substantially
understate completed requests and late replies at scale > 1; see the
[pooled timeout follow-up](backlog/2026-10-20-deadline-queued-cohorts.md). The first four cases are tracked in the [sampling accuracy work item](backlog/2026-10-20-engine-r5-i1-counterexamples.md),
with reproductions and measured differences. Use scale 1 when small capacity boundaries matter.
The general scale-equivalence bound below is an accuracy target, not a guarantee across all diagrams.

**Known cache window gap.** Few tracked items with a TTL longer than the observation window can fall outside the agreement bounds. Pinned case: one Even item, 200 requests/s, 30 s TTL, 1,510 ms fetch, measured at 40–60 s. Expected is 95.1928%. Seeds 16–20 average 98.02% at scale 1 (+2.8272 points, outside the 2-point bound), 97.95% at scale 10 (+2.7572), and 98.00% at automatic scale 5 (+2.8072). The latter averages stay inside 3 points, but seed 18 measures 100% at all three scales: +4.8072 points, outside both bounds. A window with no expiry can therefore overstate this configuration by up to 4.8072 points. These cases are quarantined with `it.fails` in `cacheAgreement.test.ts`; no agreement tolerance or measurement window is widened. The broad rule sweep retains its original 20–20,000-item domain; a separate automatic-scale sweep covers 1–20 items with short TTLs (100, 200 and 400 ms).

### Technical model

A dot represents `N` requests and reserves weight `w <= N` in real units, limited by available
capacity and its parent's reservation. Admission requires room for at least `min(1, N)` real units.
Logical CPU work is `w * cpuMsPerMessage`; remaining cohort CPU stays in tails and competes for the
same fleet CPU budget after the first wave finishes. A tail of one or more whole requests takes its
fair share of each tick ahead of first waves. A tail that forms with less than one request's CPU is
the cohort's fractional part: it yields to first waves, takes what they leave, and the fair share it
missed is owed and charged first next tick. Numbered tails retain replica ownership until
spent or drain grace expires. Logical outcomes are written once; later tail cleanup cannot reverse them.
A continuation that takes over its own retained thread keeps that thread's replica ranges and drain
deadlines, but CPU its cohort has not run stays a tail, as it does once the hold has expired; the
continuation's own CPU runs on its share of those ranges. So whether a hold outlived the reply never
changes how CPU is shared (I7).

A partial dot is part of a dot split at one instant, and carries its own represented size `r`; a whole
dot carries `N`. This is the one represented size: admission, the `min(1, r)` room gate, threads, pools,
CPU, residence, quotas and ceilings are sized from it, and every counter adds `r / N` dots, so a split's
parts sum to their dot. Reports round counters to 1e-9 dots. Width only caps the weight a cohort is
granted; it never changes `r`. In-system counts count messages; queue depths and lag count dots, and a
latency sample weighs its dots, so a split dot adds up to one sample.

Two things split a dot. A broker hands out a dot larger than its consumer's prefetch room in parts, and
shares a dot among competing consumers (`docs/release-notes/2026-10-22-sampling-broker-units.md`). A
concurrency throttle with room for w < N real requests (a node or endpoint `maxInFlight`, a shared
allocation, or a managed node's slots) admits a partial dot of w at full weight and refuses a sibling of
N − w at the same instant, as scale 1 admits w members of a burst and throttles the rest. A shortfall in
execution slots still queues the dot (stretch), token-bucket quotas stay whole-dot, and a dot a caller
awaits is not split (`docs/release-notes/2026-10-22-sampling-throttle-split.md`).

For logical hold `H`, ordinary blocking turnaround includes `T = H + ADMISSION_LAG_MS`, where
`ADMISSION_LAG_MS = STEP = 10 ms`. The reservation releases no earlier than retirement, at
`startActive + T * N / w - ADMISSION_LAG_MS`. Local/admission phases differ: zero-local-work callers
already start during admission, and resource-backed threads also have a second admission phase;
these thread holds use zero extra admission lag. Fractional availability carries into the next
eligible hold within the same owner/scope/edge/admission keys and expires if unused. At scale 1,
retirement releases immediately and no retained release heap is needed. Existing reservations keep
both `w` and `N` after a scale or capacity edit; recovery uses `admission.reacquire`.

The I1 accuracy target compares constant-rate runs of at least 20 seconds against scale 1. For each
processed, failed, timed-out, late, rejected and dropped total, its bound is
`N * (ceil(S / N) + 1) * (1 + faults) + 0.02 * scaleOneTotal`, where `S` is the smallest pool.
Latency p50/p95 comparisons apply only when all pools are divisible by `N`. Named regressions cover
the corrected zero-work case and the five known gaps; I1 is not yet a full generated property.
Existing generated checks for outcomes, admission, cleanup and determinism retain their coverage.

## Planning revision p3: managed admission

New diagrams use `diagrams/v2` with `planning: { revision: "p3" }`. Legacy, p1 and p2
files retain their previous resolver and playback until an explicit, undoable upgrade. Upgrades
materialize existing values; choosing a vendor preset is a separate, undoable action. Unknown
vendor budgets remain unknown, including PayPal and Iterable. No numeric model-API default is
invented: enter the org/project/model/tier contract and per-request token or cost sizes.

Serverless, external APIs, model APIs and API gateways now spend duration, can fail, and check
admission before work starts. `api.quotas` contains bounded token buckets with an explicit unit,
amount, window and optional burst. Requests, tokens, input/output tokens, cost points and bytes
remain distinct. A sample consumes `scale` real requests and its represented token/cost amount.
Every applicable node, account and endpoint bucket is checked before any is charged. Shared
buckets are charged once per attempt, even if referenced at both scopes. Shared definitions must
agree; conflicting definitions refuse all affected callers before the first account token is spent.
Refill uses the fixed-step simulation clock, never wall time, and checkpoints restore bucket credit
and concurrency reservations. Live edits retain spent credit instead of granting a fresh burst.

`api.maxInFlight` caps simultaneous calls. `api.sharedConcurrency` names an account allocation;
`planning.sharedAllocations` is authoritative, otherwise an agreed implicit definition supplies
its cap. Preset account concurrency is independent of a node's smaller local concurrent-call limit.
`planning.sharedQuotas` defines shared token buckets; node/endpoint references include matching
unit, amount, window and burst. Labels identify local scopes, never credentials. Duplicating a
visual Stripe API or Lambda function does not duplicate the default account/Region allocation.

An optional Request `endpointId` targets an endpoint's opaque id. Endpoint duration/errors inherit
from the node when omitted. Endpoint budgets add to global budgets; a dangling endpoint refuses
admission instead of silently falling back. Stripe presets supply the cited default endpoint rate
for declared endpoints when no endpoint quota was authored. Without endpoints, the diagram models
global standard API traffic only.

In a P3 or later diagram, select a single Request to a service, gateway, store or sink
with declared endpoints. **Target endpoint** sets the connection's `props.endpointId`.
**Whole node** clears it. The selector uses only existing, valid endpoint definitions
and skips connections whose target list changes in a saved simulation's setup or timeline.
[Importing OpenAPI operations](design-review/2026-12-12-openapi-yaml.md) creates gateway
routing rules. Endpoint definitions remain separate.

Serverless `maxConcurrency` is an allocation of concurrent executions, not incoming RPS. Fixed
mode uses fixed slots within that allocation; automatic mode can use the allocation on demand.
**Automatic mode explicitly assumes instant scaling**: cold starts, scale-up ramps, execution
timeouts and trigger-specific retries are excluded. Fixed fleets retain P2's partition assignment;
SNS subscription workers use the full fleet. Capacity multipliers do not multiply vendor budgets.

Published preset revision `2026-10-14`:

| Preset                     | Scoped budget                                                                          | Evidence                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Lambda account/Region      | 1,000 simultaneous executions shared by functions                                      | [AWS concurrency](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html); newer accounts can have lower quotas |
| Stripe live account        | 100 requests/s global; 50 simultaneous calls; declared endpoints 25 requests/s         | [Stripe limits](https://docs.stripe.com/rate-limits); account/endpoint exceptions apply                                       |
| Stripe sandbox account     | 25 requests/s global; declared endpoints 25 requests/s; concurrent-call budget unknown | [Stripe limits](https://docs.stripe.com/rate-limits)                                                                          |
| API Gateway account/Region | 10,000 requests/s, bucket capacity 5,000 requests                                      | [AWS quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html); excluded Regions have lower quotas    |
| Measured workload          | No vendor quota supplied                                                               | Duration/error inputs are editable assumptions                                                                                |

Mean durations (250 ms for external/function examples; 60 ms for the gateway) and unspecified
vendor burst behaviour are assumptions, not vendor latency measurements or SLA guarantees.
Stripe's modelled bucket capacity defaults to one second of its rate; AWS Gateway's documented
burst is explicit. Model APIs' RPM/TPM values stay account/model-specific and unknown until entered.

Sampling is discrete: for a simultaneous burst the admitted count differs by **less than one dot**
(`scale` real requests) at each independent binding budget. Repeated refill/arrival intervals can
accumulate rounding error; the clock also quantizes admission to 10 ms. Use scale 1 for exact small
quota/concurrency boundaries. A cap smaller than one represented dot cannot admit that dot.
The regression compares 200 real calls against a 103-request bucket: scale 1 admits 103, scale 10
admits 100. Never interpret the sampled concurrency cap as instant scaling or a measured p95.

Live counts **rejected** separately from failed attempts, dropped messages, dead letters and denied
firewall traffic. Refused admission never enters processing or a service backlog; visual replies
finish the attempt without propagating a caller failure. External processing errors count as failed
operations rather than also inventing dropped traffic. Broker delivery retries retain the existing
consumer policy. Before `p4-w3` a refused delivery was acknowledged and lost; from `p4-w3` its broker keeps it
(see [Failure, retry, dead-letter](#failure-retry-dead-letter)). Caller `deadlineMs`,
retry policy and pool contracts are validated and preserved but **not executed**. Caller waits,
deadlines, retries and failure cascades remain item 10.

Planning combines the offered workload across shared and endpoint constraints as a steady-state
common workload multiplier. It reports the binding rate/concurrency/token/cost budget and potential
refusals, not growing SaaS backlog. Suggestions say **Increase allocation** or **Reduce calls**;
there is no replica fix for managed APIs. From `p4-w3` a managed node fed only by brokers and held by its
concurrency, or fed only by logs, is reported as a growing backlog instead (`NodeCapacity.queued`), unless its quotas
can't take some call at all. Its brokers drain no quicker than it does, and components fed only by brokers share a limit
that's too small evenly rather than by workload. Unknown limits are labelled unknown rather than unlimited.
Burst timing, cold starts, caller waits and retries are excluded from this estimate.

## Planning revision p2: logs and named routes

The p2 model uses `diagrams/v2` with `planning: { revision: "p2" }`. Existing v1 and p1 files keep
exactly their previous broker allocation until the person previews and applies an explicit upgrade.
The upgrade pins effective defaults and preserves groups, overrides and saved simulations; it can
change broker capacity, which the preview lists. Undo restores the previous document/model. Legacy
export warns that p2 allocation cannot be represented by the older model, even with pinned numbers.

The small broker metadata table (`src/model/brokers.ts`, exposed through family profiles) resolves once
with node settings. Playback, analysis and sizing share `allocateGroupReplicas`:

| Broker                                       | Instance assignment                                     | Name on outgoing ordinary routes |
| -------------------------------------------- | ------------------------------------------------------- | -------------------------------- |
| Kafka topic, Event Hubs                      | At most one reader instance per partition in each group | Consumer group                   |
| Kinesis                                      | At most one reader instance per shard in each group     | Consumer group                   |
| SNS, EventBridge, Service Bus Topic, Pub/Sub | Every configured reader instance can work               | Subscription                     |
| RabbitMQ exchange                            | Every configured reader instance can work               | Binding                          |
| Queue                                        | Readers compete using their full configured fleet       | No group setting                 |

Each group/subscription/binding name receives a copy; edges sharing the name compete for that copy.
Duplicate edges do not allocate extra instances. Each assigned processor instance keeps all of its
configured parallel slots. Explicit `dlq` routes are excluded from subscribers, assignment, capacity,
capabilities and the group editor/readouts. `kafka.cluster` is infrastructure (`none`), not another topic:
it has no partitions or consumer groups and imposes no second broker assignment.

Non-partitioned fan-out has no broker-hop reservation cap, partition control, partition sizing fix or
partition preset. Logs retain their existing assignment and pipeline reservations. Instant broker
targets still acknowledge on arrival; travel remains animation rather than an ingest throughput limit.
Inspector, Inputs, fixes and explanations use partitions, shards, subscriptions and bindings. The
one shared node pool still prevents two subscriptions from inventing independent worker fleets.
Uncapped reservations do not add physical network-device units: queue/subscription capacity uses the
configured fleet and its finite throughput. Mixed incoming logs associate the displayed noun with the
allocation supplying the reported count; each broker keeps its own group/subscription/binding lag heading.
Planning revision changes invalidate open edit-mode capacity and live playback, including Undo when
the graph itself is unchanged. Check/agent results stay deterministic English; broker descriptors translate
in the UI, independently of worker execution.

`messageKB` records a broker's producer payload size; `ingestUnits` records provisioning in its
profile's native ingest unit. Both stay optional, have file-format validation, and round-trip to agent
and HTML output. They impose no hard vendor ingest ceiling and offer no ineffective new controls.
Kafka keys, ordering, share-group delivery, retention changes and the P4 retry overhaul are excluded.

## Planning revision p1

`src/stencils/profiles.ts` explicitly maps every catalogue stencil to a behavioural family. Unknown
ids retain legacy role behaviour. The common resolver (`src/sim/defaults.ts`) supplies playback,
analysis, checks and explanations with the same settings, evidence and real units. P1 adds metadata
and pinned versions; partition assignment, broker policies, serverless scaling, quotas and request/reply
completion semantics retain their existing behaviour.

Resolution is role defaults, opted-in family defaults, a pinned preset, node props, simulation setup,
then live Inputs/tweaks. `processor-lesson` revision `1` keeps existing workload assumptions;
`device-size` revision `1` uses existing approximate device presets. Behaviour-critical values are
stored alongside the revision. Choosing a device size pins its throughput and service time together.
Node `replicas × concurrency` is one shared pool across all inputs. Consumer `group` stays on the
edge; omitted legacy groups still use the edge id.

Files without `planning` keep the legacy resolver and omitted defaults. P1 introduced
`diagrams/v2` with `planning: { revision: "p1" }`; P2 is now the new-diagram default. **Opening a v1 file never upgrades it.** Diagram
properties previews affected nodes and before/after capacity, then pins today's values in one undo
step, preserving authored groups, relationships, overrides and saved simulations. Simulations inherit
their document's revision. Unsupported model/preset revisions are refused, including setup/timeline
presets. Older readers reject v2. Legacy export previews discarded model/preset/store-slot/delay
metadata and keeps pinned numeric values, preserving P1 playback. Both native schemas and current
agent/HTML readers support the appropriate formats.

Connections rows derive Consumes / Publishes / Calls from compatible flows. Dependencies, deny rules
and dead-letter routes grant no ordinary consumer capability. Two topics show separate policies and
one pool; HTTP-only services have no consumer rows. Removing/reconnecting an edge updates the view.

Contextual explanations use the analysis's per-connection **real** demand and playback's resolver.
A 1-replica × 4-slot processor at 4 seconds handles ~1 req/s; at 3 req/s demand, three replicas reach
100% utilization and six reach the chosen 50% target. The primary fix uses the existing sizing planner,
including necessary partition/device changes, as one undo step. Other capacity surfaces retain their
existing 55% sizing target. Configured estimates and current-run metrics are labelled separately;
tagged real metrics are never multiplied by dot scale again. Down/paused processors report zero
available capacity without replica sizing; nonconverging demand offers no sizing action. Slow motion
disables mutation actions.

The existing hover card and inspector provide these readouts and keyboard access. The banner remains
run-level status, the callout owns urgent observed trouble and one action, and checks retain structural/
configured findings with ignore/off. No second warning engine or top-bar control was added. No-reader
shares `no-reader:<id>` and the existing Add a consumer action. `describe_diagram` exposes resolved
capabilities and numerical explanation data for modest graphs.

`travelMs` remains legacy transit/animation timing. `networkDelayMs` is physical one-way delay, unknown
when absent: P1 stores it as bounded metadata, never adds it to animation time, and never reports
animation as measured network latency. Store `connections` is a connection ceiling: bounded
metadata, unmodelled, with no control. `querySlots` is a database's [queries at once](#a-databases-queries-at-once),
which count from `p4-w5`. Without it a store accepts any number in parallel.

## Model

- A **message** has an id, a `type` (e.g. `OrderPlaced`), a colour, and an `attempts` count.
- Messages travel along edges as **particles** (`progress` 0→1 over the edge's `travelMs` / speed). An edge
  without `travelMs` takes **300 ms** for a message and **200 ms** for a request (`DEFAULT_TRAVEL_MS` in
  `src/sim/topology.ts`; it was 900 / 450 before 2026-10, when every public example set 200–300 by hand).
- The engine is **pull-based at brokers**: a topic/queue/stream only hands a message to a consumer
  edge when the consumer can take it (status `up`), so lag/backlog visibly builds when a consumer is slow,
  paused or down.
- **A delivery takes its consumer's slot when it arrives, not when it leaves the broker.** Travel is pipelined:
  the broker keeps at most `units + ⌈units × travelMs ÷ latencyMs⌉ + 1` real requests outstanding (travelling,
  waiting at the consumer, or in work) against `units` slots, enough to keep every slot busy plus a prefetch of
  one. For a processor `units` is `activeReplicas × concurrency` real requests at any scale, counted with `unitsOf`, so
  at a sampling scale a dot larger than the room is delivered in parts (each, and the rest left queued, at least one
  real request) and the backlog stays at the broker, as at scale 1. Competing consumers share a dot: the next ones in
  round-robin order (at most one per real request) take max-min fair parts capped by their windows (`shareOut` in
  `src/sim/brokerDelivery.ts`: equal, what a capped one can't take going to the others equally, so route order
  doesn't matter), as scale 1 alternates a burst's members, and the consumers share a group's room. Each route's room is its consumer's window over that route, as on master (it depends on the route's travel time), so parallel routes to one consumer each have their own: a known gap at sampling scales ([backlog](backlog/2026-10-22-sampling-shared-prefetch-across-routes.md)). A
  deny route is decided before any capacity: when it's the next ready route it takes the dot whole, whatever the
  consumers' or the group's room. Stores and gateways serve a dot as one message,
  so their window counts dots. A non-processor target with
  no service time (a broker, a sink) is never the limit, so a topic → queue hop builds no lag; a 0 ms processor is
  paced as one tick (10 ms), so a burst can't pull a whole backlog onto the edge. A broker-fed
  consumer therefore drains at `activeReplicas × concurrency × 1000 ÷ latencyMs`, what capacity analysis, the heat
  map and the `capacity` check report (seeded ratios in `src/sim/drain.test.ts`: 0.95–1.0 with jitter, the tick's
  rounding included, exactly 1.0 without). Travel time is animation, never a throughput limit.
- **A partitioned log group never works on more than its partitions or shards allow**, even at a consumer with free slots from other
  inputs (a push input, another group): a delivery arriving while its group's `allocation × concurrency` slots at
  that node are taken is **staged** there, in a queue per group and consumer, and the next one joins the node's queue
  each time a group slot frees (or the group gets more): nothing rescans the backlog per tick. Staged deliveries
  count in the node's backlog, travel in checkpoints and are found by the tracer. A deny rule in a group (a firewall
  route, `deny`) takes no slot and stages nothing: its target isn't a consumer.
- **An in-place retry keeps a slot only if it has one**, or one is free (the node's and its group's): deliveries
  prefetched to a consumer that goes down fail on arrival, one per free slot retries in place, and the rest go back to
  the broker, so a revived consumer never works past its concurrency or partitions.
- A processor with no outgoing edges is a terminal consumer (counts `processed`).
- Everything else is **push**: when a node finishes a message it sends it on immediately.
- Fixed internal step (e.g. 10 ms) and a seeded PRNG ⇒ identical runs for identical inputs.

## Roles

| Role        | On arrival                                                                                  | Sends on                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source`    | — (injection / traffic start here)                                                          | a copy on **every** outgoing edge                                                                                                                                                                                                                                        |
| `gateway`   | short latency (default 60 ms), no concurrency limit                                         | **round-robin** across outgoing edges                                                                                                                                                                                                                                    |
| `processor` | waits in backlog, then processed (default 250 ms, concurrency 4); may fail by `failureRate` | on success, a copy on every outgoing non-DLQ edge                                                                                                                                                                                                                        |
| `topic`     | appended to the log                                                                         | per **consumer group** (edges grouped by `props.group`, default each edge its own group): each group gets every message, delivered to one edge of the group (round-robin among ready consumers), ≤ `partitions` active replicas per group, each with its own concurrency |
| `stream`    | same as `topic`                                                                             | same as `topic`                                                                                                                                                                                                                                                          |
| `queue`     | enqueued                                                                                    | **one** consumer across all outgoing non-DLQ edges (competing consumers)                                                                                                                                                                                                 |
| `store`     | written (default 40 ms)                                                                     | terminal, unless it has outgoing **async** edges: those model change feeds / CDC and each gets a copy. Sync edges into a store produce a `reply` particle back.                                                                                                          |
| `sink`      | received                                                                                    | nothing (terminal)                                                                                                                                                                                                                                                       |
| `none`      | passes through like a processor with 0 latency                                              | every outgoing edge                                                                                                                                                                                                                                                      |

Service time is resolved centrally by `hasServiceTime` in `src/sim/defaults.ts`: only processors, gateways and stores use latency. The inspector derives sink latency applicability from that same rule. Paused/injected/resumed sink work therefore finishes without a saved delay, just as arriving sink work does.

## Sync vs async edges

- `async` edges carry messages (dashed, particles).
- `sync` edges are request/response: the message travels to the target, and when the target is a
  terminal (`store` / `sink`) or finishes processing, a `reply` particle travels back. The caller
  does not wait for the reply (keep it simple) — the reply is visual.
- **A new edge's kind** comes from the stencils at its ends (`inferKind`, `src/stencils/edgeKind.ts`): `sync` into
  a store, a sink (an outside API, email, a partner), a gateway or a model API (OpenAI, Claude, an LLM, an ML model),
  or out of a client (`client.*`, a webhook) or a gateway; `async` into or out of a queue, topic, stream or Kafka
  Cluster, which wins, and otherwise. Drawing, quick-add, Alt+arrow and the live view's "Traffic into X" use it; an
  inferred dependency (Key Vault, App Configuration…) wins over it. An agent's `connect` without a `kind` gets the
  same default (`async` with a `relation`). Files keep the kinds they have: an edge without `kind` is still `async`.

## Dependencies

- An edge's `relation` says what it means. Absent (or `"flow"`) is a flow and everything above applies.
  `config`, `secret`, `identity`, `telemetry`, `deploy` and `depends` are **dependencies**: they carry no
  messages, no particles and no traffic.
- `compileTopology` (`src/sim/topology.ts`) leaves them out, so the engine, capacity analysis
  (`analyzeCapacity`), the tracer and sequence diagrams never see them; nor do entry-point detection,
  consumer-group lists or the storm builder. A diagram with dependencies runs exactly like the same diagram
  without them, seed for seed (`src/sim/relations.test.ts`).
- Flow-only fields on a dependency (`kind`, `props.group`, `dlq`, `filter`, `share`, `emits`) stay in the
  file untouched, so switching it back to a flow restores its behaviour.
- The live view dims dependencies to about 35% (full strength on hover); the decorator never marks them
  active. Config and Secret say why in their tooltip and the edge inspector: "Read at startup and refreshed, not on
  every request, so no messages flow over it." (`RELATION_META[...].why`, `src/model/relations.ts`).
- **A stencil change re-infers its edges** (`reinferRelations`, `src/stencils/relations.ts`), in the same undo step,
  with a toast that says what changed and offers Undo ("2 connections are now Config: no messages flow over them").
  `edge.relationOrigin` says who set the relationship:
  - `inferred` (from the stencils: an edge drawn into a typed stencil, a stencil change, or an import from Terraform,
    Kubernetes, Compose or traces whose file only says that there is a connection): it follows its ends.
    A node that stops being a config store, a secret store, an identity, a telemetry backend, a deployer or a
    depends-on stencil turns its inferred dependencies back into flows (or into what its new stencil implies).
  - `explicit` (someone chose it: Relationship ▸, the inspector, Ctrl+K, Make it a flow, the inspector's Apply): it
    never changes by itself. A connection made a flow with Make it a flow stays a flow.
  - Absent (older files, what an imported file states itself, files written by hand): a flow becomes the dependency its ends now imply; a
    dependency stays as it is, since nothing says it was inferred.

  The same holds for every way a stencil changes: the inspector (one node or a bulk edit), the node's right-click and
  Ctrl+K (Change stencil), and the agents' `edit_diagram` `update` with `kind`, whose result lists the re-inferred
  connections (`relations`, at most 50 per op and 200 per batch; `relationsOmitted` counts the rest) and says so in a
  sentence (`note`, which counts them all). Pasting and importing change no stencil, so they keep their edges as they
  are. A relationship someone picks is `explicit` even when it's the one the edge already had (Request on a Message,
  Config on an inferred Config).

- Not yet (phase 3 of `docs/research/diagram-semantics.md`): dependency outages. A `when` of `startup`,
  `cached`, `request` or `never` is accepted on a dependency and kept, but the engine doesn't read it.

## A topic or queue nobody reads

A broker with no ordinary route out (a dead-letter route doesn't count) has no consumer. The engine keeps what
reaches it (`park` in the trace) and its frame says so (`noConsumer: true`). What that's called depends on the broker:

- **A topic or stream** keeps what's published, read or not, as Kafka, Event Hubs and Kinesis do. It isn't overloaded,
  and it has no lag: lag is per consumer group, and it has none. Live says **Nobody reads this yet · 297 kept** on its
  badge, **Kept** in its hover card with one line on why there's no lag, and the heat map paints it amber (a warning,
  not the pulsing red of an overload), with **Nobody reads this yet · 2/s kept**. Its backlog glow stays faint.
- **A queue** (Service Bus, SQS, RabbitMQ) holds messages that wait for a consumer: **297 queued**, and **No consumer
  · 2/s waiting** on the heat map, in red.
- **The banner** (Show capacity's callout) leads with it: **Nobody reads Kafka Topic**, "It keeps what's published, but
  nothing consumes it. Partitions can't change that: add a consumer." (a queue: "Messages wait in it until a consumer
  takes them."), and one action, **Add a consumer**: a service one gap downstream, reading it (the stencil of a
  service that publishes to it, else a generic service), named "Kafka Topic consumer", one undoable step, in live
  view or editing. The run goes on, and the consumer works off what the topic kept ([below](#a-component-joins-a-run)). A shared run
  restarts with it.
- **Paused and down** keep their own words ("Kafka Topic is paused"), separate from nobody reading it. "Can't keep up
  at all" is left for a broker whose consumers can't take any of its messages.
- **Partitions** only cap how many consumers in one group work at once: they don't speed up publishing, and with no
  consumer they change nothing. The inspector says so under Partitions, and the Inputs panel, once partitions are
  raised past the saved value on a topic nobody reads or with fewer consumer replicas than partitions, says why that
  can't help (`partitionsNote`, `src/live/capacityModel.ts`).
- **Slow motion** says "kept in Kafka Topic: nobody reads it" (a queue: "parked in …"), and ends on "Kept in Kafka
  Topic, unread". The trace card's status is **Kept** (a queue: **Waiting**).
- **Checks** agree: `no-reader` says a topic "keeps every message, unread", a queue's messages "pile up".

## A database's queries at once

`querySlots` on a database (the SQL and NoSQL families) is how many queries it works on at the same time, all callers
together. It counts from `p4-w5`; earlier revisions and every other component ignore it. Unset: no limit. Why there is
no limit on connections: [database limits](research/database-limits.md).

- **Full:** the next query waits at the database, first come, first served. Nothing is refused. Its caller waits for the
  answer as for any other: a blocking one keeps its thread, a pool its connection.
- **A caller that gives up** gets its thread and its connection back. Its query stays in line and still runs, and a retry
  is one more. So a database that gets more than it can take goes on with queries nobody waits for.
- **Messages** from a queue or a log stay there until the database has room. A down database fails what runs and waits.
- **Changed in a run:** what runs goes on and counts. A lower limit starts nothing new until there is room.
- **Dots:** they take places by the ledger that a service's threads use, so a dot for several queries takes one for each,
  or those that are free and keeps them longer. An automatic scale is at most a quarter of the limit,
  or larger where a lot of traffic would make more than 600 dots a second.
- **Live** shows `8/8 queries · 56 waiting` under the database while some wait, and says in its card that it's at its
  limit. Callers say they wait on it, as before.
- **The time it takes** holds a caller's threads in Expected too, from `p4-w5`, with a limit or without one. So it does for
  other stores and gateways. Earlier revisions take those to answer at once.
- **Show capacity** and the `capacity` check use limit × 1000 ÷ latency, with no one-click fix: more replicas of its
  callers don't add to it. The check says that queries wait, in the database or in what calls it, and no more.
- **Monthly use** counts the same traffic, and says on the row that more arrives than it can handle.

## The same work, done again

From `p4-w6` playback counts how often a component finishes a message that it finished before, when both came the same
way: a caller gave up, tried again and both tries finished, or a broker delivered a message again after its consumer had
already called something. What counts and why: [duplicate work](research/duplicate-work.md).

- **Counted** are services, functions, outside APIs and stores without cache rules (`repeated` in a frame). Two
  connections are two ways, so a fan-out to one component is no duplicate. Nor is a try after one that failed there.
- **How:** a message carries a note of who finished it, and what it sends gets notes under that one, one for each connection
  (`src/sim/once.ts`). Every try of the same work shares a note. Nobody keeps a list: a note is gone once nothing can
  send its work again.
- **No number** is shown for a component, for the rest of the run, once one of its messages can't be told apart: parts of a dot
  that went separate ways, a full queue that dropped some of it, a queue's message that another consumer had first, or a gateway that sent the next try to another target.
- **`idempotent: true`** makes a component do such work once. It still takes the copy in, with a thread and its own time, and
  then only answers (`skipped`). A copy that comes while the first is at work waits for its answer, without a thread. A first try
  that failed is forgotten, and the next one does the work. Playback never forgets what was done. Real ones do after a while.
- **Live** says `12 done again` or `12 copies skipped` under the component, and has both in its card. It doesn't say that
  repeating did harm: a repeated read counts too.
- **The `retry-idempotency` check** leaves out calls to an idempotent component. Expected and Monthly use don't take off what
  is skipped. Monthly use says so on the rows behind one that work can reach again: after a call that came too late and is tried
  again, or when a caller that had already called it fails, and is tried or delivered again. Its quick fix "It's idempotent"
  sets `idempotent` on the component from `p4-w6`, and `retry.idempotent` on the call before.
- **Earlier revisions** count nothing and ignore the setting. Switching it on moves the diagram to `p4-w6`, in the same undo step.
  The switch isn't offered where a run would play otherwise. From before `p4-w5`, Expected and the checks that go by it then also
  count the time that stores and gateways take. The switch says so before it's used.

## A hot key

`hotKeyShare` on a topic (0 to 1, default 0: spread evenly) says which part of its messages one key gets: one shop that
sends 40% of the orders. It counts from `p4-w3`, on logs where a message's key picks its partition (`hasKeys` in
`src/model/brokers.ts`): Kafka, MSK, Confluent Cloud, Event Hubs, Kinesis and event stores. Any other broker, and any
earlier revision, ignores it. Without it a group keeps the one line it always had, and nothing here runs.

- **The key's messages all go to partition 1.** The others are spread over every partition, that one too: with 6
  partitions and a 40% key, partition 1 gets 40% + 60% ÷ 6 = 50%. The number is only a name; in a real topic the key's
  hash decides. Every group sees the same partition for a message.
- **Each partition has a line of its own and one reader** (`src/sim/keyedLines.ts`). Partition p belongs to reader
  p mod all the group's readers, counted over the members that can read now, in diagram order. A member that goes down,
  comes back or gets another number of readers changes that at once. Messages already with a reader finish there.
  A reader that is left without a partition gives back what it hasn't started, before anything newer.
- **A reader works on as many messages as it has slots** (`concurrency`; a function takes one from each partition),
  counted in real messages at any dot size. Its partitions take turns. So a reader that also has the hot one gives its
  other partitions less time, and they may wait longer too.
  With fewer slots, what already has one goes on, and nothing new gets one until there is room.
- **With CPU settings**, a reader's work runs on its own instance, not on whichever is free.
- **A failed message** goes to the back of its own partition. Retried in place, it holds a slot of its own reader only.
- **A type its reader doesn't take** goes to the next member that does, to its reader p mod that member's readers, also
  when its own reader is full. The partition waits for that one; messages behind it don't pass. A deny rule gets what a
  full reader can't take, as it does without a key.
- **Which message goes where** comes from a counter, not from the run's random numbers, so any stretch of messages has
  nearly the exact share and nothing else in the run is drawn differently. The nth message since the topic has a key is at
  `start + n × 0.618034`, without the whole part: below the share it's the key's, and the rest of the way to 1 is divided
  evenly over the partitions. `start` is the first Mulberry32 number of the FNV-1a hash of the seed, the topic's id and
  `key`. Messages are numbered (`Message.order`) also while nobody reads the topic. One from before it had a key uses its
  sender's number, so a topic without a key keeps nothing extra. What breaks first? and What would help? use each
  message's own luck (`"key"`).
- **Turned on during a run**, it deals out what waits and what is on its way. Turned off, one line is left. With another
  share or more partitions, messages stay where they are and only new ones go by the new settings. With fewer, partition p
  becomes p mod those that are left. Lines that become one are in the order messages were published; any other line keeps
  its order. A message's number and the topic's edits decide its partition alone, so all groups always agree.

**Show capacity** (`src/sim/hotKeys.ts`, `hotLimit` in `src/sim/capacity.ts`): a topic takes no more than its busiest
reader can follow, which is one reader's rate divided by its part of the messages. With 6 readers of 40/s and a 40%
key that is 40 ÷ 50% = 80/s, not 240/s. Each service is sent what its partitions get. With CPU settings, reader n of
every topic and group that a service reads works on its replica n, so hot partitions of several meet on one: their
work there is added up, with an even part of everything else the service does. When a service reads for several groups
and one of them has a hot key, they share its threads, and the key's reader can find them taken before the service is
full. The sums don't know how far: from 80% (`MAY_LAG`) Show capacity, Monthly use and the report say that it may not
keep up. An autoscaled service is measured here at the smallest fleet it may run on, its minimum, unless playback
knows how many are ready: nobody can promise that it grows in time.

**In the app.** **Hot key** under a topic's Simulation sets it, in percent and from 5% up; 0 or nothing spreads evenly and
stores nothing. A file may hold a smaller share. Live says where the messages wait now: "Partition 1: 1,191 waiting. The
other 5: 0." (`src/live/hotPartition.ts`, counted by `SimEngine.partitionLag`). It names the partition with the most,
whichever that is, and both numbers add up to the lag beside them. With several groups it's about the one with the
most waiting, and names it. A topic nobody reads has no lag, so nothing is said. Slow motion ends a message that still waits
with its partition and how many wait there.

What to do about it isn't decided, because the sums can't tell what is enough. Show capacity and the report say what
they do know (`hotRead`): what the reader of the busiest partition gets from it, what a free reader can take, and
whether groups share the threads. One thing is certain: a key that alone is more than a free reader can take stays too
much with any number of partitions and replicas, so it has to be spread, or the reader made faster. Otherwise they
only name what can help, without an order or a number, and there's no one-click fix beside it. The numbers are of the
group that limits the topic. When several services read for that group, it gives none, as the partition may go to any
of them. The same limit keeps the one-click fix and the scaling planner from offering instances or partitions that
wouldn't help, and lets Monthly use say that a reader gets more than it can handle while the service as a whole has
room.

**In Checks.** `hot-partition` (**Hot key**) finds a topic that can't keep up because of its key and only because of it.
One place decides (`src/checks/hotTopics.ts`): the capacity analysis says the topic gets more than it can handle, and the
same analysis without that topic's key says that neither the topic nor its readers do. Its numbers are Show capacity's,
and so are its words about the reader and about what can help; it has no fix. Autoscaled readers count at their maximum
there, and the finding says so. It replaces `capacity` for the topic, and for a reader that is over its limit for the same
reason. It leaves the topic to `capacity` when an even spread wouldn't be enough either, when a reader is down or shares
its threads with other groups, and when messages come back in a circle. An ignored finding stays hidden, and
`capacity` doesn't return in its place: it's the same trouble. Turned off, or not asked for, it leaves the topic to `capacity`. When something before the topic can't keep up either, less may arrive, so the
finding adds "That holds if everything before it keeps up."

One analysis without any key answers for all topics, as a key doesn't change what other components get. Only
where several services read for one group does it: such a topic gets an analysis of its own, for the first three of them.

Not modelled: several hot keys, a pause while a group rebalances, KEDA's option to count only partitions with lag, and
what one partition can take in.

## Failure, retry, dead-letter

- A processor fails a message with probability `failureRate`, or always while its status is `down`.
- If the message came from a broker (queue/topic/stream), it's redelivered: a `retry` particle goes
  back to the broker, `attempts++`, and the broker re-offers it to the same consumer group.
- When `attempts` reaches the broker's `maxDeliveryCount` (default 3), the broker sends it along its
  **DLQ edge** (`props.dlq: true`, or a broker/store target's label/sublabel matches
  `/dlq|dead.?letter/i` on an edge leaving a broker) as
  a `dlq` particle and counts `deadLettered`. No DLQ edge ⇒ `dropped`.
- **Per-broker policy (`p4`, `src/model/deliveryPolicy.ts`).** `props.deadLetter` decides the last step:
  `route` (the default above), `built-in` (the broker's own dead-letter queue keeps the message and counts
  `deadLettered`; a drawn DLQ edge still forwards it) or `redrive` (the limit applies only when a DLQ edge
  exists; without one the message keeps being redelivered). `props.redeliveryMs` hides a failed delivery
  before it is offered again; the consumer's `retryBackoffMs` applies when longer. Vendor defaults:
  Service Bus queues and topics `built-in`, 10 deliveries, no delay; SQS `redrive`, 5 receives (an
  assumption: AWS has no default), 30 s visibility timeout. Other brokers keep 3 deliveries and `route`.
  Earlier revisions ignore both keys and keep the lesson policy; authored values always win.
- **Logs and more vendors (`p4-w2`).** `skip` is a log's policy (Kafka, MSK, Confluent): a log can't take a
  message back, so its consumer retries the record in place and holds its partition slot (waiting
  `redeliveryMs` between attempts); after the last attempt a DLQ edge takes it, or the consumer commits past it
  and the topic counts it `dropped` ("skipped … offset committed"). Defaults: Kafka `skip`, 10 attempts, no delay
  (Spring for Apache Kafka's DefaultErrorHandler, an assumption); RabbitMQ queues `route`, 20 (quorum queues);
  Azure Storage Queue `built-in`, 5 (the Functions poison queue); Pub/Sub `redrive`, 5, no delay. Each vendor
  entry names the revision that introduced it, so a `p4` document keeps what it ran before.
- **Brokers keep what a managed component can't take (`p4-w3`,
  [research](research/queue-to-managed.md)).** A managed node is one with admission: a function, an outside API, an AI
  model, a gateway or limiter with a budget.
  - _Concurrency_: the broker's window is sized by the node's real ceiling (`admissionCeiling`: allocated slots,
    `maxInFlight`, endpoint and shared account caps), as a service's is by its threads. What arrives early waits at
    the node, is never refused and spends no delivery. Nothing is split or charged until it can start, so an
    outage or a pause in between keeps the order.
  - _Rate budgets_ and invalid admission data: the delivery counts `rejected`, goes back to its broker, spends a
    delivery, waits `redeliveryMs` and is offered again; after the last one the broker dead-letters or drops it, as
    after a failure. The trace step is `reject` with `returned: true`.
  - _Taking turns_: a delivery without room lets those that can start go first and keeps its place. A busy endpoint
    holds up only its own calls (each endpoint has its own broker window), a log's record only its group's later ones.
    Components take the free calls of a shared allocation in turn, least recently served first. A shared rate budget
    sets aside what it was short of for each component (`setAside`), until it's served or a second after its message was
    due back.
  - _Partitioned logs_ wait for a rate budget too, so order holds and no attempt is spent. A request that costs more
    than the full budget never fits: it's refused, so it can't hold up its partition for good. A serverless or AI model
    processor holds every partition itself and takes one message at a time from each (`laneWidth`), whatever its
    concurrency; services are unchanged. A reader that loses its last partition (fewer partitions, or more readers)
    hands back what it hasn't started, for all kinds of consumers. In earlier revisions those records stay stuck.
  - Above scale 1 a dot larger than the room is split (`splitDelivery`): one part runs, the rest waits or goes back. What a rate budget
    covers is split at any scale, so dots made before the scale was lowered behave the same. Dots are cut between real
    requests only (`wholeSplit`), and one that costs more than a full budget is refused, whatever the size of its dot.
  - A function with only `maxConcurrency` (Allocated concurrency) takes that many calls; the default of 4 for
    `concurrency` applies when neither is set.
  - A pushed message or Request is still refused, and earlier revisions keep acknowledging a refused delivery.
- **Event Hubs, Kinesis and Lambda's reading of logs (`p4-w4`,
  [research](research/redelivery-at-the-queue.md)).** Event Hubs and Kinesis get `skip` with one delivery: their usual
  readers (an Azure Functions trigger, the Kinesis Client Library) move on after a failure, and the record is lost. An
  AWS Lambda function that reads Kinesis, Kafka or MSK reads a failed record again until it expires, which no run
  reaches, and holds its partition meanwhile. With a DLQ edge, Kafka and MSK give up after 11 deliveries (ten retries);
  Kinesis doesn't. **Max deliveries** on the stream overrules both. `deliveryLimit` decides from the reader's stencil.
- **Waiting at the queue** (every revision). A failed or refused delivery with a delay goes back at the connection's own
  speed. Its dot lands after the travel time, and it waits at the broker until travel plus delay is over; only then is it
  offered again. `NodeSimState.redelivering` counts what waits, absent when zero. It is not part of `backlog`, so lag,
  scalers, Checks and expectations don't see it, as a scaler doesn't see messages behind a visibility timeout. A trace's
  `send` step says when the message is back (`until`) and how long it then waits (`waitMs`). A reader that retries in
  place hands nothing back, so a log never shows any.
- `edge.props.dlq: false` always disables label inference. Consumer labels such as "no DLQ" never
  infer a dead-letter route, and nonbroker output never infers one. Explicit routes remain supported.
- `node.props.retry` defaults to `"requeue"`: return to the back of the original broker group.
  `"inplace"` keeps the same message, consumer slot and partition assignment until success or the
  delivery limit. `retryBackoffMs` (default 0) delays redelivery; in-place backoff blocks the slot,
  freezes while paused, and does not allow a long backlog to overtake the retry. An exhausted
  attempt goes straight to the DLQ path without another backoff. Checkpoints include retry state.
  This also applies when a consumer goes down while a reserved delivery is still travelling:
  arrival failures retain the work and reservation, allowing recovery or exhaustion to release it.
- A message pushed to a `down` node (not from a broker) is `dropped`. A consumer fed only by brokers loses nothing
  while it's down: the brokers stop delivering to it and keep its messages, so the callout and its badge say they
  **wait** ("Messages wait in orders until it's back", "Down · 2/s waiting in orders"); "fail" is for nodes requests
  are pushed to. The `capacity` check calls a node saved down **down**, not one that can't keep up.
- `paused` nodes accept and hold messages (backlog grows) but don't process or pull. Dependencies
  can finish and deadlines still run. The caller buffers replies, failures and due retries in arrival
  order across all its calls. It can't send a queued call, spend retry budget, act on a cache miss,
  fill a cache or answer waiting readers. On resume it first fails unfinished work on replicas whose
  termination grace has expired. It then handles buffered events in order, skipping calls that have
  ended. If the caller goes down during the pause, it discards the buffer and fails unfinished work
  with `callee-down`.

## Traffic & injection

- `inject(node, n, { type, spreadMs })` — starts n messages at that node as if it produced them
  (for a broker: as if they were just published to it). Direct engine injection counts simulated
  messages. Injecting into a sink or store with outgoing edges emits along them like a source,
  including sync edges; ordinary incoming messages still use the terminal/CDC role semantics.
- `setTraffic(true)` — every `source` emits continuously at real `ratePerSec` (default 2/s),
  divided by the engine scale.
- Message colour comes from its type (stable hash → palette), so different event types are distinct.

## Typed routing

- `edge.props.filter` applies to downstream requests/messages on sync, async and DLQ edges.
  Omitted means accept every type; an empty array accepts none. Entries match exactly, except a
  trailing `*` matches a prefix (`Order*`); `*` accepts everything.
- Processors and `none` nodes apply `node.props.emits` before choosing outgoing edges. A string
  renames every forwarded message; a map uses an exact incoming-type key, then `"*"` as fallback,
  otherwise leaves the type unchanged. Filters see this resulting type.
- `edge.props.emits` overrides the type after the edge accepts the message. Renaming also updates
  its colour, independently for each outgoing copy. Replies remain visual responses to accepted
  requests and do not undergo another filter/rename pass.
- Gateways round-robin across accepting edges. Sources/processors fan out across accepting edges;
  stores copy to accepting async change feeds. No accepting route ends that branch without a drop.
- `edge.props.share` is an independent probability in 0..1 for each accepting fan-out edge from
  sources, processors, `none`, injected terminals, or async store change feeds. It is seeded; 0
  never copies, 1 always copies, and omission preserves existing fan-out. It is not a normalized
  split: two shares of 0.8 can both deliver one message. Gateways and competing broker routes
  ignore share. Filtering happens first, and edge renaming happens after selection.
- A broker group skips types rejected by all its edges, so its lag contains only accepted pending
  messages. Within a group, delivery uses accepting ready consumers in round-robin order, retaining
  FIFO when the first pending message has no ready matching consumer. Retry restores the original
  broker type before routing again, even when a delivery edge renamed it. A rejected DLQ route drops
  the exhausted message instead of delivering it.

## Network devices

Routers, switches, firewalls and ADCs (`src/stencils/netDevices.ts`; research and sources in
`docs/research/network-infrastructure.md`) are gateways with three additions. Every other gateway behaves as above.

- **Throughput ceiling.** A device's stencil has size presets (`size`: `branch`, `campus`, `datacentre`; families made
  for data centres have no branch). Each gives a datasheet throughput per unit in Gbps and a latency, and `gbps` and
  `latencyMs` override them.
  - **The ceiling** is `gbps × 10⁹ ÷ 8 ÷ (messageKB × 1,000)` real messages/s per unit (`messageKB` defaults to 64:
    1 Gbps is 1,953 messages/s), times the units carrying traffic.
  - **In playback** a device admits at most its ceiling, as a token bucket in sampled dots (`ceiling × step ÷ scale`
    per tick, banking at most one message plus a tick's worth, so fractional rates keep their remainder), and the rest
    waits in its backlog. Nothing is dropped for being over the ceiling.
  - **In analysis** (`analyzeCapacity`) a device's capacity is the same ceiling, flagged `device: true`, so live view's
    heat map colours it. Other gateways stay unmodeled.
  - **Explicit throughput:** any gateway with an explicit `gbps` gets a ceiling too.
  - **Sizing** is the shared planner's (`sizingFix`, src/sim/capacityPlanning.ts): a device at 90% or more moves to the
    smallest bigger size that lands it under 55%, with a `gbps` typed over the old size moved to the new size's figure.
    The capacity check turns it into edit ops, live view into overrides. Capacity × scales a device's units like a
    service's replicas, and Save to diagram keeps them.
- **Units and high availability.** `replicas` are units, and `ha` says how they work:
  - `standalone` (default): one box.
  - `active-standby`: one unit carries traffic whatever the count. Choosing it starts at two units.
  - `active-active`: units add up.
  - **Failover:** when a props change lowers an active-standby pair's own `replicas` during a run (the pair still up,
    at least one unit left), it fails over. It holds its traffic for `failoverMs` (default 3,000), logs a `status`
    event ("failing over to the standby (1 of 2 units left)") and reports `failingOver: true` in its node state; then
    it drains. Nothing is dropped.
  - **Clusters:** an active-active cluster losing a unit has no hold, only less capacity.
  - **Not a failover:** the capacity multiplier changes effective units, never a pair's own count, so it never
    triggers one, alone or in the same batch as other props. A unit missing at time zero (a simulation's setup) is
    where the run starts. A pair that's down drops what's sent to it, like any node.
- **Health checks.** With `healthChecks` (default on for ADC stencils, off for every other gateway), a gateway leaves
  targets whose status is `down` out of its round-robin while any other target is up, in playback and in analysis.

### Deny rules

An edge's `deny: true` is a deny rule. Every downstream delivery goes through one place in the engine, which blocks a
message routed onto a denied edge at the edge's source: a gateway's round-robin pick among accepting edges, a fan-out
copy, a store's change feed, a broker's delivery (a denied route is always ready and reserves no consumer slot, so a
retried message offered again is blocked too) and a dead letter (a denied dead-letter route blocks the message; it's
neither dead-lettered nor dropped). Replies and retries travel back and aren't deliveries.

- **How it counts:** the node's `blocked` counter (in node state when above zero, and as an expectation metric), a
  `block` event, and a trace step of its own kind, `block`. The journey counts it in `blocked` (never `dropped`),
  the sequence diagram shows a neutral "Blocked by a deny rule" note and "1 blocked by a deny rule" in its summary,
  slow motion ends on "Blocked by a deny rule" with no failure flash, and the trace card's status reads Blocked.
- **What it never counts as:** `dropped` or `failed`, so live view shows it as its own neutral badge (never the red
  count or a failure flash), and Run simulations never reports it as a loss.
- **A denied route out of a broker isn't a consumer.** Its target leaves the consumer group's members (it takes no
  partition and isn't restricted by one) and the route bypasses the group's slot gate: it's always ready, even when the
  consumers are full or there are none, so a topic whose only route is denied blocks everything it gets and holds
  nothing. The no-reader check reads it as "Nobody reads", saying its only route out is a deny rule.
- **Capacity analysis** treats a denied route as an unbounded exit, the way playback does. A type a denied route in a
  group accepts never limits the broker (no false overload), each allowed route in that group takes its round-robin
  share at most its own capacity, and the rest is blocked at the broker. A gateway's or service's denied edge gets no
  demand. The capacity check, live view's heat map, its fix and the Inputs panel all read this one analysis.
- **Malformed values fail closed.** `isDenyRule` (src/stencils/netDevices.ts) reads anything set that isn't `false`
  as deny, everywhere a rule is read (playback, analysis, the canvas, the inspector, accessible names). Opening a file
  with a `deny` that isn't true or false sets it to `true` and warns: "it's read as deny, so what's routed there is
  blocked. Set it to false to allow."
- **Filters make it a rulebase line:** "Deny: branch → payments" with `filter: ["PaymentAdmin"]` blocks only that
  type.

## Saved simulation runner

`createSimulationRun` in `src/sim/simulation.ts` loads the diagram with the saved seed (default 1),
applies setup, and runs traffic plus a stably sorted timeline. Runner scheduling uses the engine's
10 ms simulation ticks. An action between ticks fires at the next tick; speed changes alter wall
time only. At the same time, timeline actions run in their saved order before traffic is injected.

Each continuous traffic profile has its own fractional message accumulator. Constant, ramp and
spike rates are integrated exactly across shape boundaries; fractional remainders stay with their
profile. Bursts call `inject` once at their start, including `spreadMs`. Their sampled count is the
integer part of `count × trafficMultiplier ÷ scale`; the fractional remainder stays with that
profile. Counts are exact at scale 1.
Preview rates use half-open windows; an instantaneous burst is displayed as a 1 ms pulse, while its
actual injection is discrete. `trafficWindow` describes the scheduled start/end and
`estimateTotalMs` uses explicit duration, or the latest traffic/timeline end plus 10 s of drain
allowance, capped at 10 min.

A pausing note freezes runner and engine time until `resume()`, including following same-time
actions and traffic. Notes replace previous narration and expire after 6 simulation seconds;
waiting notes remain visible. Unknown action/injection/focus node ids are ignored; expectations
for unknown nodes remain pending. Static markers describe timeline actions and labelled traffic
window boundaries.

Expectations use allocation-free `measure()` at initialization, every tick and resume, converted
to real units before comparison. `always` fails permanently
on a violation, otherwise passes at completion; `eventually` passes permanently on first success,
otherwise fails at completion. `end` checks at completion; `at` checks once on crossing its time
(and fails if the run ends before that time). Every chip keeps its latest measured value. Named
`lag` reads that group; unnamed `lag` reads the maximum group lag; system metrics read `inSystem`.

A run stops at explicit `durationMs`, otherwise after traffic and timeline finish and `inSystem`
stays zero for 1.5 s. All runs stop by 600,000 simulation ms, including retained DLQ/backlog runs.
Retained quarantine scenarios therefore use explicit duration. `restart()` reloads the original
diagram and setup, resets speed to 1, and resets the seed, counters, traffic credits, saved multipliers and timeline.
Reused engines from `createEngine` are reseeded internally; custom `SimEngine` implementations
must supply their own deterministic seed because the public interface has no seed setter.

## Replicas, real units and sampling

Processors default to one replica and four concurrent messages per replica. Topic/stream groups
assign their partition budget fairly in stable diagram order across distinct consumer nodes;
duplicate edges do not create extra replicas. Every group has its own assignment. A node consuming
multiple groups shares its configured fleet and exposes the largest available assignment, not the
sum of independent fleets. Queue or push input makes the full fleet available, while each topic
input still respects its own assignment. Broker/store/gateway/sink targets use partition delivery
reservations, rather than processor replicas. Replica counts describe assignments, not busy instances;
status and lack of traffic do not change the idle-replica badge. Live replica/partition changes
reassign capacity, preserving work already running until completion.

`engine.setNodePropsBatch(patches, capacityMultiplier?)` applies all overrides before one assignment
pass over affected groups. Setup uses this API, including its capacity multiplier. Individual patches
skip assignment when effective replicas and broker partitions stay unchanged; concurrency changes
refresh cached group slot limits. Unrelated groups are untouched. Ordinary routes, dead-letter
classification, distinct membership and replica budgets come from the shared topology compiler in
`src/sim/topology.ts`; polling uses cached limits and skips empty groups.

`latencyMs` is sampled uniformly within ±`jitter` for each message and in-place retry. Jitter defaults
to 0.2; `jitter: 0` gives exact timings. The same seed, operations and tick sequence produce the same
jitter, routing and failures, including after checkpoint restore.

`Simulation.scale` defaults to 1 real message per simulated message. Saved profile rates/counts,
timeline injection counts and expectation values are all real units. Engine counters, `measure()`,
`metrics()` and direct `inject()` stay in simulated units. `snapshot().scale` and `frame().scale`
provide the weight. `toRealUnits`, `toSimulatedUnits`, `realNodeMetrics` and `realSnapshot` in
`src/sim/units.ts` convert counts, throughput and lag. Time, replica counts and particles keep their
native units; do not convert an already-converted snapshot again.

The runner exposes explicit views through `run.units.sampledFrame()`, `realFrame()`,
`sampledSnapshot()` and `realSnapshot()`. Real views have `units: "real"` and distinct exported types;
their counters, rates, edge totals and lag are weighted, while clocks, replicas, particles and
event/message identities remain sampled/native. `realFrame`, `realSnapshot` and `realNodeMetrics`
preserve that tag and avoid repeated conversion. `run.state()` contains scheduling metadata and
expectations in real units; `run.engine` remains the low-level sampled interface.

`run.inject(node, count, options?)` accepts real message counts; at scale 50, 100 messages produce
two sampled dots. Fractional credits accumulate independently per node and resolved message type,
so two 25-message injections produce one dot. Unknown nodes and invalid counts do not consume
credits. `run.injectAtSources(count, options?)` applies the count independently to every source-role
node. Manual injection is independent of the traffic multiplier; scheduled profiles and timeline
injections still use it. Restart clears manual credits. `spreadMs` always stays in milliseconds.

A sampled processor admission consumes `scale` messages of service budget while its visible work
keeps the configured per-message latency and parallelism. This preserves sustained real throughput
as scale changes. The budget begins empty and is bounded to at least one sampled message; coarse
sampling produces stair-step counters and approximate rare failures/branches. Unspent fractional
traffic credits below one dot are not emitted at run end. Use scale 1 for exact small-count claims.
Brokers keep sampled backlog; gateways/stores retain their unlimited parallel processing behavior.

`autoScale(simulation, diagram)` (exported from `simulation.ts` and `scale.ts`) returns the next
1/2/5-series weight so the conservative sum of entry peak rates is at most ~60 sampled messages/s.
It includes timeline injection batches and the traffic multiplier, ignores missing entry nodes,
and does not mutate the simulation. Circuit breakers never lower it: their windows count real requests, and a
half-open breaker narrows a dot to its remaining test calls, short-circuiting the rest at that instant.
Bursts use their spread duration, or one second for an instantaneous batch. This is an entry-rate
budget; graph fan-out and replies can draw more dots. An empty profile list uses source rates for a
free-play preview. Set the returned scale explicitly when starting a new run; live automatic scale
changes would alter counter history and sampling resolution.

`run.setMultipliers({ traffic?, capacity? })` partially patches live multipliers. Traffic applies to
future profile intervals, bursts and timeline injections; already scheduled spread batches keep their
count. Capacity multiplies base replicas, rounded to the nearest integer with a minimum of one.
Setup, timeline and `engine.setNodeProps` remain base properties: moving a capacity slider never
compounds or overwrites them. Zero traffic stops new input; zero capacity still leaves one replica.
Invalid multipliers are ignored. `run.state()` exposes current scale/multipliers. Direct engine users
can call `setScale` and `setCapacityMultiplier`; direct injection still takes sampled counts.

## What playback shows going wrong

The plan (below) can't see everything: a node down, messages lost, a backlog that keeps growing.
`TroubleWatcher` (`src/live/observedTrouble.ts`) reads the run's real-unit snapshot on every publication (`useObservedTrouble`), so a status change shows at once,
paused or not. Changes to dropped counters also invalidate the trouble cache on every publication, including the final partial second of a completed run; lag trends are sampled about once a simulated second, 10 s kept, and a jump in time (a seek, a restart,
a stalled tab) starts them again. The topology it needs (routes into each node, dead-letter targets as playback
classifies them, deny rules left out) is indexed once per diagram. Worst first:

- **down**: a node (not a source or decorative) whose status is down. Revive. Behind brokers it says where its
  messages wait and how many so far, in the capacity callout's words.
- **dropping**: a node whose `dropped` grew over the window. Broker arrival losses while down are tracked in `outageDropped` (also in real units), independently of the bounded event log, and offer **Show events** after revival. Exhausted broker deliveries with no effective dead-letter route offer **Add dead-letter queue** (the same queue as the `dead-letter` check's fix, `deadLetterFor`); otherwise **Show events**. Effective dead-letter targets come from `deadLetterRoutes`, selecting the first route before deny handling. Diagnostic actions remain available in slow motion.
- **lag**: a broker whose largest group lag rose over the window by more than `max(10, 3 × scale, 20% of where it
was)`, and is still rising (the middle and latest samples). It names the group's consumers ("Billing doesn't keep
  up with it") with **Inputs…**; a queue nobody reads offers **Add a consumer**. Dead-letter queues are left out:
  they keep what they get on purpose.

Stampedes, retry storms and busy threads offer a fix only once a same-seed replay of the run has proven it
(`src/live/verifyFix.ts`), with what the run measured without the change and with it, and what the change costs. Changes are
tried smallest first. When some were replayed to the end and none worked, the callout says "No fix is proven"; when none
could be replayed (over budget, refused), it offers **Show events** and claims nothing. In a challenge all of this is hidden.

The live view shows the worst one in the callout **on its own**, while editing in live view (never presenting,
recording, embedded or in the Lab), each cause once per run (a run is the engine's generation and simulation),
until it's dismissed or over. A cache stampede comes back with every expiry, so its confirmed fix is offered at each
herd until it's dismissed; the fix is judged from the start of a herd seen so far through the moment it was asked about
(`src/live/cacheFixPlan.ts`), never from what is left of the run. With the heat map on, it leads the capacity callout, unless that already says the same
with its own action (over capacity, nobody reads it). Over the 16 public examples it reports nothing in free play
but the IoT hub (which the plan calls over capacity too), and in saved stories only what they're about (an outage, a
throttle, a rebuild).

### Healthy or Needs attention

`nodeProblems` (`src/live/problems.ts`) is the one verdict on a component: cards, the inspector, zoomed-out tiles and
collapsed boundaries all ask it. It reads the current state and `HealthWindow`: the last ten simulated seconds, or twenty when
at most three messages finished in them. What has a threshold settles once a simulated second, so no verdict flips at one:

- all threads busy while work waits or a call holds one: starts at half of the window's samples (three at least),
  ends under two fifths of them or three seconds after they last were;
- retries that add load: start at 1.2 attempts a request and ten retries, end under 1.1;
- a growing queue: ends three seconds after the growth rule last held.

Busy threads end at once without replicas, retries without requests. When the run ended, busy threads stay only if the pool is
full and something waits, and growth only if the queue isn't empty. While the run goes on they hold: a pool and a queue are
often empty between two messages. The words go by the numbers of the moment: "All 4 threads are busy; new work waits" only
with work in the queue, "Queue is growing" only while it is, and otherwise "All threads were busy a moment ago" and "Work
piled up until a moment ago". A seek and a sliced replay sample at the same moments, so both end in the same verdict. Red means the same things on a
tile and on a collapsed boundary: down, timed out, lost, failed or refused. Replays that judge recovery use
`new HealthWindow(false)`: ten seconds, nothing that settles.

Settled states are part of the samples, so seeking back restores them. A message connection names what fails where it leads
(down, lost, failed or refused messages). A topic nobody reads is no problem. Once a run is over its clock stands still, and
the verdict says it is about the end of the run.

## Bounds

`SIM_LIMITS` (`src/model/simProps.ts`) is the file format's bound on every simulation setting, and every editor uses
it: rates up to **10,000,000 msg/s** (node `ratePerSec` and traffic profiles; live view samples them, so they cost
bounded work to play), counts (replicas, partitions, concurrency, max deliveries) up to 10,000, times up to 600,000 ms. The
inspector clamps to them and says so under the field; the Inputs panel takes the same rates. A file past one is refused
with the field and the limit ("ratePerSec 20,000,000 is over the 10,000,000 limit"). The document's traffic budget
(200,000) counts what plays: scripted messages × the Traffic multiplier ÷ the simulation's saved `scale`.

Continuous source traffic has a separate engine budget, including saved runs with explicit scale overrides:
all source rates combined, divided by the current scale, must be at most **10,000 sampled messages/s**.
An unsafe combination cannot enable Continuous traffic; its menu explains how to increase Messages per dot in
Inputs or lower source rates. The engine rechecks the bound before every tick, including after setup, timeline,
live prop or scale changes. The accepted file/UI rate remains 10,000,000 msg/s; automatic sampling safely
represents it. Sampling is never changed silently in the middle of a run.

Across a run, continuous sources emit at most **200,000 sampled messages total**. Fractions are retained per
source; a tick emits the integer credits only while that shared budget has room (about 100 dots/tick at the rate
ceiling, plus carried fractions across sources). Reaching the volume budget stops continuous input, logs the
reason and shows a notice in Live; restarting clears it, toggling does not. Checkpoints restore the budget with
the run. Thus an unread queue cannot accumulate unlimited continuous input. Scripted/manual traffic has its
own validation and is not charged to this source budget. Fan-out still copies admitted messages, so the budget
bounds source input, not the number of downstream copies in an arbitrary graph.

Travelling messages are scheduled in a stable min-heap by arrival time and particle ID. An idle tick inspects
only its earliest arrival, independently of burst size; due arrivals cost O(k log n) for k arrivals among n
travelling messages. A separate collection of at most `maxParticles` drawn trips bounds `frame()` work. Brokers
and sinks retain unlimited delivery throughput: the drawing cap never stages or discards messages.

## Capacity analysis without playback

`analyzeCapacity(diagram, simulation?)` in `src/sim/capacity.ts` returns `nodes` keyed by id,
`bottleneck` (a node object), `suggestion`, `converged` and `iterations`. Each node has real msgs/s
`capacity`, peak `offered`, `utilization`, `replicas`, `activeReplicas` and `idleReplicas`. Without a
simulation it uses source `ratePerSec`; with one it uses saved profile peaks and setup overrides.
Traffic and capacity multipliers apply; scale does not change the analytic answer.

- Processor capacity is active replicas × concurrency × 1000 / latencyMs. Zero latency is unlimited;
  zero concurrency or a paused/down node has zero capacity. Positive demand / zero capacity is Infinity;
  zero demand / zero capacity is zero.
- Gateway/store capacity is 1000 / latencyMs as a single-lane planning estimate. The playback engine
  accepts parallel work at these roles, so this estimate is advisory rather than a throttle in playback. A network
  device's capacity is its throughput ceiling instead, which playback enforces (see "Network devices").
- A queue's capacity is the sum of ready consumer capacities. Topics/streams use the slowest required
  consumer group, with replicas capped by that group's partitions; filtered groups normalize their
  capacity by the accepted fraction of incoming traffic. A broker with no consumers has zero capacity.
  For mixed types in a group, capacity uses compatible consumers only and accounts for shared service
  budgets via residual minimum cuts. A consumer accepting only unrelated types contributes no capacity;
  a blocked compatible route keeps its offered demand visible even when all matching weights are zero.
- Offered demand is propagated by message type: copies for fan-out and distinct groups, capacity-weighted
  shares for competing group members, equal gateway routing, filters, node/edge emits and probabilistic
  share. Duplicate group routes share their target's capacity. Injected terminal traffic follows output
  edges; normal terminal arrivals stop and store arrivals follow async change feeds. Intended downstream
  demand is not clipped at an upstream bottleneck.
- This is nominal peak planning. Summed profile peaks can overestimate nonoverlapping traffic. It excludes
  timeline chaos/injections, retry/failure cost, jitter and broker storage/IO
  costs. Brokers accepting into another broker can buffer without a modeled ingest limit.
- Feedback demand iterates to a fixed point with 256 iterations and a 10¹² msgs/s per-type cap. Amplifying
  or unbounded cycles return `converged: false`; their numbers are capped estimates. Show that warning.

Use `utilization` for the heat map (guard Infinity), and `suggestion` for the callout. The most utilized
node is returned even below 100%; tied limits prefer the processor over its broker. Suggestions identify
idle replicas and partition increases, or a replica increase for an overloaded service. Analyze a copy
of the simulation with current live multipliers for an up-to-date panel; the analyzer has no engine state.

## Snapshot

`snapshot()` returns particles, per-node state (`backlog`, `lag` per group, `inFlight`, `processed`,
`failed`, `deadLettered`, `dropped`, `throughput`, and `noConsumer` on a broker nobody reads), per-edge counters,
recent events, and `inSystem`.

`frame()` returns detached particles and per-node metrics plus `time`, `inSystem` and `scale`,
without edge counters or event-log copies. Use it for animation; call `snapshot()` for detailed inspection.

## A component joins a run

A component that is added as **the first reader of a topic or queue** joins the run as it goes on, with its
connections. It may call or send to what is there. `additionOf` (`src/sim/additions.ts`) decides, and
`SimEngine.extend` does it.

- **It gets what the topic kept**, in order, as a group that starts at the earliest message does. Kafka's own default is
  the latest. A further reader, in the same group or its own, restarts the run. So does
  one where a deny rule leads out of the topic already: only a dead-letter connection may (`firstGroups`, which the engine asks too).
- It starts like any component: an autoscaled one with its minimum, and its clocks start when it joins. A boundary that is
  down is down for it, too.
- **Its name is only words** until the next restart: messages keep the type they had when it joined, and a rename doesn't
  restart the run. That of a topic, queue or store does: it can make it a dead-letter queue.
- **Undo** goes back to the moment before it joined, and what was done by hand since is dropped. So does deleting it. If a
  setting or an input has changed since and stays, or the state is too big to keep (48 MiB for all of them, about 170,000
  waiting messages), the run restarts. So does Redo when the Inputs say something of the component.
- It is a control of the run with its time, `extend` (`src/sim/replayControls.ts`), so a replay of the run has it at the same
  moment. The run's origin stays the diagram from before; whoever plays it again looks components up in `playedDiagram`
  (`src/sim/playedDiagram.ts`). Fixes are only tried on what was there from the start.

**In a saved simulation** the same holds, and the timeline goes to before and after that moment (`src/live/controller.ts`):

- **The addition stays when the timeline goes back.** What was done by hand later is cut off there, as always. The addition
  waits, and joins again at its time: in playback, in a seek, and when an input plays the run again. Until then its card
  says "Joins at 42.0 s", and no second consumer is offered.
- **It joins with the settings it has by then**, as every other component has them in a run that is played again. What the
  saved simulation sets for it comes over them, the first time too.
- **Before its moment nothing can be done to it**: no fault, injection or setting by hand, and no cut of its connections.
  Messages injected at all sources go to those of that moment: a topic is no source before something reads it.
- **A pausing note in the same moment** keeps its place before or after the addition.
- **The run has a diagram that grows** (`SimulationRun.extend`): its drill report and the rates its caches expect include what
  joined. A fault's report names it only for what was lost after it joined.
- **Undo** takes the run to just before the addition. If the timeline is before it already, the addition is only
  forgotten. Slow motion ends first, as with every other change: what it has recorded ahead was never played. Without a
  checkpoint from before the addition (a change of Inputs drops them, also one that was reset), the run is played again from
  its start with what was done by hand. If a setting changed during that time, that would be another run, so it restarts.
- **Its recent numbers begin when it joins.** Cards and problems count all of it from then on, with no sample from before.
- **The saved simulation doesn't change.** The next run has the component from 0:00, as the diagram has.
- It restarts when its run has ended, when another addition still waits, and when the script (traffic, timeline,
  expectations, what it sets for connections) names the component, because then it has to be there from the start. So does
  an autoscaled one that the simulation sets something for: that may hold its autoscaler from the start.

Everything else that is added, removed or reconnected restarts the run: a source, a second reader, a component that only
an existing service would call, one with a cache, and a connection drawn later. So does any addition in a
shared run. Live says why when it is a shared run, or a component that isn't a first reader. The viewers have none of this code (`src/sim/joins.ts`).

`src/sim/additions.test.ts` compares a reader that joins with the same reader in the diagram from the start, down until
that moment: every 10 ms, over random designs. `src/live/savedAdditions.test.ts` does it for saved simulations with load
steps, faults, deployments, autoscaling, notes, messages injected by hand, settings from the simulation and settings that
change while the timeline is before the addition, and goes back and forth in them. `src/live/savedReplays.test.ts` does
things by hand around that moment (traffic, faults, settings, messages, slow motion) and goes back and forth, and compares with
a run that did them once; also without an addition.

## Runner checkpoints and live scrubbing

`SimulationRun.checkpoint()` returns an opaque, reusable in-memory token with a `time`.
`restore(cp)` restores the engine and the complete runner state: timeline cursor, profile and
injection credits, fired bursts, expectations, note, waiting/completion flags, drain grace,
multipliers, speed and fractional fixed-step clock credit. Tokens belong to the runner that
captured them and become invalid after restart. Restoring a token and applying the same subsequent
steps and actions produces the same state as uninterrupted playback.

Live scrubbing keeps the origin plus at most 23 recent checkpoints, spaced five seconds apart.
It restores the nearest retained checkpoint at or before the requested time and advances the
remaining interval, skipping pausing notes on the way. Older positions can use the retained origin.

**A replay may use nothing of today.** What a run read at a moment comes from one of these, whether it starts at a checkpoint,
at an addition or at the beginning (`src/live/controller.ts`):

| What a replay reads                                        | Where it comes from                                    |
| ---------------------------------------------------------- | ------------------------------------------------------ |
| Continuous traffic on or off, which settings by hand hold  | The log up to that moment (`#stateAt`)                 |
| Faults, statuses, settings, messages and Continue by hand  | The log: each is done again on its tick                |
| What joined the run, and the nodes "all sources" means     | The additions that have joined by then                 |
| Queues, caches, script, load multipliers, injection credit | The checkpoint, or the run played again from its start |
| Health samples and the list of controls                    | The checkpoint, cut off there                          |
| The diagram's settings, Inputs and the saved simulation    | Today's, on purpose: see below                         |
| Speed and the message that is followed                     | Today's: they don't change the numbers                 |

A change of a setting, Inputs or the saved simulation drops the older checkpoints, and a new one is taken with it, unless more waits than one can hold. Going
back to after the change keeps what was before it. Going back to **before** it plays the run from its start with the new values.

**Continuous traffic stays as the person has it** after going back. The way there is played with the switch as it was then.
If it says something else by now, it's set again at the point where the timeline lands, as a change of its own in the log.

Plan and diagram changes invalidate incompatible samples. Automatic replay after changing rates or
sampling runs in cancellable slices of at most 200 ticks / roughly six milliseconds, yielding to
browser frames between slices. Restart and leaving live view cancel pending and active replay.

Manual real-count injection in free play and saved runs uses the shared injector in
`src/sim/injection.ts`, resolving omitted types before assigning fractional credit. Restart clears
credit; checkpoint restore reinstates it. Capacity saves validate the complete prospective document
against native persistence limits before changing the editor or clearing unsaved inputs.

## Message trace

Every message carries a **family** shared with its fan-out copies: `rootId` (on particles), a live-copy
count and, when recorded, a lineage. Fan-out keeps the original id on the first route; every other
route gets a new id with `parent` pointing at the message it was copied from (`copy` step). Renames
(`emits`) keep the id and show up as a type change between steps. Ids don't depend on tracing, so a
traced and an untraced run are identical.

`engine.tracer` (`MessageTracer`, `src/sim/lineage.ts`) records a family's steps: `emit`, `copy`,
`send` (edge, particle kind, arrival time), `arrive`, `start` / `done` (processing), `fail`, `retry`,
`deadletter`, `drop`, `block` (a deny rule stopped it), `park` (kept by a broker with no consumers, such as a DLQ) and `end`. A trace is
done when no copy is still travelling, queued or in process (parked copies count as finished).

- **What's recorded.** The followed family, plus a bounded history of recent ones
  (`setHistory(n)` or `EngineOptions.traceHistory`, default 0, at most 1,000; the live view keeps 160).
  When the history is full, the oldest finished family is evicted; if every slot is still in flight,
  new messages aren't sampled (so slow ones survive). Each family keeps at most 600 steps
  (`truncated` after that).
- **Choosing one.** `follow(messageId)` (a clicked particle, copies included), `followRoot(rootId)`
  (now, or as soon as that root is created), and `request({ next: "message", node? })` or
  `request({ next: "deadletter" })`. A message followed after it was created without being in the
  history starts a `partial` trace.
- **Determinism.** Recording draws no random numbers. The tracer state is cloned with the engine's
  messages in `checkpoint()`, so restoring a checkpoint restores recordings and what's followed.
  The live controller re-follows the same root after scrubbing (ids are deterministic).
- **Narration.** A timeline step `{ "do": "trace", "node": "orders" }` follows the next message to
  reach that node.

Pure readers in `src/trace/`: `buildJourney` (hops with latency, wait, processing and travel per hop,
totals, retries, dead letters), `buildSequence` (participants in path order, arrows, notes and gap
rows that say where the time went), `toMermaid` (`sequenceDiagram` text) and `toSvg` (the picture
shown in the app and downloaded, themed from the design tokens). `traceOnce` runs one trace headless
for the Lab and tests.

## Slow motion

A paced **replay** of one message's journey (and its fan-out copies), node by node, while live is
frozen. Code: `src/live/slowmo/` (pure: `script.ts`, `session.ts`, `sampler.ts`, `camera.ts`; drawing:
`painter.ts`; wiring: `useSlowMotion.ts`, and `door.ts`, which downloads the rest when it is needed). Research and parameters: `docs/research/watchable-simulation.md`.

- **Record first, then replay.** `LiveController.lookAhead()` checkpoints the whole run (the runner's
  checkpoint in a saved simulation, the engine's in free play), the session asks the tracer for the
  message (`request` next at a node, `followRoot`, or what's followed now) and steps simulated time in
  slices (at most 2 s simulated or ~6 ms of work, then a browser frame) until the journey is done, at
  most **30 s** of simulated time ahead. Pausing notes pass as in `seek`, and the timeline's trace
  actions wait, so the tracer keeps the chosen message. Then the checkpoint is
  restored exactly. Until then the clock and the picture stay where they were, and whatever is logged or published, changes
  the run or what is followed ends the recording first. The tracer keeps following the same root, so after slow motion live shows the
  very journey that was replayed (runs are deterministic; a unit test compares the steps).
- **Nothing can arrive** (free play with no traffic and an empty system, a finished run): the session
  is _armed_. The live trace waits (the card offers **Send one now**) and slow motion starts once the
  message is on its way. A journey still under way at the cap plays what was recorded and ends on
  "Still waiting at Payments service · 1,240 waiting" (a topic: "· lag 1,240", a queue: "· 1,240 queued").
- **Live is frozen**, not just dimmed: the controller is held (`LiveController.hold`) from the look-ahead
  until slow motion ends, so play, step, continue and seek do nothing whichever control asks (live's own
  are disabled while it records ahead). The engine is paused, background dots are drawn at 12% with no
  trails, pulses or failure flashes, edges stop marching, off-path nodes, edges and badges step back.
  Leaving (Esc, the card's close) restores the play state from before and the view; the engine time is
  unchanged.
- **The script** (`buildScript`): every lineage step becomes a beat with its own wall duration; branches
  run in parallel and a beat starts when its message's previous one ends. Real timings only appear as
  text (captions, the trace card, the clock "0.43 s / 2.42 s real"). Pacing at 1× (the speed select
  scales the replay's clock):

  | Beat                          | Duration                                                           | Notes                                                                                                                                                          |
  | ----------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Establish (`emit`)            | 0.8 s                                                              | "Storefront sends OrderRequest"                                                                                                                                |
  | Hop (`send` → `arrive`)       | `clamp(L / 260 px/s, 0.9, 1.8)` s, L = on-screen edge length       | easeInOutCubic, 150 ms lift-off, 250 ms landing ring, 40 px trail; the edge brightens                                                                          |
  | Processing (`start` → `done`) | `clamp(0.55 + 0.22·log2(1 + ms/25), 0.6, 1.6)` s                   | a ring around the node fills linearly; "Payments service · Authorize payment · 150 ms → PaymentCompleted" (node, the incoming edge's words, real ms, a rename) |
  | Waiting (> 20 ms)             | `clamp(0.5 + 0.3·log2(1 + ms/100), 0.5, 2)` s                      | queued dots behind it; "waited 4.2 s"                                                                                                                          |
  | Waiting to retry (`waitMs`)   | as waiting                                                         | the dot rests at the queue; "Orders · waits 30.0 s, then it's delivered again"                                                                                 |
  | Append (broker)               | 0.45 s                                                             | "appended to orders.created.v1"                                                                                                                                |
  | Split (fan-out)               | 0.4 s                                                              | copies leave together on one shared duration (the longest); more than 4 leaving together: 4 are shown with "×6 OrderPlaced", the card says "+2 more"           |
  | Write (store)                 | processing + 0.3 s sink                                            | the dot shrinks into the store, its top edge flashes in the message colour                                                                                     |
  | Sync reply                    | 0.6 × hop                                                          | small, faint, never holds anything up                                                                                                                          |
  | Retry                         | full hops for the 1st and 2nd; later ones fold into one 1.2 s beat | amber; "↺ retried 3× over 0.74 s"                                                                                                                              |
  | Dead letter                   | 1.2 × hop                                                          | red; "Dead-lettered after 5 attempts"                                                                                                                          |
  | Drop                          | 0.6 s                                                              | "Dropped · consumer down"                                                                                                                                      |
  | End                           | 1.2 s hold                                                         | "Done · 2.42 s · 5 copies · 5 writes"; visited nodes keep their real offset ("+0.43 s")                                                                        |

  The Kafka order takes about 17 s and never moves more than 4 dots at once. With
  `prefers-reduced-motion` every beat is a still state held 1.5 s (a 200 ms cross-fade, no replies,
  no camera moves).

- **Captions** sit beside their node (or ride their dot), clear of node cards, badges, chrome and
  each other (`placeTraceLabels`). With no room there they try a shorter form, then just the real time,
  and the full words go to a short stack just above the live bar. The latest caption is also in a
  polite live region for screen readers.
- **Camera.** Fit the whole path once (keeping clear of the trace card's first rows, max zoom 1.25) and
  stay put. If that fit is below 55% zoom, follow instead at 80%: pan (700 ms) only while no dot is
  travelling, looking one hop ahead. Panning or zooming by hand stops following until Replay.
- **Controls**: Space plays or pauses, ← → step hop by hop (and pause), Restart replays, the timeline
  scrubs (a tick per hop), the trace card highlights the hop being told (`aria-current`) and a click on
  a hop plays from there, Esc goes back to live. **Record video…** offers one option, "Record this slow
  motion": it plays from the first beat and stops at its end (`<diagram>-<type>-slow-motion.webm`).

## Calmer slow speeds

Speed changes how fast dots move, not how many there are. Below 1× the renderer draws a sample of whole
journeys (`CalmSampler`, `src/live/slowmo/sampler.ts`): one family (a root and its copies) in
`k = 2^round(log2(max(1, dots / D)))`, with **D = 24** at 0.25× and **D = 48** at 0.5×. A family is in
or out by a hash of its root id, decided when it's first seen and kept until it leaves the screen, so a
sampled message is visible on every hop and nothing pops in or out mid-edge. k is re-planned at most
once a second, one doubling or halving per step with ±25% hysteresis (a new speed jumps straight to
the ideal k). The traced family, retries and dead letters are always drawn. At 1× and above nothing
changes; the per-edge density thinning stays as the fallback. It's a drawing limit only: counters,
badges, scale, capacity and recordings never see it.

P3 admission also accepts measured rates below one request per second: the local bucket can accumulate one request of credit. Live quota edits refill existing credit on simulation time before applying the new cap, without granting a fresh burst. Malformed admission data refuses requests instead of corrupting the simulation clock.

P3 review corrections: outage termination releases concurrency reservations; existing retained consumer retries charge a new attempt budget after backoff. These are consumer attempts, not item 10 caller retries. Live quota changes take effect at their edit time. Capacity uses targeted endpoint duration, skips zero-demand calls, and treats conflicting shared definitions as unusable. Upgrading an earlier diagram selects measured behaviour rather than introducing vendor quotas; selecting a vendor preset is a separate action.

## A1: resource execution and Kubernetes HPA (`p3-a1`)

A1 is an explicit model revision. New diagrams select it; existing diagrams offer a preview and an undoable
upgrade that materializes their existing workload. Upgrading never adds resource costs or a scaling policy.
Absent resources, the preceding simulation path, sampling and results remain unchanged. Native files, agent
operations, setup/timeline replacements, clipboard v2 and Interactive HTML preserve the new settings.

`resources` pins a workload lesson and revision, CPU-ms per real attempt, baseline plus per-in-flight MiB,
CPU/memory requests and limits, startup delay/jitter and termination grace. Requests are denominators, not
throttles. CPU execution intersects slot/latency capacity with the CPU limit (or explicit available-CPU
assumption); an absent CPU ceiling is unbounded, not an inferred request. Waiting and network travel consume
no service CPU. Retry attempts consume new CPU after backoff. Memory above its limit marks an unsafe run;
OOM, restart, GC, caches, queued payloads, sidecars and initialization CPU are not simulated.

For resource-enabled runs, a 10 ms boundary advances due readiness and previous work, integrates resource
windows, evaluates controllers in stable node order, reconciles the changed fleets and refreshes affected
P2 assignments, then injects/delivers/pulls new work. Authored timeline actions precede these boundaries.
CPU budgets last one quantum; unused CPU cannot accumulate. All controller state, weighted work, resource
integrals, cohorts, stable IDs and deadlines are checkpointed on simulation time. Pause freezes a node and
resume schedules one future sync, without replaying missed polls.

The HPA lesson explicitly assumes CPU 70%, min/initial 1, max 10, warm initial replicas, 5 s startup and a
15 s CPU window. Published defaults are sync 15 s, tolerance 10%, scale-up stabilization 0 with the larger
of +4 pods or +100% per rolling 15 s, scale-down stabilization 300 s with up to 100% per 15 s, and termination
grace 30 s. Readiness/initialization flags retain their documented 30/300 s defaults; startup CPU spikes are
excluded, not fabricated. These flags are not mandatory waits after a replica becomes ready. Source:
[Kubernetes HPA](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/).

The controller takes the largest CPU/memory Resource recommendation, or a ContainerResource bound to the
one explicitly named modelled container. Targets are percent of requests or absolute millicores/MiB.
Missing/unready samples inhibit shrink; valid metrics can still grow. Recommendations use rolling
stabilization history and actual changes within rolling rate-policy periods, then min/max clamping.
An authored `replicas` action suspends the controller until `resumeAutoscaling: true`. Capacity × scales
initial/min/max once; Save pins that effective range. It does not multiply CPU costs or targets.

Increasing desired count creates starting replicas with no slots until their seeded readiness deadline.
Scale-down removes empty IDs first, then drains occupied IDs in descending order. Draining replicas accept
no new work, retain CPU and memory until work completes, and use existing failure/redelivery rules once
at grace expiry. An increase starts replacements instead of reviving terminating IDs. Log partitions stay
reserved during drain; surplus ready readers remain idle and still contribute baseline memory and idle CPU.
P3 native managed/serverless allocation remains the sole owner on those profiles: HPA is unavailable there.

Idle/starting replicas use counted ranges; exact busy identities expand only at sampling scale 1. Sampled
attempts distribute their real CPU work across eligible homogeneous ranges and retain occupied ranges during
drain. Per-replica sampled values are labelled estimates. Memory uses time-integrated occupancy credits,
rather than placing a giant dot on one replica. History is bounded to 600 points, metrics to 600 one-second
buckets, and the selected inspector requests at most 50 replica rows. Idle ticks do not visit every replica.
Metric window plus delivery delay must fit the 600,000 ms history budget. Jittered ready ranges compact
without merging active sampled CPU boundaries. Frames reuse detached, frozen history between publications.
The native reader and engine preflight reject configurations whose worst authored fleet ranges exceed
100,000 total lifecycle replicas (including scenario Capacity × and the free-play slider's range); each
effective fleet remains capped at 10,000. Budget failures reject the run rather than simulating a partial fleet.

Checks and configured analysis share CPU-limited capacity and resource feasibility arithmetic with the
inspector. Estimates distinguish initial and maximum capacity before partitions/quotas and show required
replicas, maximum reached, baseline-memory targets that cannot be fixed with replicas, and peak-memory risk.
Live capacity follows ready replicas; playback explains its observed metric, raw recommendation, bounded
desired count, reason and next sync. These steady-state estimates are not verified burst guarantees.
KEDA activation and local broker metrics are described below. Generic external metrics, multi-container
accounting and provider adapters remain unsupported; scenario cloud sizing and verified automatic policy edits remain A3.

## A2: KEDA activation and Kubernetes import

A KEDA ScaledObject is a node-owned `autoscaling` policy with `modelRevision: "a2"` and
`controller.kind: "keda"`, within the existing explicit `p3-a1` document revision. Older readers reject
the new controller/revision union instead of silently playing it as HPA. A1 and resource-less diagrams
retain their existing execution path and arithmetic. Imported and newly opted-in resources carry their own `modelRevision: "a2"`,
which enables generic Kubernetes Deployment resources independently of the controller. Selecting Fixed or
disabling scaling retains CPU limits, memory and lifecycle. Older unmarked A1 Deployment resources retain
their previous unsupported behavior. Imported HPA policies also carry the A2 controller revision. Resources and autoscaling remain atomic replacement
properties in native, agent, setup and timeline patches.

The pinned profile is KEDA 2.18, not a claim about the newest KEDA release. Its defaults are 30 s polling,
300 s final-zero cooldown, no initial cooldown, min/initial 0 and max 100; the generated HPA retains A1's
15 s sync, tolerance, rolling stabilization and policies. The supported triggers are:

| Trigger            | Local real-message metric                                                             | Default target / activation |
| ------------------ | ------------------------------------------------------------------------------------- | --------------------------- |
| `kafka`            | Named group's pending plus outstanding, uncommitted deliveries across its partitions  | 10 / 0                      |
| `azure-servicebus` | Active waiting messages in one queue or exact topic subscription, excluding DLQ       | 5 / 0                       |
| `aws-sqs-queue`    | Waiting plus outstanding once by default; `scaleOnInFlight` can exclude outstanding   | 5 / 0                       |
| `rabbitmq`         | AMQP waiting messages; HTTP optionally includes unacknowledged/outstanding deliveries | Lesson 20 / 0               |

Modern RabbitMQ QueueLength imports require an explicit `value`; the old `queueLength` default is 20.
The lesson's 20 is an assumption. Delayed SQS visibility, RabbitMQ rate/regex modes, experimental
`apache-kafka`, unspecified Kafka topics/history and generic metric-server queries are unsupported.
An imported Kafka trigger needs one declared local topic with known partitions; its simulated history
begins with the authored empty log. No live cluster or real offsets are read.

Activation is strictly `metric > activation`. At zero, only a due KEDA poll can request the activation
floor `max(1, min)`. Starting replicas have no slots until A1 readiness. Subsequent changes are made by
one generated-HPA evaluation, with the largest trigger/resource recommendation; KEDA never separately
applies a second 1→N count. Its activation delta does not consume HPA's rolling rate-policy budget.
Activation thresholds do not gate 1→N while the minimum is positive. Each trigger can independently cache
its metric until the next KEDA poll; an uncached HPA sync reads the current indexed counter.

When every trigger is inactive, an eligible zero transition runs before the HPA branch, after the
initial guard while the fleet has never been active, then cooldown since the last active poll (the
pinned 2.18 executor switches between these clocks). Initial warm fleets with no activation history
use the initial guard; there is no fabricated last activity. Final zero is independent of HPA downscale
stabilization, rather than a universal sum of their defaults. An optional `idleReplicas: 0` can idle a
positive-minimum policy; the active HPA branch still clamps to at least one. Unknown/error metrics are
never zero: they inhibit unsafe shrink and cannot wake a sleeping fleet. Other valid metrics may grow.
Fallback is per trigger and begins when consecutive failed source reads **exceed** `failureThreshold`,
matching the pinned 2.18 implementation. Static/current/current-if-higher/current-if-lower fallback
feeds the same HPA pipeline, so stabilization and bounds still apply. A cached HPA lookup does not count
as another failed source read. A good source read resets failures. Fallback does not invent activation
from an unavailable zero-wake source.

Kafka caps its own recommendation at topic partitions unless `allowIdleConsumers` is true. This is
independent of P2 assignment: eight ready workers on a three-partition input still have three assigned
and five idle there. HTTP, queues or other subscriptions can use spare replicas in the shared fleet.
The scaler introduces no rebalance delay or delivery/retry policy of its own. With a [hot key](#a-hot-key) it reads the
group's whole lag, so it scales to its maximum and the lag may still grow.

Broker metric lookup uses a compiled broker/group index and real-unit pending/outstanding counters,
never a message/partition/particle scan. Each due evaluation reads at most sixteen triggers plus resource
metrics; idle ticks inspect deadlines only. Sampling applies `scale` once. At a measurement boundary,
input quantization is less than one represented message; use scale 1 for exact activation thresholds.
KEDA poll state, cached validity, failure counts and last activity are checkpointed with A1 state.
Pause shifts lifecycle/activity clocks and schedules future polls on resume, with no missed-poll replay.
Fixed overrides, scaler disable/re-enable and Capacity × retain A1 ownership rules; zero floors stay zero.
Only successfully reconciled HPA changes enter its policy history; a refused zero proposal retains history.

The shared resource validator checks schema, complete node settings, document budget and broker/group
references at native/editor/import/agent boundaries. Clipboard fragments keep external references for
validation against the destination; copied broker IDs, implicit edge groups and inferred consumer groups
are remapped after ID allocation in linear graph work. A label is never a binding identity. Topology edits
preflight the complete candidate, including saved-simulation policies; an edit that would break a source
is refused with recovery guidance. Change or disable the affected policy before deleting its source.
Binding validation and playback share inferred dead-letter classification.

Kubernetes import resolves exact namespace, kind and API version. It maps single-container CPU/memory
requests and limits (decimal and binary quantities stay distinct), resource/ContainerResource HPA targets,
min/max/initial counts, behavior and KEDA timing/activation/cache/fallback settings. Limit-derived requests
are marked with `resources.requestDefaults`. Workload costs are **unmeasured**, not inferred from limits:
CPU/memory readings remain unknown until the person explicitly chooses the Advanced workload lesson.
That action preserves imported denominators, lifecycle and policy. The imported desired range remains
separate from the Deployment's authored starting-count metadata; imported status is never live state.

An HPA owned by its ScaledObject is linked rather than executed twice. Independent controllers targeting
one workload become unsupported, retaining up to sixteen safe kind/range summaries plus an omitted count.
Unsupported fields disable the whole policy and produce translated recovery diagnostics. ScaledJob keeps
its finite-job identity/topology with “Job execution is not simulated”; it never becomes a Deployment HPA.
Authentication objects/values, raw manifests, executable queries and credential-bearing URLs are absent
from persisted policy summaries. Existing YAML resource/alias/depth/document budgets apply, with additional
sixteen-trigger/eight-policy/controller-time bounds before execution.

Configured analysis and checks expose the same polling backlog estimate: at zero, rate × polling interval
arrives before the first poll, plus the separately disclosed startup delay. This is a configured estimate,
not an A3 burst planner or a throughput guarantee. Playback Why reports the actual real metric, activation,
raw recommendation, bounded desired count, reason and next deadline. The existing inspector retains four
main fields (preset, target, min, max); source choice, activation, polling, cooldown, resource assumptions
and complete controller JSON stay in Advanced. No scaler node or global control is added.

`autoscaling-basics` is the public Autoscaling showcase: its KEDA story, a synthetic poster-rendering burst, wakes an
idle Kafka consumer and returns it to zero within ten simulated seconds (its HPA story scales image workers on CPU). Its explicitly shortened
1 s polling/sync/startup and 2 s cooldown teach the phases rather than claiming vendor defaults.
Four frozen `a2-*` corpus diagrams pin activation, published cooldown, idle-reader behavior and the original
standalone showcase (`a2-render-workers`, with `a1-image-workers` for HPA).
The seeded per-step ownership oracle includes KEDA zero activation, strict threshold edges, cooldown,
lag bursts, pause/resume, policy refusal and scaler disable/re-enable. It also checks nonnegative broker
pending/outstanding counts, desired bounds and successful zero-transition eligibility. Deliberate regression
controls cover metric adapters, partition gates, clocks, fallback, imports, editing and UI truth.
Successful cached metrics stay fixed between KEDA polls, independently of uncached triggers. The inspector
keeps its validator cache and avoids graph snapshots for Fixed/HPA; a refused pending source remains visible
with an accessible explanation, while an accepted binding focuses the surviving Target field.

Sources: [ScaledObject specification](https://keda.sh/docs/2.18/reference/scaledobject-spec/),
[Kafka scaler](https://keda.sh/docs/2.18/scalers/apache-kafka/),
[pinned fallback implementation](https://github.com/kedacore/keda/blob/v2.18.0/pkg/fallback/fallback.go).

## A3: cloud scaler adapters and scenario sizing

A3 adds four executable cloud policies under `autoscaling.modelRevision: "a3"`, still inside the explicit
`p3-a1` document revision: `controller.kind` is `ecs`, `aca`, `appService` or `cloudRun`. Older readers refuse
the new union, as they refuse A2. Each adapter is a thin policy over the shared A1/A2 fleet: startup, readiness,
drain, pause/resume, fixed override and resume, Capacity ×, checkpoints and the one reconciliation path are
unchanged, and every adapter writes the same decision record (with `adapter`, `metricKind`, `policy` and alarm
`periods`). Legacy, A1 and A2 diagrams play exactly as before. Official values below were checked on 2026-10-15;
values marked **assumption** are explicit lesson choices, never vendor guarantees. Presets use the shared I/O
workload lesson (40 CPU-ms per message, 500m/1,000m CPU, 256/512 MiB) as before: measure your service.

| Adapter                        | Reads (real units)                                                                                                                                                                    | Executes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Preset defaults                                                                                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS ECS target tracking        | Task CPU/memory as a percent of the task size (`resources.cpuLimitMilli` / `memoryLimitMiB`), or ALB requests per running task per minute                                             | One evaluation per CloudWatch metric period. Proportional: out to `ceil(running × metric / target)` (the metric averages the running tasks), in to `ceil(desired × metric / target)`. Scale out when any policy asks (largest), in only when every scale-in-enabled policy agrees. Tasks still starting count in the desired count a scale-out must exceed, so a cooldown never adds them twice and a larger scale-out passes; the scale-in cooldown blocks shrink until a scale-out interrupts it. Missing data never scales in; a per-task metric can't wake zero. | Target 70% CPU or 1,000 requests/target/min (assumption), cooldowns 300 s (documented ECS default), period 60 s; alarm windows 3 periods out, 15 in below 90% of target (**assumption**) |
| AWS ECS step scaling           | The same metrics, or the load balancer's total requests per minute                                                                                                                    | A CloudWatch alarm (operator, threshold, consecutive evaluation periods) invokes its policy every period while in ALARM. Step bounds relative to the threshold: lower inclusive and upper exclusive above it, the reverse below. ChangeInCapacity, ExactCapacity and PercentChangeInCapacity with AWS's rounding and `minAdjustmentMagnitude`. Total requests can wake zero.                                                                                                                                                                                         | Out at ≥ 70% CPU for 3 periods (+1, +3 from 85%), in at ≤ 30% for 15 periods (−1) (**assumption**); cooldown 300 s (documented default)                                                  |
| Azure Container Apps           | HTTP: requests that arrived in the past 15 s ÷ 15 (documented); event rules: A2 KEDA broker triggers                                                                                  | The A2 KEDA/HPA pipeline with ACA's documented behaviour: HTTP read on every 15 s sync, an HTTP request wakes a sleeping app on demand, event rules activate on their own poll, final-zero cooldown, scale-up `max(4, 2 × current)` (+3 or +100% per 15 s reproduces 1→4→8→16), scale-down stabilization 300 s removing 100%.                                                                                                                                                                                                                                        | Min 0, max 10, HTTP 10, polling 30 s, cooldown 300 s (all documented)                                                                                                                    |
| Azure App Service (Monitor)    | CpuPercentage / MemoryPercentage of the instance size, HttpQueueLength per instance, averaged over each rule's window                                                                 | Each evaluation: any triggered scale-out rule (highest capacity); otherwise scale in only if every scale-in rule triggers (fewest removed), deferring or reducing a scale-in that would trigger a scale-out (flapping). Each rule's cooldown counts from the most recent scale action. An unreadable metric restores the default capacity and never scales in.                                                                                                                                                                                                       | Evaluation 60 s (documented "30 to 60 s", so an **assumption**), > 70% / < 30% CPU over 5 min, ±1 (**assumption**), cooldown 5 min                                                       |
| Google Cloud Run (approximate) | Per-instance concurrency as a percent of the node's own Concurrency (the container's maximum), the higher of a short and a long average; CPU as a percent of the instance's CPU limit | The HPA pipeline with Cloud Run's documented 60% targets and 10% relative tolerance, no scale-out rate limit, and on-demand scaling: waiting requests start `ceil(demand / concurrency)` instances when none can take them. Scale-in after idle retention.                                                                                                                                                                                                                                                                                                           | Min 0, revision max 100, concurrency 80, targets 60%, CPU 1-min and concurrency 1/10-min windows (documented); 10 s cadence and 60 s idle retention are **assumptions (UNVERIFIED)**     |

Simplifications, also stated in the inspector: ALB request counts are the simulated load balancer's routed
requests (a request flow from an Elastic Load Balancing node), never a service's message input. Cloud Run's
pending-request timeout (429 after 10 s or 3.5× the cold start), adaptive concurrency, idle-instance
deprioritisation and maximum-instance overshoot are not simulated. ACA revisions, TCP rules and traffic splits,
App Service shared plans, scheduled profiles and automatic (traffic-based) scaling, ECS predictive and
custom-metric scaling, metric math and CloudWatch missing-data treatments other than "insufficient data" are
unsupported. Cloud Run's pinned concurrency is the node's Concurrency, edited as its main target field.

Metric windows reuse the fleet's 1 s buckets: two more time integrals (in-flight work, waiting pushed requests)
and an O(1) counter of pushed arrivals. Waiting pushed requests are the node's queue minus the deliveries holding
a group slot there (every queued delivery holds one; the invariant oracle checks it), so no queue is scanned. An
ECS period reads one cumulative routed count per load balancer. Per-tick work stays bounded by groups and work in
service, never by replicas or queued messages.

### Scenario sizing (planner)

`src/sim/scalingPlanner.ts` plays each saved simulation headless with the same engine, seed and controllers as
playback, samples every scaler once per simulated second, and suggests one change per scaled node:

- **max**: at steady state at the maximum (the whole fleet ready for the decision's metric window, no backlog
  draining) the scaler wanted more: its unclamped recommendation or, for rule and step controllers, the
  proportional count `ceil(ready × metric / target)`. The research example reproduces exactly: at 3× traffic,
  HPA max 10 at 92% of request with a 70% target suggests max 14.
- **partitions**: raising the maximum doesn't drain the backlog because an input's partitions bound the useful
  readers (or KEDA reported its partition cap): raise the partitions, and the maximum to read them.
- **quota**: an admission quota still refuses as much with more replicas: no replica fix is offered.
- **target**: the backlog grew while the scaler held its count below the maximum with its metric under target
  (a slot-bound service whose CPU never reaches its rule): lower the target.
- **min**: only when one of the simulation's own backlog, lag or in-flight goals (expectations) fails while
  replicas start: keep what the scaler wanted then warm.

Every suggestion is verified by one rerun with all suggestions applied, same seed: a fix is offered only when the
rerun bears it out (the end backlog falls, the scaler leaves its maximum, the goal passes). Target and minimum
suggestions that aren't borne out are dropped. Startup backlog stays visible in the words even when steady-state
capacity suffices. A simulation that sets its own policy for a node is skipped for that node.

Bounds: at most 4 runs per simulation (the scenario plus up to three verify/refine reruns, shared by all its
scalers), 8 simulations, 600 s simulated per run, a work estimate (runs × ticks × diagram elements ≤ 60,000,000)
checked before any engine exists, and a start-work bound: the sampled messages each simulation sends, each times
what one arrival can become downstream (every copy, compounded through every stage), at most 10,000,000. While
runs play, one shared budget of 1,000,000 sampled messages (sent and copied, all runs of a diagram together)
catches what the estimate can't see, such as a copying cycle: the engine refuses the message before creating it.
A verification rerun whose fixes would take the diagram past its lifecycle budget isn't played. Over any budget
the plan is **unavailable** with its reason, never partial, and the other checks still run. Results are memoized
on what a simulation sees (`src/sim/simulationContent.ts`: node ids, stencils, labels, subtitles and props;
connection ends, kinds, relationships and props; the simulations), so moving things or renaming a connection
reuses them and renaming a node doesn't. Scalers and their distinct input groups are found from one index of the
connections. Operation counts prove that eight times as many scalers cost no more runs or ticks, and eight times
as many scalers and connections no more than linear work to find them.

In the editor, planning runs only in the checks worker: no simulation plays on the UI thread. The background
check returns its plans with its result, and the editor remembers the worker's results by simulation content
(`src/lib/scenarioPlanner.ts`). `describe_diagram` and `check_diagram` wait for the worker's plan, a fix is
re-checked against the plans its finding came from, and Copy prompt includes sizing once the worker has worked it
out. Headless tools and tests plan where they're called.

The same result appears in three places: Checks (the capacity rule's scenario sizing finding, with one undoable
fix replacing the complete policy, or partitions and maximum together), agent analysis (`describe_diagram`
lists `scalingPlans` with English explanations; `check_diagram` returns the finding) and live playback (the
selected node's Live details show the planner's sentence for the saved simulation playing, computed by the same
memoized function in the checks worker). Live Why also shows the adapter's own reason, metric and alarm periods.

### Validation, editing and bounds

Bindings (ECS load balancers, ACA event sources) go through the one shared resource validator at every node
creation path (add, named, rail, connected, insert, paste, duplicate), every edit path (graph, stencil, relation,
reversal, reconnection, saved simulations), native reads, imports, agent operations and templates. An edit that
would break a binding is refused atomically; connection label edits are never dropped. Policies are bounded:
at most 8 target-tracking and 8 step policies, each with at most 8 steps (no overlap or gap, one open end per side,
covering the breached side), 10 Monitor rules and 16 ACA rules, the A1 time and count bounds, and Cloud Run
percent targets of 1–100. The seeded invariant oracle adds per-adapter cases (scale to zero for ACA and Cloud Run,
ECS step edges, App Service cooldowns, pause/resume, refusals, disabling mid-run, fixed override and resume). It
checks that ECS never scales in on missing data or inside its scale-in cooldown, a Monitor rule never acts inside
its cooldown or against its direction, request wakes come only from request scalers, and every queued delivery
holds its group slot. A resumed controller owns the count from its first evaluation; an override above the
maximum stands until then.

### Terraform import

Only Terraform (`terraform show -json` plans and state) already reads these services, so only Terraform maps
their scaling (`src/interop/infra/tfScaling.ts`). Each policy attaches to exactly one drawn node; values are
validated before use and the result passes the shared schema, or the policy is imported as `unsupported` with a
reason category, keeping the drawn topology. Unknown non-empty fields in a mapped block are reported, never
dropped. No secret, authentication value, URL or connection-string name is read into the diagram.

| Terraform input                                                                                       | Imported as                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aws_appautoscaling_target` (ECS desired count), joined by reference or `service/<cluster>/<service>` | ECS range: `min_capacity`/`max_capacity`; initial is the service's `desired_count` clamped to the range                                                              |
| `aws_appautoscaling_policy` target tracking: ECS CPU, memory, `ALBRequestCountPerTarget`              | Target-tracking policies; ALB metrics bind the drawn load balancer that routes to the service; cooldowns in ms (unset: 300 s); `disable_scale_in`                    |
| Step scaling with the `aws_cloudwatch_metric_alarm`s that invoke it                                   | Step policies: AWS/ECS CPU and memory (Average) or ALB `RequestCount` / `RequestCountPerTarget` (Sum over 60 s); threshold, operator, periods, steps, type, cooldown |
| `aws_ecs_task_definition` `cpu` / `memory`                                                            | Task size as CPU and memory limits (1,024 units = 1 vCPU), with unmeasured workload costs until a lesson is chosen                                                   |
| `azurerm_container_app` `template`                                                                    | Container Apps range, cooldown and polling, one HTTP rule, Service Bus queue or topic-subscription rules bound to drawn entities; first container's size             |
| `azurerm_monitor_autoscale_setting` on a plan hosting exactly one drawn web app                       | App Service capacity (default/min/max) and CpuPercentage, MemoryPercentage, HttpQueueLength rules with windows, actions and cooldowns                                |
| `google_cloud_run_v2_service` `template.scaling`; `google_cloud_run_service` Knative annotations      | Cloud Run range (unset maximum: 100), per-instance concurrency as the node's Concurrency (≤ 1,000), CPU and memory limits                                            |

Gaps, each reported with its reason: ECS customized metrics, predictive and scheduled scaling, step policies
whose alarm isn't in the files, metric math, M-of-N alarms and other missing-data treatments, policies with
different periods; Container Apps TCP, Azure Storage queue and other custom rule types, more than one HTTP rule,
multi-container apps; App Service shared plans (capacity ownership is ambiguous), recurrence or fixed-date
profiles, `divide_by_instance_count`, statistics other than Average and Functions plans; Cloud Run service-level
or manual scaling, other Knative annotations and sidecars; any sensitive scaling attribute. Not read at all:
Bicep/ARM, CloudFormation/SAM, CDK, Pulumi, Terraform HCL source, VM scale sets and auto scaling groups, and Lambda
or Functions concurrency (P3 owns those). Hostile inputs are bounded by fixed caps; tests prove that 100,000-item
collections and deep nesting are never walked and that 8× more services cost linear work.

`cloud-run-timetable-api` is the public Autoscaling showcase: an invented commuter timetable API sleeps overnight,
wakes on demand, hits its maximum of 6 in the morning rush (Check diagram suggests 11, verified) and returns to
zero. Its shortened timings are labelled teaching assumptions. Ten frozen `a3-*` corpus diagrams pin each adapter
and the planner's max, target, partitions and quota cases.

Sources: [ECS target tracking](https://docs.aws.amazon.com/autoscaling/application/userguide/target-tracking-scaling-policy-overview.html),
[ECS step scaling](https://docs.aws.amazon.com/autoscaling/application/userguide/step-scaling-policy-overview.html),
[Container Apps scaling](https://learn.microsoft.com/azure/container-apps/scale-app),
[Azure Monitor autoscale settings](https://learn.microsoft.com/azure/azure-monitor/autoscale/autoscale-understanding-settings),
[flapping](https://learn.microsoft.com/azure/azure-monitor/autoscale/autoscale-flapping),
[Cloud Run autoscaling](https://docs.cloud.google.com/run/docs/about-instance-autoscaling),
[concurrency](https://docs.cloud.google.com/run/docs/about-concurrency),
[maximum instances](https://docs.cloud.google.com/run/docs/configuring/max-instances).

## Request routing R1 (`planning.requestRoutes`)

Request routing is optional and off until someone adds it. A p3-a1 document opts in with `planning.requestRoutes`
(the diagram's request routes; an empty list counts). Older readers refuse that key, so they never play routed
traffic with the wrong model. Without it every routing setting is refused on read; with it, diagrams without
mixes, tables or caller addresses play exactly as before, seed for seed. Research and design:
[routing.md](research/routing.md); model and grammar: `src/model/requestRouting.ts`; compiled matching:
`src/sim/routeMatching.ts`.

- **Request routes** are addressed traffic classes: an id, an optional name, and a concrete address (method,
  path, optional host, headers and query). The id joins mixes, colours, counters and traces; routers match the
  address, never the id. Each route has a saved colour and marker (`appearance`): the Okabe–Ito palette (orange,
  sky blue, green, yellow, blue, vermilion, purple) times four markers (circle, square, diamond, triangle), 28
  pairs allocated in creation order, then reused in order.
- **Traffic mix** (`props.trafficMix`, sources only): `shares` (0..1 adding up to 1, ±10⁻⁹; the source's
  `ratePerSec` is the total) or `rates` (requests/s per route; the rows are the total and a stored `ratePerSec`
  stays dormant). Continuous traffic gives each route its own fractional credit in simulation time, so rare
  routes emit on schedule and each route's count stays within one dot of its rate; equal-time emissions follow
  mix order. Saved profiles, bursts and manual injections at a mixed source split their count by a weighted
  deficit (each row within one message of its proportion at every prefix). Each dot carries one route. Traffic ×
  and Inputs scale a rates mix's rows once. A saved profile at an all-zero rates mix is refused.
- **Route table** (`props.routeTable`, HTTP routers only: Kong, API Management, API Gateway, NGINX, Envoy,
  Traefik, HAProxy, Istio, ELB, Application Gateway, Load Balancer, Front Door, Cloudflare, CDN, ADCs and Cloud
  Load Balancing). On arrival the router checks its rules in order; the first match wins, Default applies only
  when none matches, and without a Default the request is **rejected 404** (`route-not-found`). A matched rule is
  final: when no positive-weight target passes the connections' type and request filters, the request is
  rejected 404 (`route-no-eligible-target`), never handed to a later rule or Default. One seeded draw from the
  action's own stream (run seed + router + rule) picks a target by weight; a target that is down keeps its share
  and loses what it gets, as today. A deny rule blocks at the router. A Request without an address can use only
  Default; an async message without one keeps today's round-robin.
- **Matching grammar:** methods and hosts OR within their list, every field ANDs; paths are case-sensitive
  exact, literal prefix (`/api` matches `/apian`) or template (`{param}` takes one nonempty segment, no
  backtracking); hosts compare case-insensitively without scheme or port; header names case-insensitively,
  values exactly; missing fields fail. Query stays out of the path. No regular expressions or scripts.
- **Quotas:** a rule's or Default's `quotas` are requests token buckets charged with the router's own P3
  admission in one transaction (a shared quota must match `planning.sharedQuotas` and is charged once per
  request). Refusals are rejected 429 with the quota's reason; a 404 debits nothing.
- **Rejections** count once in the router's `rejected`, by reason and by route (`routeRejections`), never as
  dropped, failed or blocked; the work and lineage are released and a refused reply (404/429, a cross in the
  failure tint) returns on a Request edge.
- **Caller addresses and filters:** `requestRouteId` on a Request out of a source or service sets that branch's
  address before its filters (on a router's connections it is dormant); `requestFilter` lets only matching
  addressed requests travel a connection, including a broker binding (a filtered-out subscription gets no lag).
  Retries, dead letters and fan-out copies keep their address.
- **Bounds:** 500 routes, 64 mix rows, 256 rules, 16 targets, 8 quotas per action, 16 header or query entries
  (names ≤ 64, values ≤ 200 characters), weights 0–10,000; 4,096 rules and mix rows per document. One table
  compilation per configuration change (load or a setup/timeline patch of that node, which replaces the table
  whole); at most one predicate per rule for each request; idle ticks and frames compile nothing.
- **Analysis and explanations** propagate the same classes (type and route): mixes split demand, tables send it
  by first match and weights, and demand a table refuses (404) is reported per route and goes no further.
  Rule rate limits are admission limits like a managed node's: the analysis carries offered demand on and charges
  each matched action's forwarded share (deny targets excluded, as playback blocks them before admission) to the
  same steady-state ledger as node and endpoint quotas, so a shared quota is one budget wherever it's named. At a
  managed router the workload is kept by incoming endpoint and matched action, and each row's transaction is its
  call's buckets and its rule's, a bucket named at both charged once (`transactionRequirements`, which playback's
  admission uses too). What
  the ledger can't admit is reported as `throttled` (429) on the route; a bucket that can't hold one request admits
  nothing. Serial limits each report against the offered demand. Nothing in the solve depends on a quota, so it
  settles in the same passes as without one. `routeDemand` gives offered, refused and throttled requests/s per
  route at each node; explanations and `describe_diagram` say them.
- **Live:** addressed particles take their route's colour and marker with a contrasting outline (dark on the
  light canvas, light on the dark one), in the main and worker renderers and slow motion. The inspector's Routes
  legend lists each route's swatch, marker, address and its sent, completed and rejected counts in real units (seven at
  a time, with a search for the rest). Traces record the route on every step and the router's rule and share on
  its send; the trace card and slow motion say "POST /orders → rule 1 → 10% split" or "GET
  /unknown → no route: rejected 404".
- **Editing:** a router's Route table and a source's Traffic mix appear in the inspector once added (Add
  routes… / Add traffic mix… in Simulation and the node's right-click). The first table keeps today's
  connections in its Default. Rules reorder with Move up/down or Alt+↑/↓, announced. Shares that don't add up
  to 100% stay unsaved with Normalize. A connection or service a table sends to can't be deleted or reconnected
  away silently: the edit is refused with **Remove from route table**, which removes those targets (a rule left
  with nothing goes, an empty Default becomes Reject 404) in the same step. Copies keep their tables only when
  every target connection was copied too; request routes are merged by id and address.
- **Not in R1:** endpoints and per-route capacity (R2), Fastly and OpenAPI import (R3), path rewrites, regex,
  sticky sessions, failover policies, caller waits and retries.

The seeded invariant fuzzer (`src/sim/routing.invariants.test.ts`, 200 seeds; 5,000 nightly) builds random
routes, mixes, ordered tables with overlapping matches, filters, quotas, outages and edits mid-run, and checks
after every action that routes add up to what sources sent, that every router decision is the first match (or
Default) and an eligible target, that refusals add up by reason and by route, that runs are deterministic and
replay from a checkpoint, and that everything drains.

## Requests that wait

Revision `p3-w1` models threads as replicas × concurrency. A Request's `caller.wait` is `blocking`
(hold a thread) or `non-blocking` (free it); service/function defaults hold, gateway/proxy/workflow defaults
free. Blocking capacity is threads × 1,000 ÷ hold time, including local work and the slowest parallel call.
The node's thread meter separates working from waiting. `describe_diagram` exposes `requestsWait.threads`,
`holdMs` and `ceilingPerSec` alongside its existing waiting explanation.

Calls use simulation time, with `networkDelayMs` for physical travel; animation speed does not lengthen a
hold. A freed call needs a continuation (`replyMs`, default 10 ms) and retains its in-flight memory.
`caller.poolConnections` caps calls in flight: blocking callers wait for a connection with a thread held;
freed callers queue without a thread. `caller.deadlineMs` includes pool wait. A queued call that times out
is never dispatched; a dispatched call can finish downstream and return a late reply after its timeout.

Checks use the diagram's configured rates, not the intentional overload in saved drills. `blocked-threads`
replaces the generic capacity warning for the caller when waits dominate, and only when it (or `scaling-blind`)
runs in the same check: a capacity-only check keeps its own warning. The capacity check then reports the
busiest other service, never a broker that only stands in for the diagnosed caller's backlog. Only the calls
playback makes count: dead-letter routes, deny rules and connections with `share: 0` are never the blocking
cause or a timeout finding. Its primary action is exactly #225's
`confirmedThreadFix`: the cheapest fix its bounded same-seed replay confirms. There is no second ranking.
Other actions are option chips. Add replicas uses the existing sizing helper; for an autoscaled service
it offers a fixed fleet (turning off its scaler in the same undo step). `scaling-blind` only offers a
busy-thread policy when the same scenario planner confirms it; working busy-thread scaling is credited up
to its reachable maximum. CPU measures work, so waiting threads can exhaust a service while CPU stays low.
Busy threads is a modelled custom HPA/KEDA metric, not a built-in Kubernetes metric.

`call-timeout` is informational (the Checks card's suggestion tier) for outside/model API Requests without
a deadline. Its value comes from the live callout's `affordableTimeout`, including network delay and the
caller's thread budget, and proposed only when strictly later than playback's completion of a normal reply (ticks,
network delay and the callee's maximum latency jitter included). The proposal is offered only when a bounded same-seed
replay of free play (the diagram's own rates, no faults) with that deadline times out none of the call's replies: every
downstream stage, tick and jitter as playback has them. Over budget, or with no calls in free play to judge by, no
timeout is offered (the finding stays). Checks and the callout's Add a timeout ask the same replay. This supersedes the design's 4× response / 1–2–5 / 1 s minimum rule. When no
normal reply fits that budget, it offers no speculative timeout. Fully blocking deadline-free request
cycles also explain the risk of deadlock. Names in these findings are bounded at 200 characters, and one
diagram's request findings at 1,000,000 characters (warnings first, then timeout suggestions in diagram order).
What doesn't fit is counted, by rule: the Checks card and `check_diagram` say how many more weren't listed, and such
a result never reads as clean.

The request checks replay simulations, so in the editor they run in the checks worker. Agents and fixes wait
for the result for the exact content (pending is never a clean result) and read what they awaited; a failure
is reported, and the next call tries again. Run simulations needs only the no-reader check, so it never waits.

Expectation metrics `threadsBusy` and `threadsWaiting` measure real threads, just like the meter;
`timedOut` measures outgoing calls that exceeded a deadline. For example:
`{ "node": "caller", "field": "threadsWaiting" }`, `op: "<"`, `value: 32`, `when: "always"`.

The node expectation metric `p95` measures latency in milliseconds in the current latency window
(since restart, or the latest effective Fault when the run resets latency on faults). At an awaited
node, it measures successful completed requests' service time at that node, from arrival until the
node replies: local admission/queue time, local work, downstream waits (including downstream network
delays, retries and backoff), and reply continuation work. It excludes the incoming connection's
network delay and the reply's travel back to the caller. Unfinished requests contribute no sample;
no completed samples reads as zero. Samples are weighted by represented dots and use the existing
fixed 128-bucket approximate percentile recorder. Non-caching nodes keep this recorder private to
the expectation metric; their hover/dock latency and async root-to-node readouts stay as before.
Caching nodes retain their existing completed-response aggregate, including hits, misses and
not-cached replies. At a source, `p95` retains its existing call response-time semantics; async-only
nodes retain their existing root-to-node latency semantics.
Public lessons: A blocking call caps throughput, Scale on busy threads, and the merged A slow payment provider.

### Where a call's time went

`CallPaths` (`src/sim/callPath.ts`) follows real simulated calls, never averages. The engine tells it what happens to
each message and call (`EngineOptions.paths`); that code is compiled only into the worker that asks (`src/sim/luck.ts`).
When a call ends, it walks back from the end along whatever the call was waiting for at each moment: the call that
answered last, before that the one this one waited for, down to the start. So calls made at the same time count once,
along the last to answer, calls made one after another count each, and the parts add up to the measured time.

The calls "near p95" are all those in the percentile's own bucket of the 128-bucket recorder, which are at most 12%
apart. The report gives their number and range, and the parts are the mean over exactly those calls. A part is one of:
waiting for a turn at a component, its work, waiting for a free connection, the way there, the way back, a cut link,
failed tries and the pauses between them, a component's own failed attempts, a fallback, waiting in a queue or topic, or
time that isn't from the design. The last has a reason: the simulation's 10 ms step (what arrives in one step is often
taken up in the next), or a component that was paused, named. A pause is cut out of whatever part it falls in, so no
component is charged for time it stood still. Time with no known reason would be listed as unknown rather than given to
the nearest component; the tests below find none. A request that waits for a cache entry someone else
is fetching is charged with that fetch. A timed-out call counts until its deadline, as the caller measures it.

A drill's fault can start the measurement anew (`latencySinceFault`); the followed calls then start anew with it, so both
are about the same calls. During a deployment the two versions of a component are one part, under the component's name.

`src/sim/callPath.heavy.test.ts` holds the sum to the measured time, within a millionth of a millisecond, on 800
random designs, 400 of them with pauses, quotas, refused deliveries, instant fallbacks and deployments. No part may be
negative or unnamed, and none may show more paused time than there was.

## Retries, breakers and shedding

Revision `p3-w2` executes `caller.retry` on Requests. `maxAttempts` includes the first attempt and execution
caps it at ten. Each attempt gets its own deadline (including pool wait); blocking callers keep their thread
through retry backoff. Fixed or exponential backoff has a cap and numeric jitter; full jitter spreads callers
across the backoff interval. `retryOn` selects throttled (429/503 shed), transient (5xx) and timeout outcomes.
An open breaker is never retried. A timeout may hide a successful side effect: `idempotent` overrides the
request route's method inference (GET/HEAD/OPTIONS/PUT/DELETE safe; POST/PATCH unsafe; others unknown).

A ten-second retry budget permits the greater of `percent` of original calls and `minPerSec` (default ten).
The shared recommended policy is 100 ms exponential backoff, capped at 2 s, full jitter and a 20% budget.
These are shortened teaching values based on gRPC A6, AWS standard retry mode and Finagle budgets.
`caller.breaker: {}` uses shortened resilience4j defaults: 50% failures over 10 s, at least 20 calls,
open for 5 s, then five half-open test calls. Failures/slow calls count according to the shared outcome
classifier. Breakers are per connection, shared across replicas. An open breaker fails the call unless the
connection also has a [fallback](#fallbacks).

Ordinary processors accept `queue: {limit?, order?, whenFull?, maxWaitMs?}`. Only waiting pushed arrivals
compete; active work, continuations and broker deliveries are exempt. FIFO/reject-new are defaults. LIFO
serves fresh work first; `maxWaitMs` rejects expired work lazily. Refusals return 503 throttled and count
as rejected and shed. Connections carry critical, normal or sheddable priority. Queue advice rounds the
caller's deadline minus response time down to the 1/2/3/4/6/8 series, then chooses at least one thread's
worth of waiting slots at configured capacity. The existing adaptive LIFO teaching preset supplies the values.

### Fallbacks

`caller.fallback: {latencyMs?}` on a Request (`p3-w2`; older revisions keep it dormant) lets the caller answer for
itself: a cached value, a default, a page without its recommendations. The rules live in `src/sim/fallback.ts` and
`src/sim/engine/fallbacks.ts`; nothing here runs without the setting, so other diagrams play exactly as before.

- **When.** Only once the call has finally failed: retries used up or not allowed, the budget spent, the breaker open
  or the deadline passed. It covers errors, a callee that is down, a timeout further down, throttling and shedding, the
  call's own timeout and an open breaker. A request with no route, one past the call-depth limit and an invalid
  admission are mistakes in the diagram, so they still fail. There is no per-cause setting.
- **What it costs.** The answer arrives `latencyMs` after the failure (default 5 ms, rounded up to a 10 ms tick). The
  time already spent stays spent: a blocking caller holds its thread through every attempt, the timeout and the
  fallback. That is why a fallback still needs a timeout and a breaker. `waitingPlan` adds `latencyMs` for the share of
  calls that finally fail, so planned thread holds match playback.
- **What is counted.** The attempt still counts as failed, timed out or short-circuited, and still feeds the breaker
  and the retry window. Beside them, the connection counts `calls.fallback` (and `windowFallback` over ten seconds) and
  each node counts `degraded`: requests it completed with some of the answer from a fallback, its own or one further
  down. Degraded requests are successes: they count in `processed` and `goodput`, are never errors or losses at the
  source, and are always shown separately. A caller whose several calls all fell back completes one degraded request.
- **Sampling.** Degradation travels as a share of the cohort. When a half-open breaker lets three of ten through, or a
  queue sheds six of ten, the refused part is answered at its real size while the rest goes on.
- **Caches.** A fallback's answer is never stored. When a shared fetch fails, each waiting reader answers from its own
  caller's fallback, or fails without one. A shared fetch is one call on the connection however many requests it
  answers, so its other readers' answers are not in `calls.fallback`: that would put a share of its calls above 100%.
  They are in the reading node's `degraded`, and in `fallbackCalls()`, which the drill report names callers by. A cache in front of a service doesn't store a reply that was wholly degraded. A failed cache lookup that has
  a fallback has its answer, so the origin isn't asked. A background refresh has nobody to answer, so it just fails, as does the part of it a
  full queue or a half-open breaker refuses.
- **Interruptions.** A reply after the timeout is late, whether the fallback has answered yet or not. A caller that
  goes down, or a draining replica past its grace period, never gives the answer; a paused one gives it when it
  resumes, and not at all if it goes down first. The refused part of a sampled cohort waits out a pause too, and is then
  answered exactly when its caller's work completes, so the connection and the node agree. A final failure left without an answer counts in `calls.unanswered`. Editing the setting rebuilds the run, like the other caller settings.
- **Losses.** `dropped` is what a node lost, and everything reads that one number: the result line, the drill report,
  `lostTotal()`, badges, hover cards, Checks and expectations. Work dropped below a request sent under a fallback is
  lost only if no caller above it answers for it (`src/sim/covers.ts`):
  - every message below such a request shares a record of the caller's work. When that work completes, by the fallback,
    a retry or a reply, nothing dropped below it was lost. When it fails, for this call or another, its losses go to
    the request it was itself working on, and count as lost once no caller is left;
  - a node that finishes a request has answered its caller, and the record ends there. What goes on from it is nobody's
    to answer for: messages it sends, a store's change feed, and everything a broker accepted, whether its connections
    are drawn as requests or not, up to its delivery limit and dead letters;
  - the record outlives the call, so work dropped after the caller timed out and moved on is decided the same way;
  - a fetch several readers share is lost unless every one of them was answered, request by request: a drop below one
    of a miss's origins is answered by a reader whose own request to that origin has a fallback. Another service has
    other connections, and any of them without a fallback would fail it, so it answers only if all of them have one;
  - a reader that is itself working for the shared fetch (the origin reads the same item back) has no say in what the
    fetch lost: it waits for that very fetch. The readers outside it decide, and with none the work is lost;
  - until a caller has completed or failed, the loss is undecided and in no count, so nothing shows it and takes it
    back. The event log and the trace still show each drop when it happens; a `recover` step in the trace says when a
    caller made it good.

Invariants F1–F5 (`resilienceInvariants.ts`) hold one pending answer per waiting branch, shares between 0 and 1,
degraded no greater than completed, every final failure either answered or counted as unanswered once idle, and no
undecided loss in an idle system. R7 holds each connection's held gauge to what its open branches hold. A property test
(`fallback.losses.heavy.test.ts`) decides every loss a second time from the recorded journeys and compares each node.
No check recommends a fallback: it is right for optional data and wrong for taking a payment, and only the person knows
which one a call is.

Checks run in the Checks worker and use one static topology and configured capacity analysis per context.
Six static rules cover backoff/jitter, retry budgets, idempotency, multiplicative retry layers (>10×),
missing breakers and unbounded deadline-bound queues. Names are clipped to 200 characters and resilience
findings share a 1,000,000-character output budget. Omitted findings are counted, never reported as clean.

`retry-storm` deliberately probes a drill at configured free-play rates: slow the callee ×5 at 5 s, clear
at 10 s and replay to 30 s. At most three retried calls are probed, highest worst-case amplification first;
`notChecked.retryStorm` includes skipped/refused baselines. Detection uses the shared ten-second health
window, never cumulative failure totals. A completed baseline can report a storm without a fix.
The shared `confirmedResilienceFix` tries cumulative jitter, budget, breaker, shedding, then two attempts.
Only its first proven recovery becomes an action: no speculative alternatives and no scaling to feed retries.
Recovery requires 90% of pre-fault two-second goodput, backlog no greater than pre-fault plus threads,
amplification ≤1.5 within ten seconds, and ≥20% more successful work after clearing than the baseline.
Refused or over-budget candidates prove nothing. The finding explains the policy and replay evidence.
A storm replaces budget/breaker rows for the same call when those rules run together; static safety advice remains.

`describe_diagram` reports Request `resilience` (attempts, backoff, retry classes, idempotency, budget,
breaker, any fallback, priority and steady/worst amplification), processor `queue` (including a wait ceiling), and
retry-inclusive `requestsWait.holdMs`. Unknown/unbounded values are null. `check_diagram` carries
`resilienceFinding` plus ordinary update ops and the incomplete-probe count. Agent wording is deterministic
English; the UI translates descriptors at render time. Authoring/check code stays outside the HTML viewer.

Six node expectation metrics use real units: `degraded` (above), outgoing `retried`, `shortCircuited` and
`amplification` (attempts/requests over ten seconds; one when idle), local `shed`, and smoothed successful `goodput`/s.
The public **A retry storm** already demonstrates all five policy comparisons within ten seconds.
