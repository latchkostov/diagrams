# Next round of features: proposal

Written 2026-12-31 on master `e33befe5`, for the owner to accept, reorder or cut. Nothing here is decided. It follows the
list of 2026-12-25 in the [roadmap](../ROADMAP.md), whose last item is in review (#572).

**In short.** The app is strong once a system runs. It is weakest just before that, and just after something breaks.
A diagram you draw or import goes Live with nothing moving. What breaks first? says what hurts, but not what would help.
The list starts with those two.

## The list

| #   | Feature                         | Mostly for        | Size |
| --- | ------------------------------- | ----------------- | ---- |
| 1   | Live moves on any diagram       | New visitors      | S    |
| 2   | What would help?                | Design reviews    | L    |
| 3   | How much can it take?           | Design reviews    | M    |
| 4   | On-call practice                | Learners, on-call | M    |
| 5   | Drill sheet                     | On-call           | S–M  |
| 6   | The story of a run              | Learners          | M    |
| 7   | Open a Mermaid sequence diagram | Design reviews    | M    |
| 8   | Hot keys                        | Learners          | L    |

S is a contained addition, M touches several surfaces, L needs a plan of its own first. These are judgements.

## What I saw in the app

I ran the development build in Chromium at 1440 × 900, and looked at the start card at 390 × 800. This is one person
playing three roles with a script, not a study with users.

**Drawing a system for a design review**

- I pasted a six-box Mermaid flowchart. It was detected, laid out and given icons. Then I pressed Live: **0 in flight**,
  and "Nothing is sending traffic yet. Right-click a node (or press Shift+F10) and choose Inject to send a request, or
  add a traffic source." A blank canvas with two stencils ended the same way.
- On that diagram, What breaks first? said "No messages to lose yet". So both main features are shut until somebody
  knows to add a source.
- Inputs already has the cure, a button that adds traffic in front of a component. The message doesn't mention it.
- "Web app" became Azure App Service and "API gateway" became Amazon API Gateway. Nothing in the text named a vendor.
- A Mermaid sequence diagram, and lines such as `Web -> API -> Postgres`, were "Unrecognised format".

**Learning distributed systems**

- From the start card to an example with messages moving took two clicks, about 7 seconds with my script's own waits.
  This path is good.
- The main button is a three-minute tutorial about finding your way around. The first thing a learner does is not Live.
- The Kafka example's outage has clear captions ("Messages wait in orders.created.v1 until it's back"). They were
  written by hand. A run of your own has numbers, an event log and a drill report, but no account of cause and effect.
- All six challenges tell you what is broken. None asks you to find it.

**Preparing for a failure, on call**

- What breaks first? took down 11 components and ranked them, with a picture on the canvas. It is the best thing here
  for this person.
- The open row stops at what was lost, who was hit and the recovery time. Its only action is **Play this outage**.
- Ctrl+K finds nothing for "incident" or "runbook". To prepare a drill you copy the findings into another document.

## What others shipped, and what people ask for

**Facts**, read on 2026-12-31. Features are as their makers describe them; I didn't test them.

- [Breakscale](https://github.com/xevrion/breakscale), created in August, has about 2,700 GitHub stars. It runs in the
  browser, in VS Code and as an MCP server.
- [loadsketch](https://github.com/minchenlee/loadsketch), created in November, has about 150. Its README describes
  **Find limit**, **Why it happened**, **Find a fix** (one change at a time, ranked) and eight on-call incidents with a
  hidden fault.
- [Peakload](https://peakload.dev) opens with a free incident: "Can you stop this Black Friday outage?"
- [PaperDraw](https://paperdraw.dev/) says new visitors get a connected example, ready to run.
- Breakscale's users asked for [suggested solutions](https://github.com/xevrion/breakscale/issues/23),
  [a brief to design against](https://github.com/xevrion/breakscale/issues/27),
  [an explanation of why more consumers don't help](https://github.com/xevrion/breakscale/issues/142) and
  [a passed challenge as a link](https://github.com/xevrion/breakscale/issues/152).
- AWS advises [regular game days](https://docs.aws.amazon.com/wellarchitected/latest/framework/rel12-bp05.html), and
  [a steady state and a hypothesis](https://docs.aws.amazon.com/wellarchitected/latest/framework/rel12-bp04.html)
  before a fault is injected. The GOV.UK PaaS team
  [rehearsed incidents](https://technology.blog.gov.uk/2021/03/04/wheel-of-misfortune-incident-rehearsal-for-gov-uk-paas/)
  without building a full simulation environment.
- "Show HN" posts for these simulators mostly got between 1 and 5 points.

**My judgement**

- Animated traffic no longer sets a tool apart. Explaining a failure and testing a fix is where the newer tools compete.
- Our lead is real diagrams: imports, traces, brokers that behave like their vendors, load tests and private files.
  Each feature below should work on the person's own diagram, not only on a prepared one.
- Requests on one competitor's tracker are weak evidence of demand. The low Hacker News scores are a warning too: a
  better simulator doesn't bring visitors by itself.

## The proposals

### 1. Live moves on any diagram

**Problem.** A new visitor brings a diagram, presses Live and sees nothing. This is the moment the app has to win.

**What you see.** The message becomes an offer: **Nothing is sending traffic yet. [Send traffic into Web app]**. One press
adds a visible source in front of it, at the normal default rate, and messages move. One Undo removes it. If several
components could be the entrance, it offers up to three. What breaks first? makes the same offer.

**Builds on.** `entryCandidates` in `src/live/capacityModel.ts` already picks the entrances, and `addEntry` in
`src/live/session/useCapacityInputs.ts` already adds the source. The message comes from
`src/live/session/useTraceSpotlight.ts`; the Checks text from `src/checks/outageWords.ts`.

**First version.** The offer in both places, and a showcase test that goes from pasted Mermaid to moving messages.

**Left out.** Adding traffic without asking, guessing real rates, and a new start card.

**Risks.** The rate is made up, so the source must show it and call it an example. Mermaid's plain arrows import as
waiting requests, also into and out of a Kafka topic: check that what then plays is right. Canvas and Live are close to
their limits, so the action must load when pressed.

### 2. What would help?

**Problem.** You know that losing Payments stops 67% of orders. The next question in the review is what to do about it.

**What you see.** An open row in What breaks first? gets **What would help?**. The app replays the same outage with one
change at a time and lists what each did: "Retry with a limit: 67% → 41%", "Answer from a fallback: 67% → 0%, 240
answers were stand-ins", "One more replica: no difference". **Try it** applies a change as one Undo step.

**Builds on.** The background outage runs (`src/checks/outageRuns.ts`, `outageSweep.ts`), which already compare two runs
with the same luck; the edit operations that agents use (`src/ai/ops.ts`); and the presets in
`src/sim/resiliencePresets.ts`.

**First version.** One component's outage, at most six single changes to settings on its callers and itself: timeout,
retry, breaker, fallback, replicas and queue limits. Every result is shown, including those that made it worse.

**Left out.** New components, pairs of changes, slow or overloaded parts, costs and agents.

**Risks.** A list of results can read as advice. It must name what each change gives up, and repeat each run with a
second seed before it claims a difference. A fallback always looks good in numbers, so its stand-ins stay separate.

**Needs a look from the owner.** An [open decision](../backlog/2026-10-24-owner-decisions.md) (number 2) asks whether
Live's own fix suggestions should give one proven fix or a teaching sequence. This feature leaves those alone and shows
measurements, not one recommendation. If the owner sees it as the same decision, skip to number 3.

### 3. How much can it take?

**Problem.** "At what traffic does this stop working?" **Check traffic limits** answers from formulas: it finds the first
setting, up to 10×, that exceeds a modelled limit. Retry storms, full queues and slow recovery only show in a run.

**What you see.** Beside that check, **Try it in the simulation**. It plays rising traffic in the background and ends with
"Holds at 3×. At 4×, Payments queues grow and p95 passes 800 ms", with **Play 4×**.

**Builds on.** `src/live/trafficHeadroom.ts` for the steps and a first guess, `src/sim/headless.ts` for the runs, and the
saved expectations (`src/checks/evidence.ts`) for what "holds" means.

**First version.** The existing traffic steps, steady traffic, one saved simulation or the diagram's own rates. "Holds"
means its expectations pass. Without any, it means nothing is lost and no queue keeps growing, and the answer says so.

**Left out.** Exact limits between steps, autoscaling advice and capacity plans.

**Risks.** High traffic is sampled, which can move the answer: give a range, name the sampling, and say "up to 10×" when
nothing broke. It can disagree with the formula, so show both and explain it. Limit the time, as the outage sweep does.

### 4. On-call practice

**Problem.** Challenges say what is wrong. On call, you only know that users are unhappy.

**What you see.** A second group under Challenges, **On call**. "Checkout is failing for one customer in five." You see what
users see, open components to read their numbers, name the component and the kind of fault, and then watch what happened.
It says how many components you opened, without a grade.

**Builds on.** `src/challenges/` (routes, panel, progress, tests against known answers) and the faults in
`src/model/faults.ts`: down, slow, failing, cut connection and bad deployment.

**First version.** Three incidents on diagrams we make: a slow dependency, a bad deployment and a cut connection. Finding
the cause is the task; fixing it isn't.

**Left out.** Timers, scores, invented logs, and a hidden fault in your own diagram. That last one is the natural second
step, for a team's rehearsal.

**Risks.** The fault mustn't leak through Live's callouts, the event log, Checks, hover cards or the address. Hiding it
across all of Live is the real work. If it takes more than one switch, use a smaller view instead. Load it with
Challenges, not with Live.

### 5. Drill sheet

**Problem.** Somebody planning a game day needs one page per failure. Today they copy it out of the app.

**What you see.** **Drill sheet…** on an outage's row makes a page to print or save as Markdown: what we take down, what
should happen according to the simulation, who notices, what to watch, how long recovery should take, and empty fields
for who, when, how to stop, and what really happened.

**Builds on.** The outage results (`src/checks/outageReport.ts`) and the report's writers (`src/report/markdown.ts`,
`html.ts`, `document.ts`).

**First version.** One outage, one page, in the two formats the writers already have.

**Left out.** Commands that break real systems, files for chaos tools, and storing the results of a drill.

**Risks.** A printed prediction looks more certain than it is, so the page carries its assumptions and "This simulates
the diagram, not your real system". It names the owner's services: a private diagram keeps the rules its report has.

### 6. The story of a run

**Problem.** A run ends with numbers. A learner needs the chain: what came first, and what that caused.

**What you see.** At the end of a run, three to six lines in order of time: "0:12 Payments slows down", "0:14 Order
service's threads are all waiting", "0:15 Retries double the calls to Payments". Each line jumps to that moment.

**Builds on.** `src/sim/drillReport.ts`, `src/live/observedTrouble.ts`, `src/live/runHistory.ts` and the existing jump to a
moment in time.

**First version.** Four facts that the run measures directly: a fault, full threads, a growing queue and extra calls from
retries. Order of time, with "then" and not "because", unless the engine recorded the link.

**Left out.** Written advice, AI text, and runs in Free play.

**Risks.** A wrong cause is worse than none. Test each sentence against a run without that fact. Live has little room,
so it loads at the end of a run.

### 7. Open a Mermaid sequence diagram

**Problem.** Many designs exist as sequence diagrams in a README. We refuse them, although Live can export one.

**What you see.** Paste it as you paste a flowchart. Participants become components, and calls become connections labelled
with their first message. A line says what was left out, such as loops and notes.

**Builds on.** `src/interop/mermaid/read.ts` (which names and refuses these files today), the shared import path in
`src/interop/importText.ts`, and the exporter `src/trace/mermaid.ts` for round-trip tests.

**First version.** Participants, calls, replies and asynchronous arrows. Repeated calls share one connection.

**Left out.** Playing the steps in their order, `alt` and `loop`, writing changes back, and a text language of our own.
Diagrams as code waits for the owner; this is one more file to open.

**Risks.** A sequence shows one request and a diagram shows all of them. Say that order and conditions are gone. The
import code must stay out of the first download.

### 8. Hot keys

**Problem.** "We added consumers and the lag still grows." Often one customer's key fills one partition. The simulation
can't show it, and two lessons and a pattern wait for what messages don't have: keys and an identity.

**What you see.** A topic's **Key** setting under Advanced: spread evenly (as now), or "one key gets 40%". Live shows one
partition's lag growing while other readers idle, and adding readers doesn't help.

**Builds on.** `src/sim/engine/broker.ts`, `src/sim/brokerAssignments.ts` and the partitions that topics already have. The
need is recorded in [Challenges](../backlog/2026-12-24-challenges-follow-ups.md) and
[Patterns](../backlog/2026-12-25-patterns-followups.md).

**First version.** One hot key on one topic, in simulation and capacity, with an example. A plan comes first.

**Left out.** Duplicates and idempotent consumers, which need an identity and not only a key; key design; and ordering
guarantees.

**Risks.** The highest here. It changes how messages reach partitions, so runs without the setting must stay identical.
Sampling must keep the hot share right. Existing files must play as before.

## The backlog

There are 393 files. I read the December ones and the main product entries, and only the openings or names of the rest.

**Matters most to users**

1. [Waiting on another caller's fetch ignores your own timeout](../backlog/2026-12-24-shared-fetch-reader-timeout.md) and
   [a caller that is down still completes requests](../backlog/2026-12-24-paused-caller-reply.md): the simulation is wrong.
2. [The first save of a visit](../backlog/2026-12-25-version-history-followups.md): an early close can miss a version.
3. [A refused Alt-drag moves the originals](../backlog/2026-12-24-alt-drag-refused.md): it does what nobody asked for.
4. New features' text in every language: about 500 messages show in English, and each feature here adds more.
5. [A large diagram on paper](../backlog/2026-12-25-review-report-followups.md): reports get hard to read at 40 components.
6. New, from this research: a name such as "Web app" shouldn't pick a vendor (`src/interop/infer.ts`).

**Can go**

- The 16 `native-nightly-round-*` files. They are test results of finished rounds, not work to do. Git keeps them.
- Entries that say they are resolved, such as
  [the image export blocker](../backlog/2026-10-27-image-export-byte-identical-raster-blocker.md). Sixteen files have a
  heading with "resolved"; some also hold open items, so read each one first.
- [Engine gaps found while modelling](../backlog/2026-10-17-engine-gaps-found-while-modelling-real-systems.md): its one
  line is about layout and says it was under way in October.
- [Legacy canvas selectors](../backlog/2026-10-17-canvas-css-legacy-selectors.md): four unused style rules that no user
  sees. Remove them when somebody edits that file.

I deleted nothing.

## Considered and left out

- **VS Code, GitHub, Notion and diagrams as code:** waiting for the owner. Breakscale's VS Code extension is a reason to
  decide, not a reason to start.
- **Connecting to a cloud account:** in a [thread about one such tool](https://news.ycombinator.com/item?id=48460286),
  several people refused to give it access. It also needs more than a page in a browser.
- **Costs in money and machine sizes:** prices go out of date, and we have no measured speeds for the machines.
- **More examples and lessons:** there are 66 core lessons. Finding the right one is the harder problem.

## The case against number 1

It may be too small to lead. It repairs a dead end, most of the code exists, and an expert passes it once. With no
analytics we can't say how many visitors reach it: most may open an example, which already works. If that is so,
What would help? earns more and should go first. I still put it first because it is cheap, and because numbers 2, 3 and 5
all need a diagram that sends traffic.

## What I couldn't check

- How many people meet any of these problems: there are no analytics, and I spoke to no users.
- Competitors' claims, and their recent changelogs: the pages I tried for IcePanel and Eraser weren't there.
- Download sizes. I didn't build. The limits are 363,600 bytes for the canvas and 126,300 for Live, both gzip.
- Whether the proposed runs fit in a minute on large diagrams, and how well a hidden fault can be kept out of Live.
- Phones beyond the start card, Safari and Firefox, and screen readers.
