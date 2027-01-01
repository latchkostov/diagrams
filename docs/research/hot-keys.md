# Hot keys: plan

Number 8 in [the next round](next-round-2027.md#8-hot-keys). Written 2027-01-01 on master `5b1666d1`. A plan only: a
prototype was written to test it, and deleted.

## What the first step changed (2027-01-01)

The engine and its sums are built ([how it works](../SIMULATION.md#a-hot-key)). Where that differs from the plan below:

- **From `p4-w3`, not `p2`.** From there on a message that a reader has no room for waits in the topic instead of being
  refused. Before, a full function would throw the hot key's messages away, and there would be a second set of rules to
  get right. Older diagrams keep the setting in the file, and it does nothing until they're upgraded.
- **Any share from 0 to 1 plays.** The 5% is a limit for the control in step 2, not for files.
- **The 12% at big dots is gone.** A dot that is bigger than its reader's free slots runs on the slots that are free, and
  keeps them until its last message is done. The lag grows by 1,200 a minute; measured 1,200 to 1,220 at 1 to 50 messages a dot.
- **CPU is right, not an estimate**, so the setting works with CPU settings too. A reader's work is tied to its own
  instance. Compared with a topic of one partition and one instance, the lag is within 2%.
- **The hot reader's other partitions** don't fall behind as much as it does: its partitions take turns, so a light one gets
  through. They share the reader's time.
- **A topic numbers its messages once it has a key**, also while nobody reads it. A message's partition follows from its
  number and the topic's edits (`seat`), so all groups agree after an edit during a run. Without a key nothing is kept. To
  read a topic later, move its kept messages with `join`, make a group with `newGroup`, and let `assignReplicas` deal out
  the partitions.
- **No remedy is picked.** Three tries to name the one that helps were each wrong somewhere: what is enough depends on
  other limits. It says what it knows, and is certain only that counts don't help with a key that fills a reader alone.
- **10,000 partitions** cost 10 to 25% more than an even spread, not 13 times as much (10,000 messages: 22 to 25 ms against 20 ms).
- **The skill's download** had 2.2 kB free and the engine takes 3.4 kB. Exported files no longer carry the symbols and logos
  of file menus they don't have (`src/interop/ui/smallGlyphs.tsx`), and the logos have fewer digits (#597).

## What the second step changed (2027-01-01)

The setting, Live, slow motion and the example are built. Where that differs from the plan below:

- **No part of `NodeSimState`.** Live asks the engine (`partitionLag`) whenever it publishes a snapshot, so both are of the
  same moment, and only for a topic that a card or Properties shows. A run keeps nothing extra, and no snapshot or golden changes.
- **The partition with the most is named**, not always partition 1. After an edit, or with a slow service for one type,
  another one can have more.
- **"5 of 6 readers have room" isn't shown.** A reader has room at one moment and not the next, so the number would jump, and
  a full reader isn't always the hot one.
- **The lag callout is as it was.** "More readers don't help" needs the proof that Show capacity has, for the moment
  that is played. Step 3's check is the place for it.
- **The setting is a part of its own, Hot key**, not "Advanced" with a choice: one number, and empty is an even spread.
- **The example has a second run**, with the orders spread evenly. It shows that the key is the cause, as nothing else differs.

## What a person gets

"We added consumers and the lag still grows." Often one customer's key fills one partition. A topic gets a **Key**
setting under Advanced: **Spread evenly** (as now), or **One key gets** 40% of the messages. Live then shows one
partition's lag growing while the other readers have room, and adding readers soon stops helping.

## What the engine does today

A topic's partitions aren't queues. Each consumer group has one line of waiting messages (`Group.pending` in
`src/sim/engine/model.ts`), and any reader with room takes the next one (`planDelivery`, `src/sim/engine/broker.ts`).
`partitions` only limits how many readers work (`allocateGroupReplicas`, `src/sim/topology.ts`). So today nothing can be
stuck in one partition, and that is what has to change, only for topics that use the setting.

## The model

**A message gets a partition number, not a key.** The prop is `hotKeyShare`, 0.05 to 1, on the topic. When a message is
published, the topic gives it a number. All groups see the same number, as in Kafka.

- The hot key gets its share, and always goes to partition 1. The number means nothing, and the help text says so.
- All other messages are spread over **every** partition, partition 1 too. With 6 partitions and a 40% key, partition 1
  gets 40% + 60% ÷ 6 = **50%**, and each other one 10%.
- Each partition has its own line, and one reader. Readers are numbered over the group's members in the order of
  `allocations`; partition `p` belongs to reader `p mod readers`. With fewer readers than partitions, the hot
  partition's reader has others to read as well, so those fall behind too. That is true in real life.
- One reader works on `concurrency` messages at once, from all its partitions together, as now.

**Why not something smaller?** Two lines, "hot" and "the rest", would be less code. But then the hot reader's other
partitions would be read by somebody else. With 12 partitions, 3 readers and a 40% key, its load is 60% of the traffic,
not 45%, so the picture would show a healthy topic where a real one falls behind. **Why not real keys?** Nothing else
would use them yet: the other keys are spread evenly anyway. Duplicates need an identity, which is another feature.

**How the number is chosen.** Not with the run's random numbers, so their order can't move. The topic counts its
messages and takes the fractional part of `start + count × 0.618034` (`start` comes from the seed and the topic's id). Below the
share is the hot key; the rest is divided evenly. Any stretch of messages then has nearly the exact share, at any dot
size. Two message types taking turns don't fall in step with it: in 10,000 messages at 40%, they got 2,001 and 2,000.
What breaks first? and What would help? use each message's own luck instead (`MessageLuck` in `src/sim/types.ts`, a new kind
`"key"`, asked once when it's published), so the same message has the same partition before and after a change.

### What it means for the rest

| Topic                | Decision                                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order                | Each partition is handed out in order. Order of finishing isn't promised when a reader has more than one slot, as now.                                                                                                                                           |
| Redelivery           | The message keeps its number (`returned` starts from `delivery.original`) and goes to the back of its own partition's line, as it goes to the back of the group's line today. A retry in place (Kafka) holds a slot of its own reader only, so the others go on. |
| Consumer groups      | Each has its own lines. The same partition is hot in all of them; a fast group may have no lag.                                                                                                                                                                  |
| Filters in a group   | If a partition's reader doesn't accept the type, the next member that does takes it, so nothing gets stuck. Rare, and said in the docs.                                                                                                                          |
| Rebalancing          | At once and without a pause, as now. Messages already with a reader finish there. Waiting ones follow their partition to its new reader. `handOver` gives back to the partition's own line.                                                                      |
| Autoscaling on lag   | KEDA reads the group's whole lag (`readBrokerMetric`), so it scales to the partition count and the lag still grows. No change, and the lesson is honest.                                                                                                         |
| Autoscaling on CPU   | The average stays low and nothing scales. True in real life too. But see "Known gaps": one hot reader's CPU work.                                                                                                                                                |
| Functions on a log   | Lambda reading Kinesis or MSK takes one message at a time from each partition (`laneWidth`), so the hot one gets one call at a time.                                                                                                                             |
| Slow motion, trace   | No new steps. A waiting message says which partition it waits in, and that line's length instead of the topic's. Counters are in the checkpoint, so looking ahead and back stays exact.                                                                          |
| Changes during a run | Turning it on deals out what waits in the group's line; turning it off puts the lines back together by message id. Partitions added later get new messages only.                                                                                                 |

**Big dots.** At high rates one dot is many messages. A dot goes to one partition whole, so its readers see lumps, but
the share stays right. The prototype found a trap: a reader's slots must be counted in real messages, not in dots.
Counted in dots, a big dot borrowed the idle readers' slots and the lag came out up to 43% too low (at 20 per dot). Counted in messages:

| Lag after 60 s (6 readers, 40% key) | 1 per dot | 2     | 5     | 10    |
| ----------------------------------- | --------- | ----- | ----- | ----- |
| 1 slot, 100 ms, 30/s; in dots       | 298       | 298   | 175   | 175   |
| The same; in messages               | 298       | 299   | 300   | 303   |
| 4 slots, 100 ms, 120/s; in messages | 1,191     | 1,191 | 1,054 | 1,070 |

The last row is still 12% low: a part of 4 and a part of 1 together pass a limit of 4. The real version must cut a part
where it doesn't fit (`splitDelivery` in `src/sim/engine.ts` does this for functions). Step 1 isn't done until this row
is within 2%.

### Which brokers

| Broker                                                | Setting? | Why                                                                                                                            |
| ----------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Kafka topic, MSK, Confluent Cloud, Event Hubs         | Yes      | A key picks a partition, and a group reads each partition with one reader                                                      |
| Kinesis                                               | Yes      | The same with shards. The words say shard (`assignment` in `src/model/brokers.ts`)                                             |
| Generic event store, and Redpanda through it          | Yes      | The app describes it as a partitioned log                                                                                      |
| Redis Streams                                         | No       | A group's readers share one stream; there are no partitions by key. The app gives it partitions, which is a gap of its own     |
| Pulsar                                                | Not yet  | It depends on the subscription type, which the app doesn't have                                                                |
| SQS FIFO groups, Service Bus sessions                 | Not yet  | The same idea, but any number of groups and no partitions. A busy group holds up only itself. The engine's queues have neither |
| NATS, SNS, Pub/Sub, RabbitMQ, Event Grid, EventBridge | No       | Modelled without partitions: every reader can take any message                                                                 |

A flag `keyed: true` on the entries of `BROKERS` says it. It needs planning `p2` or later: before, every topic counts as
a log, SNS too.

## Nothing changes when it isn't used

- Every new path starts with "does this topic have `hotKeyShare`?". Without it the group keeps its one line, no counter
  runs, and no field is added to a snapshot.
- **Tried:** with the prototype in the engine, all 338 tests of the simulation goldens (`sim-1`, `sim-2` and
  `sim-3.parity.ts`) passed unchanged. No golden uses the setting, so this proves the unused case only.
- The engine's version (`src/sim/version.ts`) is a hash of the code, so it changes, as with every engine change: two
  people in a shared Live need the same copy of the app for a while.

**No new planning revision.** The rule in practice: a revision is for when saved diagrams would get other numbers
(as `p4-w4` did). Here none do, because none has the prop. A revision would also do harm: they build on each other, so
trying a key on a `p2` diagram would bring `p4`'s delivery rules along and change its other numbers.
The price: the format lets unknown props through, so an older copy of the app (self-hosted, or an older skill) opens the
file and plays it with an even spread, without a word. The docs say so.

## What the person sees

**The setting.** `src/canvas/inspector/SimulationFields.tsx`: a closed **Advanced** part under a topic's Simulation, with
**Key**: Spread evenly / One key gets [40] %. Below it, one line: "Partition 1 gets about 50% of the messages." Folded, it
says "One key gets 40%". The field joins `simFieldRules.ts`, `simProps.ts`, `simLimits.ts`, `aiSimProps.ts`, and the
names in Compare (`src/compare/settingWords.ts`) and the report (`src/report/settings.ts`).

**Live.** A new optional part of `NodeSimState`, by group: number of partitions, the hot one's lag, the others' lag
together, and how many readers have a free slot. In real messages, so `realNodeMetrics` must convert it.

- Hover card and details (`hoverSummary.ts`, `NodeDetailSections.tsx`): "Partition 1: 1,191 waiting. The other 5: 0."
  and "5 of 6 readers have room".
- The lag callout (`observedTrouble.ts`): "Most of it is in partition 1. One reader reads it, so more readers don't
  help." The last part only when that reader has nothing else to read.
- The topic's badge keeps its one number. No new control in the bar.

**Capacity.** `drained` and `groupRate` in `src/sim/capacity.ts` add up all readers, which is only right for an even
spread. With a key, a group takes the smallest of (one reader's rate ÷ that reader's share of the traffic). The prototype
agreed with this sum in all eight cases tried: no lag at 95% of it, and at 110% a lag of 118 to 121 after two minutes,
where the sum says 120.

| 6 partitions, 40% key, a reader does 10/s | 1 reader | 2    | 3    | 4    | 6   | 12  |
| ----------------------------------------- | -------- | ---- | ---- | ---- | --- | --- |
| The app's sum today                       | 10       | 20   | 30   | 40   | 60  | 60  |
| With the key                              | 10       | 14.3 | 16.7 | 16.7 | 20  | 20  |

These use that sum and must be looked at one by one:

- `sizingFix` (`src/sim/capacityPlanning.ts`) checks the reader after its change, not the topic. It must check both, or it
  offers replicas that change nothing.
- The Inputs panel's note under Partitions (`partitionsNotes` in `src/live/capacityWords.ts`) gets a case for a key: more
  partitions take the other messages away, never the key's own. **Double partitions** stays.
- `src/sim/scalingPlanner.ts` says "the input's partitions bound its readers" when a higher maximum didn't help. With a
  key it must not say that.
- Use and cost for functions reading a log (`src/cost/traffic.ts`) assume the whole group's rate.

**Checks.** A new rule `hot-partition` (`src/checks/rules/hotPartition.ts`): an even spread would keep up, and the key
doesn't let it. Evidence in the finding: "Partition 1 gets 15/s of 30/s. One reader handles 10/s. Spread evenly, the group
would handle 60/s." For that topic it replaces "can't keep up", as the waiting checks do. It offers no fix button, and
names three ways out: split the key, give that customer a topic of its own, or make each message quicker. If more
readers would be enough, because the hot reader has other partitions too, it says how many.

**What would help?** tries settings on calls, replicas and queues after an outage (`src/checks/helpChanges.ts`). It gets
no new change. One more replica behind a hot partition will mostly say "no clear difference", which is right. A **split
the key** change would be good, but it isn't a setting people can flip in a real system, so not now.

**Import and export.** The native file, share links and the HTML export carry the prop, and the exported viewer plays it.
No format we import says how traffic is spread over keys (AsyncAPI has the key's schema only), so nothing is guessed.
Picture and text formats lose it, as they lose other simulation settings.

**Agents.** The prop in the generated schema, one paragraph in `src/ai/skill/files/reference/simulation.md`, and the share
and the hot partition in `describe_diagram`. Never in `skills/`.

## Not in the first version

Several hot keys, or a curve of them; the key's share changing by itself during a run (a timeline step can set it);
key names; queues with groups or sessions; duplicates; a pause while a group rebalances; partitions drawn on the canvas;
a lag goal for one partition; KEDA's option to count only partitions with lag; limits on what one partition takes in.

## Cost

**Time.** 10,000 messages in the prototype, CPU time, fastest of nine runs on a busy Mac:

| Partitions | Even (today) | With a key |
| ---------- | ------------ | ---------- |
| 6          | 39 ms        | 33 ms      |
| 100        | 53 ms        | 78 ms      |
| 10,000     | 49 ms        | 623 ms     |

The last one looked at every partition in every step. The real version keeps a list of partitions with something
waiting, per reader, and makes lines only when needed. A benchmark with 10,000 partitions must stay within twice today's.

**Size**, gzip, from a production build (`scripts/bench/bundle.mjs`) and a fresh skill zip:

| What      | Limit     | Now       | Free    | Prototype's engine part |
| --------- | --------- | --------- | ------- | ----------------------- |
| Live      | 126,300 B | 120,922 B | 5,378 B | +682 B                  |
| Canvas    | 363,600 B | 361,545 B | 2,055 B | +14 B                   |
| Startup   | 177,000 B | 170,438 B | 6,562 B | +5 B                    |
| Skill zip | 828,856 B | 828,290 B | 566 B   | **+616 B: 50 B over**   |

My guess for the whole feature in the zip is 1.5 to 2.5 kB: the engine, the sums, the Live texts, and 176 B for a
paragraph of docs (measured). So room comes first, without touching a limit:

| Trim, in what the build writes (`scripts/skill-build.ts`)        | Saves   |
| ---------------------------------------------------------------- | ------- |
| Comments out of the small scripts (`export-html.mjs` and others) | 1,622 B |
| Comments out of `lib/app.mjs` and `lib/check.mjs`                | 1,078 B |
| `lib/viewer.d.mts`, types that nothing runs                      | 257 B   |

Measured one at a time with a quick text replacement; the trimmed scripts were not run. The sources keep their comments.
If it isn't enough, rounding the Flink icon's coordinates saves about 9 kB
([backlog](../backlog/2026-12-24-skill-zip-room.md)), but that changes a picture and browser goldens.

## Steps

**PR 1: the engine and its sums.** Usable from a file or by an agent. The zip trims, the prop and its bounds, the lines
per partition, the capacity sum with the four places above, the docs in `docs/SIMULATION.md`.

- Every simulation golden unchanged; an event-by-event comparison of old and new engine on the cost report's random
  designs, with the count of random draws equal (as [redelivery](redelivery-at-the-queue.md#comparison) did).
- A **plain second count**: the test works out each message's partition itself, in five lines, from the order of
  publishing. Per partition: arrived = waiting + on the way or in work + finished + given up. All partitions together =
  what the topic published. Checked every second, through outages, redeliveries, rebalancing and scale changes.
- The share: within one dot of exact at 1, 2, 5, 10 and 20 per dot. The lag: within 2% + one dot of scale 1.
- No reader ever works on more than its slots, and outside a rebalance one partition never has two readers.
- The capacity table above against playback, at 95% and 110%. KEDA scales to the maximum and the lag still grows.
- Restoring a checkpoint gives the same run. Turning the key on and off during a run loses nothing.

**PR 2: see it and set it.** The inspector, Live, slow motion, the panel's note, Compare, the report, the skill's text,
and a gallery example: one shop sends 40% of the orders, with a saved run that goes from 3 readers to 6 to 12.

- Component tests for each text, and that they're absent without the setting. An e2e that sets the key, plays, and reads
  the hover card. Browser goldens change only by the new example. UX review.

**PR 3: find it.** The check `hot-partition`, the scaling planner's wording, What would help? with the key's luck, and the
Partitions tutorial's last text pointing to the example.

- The finding appears only when an even spread would keep up, and its numbers equal the capacity panel's.
- The same message has the same partition in both runs of a comparison, and one more replica shows no clear difference.

**What PR 3 does differently.** The check names no ways out of its own and doesn't say how many readers would be enough: it
has Show capacity's sentences, which only promise what is proven. Its numbers are what the topic gets and handles, what it
would handle spread evenly, and what the busiest partition's reader gets and can take. The tutorial's pointer is in
[the backlog](../backlog/2027-01-01-hot-keys-in-live-followups.md).

## Risks

1. **Slots per reader** touch `hold`, `release`, `stage`, `splitDelivery`, `handOver` and the scaler's `waiting`. A slot
   that isn't given back blocks a partition for good. The second count and `resourceInvariants.ts` must know the lines.
2. **Big dots**, above: the 12% that is left.
3. **Two models of a topic.** With the setting, each partition has its own reader even when the share is tiny. In one
   test near the limit (110/s, 0.1% key) the lag was 62 instead of 51. So the smallest share is 5%, and the docs say it.
4. **The capacity sum with mixed types** in one group is solved by a flow (`compatibleScale`). The key's limit is applied
   on top, which is right for one type and an estimate for several.

**Known gap.** A service with CPU settings gives work to its least busy replica (`acquireReplica`), not to the reader
that owns the partition. So the hot reader's CPU work is spread over idle replicas and looks faster than it is. Slots
still hold. PR 1 tries to pin it; if that's large, the docs and the hover card say that it's an estimate.

## Sentences that could mislead a learner

| Not                                    | But                                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| "Adding consumers doesn't help"        | "It helps until the hot partition has a reader of its own" (here 10 → 20/s with 6 readers, then no more)  |
| "Partition 1 gets 40%"                 | "The key gets 40%. Partition 1 gets about 50%, with its part of the others"                               |
| "More partitions fix it"               | "They take the other keys away. One key stays in one partition"                                           |
| "The other readers are idle"           | "They have room". They still read their own partitions                                                    |
| "A reader takes one message at a time" | "As many as its Parallel setting". A plain Kafka consumer takes one; several at once lose the key's order |
| "Split the key" as free advice         | "It spreads the load, and gives up order between that customer's messages"                                |
| "Partition 1 is the hot one"           | "The number is only a name. In a real topic the key's hash decides"                                       |
