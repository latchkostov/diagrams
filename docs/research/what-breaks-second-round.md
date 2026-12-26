# What breaks first, second round: plan

The first version (`docs/design-review/2026-12-24-what-breaks-first.md`) takes each component down in turn. This round
adds whole boundaries and single connections, shows the result on the canvas, and lets agents ask for it.

## What a person gets

- The result has up to three lists: **Components**, **Boundaries** and **Connections**. Each is worst first, in the same
  words. The switch between them only shows when there is something in the other lists.
- While the result is open, the canvas marks what the open list is about: each component (or boundary, or connection)
  carries its share as a number and a band that is wider and stronger the more it stops. Select a row and its component is selected; select a
  component and its row opens.
- **Try the rest** continues a sweep that ran out of time or was stopped, and keeps what it found.
- **What breaks if this goes down?** in the menu of a component, a boundary or a connection tries only that one.
- **What breaks first?** in Ctrl+K.
- Agents get a `rank_outages` tool with the same limits and the same words.

## Decisions

**Three lists, not one ranking.** A boundary's outage is nearly always at least as bad as its worst member's (its share is
of more traffic, so it can read a little lower: 86% for a Kafka cluster, 92% for one topic in it). In one ranking the
boundaries would fill the top and push the components down, which are what someone can act on.

**A cut connection** is the engine's existing `link` fault: nothing gets across, in either direction, and nobody is told.
That already differs from an outage (calls are refused at once), from a slow dependency (answers come late) and from a
failing one (answers are errors). A caller without a time limit hangs. Until now a connection could only be cut between
two boundaries; that rule goes, so any connection messages take can be cut, also in Live and in saved simulations.
Dependencies carry no messages and can't be cut.

**What goes down with a boundary.** Everything in it, also in boundaries inside it, except:

- Sources and clients: they keep sending. An outage in which nobody sends anything loses nothing, which would make the
  worst boundary look harmless.
- Somebody else's API (Stripe, a hosted model), when the boundary also holds something of your own: it doesn't stop
  because a zone of yours does. A boundary of only such APIs does go down: that's the question it asks.

The row names what keeps going. If everything goes down the run uses the boundary fault, otherwise one node fault per
component at the same moment. Play opens exactly that simulation.

**Which boundaries.** Not those in which fewer than two components messages reach would go down (the component's row says
it), not one with the same components as a boundary inside it (the inner one is kept), and not one that holds every
component messages reach. All can still be tried from their own menu.

**Which connections.** Those that carried a message in the run with nothing down, except into monitoring and to
dead-letter queues, and except the only way into a component when no caller waits for an answer: that component's own
outage covers it. Cuts that turn out to do the same as the target's outage are named in one line below the list.

**Limits.** Components first, in the same order and split as before, then boundaries, then connections, all within the
same 60 s. At most the 12 busiest boundaries and the 12 busiest connections; the list says so when there are more.

**The share** keeps its meaning: of the messages that would have got to the target while it was down, how much of what
they normally deliver didn't arrive. A boundary is met by whatever would be in, or get to, any of its members. A
connection is met by whatever would leave over it, arrive over it, or still be waiting for an answer over it.

**Turned away, then answered.** A call a limit refused, whose caller then answered from its fallback, no longer counts as
turned away. It's the rule lost calls already follow.

**Review report.** Components only, as now.

## File format

No change. A saved simulation may cut any flow. An older copy says such a step needs repair, and keeps it.

## Edge cases

- Collapsed boundary: its card shows the boundary's own result in the Boundaries list, and the worst of the components in
  it in the Components list.
- An edit: marks go when the result is out of date, as Play does.
- The result of one target only: says that only this one was tried, and offers the rest.
- A target no message reaches says so instead of "nothing lost".

## Left out

Rare messages at the sampled scale, translations, pairs of outages, boundaries and connections in the review report.
