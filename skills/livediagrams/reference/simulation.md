# Simulations

Saved `simulations` script traffic, incidents and expectations in Live. Add one when requested;
the diagram file includes the list.

## Roles and delivery

Stencil roles are listed in the Live Diagrams overview:

- `source` copies traffic to all outgoing flows; `gateway` selects one (round-robin).
- `processor` works on four messages concurrently for 250 ms by default, then copies outputs.
- `topic`/`stream` copy each message per consumer `group` in the edge's `props`; readers within a group compete.
  Without `group`, each edge is independent. `queue` readers always compete.
- `store` ends messages; async outputs are CDC. `sink` ends without storage; `none` passes through.
- Dependencies never carry traffic. Unread topics keep messages (no lag until a group reads);
  queues retain them. Partitions cap group readers, not publishing speed.
- `props.hotKeyShare` (0 to 1, from `p4-w3`) on a Kafka-like topic: one key gets that part of the messages, all in
  partition 1, which one reader reads. The others spread over every partition, so at 0.4 with 6 partitions, partition 1
  gets 50%. More readers help only until that partition has its own.
- `props.querySlots` (from `p4-w5`) on a SQL or NoSQL database: the most queries it works on at once, all callers
  together. The next ones wait there, and still run after their caller timed out. More caller replicas don't add to it.

Broker-delivered processing failures retry up to `maxDeliveryCount` (default 3), then follow a
broker edge with `props.dlq: true` (or a DLQ/dead-letter target label), or drop without one.

## Caching

New diagrams use `p3-w3`. On cache-capable edge CDNs and cache stores, `props.cache` is an ordered
`{rules: [{id, label?, match, policy}], default?}` table. Matches use paths, hosts, methods, headers,
query and message types like routing. Only GET/HEAD Requests store; Messages and other methods pass.
Policy has exactly one of `ttlMs` (100–86400000) or `noStore: true`; `keys` is item count (default 1000),
`popularity` is even/gentle/typical/steep. Never invent a hit-ratio slider: reuse, rate and lifetime derive it.
`coalesce: true` makes one origin read per tracked item; `staleWhileRevalidateMs` serves old copies during refresh.
Many CDNs coalesce by default; the simulator leaves it off for teaching. Caches start warm, share all replicas,
have no eviction or size limit, and approximate untracked items statistically. Stores do not queue.

For cache-aside, draw a service's unconditional Request to a cache, then a sibling origin Request with
`props.caller.onMiss` naming the cache connection id. The service looks up first and calls the origin only
on a miss, then implicitly fills the cache on success. Keep the remaining caller settings.

A Cold cache Drill is a timeline action `{do: "fault", fault: {kind: "purge", node: "edge",
mode: "hard"}, drill: "cold-cache"}`. Optional `rule` limits the purge to one rule (`""` means Default);
`mode: "soft"` expires retained copies for stale serving, and `reason: "deploy"` changes narration only.
To start cold, purge at 0 ms. Agent `set_simulation` also accepts `events: [{atSec: 5, node: "edge",
do: "purge", mode: "hard"}]`. Checks probe up to three caches at configured rates: hard purge at 5 s,
replay to 20 s. `notChecked.cache` means incomplete, never clean. Stampede fixes use the shared replay-proven
ladder: one origin read per item, then stale serving. Scaling is only a cold-capacity fix; longer lifetime is a
freshness decision. Older-than-W2 agent edits must request an upgrade before adding rules.

Node metrics: `hitRatio` is percent hits, `originOffload` percent origin work avoided, `originFetches` real
origin request count, `itemFetches` the largest real origin request count in flight for one tracked item now (not cumulative),
and `p95`/`p50` latency in ms (`<=` for budgets). At coarse scale an untracked herd may be absent; values are estimates.

## Retries, breakers and shedding

`p3-w2` executes Request `props.caller.retry`: `maxAttempts` includes the first (execution caps at 10),
`backoffMs`, `strategy` (fixed/exponential), `maxBackoffMs`, `jitter` (0..1), `retryOn`
(throttled/transient/timeout), `idempotent`, and optional `budget: {percent: 20, minPerSec: 10}`.
Each attempt has its own deadline. Blocking callers hold their thread through backoff.
Unset idempotency follows the request route's HTTP method; POST/PATCH are unsafe to repeat.
Use jittered 100 ms exponential backoff capped at 2 s, and a budget to bound added load.

`caller.breaker: {}` uses shortened resilience4j defaults: 50% failures over 10 s, minimum 20 calls,
open 5 s, then 5 test calls. Open-breaker failures are never retried. Ordinary processors accept
`props.queue: {limit: 60, order: "lifo", maxWaitMs: 200}`; waiting pushed work beyond these limits
is shed as 503 throttled. Active and broker-fed work is exempt. `edge.props.priority` is critical,
normal (default) or sheddable. These are ordinary update ops; preserve other caller settings.

`caller.fallback: {}` (optional `latencyMs`, default 5) makes the caller answer for itself once a call has finally
failed: an error, throttling, a timeout or an open breaker, after any retries. Its work succeeds, marked degraded.
Attempts still count as failed and feed the breaker, and time spent waiting stays spent, so pair it with a timeout
and a breaker. Right for optional data (reviews, recommendations), wrong for taking a payment: never add one unasked.
Metric `degraded` counts requests a node completed that way; they also count in `processed` and `goodput`.
`check_diagram` with `drills: true` returns `drills`: per fault window, failedAttempts, callers hit, `fallback` requests,
p95 and recovery. Compare them across saved simulations with the same seed and window.
`rank_outages` (browser tool, read-only, up to a minute) answers "what breaks first?": each component down for 10 s, then
whole boundaries, then cut connections, worst first; `target` tries one. `complete: false` is never the whole ranking.

Node expectations include `retried` (outgoing retry attempts), `amplification` (outgoing attempts /
requests in the last 10 s, one when idle), `shortCircuited` (outgoing fast failures), `shed` (local
requests refused) and `goodput` (successful responses/s, smoothed like throughput). Counts use real units.
Example: `metric: {node: "checkout", field: "amplification"}, op: "<", value: 1.5, when: "end"`.

Browser tools: `describe_diagram` exposes each Request's `resilience` (attempts, backoff, retryOn,
idempotent, budget, breaker, any fallback, priority, steady/worst amplification), processor `queue` (limit, order,
whenFull, maxWaitMs, waitCeilingMs), and retry-inclusive `requestsWait.holdMs`. Null means unbounded
or unknown. `check_diagram` includes `resilienceFinding` and executable `fix`/options. Static rules:
retry-backoff, retry-budget, retry-idempotency, retry-layers, call-breaker, queue-limit. `retry-storm`
probes up to three calls at configured rates (×5 slowdown at 5 s, clear at 10 s, horizon 30 s), returning
only the first cumulative change proved to recover by same-seed replay, with evidence. Never invent a
second fix or scale to absorb retries. `notChecked.retryStorm` counts skipped/refused probes; incomplete
is never clean. A retry storm supersedes budget/breaker rows for its connection. Other static advice stays.
The public **A retry storm** compares naive retries, jitter, budget, breaker and shedding.

## Faults and drills

A saved drill uses timeline `do: "fault"` actions (`purge` is under Caching):

- `{ "kind": "boundary", "boundary": "zone-b", "down": true }`: down every nested member; restore with false.
- `{ "kind": "node", "node": "db", "down": true }`: one node down; restore with false.
- `{ "kind": "slow", "node": "api", "factor": 2 }`: 2, 5 or 10 times slower new attempts; clear with 1.
- `{ "kind": "fail", "node": "api", "rate": 0.1 }`: 10% or 50% injected failures; clear with 0.
- `{ "kind": "link", "edge": "cross-zone", "cut": true }`: any flow between two nodes; restore with false.
- `{ "kind": "deploy", "node": "api", "strategy": "canary", "factor": 5, "rollbackSlower": 1.5, "steps": [5, 25, 50] }`: a new
  version goes out (rolling, canary, blue-green, all-at-once), slower (`factor`) or failing (`rate`), or `neverReady: true`.
  Undone by `rollbackAt` percent errors, `rollbackSlower` times the old p95, `deadlineMs`, or `strategy: "undo"`; ends by itself.

Example: `{ "atMs": 3000, "action": { "do": "fault", "drill": "zone-outage", "fault": { "kind": "boundary", "boundary": "zone-b", "down": true } } }`.
Optional `drill` names: `zone-outage`, `region-connectivity`, `dependency-outage`, `slow-dependency`, `error-spike`, `cold-cache` (Add step presets; `dependency-outage` adds its restore 10 s later).
Faults are checkpointed overlays, so scrubbing replays them and clearing preserves configured settings.
Broker deliveries wait behind a cut; pushed messages and Requests drop. Callers' timeouts, retries and breakers react to a downed node; `caller.fallback` keeps them answering.
Boundary membership changes restart playback. The public `zone-outage-drill` example compares health checks with no health checks.
WebMCP `set_simulation` accepts the same faults under `faults: [{ atSec, fault, drill? }]`, resolving element references.

## A saved simulation

```json
{
  "id": "payments-outage",
  "title": "Payments go down for 10 seconds",
  "traffic": [
    {
      "id": "checkout",
      "node": "web",
      "messageType": "OrderRequest",
      "label": "Checkout traffic",
      "shape": { "kind": "constant", "ratePerSec": 20, "durationMs": 30000 }
    }
  ],
  "timeline": [
    { "atMs": 0, "action": { "do": "note", "text": "Steady checkout traffic", "focus": ["web"] } },
    { "atMs": 8000, "action": { "do": "status", "node": "payments", "status": "down" } },
    {
      "atMs": 8000,
      "action": {
        "do": "note",
        "text": "Payments is down: retries, then the DLQ",
        "focus": ["payments"],
        "pause": true
      }
    },
    { "atMs": 18000, "action": { "do": "status", "node": "payments", "status": "up" } }
  ],
  "expectations": [
    {
      "id": "dead-lettered",
      "label": "Failed orders reach the DLQ",
      "metric": { "node": "orders", "field": "deadLettered" },
      "op": ">",
      "value": 0
    }
  ]
}
```

Times are milliseconds from the start, and rates and counts are real messages.

- **Traffic** `shape`: `burst` (`count`, `atMs`, `spreadMs`), `constant` (`ratePerSec`, `fromMs`, `durationMs`),
  `ramp` (`fromMs`, `startRate`, `stages: [{ "durationMs", "targetRate" }]`) or `spike` (`baseRate`,
  `peakRate`, `atMs`, `peakMs`, `durationMs`). Traffic usually starts at a source, a producer or a topic.
- **Timeline** `action`: `status` (`node`, `status`: up, paused or down), `props` (`node`, `props`, such as a
  higher `latencyMs`), `inject` (`node`, `count`, `messageType`, `spreadMs`), `note` (`text`, optional `focus`
  node ids, and `pause: true` to wait for the presenter) and `trace` (`node`: follow the next message there).
- **Expectations** are checked live. A `when` of `end` (the default) is checked when the run ends, `always`
  must hold throughout, `eventually` must hold at some point, and `at` is checked at `atMs`.
- `setup` (optional) applies settings before the start, for example
  `{ "status": { "payments": "paused" }, "props": { "payments": { "replicas": 2 } } }`.
- `scale` (optional) sets how many real messages one animated dot stands for. Keep the animation under about 60
  dots a second: for 2,000 orders a second, use `"scale": 50`. Choose a scale that keeps traffic within the limits.
- `durationMs` (optional) stops the run. By default it stops once the traffic and timeline are done and the
  system has drained.

<!-- BEGIN GENERATED sim-limits -->

- Rates up to 10,000,000/s, bursts and injections up to 100,000 messages, times up to 600,000 ms.
- All traffic in the file together: at most 200,000 messages as played (rate × duration, summed, ÷ each simulation's `scale`, the real messages per dot).
- Expectation metrics: `hitRatio`, `originOffload`, `originFetches`, `itemFetches`, `p95`, `p50`, `processed`, `backlog`, `inFlight`, `failed`, `timedOut`, `retried`, `shortCircuited`, `degraded`, `shed`, `amplification`, `goodput`, `threadsBusy`, `threadsWaiting`, `deadLettered`, `dropped`, `blocked`, `rejected`, `throughput`, `lag`, or `{ "system": "inSystem" }`; `op`: `<`, `<=`, `==`, `>=`, `>`; `when`: `always`, `eventually`, `end`, `at`.

<!-- END GENERATED sim-limits -->

## Telling a story

A good simulation runs 20–60 s: steady traffic, an incident (down, slow or spike), then recovery. Add `note`
(`pause: true`) at each turn and 1–2 expectations. To play it, open the diagram file and press **Live** (L).

## Requests that wait

Use `planning.revision: "p3-w2"` for retries and `p3-w1` for waiting calls; preserve older revisions.
Threads are replicas × concurrency. A Request's `props.caller` accepts `wait: "blocking" | "non-blocking"`,
`replyMs` (10 ms by default), `deadlineMs` and `poolConnections`. Services/functions hold threads by default;
gateways/proxies/workflows free them. Freeing threads retains in-flight memory and needs a reply continuation.
Timeouts include pool wait. A timed-out queued call is never sent; dispatched work can return a late reply.

Show the lesson with `threadsBusy`, `threadsWaiting` or `timedOut` expectation metrics in real counts.
The thread ceiling is threads × 1,000 ÷ hold milliseconds. CPU can stay low while waiting fills every thread;
HPA/KEDA's modelled `busyThreads` metric can scale on working plus waiting threads. It requires a custom
metrics adapter in a real deployment. Checks and live callouts share the verified fix selector; timeout
suggestions fit the caller's thread budget rather than using a universal one-second minimum.
