# Simulations: saved, replayable "what if" runs on any diagram

A **simulation** is part of the diagram file (`DiagramFile.simulations`), so it saves, exports and
imports with the diagram, and anyone can author one with the UI. It answers questions like _"what
happens when 100 new members join at once?"_ or _"what if the payments consumer dies mid-batch?"_
Types: `Simulation` in `src/model/types.ts`; runner API in `src/sim/types.ts`.

## Prior art it borrows from

- **Load testing (k6 / Gatling):** traffic as _shapes_: a burst ("atOnceUsers"), constant arrival
  rate, k6-style ramping stages, spikes. Open model: messages start regardless of system response.
- **Chaos engineering (Chaos Toolkit):** a _steady-state hypothesis_ (expectations that must hold) plus a
  _method_ (timed actions that disturb the system), with the hypothesis checked during and after.
- **Presenting (IcePanel Flows):** narrated, step-by-step storytelling. Here, narration notes on the
  timeline can highlight nodes and pause playback until the presenter continues.

Nothing we found combines these on _your own_ architecture diagram: existing system-design simulators
use generic boxes, and Kafka visualizers simulate a fixed toy topology.

## Cold cache Drills and metrics

On `p3-w3`, save `{atMs: 5000, action: {do: "fault", fault: {kind: "purge", node: "cdn",
mode: "hard"}, drill: "cold-cache"}}` in the timeline. `rule` optionally selects one cache rule;
`mode: "soft"` retains expired copies for stale serving, and `reason: "deploy"` changes narration.
Purge at 0 ms to start cold. Setup may replace `cache` policies and `caller.onMiss` connections.
Cache-aside fills automatically on origin success; a saved run must not fake misses with route shares.

Expectations support `hitRatio` and `originOffload` (percent), `originFetches` (real fetches),
`itemFetches` (the maximum real fetches currently in flight for one tracked item) and `p95` (ms).
For example, `{node: "cdn", field: "itemFetches"} < 5, always` catches tracked stampedes;
untracked items are statistical, so an absent herd is not proof of no risk. Checks' Cold cache
probe uses configured rates; saved peak-load Drills remain deliberate stories.

## Anatomy

```jsonc
{
  "id": "member-storm",
  "title": "100 new members join",
  "seed": 7,
  "setup": { "props": { "welcome-svc": { "concurrency": 2 } } },
  "traffic": [
    {
      "id": "t1",
      "node": "signup-api",
      "messageType": "MemberJoined",
      "label": "Signup storm",
      "shape": { "kind": "burst", "count": 100, "spreadMs": 3000 },
    },
  ],
  "timeline": [
    { "atMs": 0, "action": { "do": "note", "text": "100 people sign up in 3 seconds", "focus": ["signup-api"] } },
    { "atMs": 4000, "action": { "do": "status", "node": "email-svc", "status": "down" } },
    {
      "atMs": 4000,
      "action": { "do": "note", "text": "Email provider outage", "focus": ["email-svc"], "pause": true },
    },
    { "atMs": 12000, "action": { "do": "status", "node": "email-svc", "status": "up" } },
  ],
  "expectations": [
    {
      "id": "e1",
      "label": "Every member gets a profile",
      "metric": { "node": "profiles-db", "field": "processed" },
      "op": "==",
      "value": 100,
    },
    {
      "id": "e2",
      "label": "Nothing is dead-lettered",
      "metric": { "node": "member-events", "field": "deadLettered" },
      "op": "==",
      "value": 0,
      "when": "always",
    },
  ],
}
```

## Typed messages

Messages carry a `type`. Two small props make flows realistic without code:

- **Edge filter** `edge.props.filter: ["Order*"]`: only matching types travel that edge (like Service
  Bus subscription filters or a routing key). A broker group whose edges all reject a message skips it.
- **Emits** `node.props.emits`: a processor renames what it sends downstream
  (`"PaymentCompleted"`, or a map `{ "MemberJoined": "WelcomeEmailRequested", "*": "AuditLogged" }`);
  `edge.props.emits` overrides per edge.

## Runner semantics (`createSimulationRun`)

- Loads the diagram into an engine with the simulation's `seed`, applies `setup`, then plays.
- **Traffic:** each profile has a rate function r(t) in real msgs/s; the runner integrates it with an
  accumulator each step, applies `multipliers.traffic / scale`, and calls `engine.inject(node, n, { type })` (bursts use `spreadMs`).
  `trafficRateAt(shape, t)` is exported for previews (sparklines in the editor).
- **Timeline:** actions fire when sim time crosses `atMs`, in order. A `note` with `pause: true` sets
  `waiting` until `resume()`. A `trace` step (`{ "do": "trace", "node": "orders" }`) follows the next
  message to reach that node, so a presentation can show one order's journey and its sequence diagram.
- **Expectations:** evaluated every step. `always` fails on first violation; `eventually` passes on first
  success; `end` / `at` are pending until checked. Status is `pending | pass | fail`, and the latest value is kept in real units.
- **Done:** at `durationMs`, or once traffic and timeline are finished and nothing is in the system
  (plus a short drain grace), with a hard cap.
- Deterministic: same diagram + simulation + seed ⇒ same run.

## UI (live view)

- **Control bar:** play/pause, speed, restart, a simulation picker ("Free play" + saved simulations),
  a timeline scrubber with markers (notes, fault actions, traffic windows), and live expectation chips.
- **Narration callouts** anchored near focused nodes; others dim while a note is active.
- **Authoring panel:** add a traffic profile (start node, message type, shape editor with a live rate
  sparkline), add timeline steps (pick node, action, time), add expectations (metric picker, op, value).
- **Quick start from the canvas:** right-click a node → _Simulate from here…_, e.g. "Send a burst of
  100 `MemberJoined`", which creates a simulation you can save, tweak and replay.

- **Your own traffic:** drop a CSV of times and requests on the canvas or on a source, or choose **Traffic from a CSV
  file…** on a source or in Ctrl+K. It becomes a new simulation with ordinary ramp stages. **From a CSV file…** under a
  traffic entry's shape replaces that entry's shape instead. Only the stages are saved, never the file. The code is
  `src/traffic/`; the rules are in [the plan](research/traffic-csv.md).

## Faults and saved drills

Live node, boundary and flow context menus have one **Fault** submenu. Boundaries can be
**Take down** / **Restore**, including nested members. A node a drill took down (a node outage) is restored from
its menu or the trouble callout, which clears the fault and keeps the node's own status. Nodes offer **Slow down** (2×, 5×, 10×), **Fail**
(10%, 50%) and clearing the injected slowdown/failures. Any connection that carries messages offers **Cut link** /
**Restore link**. No toolbar controls are added.

Timeline **Add step** offers named drill presets: **Zone outage**, **Region connectivity**, **Dependency outage**,
**Slow dependency**, **Error spike**, **Cold cache** and **Deployment**. Each inserts an editable fault step; select its target,
magnitude and time. Add another fault step to restore it. **Dependency outage** inserts a window: a node outage on
a data store, outside dependency or model API (the first something calls, else sends to), and its restore 10 s
later. The saved representation is, for example:

```json
{
  "atMs": 3000,
  "action": {
    "do": "fault",
    "drill": "zone-outage",
    "fault": { "kind": "boundary", "boundary": "zone-b", "down": true }
  }
}
```

Other fault forms: `{ "kind": "node", "node": "payments-db", "down": true }` (one node down over its own status),
`{ "kind": "slow", "node": "api", "factor": 5 }`,
`{ "kind": "fail", "node": "api", "rate": 0.5 }`, and
`{ "kind": "link", "edge": "cross-zone", "cut": true }`. Clear with `down: false`, `factor: 1`, `rate: 0`
or `cut: false`. Faults overlay configuration; repeated slowdown choices replace rather than multiply one another.
Slowdown applies to new processing attempts (including managed service latency and resource CPU work). Clearing
reveals any configuration edits made underneath it. Boundary restoration preserves each node's underlying status,
and overlapping outages compose.

### Deploying a new version

**Fault → Deploy a new version…** on a component that runs your code, or the **Deployment** preset in the timeline,
rolls a new version out over it: `{ "kind": "deploy", "node": "api", "strategy": "canary", "rate": 0.5, "rollbackAt": 5 }`.
`strategy` is `rolling`, `canary`, `blue-green`, `all-at-once` or `undo` (roll back now, with no other setting). `factor` makes the new
version slower and `rate` is the share of requests it fails, 0 to 1. With `rollbackAt`, it is rolled back once more
than that percent failed after `watchMs` of serving. `startMs`, `share`, `surge` and `unavailable` have the defaults in
`src/model/deploy.ts`. Instances being replaced take no work, a surge adds some first, and a component with nothing
ready is down. Functions have no instances to replace, so only their traffic moves.

`rollbackSlower: 1.5` also rolls it back when its p95 handling time is more than 1.5 times the old version's, measured beside
it over `watchMs`, with at least 20 requests of each. A canary takes `steps: [5, 25, 50]` instead of `share`: each is watched for
`watchMs`, then the rest follow. `neverReady: true` starts instances that never get ready, and `deadlineMs` gives them up.
How each is measured is in [the plan](research/more-rollouts.md) and `src/sim/rolloutPace.ts`.

The state machine is `src/sim/rollout.ts`. It loads with the scaling policies, draws no random numbers, and lives on the
node, so checkpoints hold it. A deployment's fault ends by itself: when the new version is out and fine, or undone. The
drill report then tells how many requests met it, how many the component failed, and when it was noticed and undone.
A deployment made by hand in Free play has the same report 2.5 simulated seconds after it ends: the run so far is played once
more, unseen, with the drill recorder (`src/live/deploy/handRun.ts`). Any fault applied by hand while a saved simulation plays
is in the report at its end, in the same way (`src/live/deploy/handDrills.ts`, [the plan](research/faults-by-hand.md)).
**Compare strategies** replays the run with the same seed and each other strategy. The sources and decisions are in
[the plan](research/deployments.md); **A release that goes wrong** in the gallery shows it.

A cut prevents broker deliveries: queued messages wait and in-flight deliveries return without spending an attempt.
Pushed messages drop, including Requests until caller waits are implemented. Health-check gateways skip cut links
when another target is available. Outages and injected failures retain the existing processing/retry semantics.
Faults, underlying statuses, fault magnitudes, RNG and in-flight work are in checkpoints, so seeks replay exactly.
Boundary membership/ancestry changes restart playback as topology edits; ordinary moves and boundary renames do not.

The agent/WebMCP `set_simulation` tool accepts `faults: [{ atSec: 3, fault: { ... }, drill: "zone-outage" }]`,
with node, boundary and connection references resolved like its other inputs. `describe_diagram` includes the saved
fault timeline. **Zone outage drill** demonstrates loss-free health-check routing and the comparison without it.
Callers of a node that is down get the `callee-down` outcome, so their timeouts, retries, breakers and health-checked
routing react to a dependency outage; a `caller.fallback` keeps a caller answering through it. A run with timeline fault steps ends with a drill report (`src/sim/drillReport.ts`): per window, the attempts that failed from the fault until they stopped failing (the engine's `dropped`), the callers whose calls into it were lost, timed out or short-circuited, the slowest source's p95 before and during, and how long after the restore losses kept going (losses quiet for 2 s count as stopped). It also names the callers that kept answering from a fallback and how many requests each completed degraded, counted until those answers pause for 2 s too, since a breaker can stay open after the restore. Work a fallback answered isn't lost. The runner samples the engine's counters every 500 ms of simulation time and checkpoints the recorder, so a seek replays the same report. Agents read the same windows as `drills` from `check_diagram` with `drills: true`: compare them across saved simulations that share a seed and an outage window.

## Inputs & capacity

Save entry rates/counts in real units. `scale` is a sampling weight, not a traffic multiplier:
`scale: 50` means one animated dot represents 50 messages. `autoScale(simulation, diagram)` chooses
a round 1/2/5-series value for at most ~60 entry dots/s. Exact low-count presentations can use 1;
coarse sampling rounds away a final remainder smaller than one dot.

```jsonc
{
  "id": "black-friday",
  "title": "Black Friday: 2,000 orders/s",
  "scale": 50,
  "multipliers": { "traffic": 1, "capacity": 1 },
  "setup": { "props": { "payments": { "replicas": 6, "concurrency": 64, "jitter": 0.2 } } },
  "traffic": [
    { "id": "orders", "node": "shopper", "shape": { "kind": "constant", "ratePerSec": 2000, "durationMs": 10000 } },
  ],
}
```

`createSimulationRun` exposes `setMultipliers({ traffic?, capacity? })` for live sliders. Capacity
multiplies base replicas with rounding and a minimum of one, respecting topic partitions. It does
not overwrite saved/setup/timeline props. Traffic applies to future input; previously scheduled burst
batches remain fixed. Restart restores saved values. `state()` includes the current scale/multipliers.

For the panel, `analyzeCapacity(diagram, simulation)` returns real per-node `capacity`, `offered`,
`utilization`, replica assignments, a bottleneck node and a human suggestion. Recompute with current
slider values and setup overrides, without starting a run. A false `converged` flags cycle uncertainty.
The analysis uses nominal peak demand; gateway/store capacities are single-lane planning estimates,
while playback permits parallel requests. See `docs/SIMULATION.md` for assumptions and exact routing.

For rendering, use `engine.frame()`; detailed event inspection still uses `snapshot()`. Both expose
`scale`. Convert node message metrics with `realNodeMetrics(node, scale)`; keep replicas, clocks and
particle geometry unscaled. Runner expectation values already use real units and need no conversion.

The public scenarios now save explicit scales. Kafka Black Friday sends 2,000 real orders/s with scale
50 and a matching service fleet. The partition-hot-spot scenario uses 64 replicas at concurrency 1,
so increasing partitions actually activates idle instances. Poison invoices demonstrate in-place
retries with backoff. Other presentations sample batches and spikes while preserving their real-count
expectations. Edge `share` models optional branches; `retry` and `retryBackoffMs` control broker retries.

## Resilience expectations

On `p3-w2`, node metrics `retried` and `shortCircuited` count outgoing retry attempts and breaker
fast failures; `shed` counts this node's refused waiting requests. `amplification` divides outgoing
attempts by original requests over ten seconds (one when idle). `goodput` measures successful
responses/s with throughput's smoothing. Counts/rates use real units at every sampling scale.
For example: `metric: {node: "checkout", field: "amplification"}, op: "<", value: 1.5, when: "end"`.
`degraded` counts requests a node completed with a fallback's answer, its own or one further down.
The expectation picker offers all six. **A retry storm** compares naive retries, jitter, budget,
breaker and queue shedding; **A slow payment provider** includes blocking retry hold time.

Checks' `retry-storm` probe is distinct from Run simulations: a bounded configured-rate Slow dependency
drill, not a saved-run loss report. It offers one same-seed proven recovery policy and explains its evidence.
Skipped/refused probes stay visible as incomplete. See [simulation semantics](SIMULATION.md#retries-breakers-and-shedding).

## Latency budgets

Any expectation on `p50` or `p95` with `<` or `<=` acts as a latency budget (values are unscaled ms; switching an
expectation's metric to `p50` or `p95` in the editor defaults the operator to `<=`). When a simulation finishes,
the run-end callout summarizes up to two latency budgets (over-budget rows first) with each node's measured
value, target and status.

**Setting one.** A component's or connection's **Latency budget…** (in the right-click menu, directly or under **Simulation**, and in
Ctrl+K) and the same button under Latency in Live's details open one dialog (`src/live/LatencyBudgetDialog.tsx`): p95 or
p50, the limit (at least 1 ms) and the simulation. If a colleague has deleted that simulation meanwhile, it isn't brought
back: the dialog says so and offers the others. It writes an ordinary expectation (`op: "<"`, `when: "end"`) in one Undo step. While Live runs, the
limit starts 10% above what the same expectation would measure now, rounded up, and the dialog says so. With nothing
measured it starts empty. A budget that exists for that component and percentile is opened and changed instead. A
connection's budget is measured at the component it leads to. In free play, or without a saved simulation, saving also
makes one: 30 s of the diagram's own traffic, or of free play's.

**Where the time went.** `src/live/followCalls.ts` plays the finished run again in a worker, from the same seed and with
what was done by hand, and follows the calls near the percentile (`src/sim/callPath.ts`). Each budget's row then names
the largest part of their time, says which calls the numbers are from, and lists every part under **Where the time
went**. The parts add up to those calls' measured time. See
[Where a call's time went](SIMULATION.md#where-a-calls-time-went). If the run can't be played again (it is too long, or
the replay doesn't measure the same percentile), the row falls back to the averages below, and says that single calls
couldn't be followed. The replay's worker needs the runtimes for caches and for scaling and deployments, as every worker
with the engine does; `src/lib/bundleSplit.build.heavy.test.ts` checks that in the build.

For asynchronous paths, `latencyHops` (`src/sim/latencyHops.ts`) walks upstream over non-sync flow edges
(choosing the predecessor with the most latency samples, up to 32 hops, with cycle protection) and attributes
each hop's added mean latency (`wait + work`, excluding animation travel) so the callout can name the busiest
hop. That "most of it is added at …" line is a mean-based estimate along the path, never composed percentiles.
Requests that wait for a reply have no such fallback.

## The story of a run

When a saved simulation has ended, the run-end callout lists what happened in it, in order of time.
`src/live/storyFacts.ts` plays the finished run again in the worker that follows calls, from the same seed and with what was
done by hand, and reads it after every 10 ms step of the engine. So how it was watched can't change the story. The replay has to
have the run's diagram, settings and actions, and end with the same counts (`src/live/storyMark.ts`). If it doesn't, or the run is
too large, one line says that the story couldn't be worked out.

**`src/live/storyRules.ts` defines each line, and is the only place that does.** In short:

- **A fault:** how things are after a step against how they were before it. What cancels out within a step, or is hidden by
  something else, isn't told. An end is told only when its start was. Failures start only where nothing failed before, and nothing is
  said of a component whose own settings changed in the same step.
- **A component joins the run**, when somebody added it while the run went on.
- **All threads are waiting** for calls, for at least two seconds, while work is held up.
- **Work starts piling up:** a queue whose lowest level rises for ten seconds, which can be the run's first ten.
- **Retries at least double the calls** from one component to another, over ten seconds. A retry is a call that left before; one that
  only waited for a connection until its time was up is none.

Threads, queues and retries are told once, at the first step at which the rule holds. A queue that starts to grow in the last ten
seconds or so isn't told, because it isn't known yet whether it keeps growing. At most six lines show, and the rest are counted. The
lines give an order and never a cause. Free play, challenges, recordings and exported files have no story.

**Jumping.** A line is a button only in a run that nobody touched (`src/live/storyJump.ts`): then any moment can be played again, and
End leads back to the same end. After any live change, such as a fault by hand, the traffic switch, an input or an edit of the diagram,
all lines are words. That file lists every live control and says which ones change a run. Lines are also words where End wouldn't lead
back: when a note pauses in the last step, when the run took longer than its timeline, and for a line so late that the scrubber
already shows the end.

**A second judge.** `src/test/storyJudge.ts` writes the engine's state down after every step and decides every line again with plain
loops. `storyAgrees.test.ts` compares the two on made-up systems. `storyAgrees.heavy.test.ts` does so on more of them, with each jump,
and on a quarter of the examples. Those are always the same, except in the nightly run, which takes others every night
(`STORY_ROUND`). The names of its tests say how to run a failing one again.

## Played headless: Run simulations

The Checks card's **Run simulations** plays every saved simulation without going live (`src/checks/evidence.ts`, in a
worker): from its own seed, a 10 ms tick at a time, at most 60 s of simulated time each and about 15 s of wall-clock
time in all, resuming pausing notes at once. It counts only lost messages (dropped, and dead letters left unread) and
puts them on the checks' findings. What a simulation loses on purpose (a node it takes down or makes fail, or what its
own expectations count on) is reported as such, never as a finding: write an expectation of the loss (`dropped > 0`)
when the loss is the story, and of none (`dropped == 0`) when it shouldn't happen. See
`docs/research/architecture-checks.md`, "Batch 5: as built".

## Each component down in turn: What breaks first

`src/checks/outageSweep.ts` plays the diagram once with nothing down, then once per component with it down for 10 s, on
the same seed and traffic, and reports each outage on top of the first run. Every random decision about a message comes
from the message itself (`EngineOptions.luck`, `src/checks/commonLuck.ts`), so it has the same luck in both runs and is
compared with itself (`src/checks/outageDamage.ts`). Code for it in `src/sim` stands behind `LUCK` (`src/sim/luck.ts`),
which keeps it out of what Live downloads; a new cursor, credit or stream there that messages share needs a draw of the
message's own. After the components it takes down whole boundaries (`boundary` faults, or `node` faults at the same moment
when something in it keeps going) and cuts connections (`link` faults), at most 12 of each. The rules (which traffic, when
the outage starts, what counts as arrived, the order, the limits) are in the design notes of the
[first](design-review/2026-12-24-what-breaks-first.md) and [second round](design-review/2026-12-25-what-breaks-second-round.md).
Agents get the same ranking from `rank_outages` (`src/checks/outageReport.ts`).
A row counts each lost message once, however many of its copies or waiting callers lost it (`lostForGood` in
`outageDamage.ts`): what nobody waited for and never got there, over the run with nothing down. A failed call is its
caller's to answer for. What a dead-letter queue has isn't lost: it has a line of its own. `outageLost.heavy.test.ts`
compares the rows of the examples with the engine's own losses. Where attempts failed and no message
was lost in the end, such as where a queue delivered them again, it says "attempts failed". Live's drill report always
does: its engine doesn't follow each message, so a message counts once per attempt and per caller that waited.

**What would help?** (`src/checks/helpPlay.ts`, in the same worker) plays one component's outage again, first as the
diagram is and then with one setting changed at a time, each with two seeds. The changes are chosen in
`src/checks/helpChanges.ts` and what counts as a difference is in `src/checks/helpPlan.ts`; the reasons are in
[the plan](research/what-would-help.md). It does the same for ten seconds of the component being five times slower, and for a cut
of one connection, with up to eight seeds and a stricter rule.

**Drill sheet…** (`src/checks/outageReplay.ts`, in the same worker) plays one outage once more with the ranking's seed and
traffic, so its totals are the row's own, and notes when things happen (`src/checks/outageMoments.ts`): who first has
trouble, and where most work piles up and when. `src/report/drillSheet.ts` makes the page from it; see
[the plan](research/drill-sheet.md).

**Try it in the simulation** (Inputs & capacity, `src/live/tryTraffic/`) plays one simulation with more and more traffic, in
a worker of its own. What to play next and what the runs say together is in `plan.ts`, one run and what counts as giving
way in `play.ts` (piling up: `growth.ts`); how a run is judged, the reasons, the limits and what could mislead are in [the plan](research/how-much-can-it-take.md).
