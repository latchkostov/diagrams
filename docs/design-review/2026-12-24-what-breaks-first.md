## What breaks first

A design review's first question is "what if X goes down?". The Checks card now answers it for every component: each is
taken down in turn, in the background, and the outages are listed worst first. Nothing has to be set up.

### The order

1. The share of the traffic that didn't arrive: the larger first.
2. Then more messages lost.
3. Then the slower recovery; not recovered by the end is slowest.
4. Then the diagram's reading order.

Shares compare as whole percentages, and everything under 5% is the same, so no row sits above another for a difference
nobody can see. A row without a share sorts with those.

An outage does lasting harm when messages were lost, dead-lettered, turned away by a rate limit or still held up at the
end, when at least 5% didn't arrive, or when a saved expectation that held no longer does. The rest are named under **Nothing lost, and caught up by the end**. Traffic that
only arrived late behind a queue is there: that's what the queue is for.

### What "didn't arrive" means

**A message has arrived when a store has it, or when the last component on its way has handled it. A request whose
caller waits has arrived when that caller has its answer, from a cache or not.** From that:

- **Dead letters** haven't arrived, whatever reads the dead-letter queue, unless something sends them back.
- **Copies for monitoring**, and copies on a topic nobody reads, are beside the way. A topic that is all a message goes
  to is where it ends.
- **A store** counts even when a change feed carries on from it: the order is kept, and the search index is an end of
  its own.
- **In a loop** messages never leave there's no last component, so each time round counts. Where some do leave, they
  arrive there.
- **Stand-ins** are one end: the targets of a load balancer, consumers sharing a queue, a cache and its origin. What
  moved to another of them arrived.

The percentage: each end is compared with its own normal run. What it's short of, at most a normal 10 seconds of it, is
added up over all ends, as a share of a normal 10 seconds at all of them. A gain at one end never hides a loss at
another. Everything an outage can reach is compared, also callers of something it shares: a queue that catches up can
flood an API others wait for. A component whose messages aren't on the way to any end (a dead-letter queue, a side topic) has no honest
percentage: its row says **no share** and why, and still counts what was lost.

### What is luck

Every count is compared component by component with the same traffic with nothing down.

- What a component loses _because it is down_ is never luck: one message counts.
- Other differences count when they are larger than chance would make them there: four standard deviations of what comes
  down to chance at that component. That is its failure rate, random shares of traffic on the way, and a queue whose
  reader fails as often as it may try. Where nothing is random, one message counts.
- Where everything has to come by the component, a shortfall within luck still counts up to the share it harmed.
- A queue is held up when it's longer than in the normal run at that moment by over 5% of what it handles in 10 seconds
  itself, or by more than uneven work times explain.

Rejected:

- **One allowance for the whole diagram** (the first version). A busy path that fails half its requests hid the total
  loss of a small one, and luck there moved a component it can't reach.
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
- **Which components.** Everything messages reach, except sources, clients and monitoring. Components no message reaches
  are named as not tried. The busiest go first, so a sweep that ends early has tried those that matter most.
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
- "Callers hit" is the drill report's wording, and the callers come from the drill report's own recorder. It names six,
  "and N more", and only callers that had something to send.
- A row's percentage is read out as a sentence ("87% of the traffic didn't arrive").
- Showcase: **Outbox and saga checkout**. The Outbox relay takes 87% of the traffic with it; the Checkout saga, in the
  middle of the drawing, loses nothing. Every state is in the Lab under **What breaks first**.

### Sizes

Gzip bytes in the production build, against master at 73282ab8:

| Part                    |  Before |   After |   Limit |
| ----------------------- | ------: | ------: | ------: |
| Startup                 | 164,629 | 164,617 | 177,000 |
| Opening the canvas      | 370,554 | 370,611 | 370,712 |
| Opening Live            | 126,350 | 126,412 | 128,856 |
| Checks card (on demand) |   9,168 |  13,792 |       – |
| Sweep client (on click) |       – |     680 |       – |
| Sweep worker (on click) |       – | 134,591 |       – |

The canvas pays 57 bytes, for handing Live a draft and for Esc and edits reaching the sweep. The text is in the lazy `checks` catalogue.

### Timings

On a 32-thread desktop that other work was sharing (Black Friday on the production build):

| Diagram                                    | Components | One worker | Three, in Chromium |
| ------------------------------------------ | ---------: | ---------: | -----------------: |
| Outbox and saga checkout (18 nodes)        |         15 |      0.4 s |                  – |
| Black Friday commerce (60, largest public) |         47 |    45–57 s |            10–11 s |
| Generated, 300 nodes                       |        235 |       31 s |               11 s |

A computer with fewer than six threads gets one worker, so these two large diagrams can run out of time there. The
result then says so.

### Limits of the answer

- It simulates the diagram: a fallback the diagram doesn't show isn't credited.
- Single messages of difference between equal shares can swap neighbours.
- Counts are messages, copies and retries, so more can be lost than were sent.
- Ends count by message, so a chatty one weighs more than a rare one: a busy log feed can outrank a small checkout.
- Where the normal run collapses by itself, an outage that takes load off can cost little. In **Cache stampede** the
  Product API is under 5% with thousands of requests lost, because the crowd it turns away would have been lost anyway.
