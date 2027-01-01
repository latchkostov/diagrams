# On-call practice: find what's wrong

Approved by the owner on 2026-12-31: proposal 4 in [next-round-2027.md](next-round-2027.md). It adds to the
[challenges](challenges.md), and shares their list, shell, panel, saved progress and address.

## What a person sees

The Challenges chapter has a second group, **On call**. An incident opens a small system that already runs, with what its
users notice ("Guests can't book a room"). Nothing says what is broken. You click components and connections, or choose
them from a list, and read their numbers. Then you say which one is the cause and what's wrong with it: it's too slow, it
answers with errors, or nothing gets through.

- **Wrong:** one sentence about the evidence to look at next. No score, no count of wrong answers, no timer.
- **Right place, wrong trouble:** it says the place is right, and what to look at.
- **Right:** what happened and why, how many components and connections you looked at, and "Watch it go wrong", which
  plays the run from just before the fault with Live's own mark on it.
- **Stuck:** three hints, and then "Show me what happened". That doesn't count as solved.

## The cases

The lines of evidence are checked against the engine (`src/challenges/evidence.test.ts`). The test also applies the three
ways of reasoning below to every component and connection, from the first second a person sees: each case leaves exactly
one cause. `evidence.heavy.test.ts` does the same to the end of the run.

| Case                           | What you see                                                                                                                             | What it rules out                                                                                                     | The cause                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **Slow pages** (easy)          | Shop, Catalogue and Stock each have about 25 requests in hand. Nothing fails.                                                            | Shop's wait for Catalogue, and Catalogue's for Stock. Search has the same traffic and three in hand.                  | Stock is slow                   |
| **Failing checkouts** (medium) | Shoppers, Checkout, Payments and Fraud check fail equally often.                                                                         | Each of the first three asks the next, so they pass it on. What Fraud check asks never fails; nor do Basket and Bank. | Fraud check answers with errors |
| **Stuck bookings** (hard)      | Booking looks worst: 40 of 40 in hand, all waiting for Rooms, and a growing line. Requests wait on Booking → Rooms and none gets across. | Rooms answers Back office without trouble and is almost idle.                                                         | Booking → Rooms is cut          |

In the first and the third, the component that looks worst isn't the cause.

Three ways of reasoning, which the hints teach:

- Slow: the component with many requests in hand that waits for nobody.
- Errors: the component that fails while everything it asks works.
- Cut: the connection where requests wait and none gets across.

## How the answer stays hidden

The proposal said to use a smaller view if hiding the fault takes more than one switch. It would: Live, its callouts, its
bar, its log, Checks and the command palette each know about it. So an incident has its own view, on the read-only
canvas, with Live's own dots, lines and badges and none of the rest.

The fault is removed in **one** place. `SealedController` (`src/challenges/sealed.ts`) is Live's controller without the
fault, the release, the simulation and the log lines that name them. Everything on the page reads from it, so what it
leaves out, nothing can show. The traffic is exactly what the engine played.

Every place that could tell:

| Place                                                     | What keeps it quiet                                                         | Test                          |
| --------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------- |
| Title, problem, hints, clues, row in the list, palette    | They say what users notice, and never name the cause                        | `sealed.test.ts`              |
| Address, page title, history                              | The id is the symptom                                                       | `on-call.spec.ts`             |
| The diagram (also in its simulations)                     | It is the healthy system; the run isn't in it                               | `sealed.test.ts`              |
| Fault badges, release chips, cut lines, "since the fault" | Not in the sealed snapshot                                                  | both                          |
| Simulation picker, timeline, markers, drill report        | Sealed state has no run, and the view has no bar                            | both                          |
| Event log and its words                                   | Lines about states and cut connections are dropped, and there's no log here | both                          |
| Callouts for trouble and capacity, and what they announce | Not in this view                                                            | `on-call.spec.ts`             |
| Checks, What breaks first?, inspector, context menus      | No editor in this view                                                      | `on-call.spec.ts`             |
| Hover cards                                               | None: the panel is the one place for numbers                                | `on-call.spec.ts`             |
| Export, share, copy, save, AI tools                       | Nothing is published to them                                                | `on-call.spec.ts`             |
| Live regions and labels for screen readers                | The test collects everything that is ever announced                         | `on-call.spec.ts`             |
| This browser's storage                                    | It keeps what you did and said, and never whether it was right              | both, `investigation.test.ts` |

Someone who reads the app's source can find the answers, as with any puzzle on a web page.

Two things could have pointed at the wrong component, so they are left out too: the requests lost in the moment of the
cut (they count as lost at Rooms) are over before a person comes in, and there is no Restart button that would show them.

## Decisions

- **Look and answer are the same choice.** What you look at is what "This is the cause" is about, so there's no second
  list. Looking is never counted against you.
- **The list is the way in for a keyboard or a screen reader.** It has every component and connection; clicking the
  diagram sets it.
- **Numbers change once a second**, not eight times, so they can be read. They aren't announced as they change.
- **Ten minutes, then again.** That's the longest run there is. It starts again by itself, at the same place.
- **Nothing leaves the device.** A link opens an incident from the start.
- It's downloaded when an incident opens, not with Live or the other challenges, and isn't in the exported viewer. The
  list knows an incident's title and problem (`incidents/cards.ts`); its system and answer come with the page that plays
  it. The build counts that page among the views over the canvas (`vite.config.ts`), so what it takes from Live and the
  canvas doesn't move into what the gallery, the palette and Tutorials download (`bundleSplit.build.heavy.test.ts`).

## Left out

Timers, streaks, scores, invented logs, fixing the system, two faults at once. A hidden fault in your own diagram, tracing
one message and the event log are in [the backlog](../backlog/2026-12-31-on-call-practice.md).
