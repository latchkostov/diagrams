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
- **Copies for monitoring**, and copies on a topic nobody reads, are beside the way. What only leads to monitoring is
  part of it: the job that fills a dashboard, and the topic only that job reads. A topic that is all a message goes to
  is where it ends, also when only monitoring reads it.
- **A store** counts even when a change feed carries on from it: the order is kept, and the search index is an end of
  its own. A store that answers a job counts too when the job then passes work on, whether or not the plan has callers
  wait.
- **In a loop** messages never leave there's no last component, so each time round counts. Where some do leave, they
  arrive there.

The percentage: each message is compared with itself, how often it arrived with nothing down and with the component
down. What they're short of, added up, is a share of what normally arrives in 10 seconds. A gateway that fails over needs
no rule of its own: the message still arrived. A component whose messages aren't on the way to any end (a dead-letter
queue, a side topic) has no honest percentage: its row says **no share** and why, and still counts what was lost.

### The same luck in both runs

Failures, shares of traffic, routes, work times, cached items and a load balancer's turns are random. Played twice, two
runs differ by luck alone. So a sweep draws each of these from the message itself: its number, the place, and how many
times it was decided there before (`src/checks/commonLuck.ts`). The same message has the same luck in both runs,
whatever happens to the others, and what differs is the outage's doing. The engine takes this as an option, off
everywhere else, so no other run changes. **Play this outage** in Live is such a run, with luck of its own, so its counts
can differ a little from the row's.

Two things are left, and neither is luck:

- **One second.** A message less than a second later than normal is on time. A run ends with some still on their way, and
  a queue that has caught up hands them out a few milliseconds sooner or later than it would have.
- **One in the place of another.** Where the normal run already loses, turns away or holds up messages, an outage also
  changes _which_ get through. Messages of the same source, type and route are the same to whoever sent them, so one
  that normally doesn't get through and now does is taken off what its own kind is short of. Without this, an outage in
  **Cache stampede** that leaves as many requests answered as before reads as 82% missing. It never happens where the
  normal run gets everything through, and never between kinds.

Lost, dead-lettered and turned-away messages are counted per component, over its own normal run.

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
- A row's percentage is read out as a sentence ("95% of the traffic didn't arrive").
- Showcase: **Outbox and saga checkout**. The Outbox relay takes 95% of the traffic with it; the Checkout saga, in the
  middle of the drawing, loses nothing. Every state is in the Lab under **What breaks first**.

### Sizes

Gzip bytes in the production build, against master at e86db229:

| Part                    |  Before |   After |   Limit |
| ----------------------- | ------: | ------: | ------: |
| Startup                 | 164,608 | 164,622 | 177,000 |
| Opening the canvas      | 370,173 | 370,228 | 370,712 |
| Opening Live            | 126,374 | 126,759 | 128,856 |
| Checks card (on demand) |   9,166 |  13,995 |       – |
| Sweep client (on click) |       – |     681 |       – |
| Sweep worker (on click) |       – | 135,075 |       – |

The canvas pays 55 bytes, for handing Live a draft and for Esc and edits reaching the sweep. Live pays 385, for the
engine's option. The text is in the lazy `checks` catalogue.

### Timings

On a 32-thread desktop that other work was sharing (Black Friday on the production build):

| Diagram                                    | Components | One worker | Three, in Chromium |
| ------------------------------------------ | ---------: | ---------: | -----------------: |
| Outbox and saga checkout (18 nodes)        |         15 |      0.4 s |                  – |
| Black Friday commerce (60, largest public) |         47 |    45–57 s |            10–11 s |
| Generated, 300 nodes                       |        235 |       31 s |               11 s |

These are from the version before messages were compared one by one. Timed side by side on the same desktop, busier by
then, Black Friday took 14.2, 14.3 and 20.2 s before and 16.7, 14.6 and 30.0 s after in Chromium; one worker took 41 s.

A computer with fewer than six threads gets one worker, so these two large diagrams can run out of time there. The
result then says so.

### Limits of the answer

- It simulates the diagram: a fallback the diagram doesn't show isn't credited.
- Shares still move a little with the seed, as the traffic itself does: over 10 seeds, 5 points or less for nearly every
  component of the public examples. Where the normal run collapses by itself, the moment it does decides the numbers: in
  **Cache stampede** they move by up to 70 points.
- Counts are messages, copies and retries, so more can be lost than were sent.
- Ends count by message, so a chatty one weighs more than a rare one: a busy log feed can outrank a small checkout.
- Where the normal run collapses by itself, an outage that takes load off can cost little: in **Cache stampede** the crowd
  the Product API turns away would mostly have been lost anyway.
