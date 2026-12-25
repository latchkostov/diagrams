## What breaks first

A design review's first question is "what if X goes down?". The Checks card now answers it for every component: each is
taken down in turn, in the background, and the outages are listed worst first. Nothing has to be set up.

### The order

1. The share of the traffic that didn't arrive: the larger first.
2. Then more messages lost.
3. Then the slower recovery; not recovered by the end is slowest.
4. Then the diagram's reading order.

Shares compare as whole percentages, as the card shows them ("under 1%" below one), so no row sits above another for a
difference nobody can see. A row without a share sorts with the smallest.

An outage does lasting harm when messages were lost, dead-lettered, turned away by a limit or still held up at the end,
when at least 1% didn't arrive, or when a saved expectation that held no longer does. The rest are named under
**Nothing lost, and caught up by the end**. Traffic that only arrived late behind a queue is there: that's what the
queue is for. "Held up at the end", "not back to normal" and that list are one question with one answer.

### What "didn't arrive" means

**A message has arrived when a store has it, or when the last component on its way has handled it. A request whose
caller waits has arrived when that caller has its answer, from a cache or not.** From that:

- **Dead letters** haven't arrived, whatever reads the dead-letter queue, unless something sends them back.
- **An answer from a fallback** has arrived, and what was dropped below that call isn't lost: the same meaning of "lost"
  as the run result and the drill report. So a component whose callers have a fallback ranks below one whose callers
  don't. The card doesn't hide that something was missing: the row says who answered and how many requests that
  completed, and a component that costs nothing else is listed under **Nothing lost, but some answers came from a
  fallback**, not among the harmless ones. In **A page without its reviews**, Reviews takes 100% of the pages with it
  without a fallback and 0% with one; the Catalogue, which no fallback covers, takes 100% either way.
- **Copies for monitoring**, and copies on a topic nobody reads, are beside the way. What only leads to monitoring is
  part of it: the job that fills a dashboard, and the topic only that job reads. A topic that is all a message goes to
  is where it ends, also when only monitoring reads it.
- **A store** counts even when a change feed carries on from it: the order is kept, and the search index is an end of
  its own. A store that answers a job counts too when the job then passes work on, whether or not the plan has callers
  wait.
- **In a loop** messages never leave there's no last component, so each time round counts. Where some do leave, they
  arrive there.

**The percentage: of the messages that would have got to the component while it was down, how much of what they normally
deliver didn't arrive. Each kind of message has its own answer, which counts for as much as that kind normally delivers;
what others lose (in a cascade, or because they come by a second time) is added, up to all of the kind.**

So a branch that takes 60% of the traffic reads 60%, whether the way there takes 10 ms or 20 s and whether the traffic is
steady, climbs or comes in a burst. A kind is a source, type and route, and whatever a share, a weight or a rule decided
about the message. Which of several equal targets a load balancer picked isn't part of it: one of three equal servers is
a third of its kind, also when one is much slower. A message has got to a component as soon as it is inside, and no
longer can when no copy is left on the way there; at the end some still might, so the parts are worked out by the time
since each message was sent, out of those sent early enough to tell. A message that never comes is **held up** only if a
copy still on its way can get there; otherwise it's lost.

A gateway that fails over needs no rule of its own: the message still arrived. A component whose messages aren't on the
way to any end (a dead-letter queue, a side topic) has no honest percentage: its row says **no share** and why, and
still counts what was lost.

### The same luck in both runs

Failures, shares of traffic, routes, work times, cached items and turns are random. Played twice, two runs differ by luck
alone. So a sweep draws each of these from the message itself: its number, which copy of it this is, the place, and how
many times it was decided there before (`src/checks/commonLuck.ts`). The same message has the same luck in both runs,
whatever happens to the others, and what differs is the outage's doing.

No cursor, credit or running stream that messages share decides for any of them:

- **Turns**, at a load balancer and between consumers of one queue, are dealt in blocks of 60 messages (63 for seven targets,
  so that each gets as many), evenly over the targets, in an order shuffled for each block and place. (A step of a fixed size per message, even an irrational one of
  its own for each balancer, still starved a target in 12 to 60 of 3,000 random diagrams with two balancers in a row.
  Shuffled blocks starved none, and one in 3,000 with three.)
- **A cache's shared and background fetches** have luck by the item and the second. Where a rule is too large to tell
  items apart, it's by the message that started the fetch. What a fetch loses is never counted for a message.
- **Copies** that meet again have luck by the way they took, so one keeps its own when the other is missing.

The engine takes this as an option, off everywhere else, so no other run changes. The build leaves it out of what Live
and the other workers download (`src/sim/luck.ts`): only the sweep's own worker has it.

**One run.** The result is one run, and **Play this outage** in Live is another, with luck of its own. A system near its
limit can rank differently in each, and the card says so under **How it's worked out**.

Three things are left, and none is luck:

- **Held up at the end** is what waits then and normally had arrived, less what normally waits and now had arrived, by
  kind and by where it's going. There is no threshold: two messages that changed places cancel out, one more waiting
  counts as one, and the share moves as smoothly as the traffic does.
- **Back to normal** is a yes or no, and does have a tolerance, which changes neither the share nor the count. While the
  run goes on, a message less than a second later than normal is on time. At the end, fewer held up than 1% of the
  messages sent in those 10 s, none of them a second late, is back to normal, and the row doesn't mention them.
- **One in the place of another.** Where the normal run already loses, turns away or holds up messages, an outage also
  changes _which_ get through. Messages of a kind are the same to whoever sent them, so one that normally doesn't get
  through and now does makes up for one of its kind that no longer does, once. One that is only sooner makes up only for
  one that is only later. Without this, an outage in **Cache stampede** that leaves as many requests answered as before
  reads as 82% missing. It never happens where the normal run gets everything through, and never between kinds.

Lost, dead-lettered and turned-away messages are counted per component, over its own normal run.

**Checked against ordinary runs.** `src/checks/outageSweep.heavy.test.ts` plays twelve small diagrams at least 60 times
with nothing down and as often per outage, each time with other luck and only counting what arrives. The sweep's shares
must be what these runs lose on average, to within 1.5 points and four standard errors. It also raises the traffic from
50% to 115% of a worker's capacity by one per cent at a time: the share never moves by more than the added messages.

Rejected:

- **Allowances for chance**, for the whole diagram (the first version) or per component (the second). Two runs with
  different luck need a rule for what luck could explain, and each rule hid something real or invented something: 30% of
  the writes said "under 5%", and one route's total loss moved between 2% and 13% with the seed.
- **Ends as "sends it nowhere else".** A monitoring link, a change feed or a loop then hid the main path, and behind a
  cache only the origin counted, though the cache answers most requests.
- **A score.** Weighting loss, recovery and callers into one number can't be explained in a review.
- **Messages lost first.** Every retry and copy counts, so a component whose callers retry would outrank one that stops
  the same traffic. A slow worker that never catches up loses nothing and would come last.
- **Share during the outage.** It puts a worker behind a queue near the top although nothing was lost.

### Decisions

- **Traffic.** The rates on the diagram by default, as Live's free play sends them. With saved simulations, a picker
  appears next to the result. When no source sends anything, the first simulation is used. A simulation's own outages,
  notes and traces are left out, and the line under the status says so.
- **When.** Down 5 s after the traffic starts, for 10 s, then 15 s to recover. In a saved simulation it's the busiest
  10 s after that point; short traffic starts a quarter of the way in, and a burst sent all at once meets the outage.
  Down from 35 s at the latest: traffic that starts later than 45 s says it can't be tried. A run lasts 30 s, or as long as the saved
  simulation up to a minute. Past a minute, end-of-run expectations aren't judged.
- **Which components.** Everything messages reach, except sources, clients and monitoring. Components no message can reach
  are named as not tried. So are those too few reach to show up: at 1 sampled message for 10 real ones, 0.2 a second
  is less than one in a whole run. A scale of their own would show them, but the row's **Play this outage** would then
  play something else, and their share would round to nothing. The busiest go first, so a sweep that ends early has tried
  those that matter most.
- **Limits.** 60 s of wall time, a minute of simulated time per run, and Run simulations' limit on starting work. There
  is no node limit. Up to three workers share the components, each with its own baseline; the numbers are the same
  however they're shared. Stop, an edit and closing the card end the workers at once. A worker that finds the traffic
  too big ends alone: the others go on, and the result says it isn't complete.
- **No main-thread version.** Run simulations has one for browsers without workers. A sweep is dozens of runs, so it
  says it can't play them instead.
- **Partial results.** Kept, headed "this ranking isn't complete", with the components that weren't tried.
- **After an edit.** The result stays, marked as from before the last edit, with Play off. Undo makes it current. Moving
  things, or saving a played outage, doesn't mark it. The card reads the diagram itself, shortly after each edit and
  when Run is pressed, so it never depends on when the checks last caught up.
- **Play.** Live gets the very simulation the sweep played, as an unsaved draft, through the palette's existing queue
  for starting a run. Its id is new in the diagram, so saving it never replaces one saved earlier. The document and Undo aren't touched until someone saves it in Live.

### UX review

- One quiet link under Run simulations; nothing new on the canvas or top bar. It isn't shown until a check has run.
- The worst outage opens by itself. The others are one line each, with the percentage under a heading that says what it
  is.
- One line states the assumption and that it's the diagram being simulated, not the real system. How it's worked out is
  folded at the end.
- One button changes from **What breaks first?** to **Stop** to **Run again**, so keyboard focus stays put. Esc stops
  first, then closes the card. Arrow keys, Home and End move between rows. Progress is announced politely.
- With a result the whole card scrolls as one, so the findings and the footer are always in reach: on a phone, and at
  1280 × 720 with Run simulations open above it.
- Esc on the canvas stops the sweep before it closes the card, as it does Run simulations.
- "Callers hit" is the drill report's wording and rule, over the normal run. It names six, "and N more", and only
  callers that had something to send.
- When the traffic loses messages with nothing down, one muted line above the list says so. Without it, a small share
  beside thousands of lost messages looks broken.
- When messages pile up with nothing down, that line says instead that the percentages are rough. Whether some are lost
  too is then left to **How it's worked out**: two lines that both say "this system is in trouble" are one too many.
- A row's percentage is read out as a sentence ("93% of the traffic didn't arrive").
- Showcase: **Outbox and saga checkout**. The Outbox relay takes 93% of the traffic with it; the Checkout saga, in the
  middle of the drawing, loses nothing. Every state is in the Lab under **What breaks first**.

### Sizes

Gzip bytes in the production build, against master at 658070a9:

| Part                    |  Before |   After |   Limit |
| ----------------------- | ------: | ------: | ------: |
| Startup                 | 164,720 | 164,718 | 177,000 |
| Opening the canvas      | 370,278 | 370,308 | 370,712 |
| Opening Live            | 128,796 | 128,814 | 128,856 |
| Checks card (on demand) |   9,166 |  14,175 |       – |
| Sweep client (on click) |       – |     679 |       – |
| Sweep worker (on click) |       – | 138,943 |       – |

The canvas pays for handing Live a draft and for Esc and edits reaching the sweep. Live pays 18 bytes: the engine passes
the message along where it works out how long the work takes. Everything else about luck is left out of that build, and a
test checks it. The text is in the lazy `checks` catalogue.

### Timings

On a 32-thread desktop that other work was sharing (Black Friday on the production build):

| Diagram                                    | Components | One worker | Three, in Chromium |
| ------------------------------------------ | ---------: | ---------: | -----------------: |
| Outbox and saga checkout (18 nodes)        |         15 |      0.4 s |                  – |
| Black Friday commerce (60, largest public) |         47 |    45–57 s |            10–11 s |
| Generated, 300 nodes                       |        235 |       31 s |               11 s |

These are from the version before messages were compared one by one. Since then a sweep takes a few percent longer: six
of Black Friday's outages took 6.1–6.7 s before and 6.6–7.5 s after, side by side. A worker keeps about 11 MB of the run
with nothing down, where it kept 65 MB when it held on to that run's engine.

A computer with fewer than six threads gets one worker, so these two large diagrams can run out of time there. The
result then says so.

### Limits of the answer

- It simulates the diagram: a fallback the diagram doesn't show isn't credited. A call that a limit turned away counts
  as turned away also when a fallback then answered.
- Shares still move a little with the seed, as the traffic itself does: over 10 seeds, 5 points or less for 229 of the
  235 components measured in 27 public examples, and up to 11 for three more. Where the normal run collapses by itself,
  the moment it does decides the numbers: in **Cache stampede** all three components move by 49 to 75 points.
- Where the normal run falls ever further behind, shares can be far off what is missing in this run, both ways: a message
  counts for what it would deliver in the end, and the outage meets only the few that got there in time. In
  **Serverless burst buffer**, where each outage costs 16 to 22 of the 110 arrivals, they read from 27% to 77%. The card
  says so above the list: "With nothing down, messages already come in faster than they're handled, so these percentages
  are rough." It goes by what waits at each component in the last 15 s of the normal run, in three parts of 5 s: more in
  each than in the one before, and in all over 10% of what a queue took in, or a worker handled, meanwhile and over 3 messages. A worker shows it in
  almost no run up to its capacity and in nearly all from 10% over it (at 20 messages a second or more). A queue that works
  off a burst doesn't, and neither does one nobody reads or one that only feeds monitoring.
- What doesn't get to the end of a very long path within the run can't be seen missing: a store 20 s behind the
  component that feeds it may read 0%, while that component reads its real share.
- Counts are messages, copies and retries, so more can be lost than were sent.
- Ends count by message, so a chatty one weighs more than a rare one: a busy log feed can outrank a small checkout.
- Where the normal run collapses by itself, an outage that takes load off can cost little: in **Cache stampede** the crowd
  the Product API turns away would mostly have been lost anyway.
