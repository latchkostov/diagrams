## What breaks first

A design review's first question is "what if X goes down?". The Checks card now answers it for every component: each is
taken down in turn, in the background, and the outages are listed worst first. Nothing has to be set up.

### The order

1. The share of the traffic that didn't arrive: the larger first.
2. Then more messages lost.
3. Then the slower recovery; not recovered by the end is slowest.
4. Then the diagram's reading order.

Traffic has arrived when it reaches a component that sends it nowhere else. Monitoring and dead-letter queues don't
count as arriving. The share is what was still missing when the run ended, against a normal 10 seconds of traffic.
Shares compare as whole percentages, and everything under 5% is the same, so no row sits above another for a difference
nobody can see.

Every number is on top of the same run with nothing down. Where that run already loses messages, a difference smaller
than chance would make (three times the square root of the count) isn't blamed on the outage. Where it loses none, one
lost message counts.

An outage does lasting harm when messages were lost, dead-lettered or still held up at the end, or when a saved
expectation that held no longer does. The rest are named under **Nothing lost, and caught up by the end**. Traffic that
only arrived late behind a queue is there: that's what the queue is for.

Rejected:

- **A score.** Weighting loss, recovery and callers into one number can't be explained in a review.
- **Messages lost first.** Every retry and copy counts, so a component whose callers retry would outrank one that stops
  the same traffic. A slow worker that never catches up loses nothing and would come last.
- **Share during the outage.** It puts a worker behind a queue near the top although nothing was lost.

### Decisions

- **Traffic.** The rates on the diagram by default, as Live's free play sends them. With saved simulations, a picker
  appears next to the result. When no source sends anything, the first simulation is used. A simulation's own outages,
  notes and traces are left out, and the line under the status says so.
- **When.** Down 5 s after the traffic starts, for 10 s, then 15 s to recover. In a saved simulation it's the busiest
  10 s after that point; short traffic starts a quarter of the way in. A run lasts 30 s, or as long as the saved
  simulation up to a minute. Past a minute, end-of-run expectations aren't judged.
- **Which components.** Everything messages reach, except sources, clients and monitoring. Components no message reaches
  are named as not tried. The busiest go first, so a sweep that ends early has tried those that matter most.
- **Limits.** 60 s of wall time, a minute of simulated time per run, and Run simulations' limit on starting work. There
  is no node limit. Up to three workers share the components, each with its own baseline; the numbers are the same
  however they're shared. Stop, an edit and closing the card end the workers at once.
- **No main-thread version.** Run simulations has one for browsers without workers. A sweep is dozens of runs, so it
  says it can't play them instead.
- **Partial results.** Kept, headed "this ranking isn't complete", with the components that weren't tried.
- **After an edit.** The result stays, marked as from before the last edit, with Play off. Undo makes it current. Moving
  things, or saving a played outage, doesn't mark it.
- **Play.** Live gets the very simulation the sweep played, as an unsaved draft, through the palette's existing queue
  for starting a run. The document and Undo aren't touched until someone saves it in Live.

### UX review

- One quiet link under Run simulations; nothing new on the canvas or top bar. It isn't shown until a check has run.
- The worst outage opens by itself. The others are one line each, with the percentage under a heading that says what it
  is.
- One line states the assumption and that it's the diagram being simulated, not the real system. How it's worked out is
  folded at the end.
- One button changes from **What breaks first?** to **Stop** to **Run again**, so keyboard focus stays put. Esc stops
  first, then closes the card. Arrow keys, Home and End move between rows. Progress is announced politely.
- "Callers hit" is the drill report's wording, and the callers come from the drill report's own recorder.
- Showcase: **Outbox and saga checkout**. The Outbox relay takes 100% of the traffic with it; the Checkout saga, in the
  middle of the drawing, loses nothing. Every state is in the Lab under **What breaks first**.

### Sizes

Gzip bytes in the production build, against master at 73282ab8:

| Part                    |  Before |   After |   Limit |
| ----------------------- | ------: | ------: | ------: |
| Startup                 | 164,629 | 164,635 | 177,000 |
| Opening the canvas      | 370,554 | 370,571 | 370,712 |
| Opening Live            | 126,350 | 126,347 | 128,856 |
| Checks card (on demand) |   9,168 |  13,260 |       – |
| Sweep client (on click) |       – |     697 |       – |
| Sweep worker (on click) |       – | 132,742 |       – |

The canvas pays 17 bytes, for handing Live a draft. The text is in the lazy `checks` catalogue.

### Timings

On a 32-thread desktop that other work was sharing:

| Diagram                                    | Components | One worker | Three, in Chromium |
| ------------------------------------------ | ---------: | ---------: | -----------------: |
| Outbox and saga checkout (18 nodes)        |         15 |      0.4 s |                  – |
| Black Friday commerce (60, largest public) |         47 |       58 s |            11–17 s |
| Generated, 300 nodes                       |        235 |       75 s |               14 s |

A computer with fewer than six threads gets one worker, so these two large diagrams can run out of time there. The
result then says so.

### Limits of the answer

- It simulates the diagram: a fallback the diagram doesn't show isn't credited.
- Single messages of difference between equal shares can swap neighbours.
- Counts are messages, copies and retries, so more can be lost than were sent.
