# Add a consumer without restarting the run: plan

From the [backlog](../backlog/2026-12-31-add-consumer-restarts.md), approved by the owner. Written 2027-01-01 on master
`530f0e5e`, and tested with a prototype. Step 1 is built: [what is different from the plan](#step-1-as-built).

## What a person gets

Nobody reads a topic, and it has kept 591 messages. They press **Add a consumer**. The run goes on, and the new consumer
works those messages off: 591, then 233 twenty seconds later (measured, 30/s coming in, a reader that does 50/s).
Today the run starts again at 0 s and the 591 are gone.

**When the button shows.** Only when **nobody** reads the topic or queue (`src/live/addConsumer.ts`, `noReader`). That
decides what has to work first: the first reader, not a further one.

## Decisions in short

1. **Change the engine in place.** Don't build a new one and carry the state over.
2. **The addition is a control with a time**, `extend`, like a fault by hand. So whatever replays a run replays it too.
3. **Free play first.** Going Live opens it, the button is mostly used there, and it has no seeking.
4. **Undo goes back to the moment before the addition.** Any other removal still restarts.
5. **Start with what reads from a topic or queue.** Everything else restarts as today, and Live says why.
6. **Hot keys' engine change lands first**, with one request to it (below).

## Step 1 as built

- **Hot keys landed first** and had all three things asked for below, so nothing had to be prepared.
- **Only components that read themselves join.** A consumer that is added together with its own new database restarts the
  run: the database reads from nothing. The plan was open about this.
- **Undo says no time**, as Free play has no clock on the bar: "The run is back where it was just before the addition."
- **Three sentences say why the run restarted**, not one: in a saved simulation or a shared run, "only what reads can join"
  would be wrong, as nothing can.
- **100,000 kept messages:** 42 to 50 ms to add, 138 to 151 ms for the state that Undo needs (30 MiB).
- **Size:** Live +1.6 kB (126.2 of 126.3 kB, so it is full), Canvas +0, skill zip +0.5 kB with the build constant (`JOINS`,
  `src/sim/joins.ts`) and +1.6 kB without.

The review made it smaller. Where a case isn't surely right, the run restarts:

- **Only the first reader joins.** On a queue, whose turn it is when a message is already on its way decided between a
  delivery that works and a dead letter. The turn-taking below is gone.
- **Renaming a topic, queue or store restarts**, also one that joined: the name can make it a dead-letter queue.
- **Redo restarts** when the Inputs say something of the component, and Undo when the state was too big to copy. That is
  estimated first, as copying 180,000 messages took up to half a second.
- **One helper has the whole diagram** of a run that is played again (`src/sim/playedDiagram.ts`): messages sent by hand,
  reports, comparisons, slow calls, the story, fixes and size limits read it. A fix is never tried on what joined.

## Step 2 as built

- **About 250 lines, and no change of the file format.** A seek back leaves the addition in the run's list, not in its log: the
  log stays what happened until now. What waits joins again at its time, whoever steps the run.
- **No sentence of its own says that a saved simulation restarts** any more. The one about first readers is true there, too.
- **Undo needs no copy of the run.** It is a seek to a checkpoint from just before.
- **Random designs found two mistakes** that reading didn't: a seek that stops at a note of that very moment lost the
  addition, and a drill report named the new consumer for what was lost before it was there.
- **The review found three more**, all in what a replay works out again: who was a source when messages were injected, what
  the simulation sets for the new component, and a setting that was cleared. The random designs have all three now. They
  found a fourth: an autoscaled component was measured over the time before it joined.
- **One addition waits at a time.** With the timeline before one, adding another restarts the run.

## The engine

`load` (`src/sim/engine.ts`) compiles everything and clears everything. An addition needs only part of it:

| Part                              | In place                                                                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Topology, fault index             | Computed again from the whole diagram (`compileTopology`, `faultTopology`). Both are pure, and hold no state of the run                                                                 |
| Components, connections           | `buildNodes` and `connectNodes` (`src/sim/engine/graph.ts`) skip what's there. New ones come last, as in the file, so the order of work is that of a fresh load                         |
| Consumer groups                   | A group that exists keeps its object, its lag and its counters, and gets new members. A new one is created. Then `indexGroups`                                                          |
| Partitions                        | `assignReplicas` for the new component and its brokers: the same path as a change of replicas                                                                                           |
| **What a topic kept**             | With no group, messages lie in the topic's own queue (`publish`, `src/sim/engine/broker.ts`). They move into the new groups, in order. Their traces were marked as over, and open again |
| Autoscaling                       | `initializeFleet` for the new component only, with its clocks starting now. Tried with KEDA: 0 replicas at 20 s, 5 from 23 s                                                            |
| Budgets                           | Replicas: `resourceBudgetExceeded` is checked **before** anything changes. Messages: the run's own budget goes on                                                                       |
| Limits of managed services        | `reconfigureAdmission` takes single components already                                                                                                                                  |
| Request routes, planning revision | Belong to the document, not to a component. A change there restarts                                                                                                                     |

**Why not a new engine with the state carried over?** Messages on the way, calls, reservations and groups point at each
other and at the component objects. A new engine would need all of them pointed at new objects, and a list of every field
that holds state. A forgotten one is a silent error. In place, what isn't touched can't change. I tried only this way.

**What the prototype showed** (136 lines over 11 files, engine and controller):

- **The first reader is exact.** An added reader against the same reader in the diagram from the start, but **down** until
  that moment: every counter of every component, the lag and the number of random draws were equal in each 10 ms step for
  30 s. 48 cases: Kafka, SQS and Kinesis; four planning settings; 1 and 5 messages per dot; with and without a call to a
  database.
- **A second reader in the same group is exact too**, on a topic and a queue. The queue differed at first, by one message
  after 0.4 s: whose turn it was. The rule is now that the newcomer has the next turn.
- **Nothing changes without an addition:** all 338 tests of `sim-1` to `sim-3.parity.ts` passed unchanged.

## The same run again

- `extend` joins `ReplayControl` (`src/sim/replayControls.ts`) with the new components and connections as they were when
  added: id, stencil, label, settings, boundary. No positions. It has the time of its tick.
- The run's origin stays the diagram **before** the addition, with its seed.
- Tried: the trail replayed by `replayLive` and by `createHeadlessRun` ended with the same digest as the live run.
- **The dot scale stays.** `autoScale` picks a finer one when a component that makes calls is added, and the next change of
  an input would then restart Free play (`#applyInputs`). So it's worked out from the origin's diagram until a restart.
- **Restart, Play after the end, and another simulation** start a new run that has the component from the beginning.

### Seeking, and what comes after

Free play has no seeking. In a saved simulation:

- **Checkpoints from before the addition stay good.** They hold all components anyway. What they lack is the topology, the
  fault index and the call settings, which are never changed after they're made, so a checkpoint can point at them.
  Tried: back to before, add again, same end; back to before, don't add, same as a run that never had it.
- **Today a seek back cuts the log there** (`#recordSeek`), which is right for a fault by hand. It must not cut an addition,
  because the document still has the component. In the prototype the seek removed it from the run for good.
- So an addition stays at its time. Before it, the component is on the canvas and its card says "Joins at 0:42". Playing on
  or seeking past 0:42 brings it in. Looking around never moves it. `advance`, `advanceTo` and `step` must therefore stop
  at a waiting addition, which they don't do for anything today.

| Case                                     | What happens                                                                                                                                                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Undo                                     | The run goes back to the moment before the addition, from a checkpoint kept for it: "Back at 0:42, before the consumer was added". What was done by hand since is dropped, as with a seek back                                                                       |
| Undo that can't                          | The checkpoint is gone (the 48 MiB limit), or an input or setting changed since and stays: a restart, and Live says so                                                                                                                                               |
| Redo                                     | The same addition at that moment, so the same run as the first time                                                                                                                                                                                                  |
| A second addition                        | Another `extend`. Undo takes them back one by one                                                                                                                                                                                                                    |
| A setting of the new component           | As for any component: a patch now. If a seek plays the run from its start, the addition has the new setting, as edits do today                                                                                                                                       |
| **Its name**                             | The button puts the cursor in the name, and a rename restarts the run today (the label is in `structuralKey`). It would undo the whole feature, so step 1 must fix it: a rename changes words only. The engine keeps the message type from when the component joined |
| A name that makes it a dead-letter queue | `isDlqEdge` reads names, so the routes change: a restart                                                                                                                                                                                                             |
| Paused, or waiting at a note             | It joins at that time, and nothing moves until Play or Continue                                                                                                                                                                                                      |
| Slow motion                              | It looks ahead, and a new reader makes that wrong. It closes, as it does today, and then the component joins                                                                                                                                                         |
| A run that catches up                    | The addition waits its turn, like other live changes (`#queued`)                                                                                                                                                                                                     |
| A finished run                           | A restart, as today                                                                                                                                                                                                                                                  |

## Everything that plays a run again

"Whole diagram" means the origin plus the additions. One helper gives it, beside `ReplayControl`.

| What                                                                                  | With an addition                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checks, Run simulations, What breaks first?, What would help?                         | Work, unchanged. They play the **document**, not the run on screen (`src/checks/evidence.ts`, `helpPlay.ts`), so they have the component from the start                               |
| Reports of deployments by hand                                                        | Work: `replayLive` uses the same controls. One of the new component needs the whole diagram for its callers; until then the component's own numbers (`ownNumbers`), as for a long run |
| Slow calls                                                                            | Work. They already show nothing when the second run's number differs                                                                                                                  |
| The story                                                                             | Plays, but would **silently leave out** the new component, as it lists the origin's. It must read the whole diagram. New line: "Orders consumer was added"                            |
| Jumping from the story                                                                | Words only, as after any live change: `extend` is `true` in `CHANGES` (`src/live/storyJump.ts`)                                                                                       |
| Proven fixes (`threadFixPlan`, `resilienceFixPlan`, `cacheFixPlan`, `scalingPlanner`) | They look for the component in the origin. Falls back: no fix is offered for an added one, and never "No fix is proven", because nothing was tried                                    |
| Size limits before a replay (`startWork`)                                             | Count the whole diagram, or a long run could look small                                                                                                                               |
| Run history and charts                                                                | Go on. The run's `generation` must stay. The new component's line starts when it joins                                                                                                |
| Health                                                                                | Goes on. A component without an earlier sample has no verdict at first, as at a start                                                                                                 |
| Result and drill report of a saved run                                                | Go on. Expectations name components of the saved simulation only                                                                                                                      |
| Video recording                                                                       | Records the screen, so it works                                                                                                                                                       |
| Exported HTML, challenges, on-call practice                                           | No editing there, so no additions                                                                                                                                                     |

## Shared runs

Built: [what is different from the plan](#step-3-as-built).

- In steps 1 and 2 an addition in a shared run **restarted** (`reload`), for everybody, and Live said so.
- Step 3 sends `extend`, checked in `parseOp` (`src/collab/room/liveWire.ts`) like a diagram: ids, known stencils, sizes.
- **The trap:** a follower builds the run from the room's document (`rebuild` in `src/collab/room/liveShare.ts`), which has the
  new component already. So it must leave out what the log adds later. Otherwise the two runs differ from the first second,
  and the digest stops the follower. The same holds for somebody who joins late.
- The op carries the whole component, as `patch` carries settings, because it can arrive before the document's change.
- **Older copies of the app** never see the op. The engine's version is a hash of `src/sim`, so it changes, and they're told to
  load the page again when the run starts, as with every engine change. No new protocol number.
- Undo in a shared run restarts it.

### Step 3 as built

- **The trap needed no new field.** The run's start already has the props of every node it began with. What isn't named there is
  left out.
- **Before the addition nothing waits.** In a run of your own it waits for its moment and joins again. Keeping that equal for
  people who seek, change settings and come late at the same time wasn't shown to be right. So going back there, or to before a
  setting that was changed since, makes it a new run with all of it there from the start, and the driver is told.
- **The document can be late for a new run, too.** That was so before, and made people lose the run. They wait now.
- **Shown by** random runs with two to three people, where nobody joins again before the comparison: the same digest at every tick that both showed, the same end,
  story, names and join times, and nobody had to build the run again because of a difference.
- **Size:** Live +0.2 kB. About 170 lines.
- **A connection drawn later** isn't part of it. It restarts.

## What still restarts

Joins: a component that reads from a topic or queue, with its connections. It may call or send to what's there, also to a
service nobody called before (tried, equal to the "down" run). Everything else restarts:

- removing or reconnecting anything; changing a stencil, a connection or the planning revision;
- a new source of traffic, or a component that an existing service would call or send to: that changes how the service
  works while it has work in hand (`waits`, its threads);
- a new component with a cache: cache limits are shared out between all of them;
- a connection drawn later between components that are in the run (see step 3).

Two sentences, and no new control. When something is removed or changed: the one of today, "The diagram changed, so the
simulation restarted." When something was added that can't join, a second one follows: "Only something that reads from a
topic or queue can join a run." When it joins: today's "Added a consumer of Orders.", with Undo.

## Hot keys

Its plan (`docs/research/hot-keys.md` on the branch `hot-keys`, no code there yet) changes the same places: `Group`, `publish`, `connectNodes`, `assignReplicas`. **Its first step should land first.** It
changes what a group **is**, and this feature only makes groups and moves messages into them. The other way round, hot
keys would have to rewrite code that is new.

What hot keys should leave open:

- give a message its partition number **before** `publish` returns for "nobody reads it", so kept messages have one;
- put a message into a group's lines in one function, which the move of the kept messages can call as well;
- make a group in one function, with its lines made when needed.

What this feature must leave open: no second copy of those functions, and new members only through `assignReplicas`, which
is where hot keys deals out partitions again. Then a reader added to a hot topic needs one more test, and no more code.

If hot keys takes longer, step 1 can go first. It touches about 90 lines of the engine, and hot keys then moves the three
functions itself.

## Cost

Gzip, from production builds of the prototype and master:

| What      | Limit     | Master    | Prototype | My guess for all three steps |
| --------- | --------- | --------- | --------- | ---------------------------- |
| Live      | 126,300 B | 121,912 B | +643 B    | +1.8 to 2.5 kB               |
| Canvas    | 363,600 B | 361,556 B | +17 B     | under 100 B                  |
| Skill zip | 828,856 B | 826,289 B | +689 B    | near 0, see below            |

Master's zip size is the one in its [release note](../release-notes/2027-01-01-skill-zip-room.md); the +689 B is the
difference between two zips built the same way.

**The zip is the tight one.** 2,567 B are free, and hot keys expects to use 1.5 to 2.5 kB. Nothing in the zip can add to a
running diagram, so `extend` goes behind a build constant, as `LUCK` does (`src/sim/luck.ts`), and the viewer and the
skill's scripts are built without it. That isn't measured yet: it's the first thing step 1 checks. Hot keys keeps the room.

Time: an addition compiles the topology once, as today's restart does. A long queue is moved in one go; step 1
measures it with 100,000 kept messages.

## Steps

**PR 1: Free play.** The engine's `extend`, the control, the rename, the dot scale, Undo, the two sentences. Saved simulations
and shared runs restart as today. This is the goal as written.

- **The independent check** is the one above: the added reader against the same reader, **down until T**. It's fair because
  that run uses none of the new code: groups, lag and recovery exist already. (An idle, disconnected copy isn't: its
  connections would have to be added by the same new code.) With random designs, over brokers, settings and dot sizes.
- Where "down until T" isn't the same thing (autoscaling runs from the start; a **new** group beside an existing one), a plain
  count: what the group got = what the topic kept + what was published since. Published = waiting + under way +
  finished + given up, every second. Also with `resourceInvariants.ts` and `resilienceInvariants.ts` on.
- A run without additions: goldens and random draws unchanged. Same seed, same controls: same digest.
- Undo, then play: the same digest as a run that never had it. Redo: the same as the first time.
- A refused addition (the replica budget) changes nothing: same digest before and after.
- A trace of a kept message opens again and ends at the consumer.
- E2E: let the topic fill, press the button, type a name, see the clock go on and the number fall. And Undo. The tutorial
  about a growing backlog and `docs/SIMULATION.md` say "the run restarts": both change. UX review.

**PR 2: saved simulations.** Seeking on both sides, "Joins at 0:42", the log that keeps an addition, the whole diagram for the
story, reports, slow calls and size limits.

- Seek to before, to after, back and forth in random order: each time the digest of an undisturbed run at that moment.
- The same when all checkpoints were dropped and the run is played from its start.
- `storyAgrees.test.ts` with additions: its second judge lists components by itself.
- For every row of the table above, a test that it works or falls back as written.

**PR 3: together.** `extend` in shared runs, for followers and people who join late, and a new driver. Then **a connection drawn
later** from a component that was added, for example to its database, if it can be shown to be right.

- Two controllers over the test channel: the same digest every 5 s, also when the document arrives before the op, after it,
  and when somebody joins after the addition.

## Is a smaller version enough?

**PR 1 is the smaller version, and gives most of the value.** I'd look at how it's used before starting PR 3, and PR 2 is worth
it mainly because a restart in one kind of run and not in the other is a surprise.

**"Only a further consumer on an existing topic" would give the least.** More replicas do that already, without a restart. And a
second consumer that is simply connected to a topic gets a **group of its own**, a copy of every message. Measured: the
first group's lag went on growing, 674 to 1,751 in 30 s. That's right, and a lesson of its own, but it isn't help.

## Risks

1. **Something forgotten in the engine.** A part that `load` sets up and `extend` doesn't shows up only in rare designs. The
   comparison with random designs is the guard. A new part of `load` needs a line in `extend`; a test that adds a
   component and compares its fields with a freshly loaded one says so.
2. **The name field.** People type for seconds while the run goes on. If one edit in that time restarts it, the feature is gone.
   The e2e test types slowly.
3. **The next thing people do is draw the consumer's line to a database.** Until PR 3 that restarts the run. I found no exact
   comparison for it: a cut connection isn't the same as none. It may have to stay a restart.
4. **Seeking** has many paths (checkpoint, from the start, in slices, redirected, queued). An addition that waits for its time is
   new to all of them. That's why it's a step of its own.

## Sentences that could mislead a learner

| Not                                              | But                                                                                                                                                |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| "A new consumer reads everything the topic kept" | Only if its group starts at the **earliest** message. Kafka's own default is the latest. The app shows the first, and the docs must say so         |
| "A second group gets the old messages too"       | In the app it gets what is published from now on: the engine doesn't keep what others have read                                                    |
| "Adding a consumer clears the backlog"           | Only if it does more per second than comes in. The default one does 16/s. At 30/s the backlog goes on growing, and Live says that it can't keep up |
