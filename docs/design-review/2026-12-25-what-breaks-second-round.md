## What breaks first, second round

What was built on the [first version](2026-12-24-what-breaks-first.md), and why. The plan is in
[the research note](../research/what-breaks-second-round.md).

**What a person gets.** **Checks ▸ What breaks first?** also answers "what if this zone goes down?" and "what if the line
between these two is cut?". The canvas shows the open list. A component's, a boundary's and a connection's menu asks about
that one alone, Ctrl+K has **What breaks first?**, and **Try the rest** goes on where a sweep stopped.

### Decisions

- **Three lists, one at a time: Components, Boundaries, Connections.** A switch above the ranking, there only when there's
  more than one list. In a single ranking the boundaries would fill the top (a zone nearly always costs more than any one
  thing in it), and components are what someone can act on. Each list has its own words for what isn't in it.
- **Short lists.** A boundary isn't listed when fewer than two of its components would go down, when a boundary inside it
  has the same ones, or when it holds everything of yours. A connection isn't tried when it's the only way into a component
  and no caller waits for an answer. A cut that turns out to cost about what its target's outage does is named under the
  list instead of ranked, unless it's the one that was asked about: that one always has its row.
- **Limits said out loud.** Components go first, in the same order as before, then at most the 12 busiest boundaries and
  the 12 busiest connections, all within the same 60 seconds. The list says how many less busy ones there are.
- **What keeps going in a boundary that's down.** Sources and clients (with nobody sending, nothing is lost, and the worst
  zone would look harmless), and somebody else's services next to your own. The row names them: "Kept going: Stripe".
- **A cut is not an outage.** Nothing gets across in either direction and nobody is told, so a caller waits until its own
  time limit. A component that's down refuses at once, a slow one answers late, a failing one answers with an error.
  It's the fault Live already had, which now works on any connection that carries messages.
- **Fair counting.** A call that a limit turned away and the caller's fallback answered is no longer harm.
- **Convert to zone** left the boundary's menu, which was full. It's in Ctrl+K and in Properties.
- **The review report** still ranks components only.

### On the canvas

- A band around what the open list has, wider and stronger in four steps, and a tag with the row's number and percentage.
  So it's never colour alone. What did no harm has nothing: the picture is quiet where the system is.
- Bands are behind the diagram and tags at a corner the check numbers, comments and Live badges don't use. Nothing takes a
  click. All of it is `aria-hidden`: the list says the same in words.
- Selecting a row selects and shows its component; selecting a component opens its row, in whichever list is open. A
  boundary too big for the window shows the corner with its name. Results arriving never move the view.
- Zoomed far out, only the ten worst and the open one have a tag, with the number alone.
- A collapsed boundary has the worst of what's in it, and "+2" for the others.
- The marks go when the panel closes, and with an edit, as the result is out of date then.

### Agents

`rank_outages` is a read-only tool of its own, in editing and in Live. `check_diagram` has to stay quick, and this takes up
to a minute. The reply has the card's status line word for word, `complete: false` when something wasn't tried, and a fixed
order and size, so the same diagram gives the same text. What doesn't fit is counted.

### The numbers

- **Against ordinary runs.** For boundaries and connections the sweep was compared with two plain runs, with and without
  the same fault: on 328 outages in random systems 325 agreed. The 3 others are cases where the outage lets more through
  than the normal run does, which the ranking shows as 0%. In the examples: a Kafka cluster 86.0% against 85.9%, a region
  22.0% against 22.1%, a cell 25.0% against 23.8%, a client's connection 98.0% against 99.8%. A smaller version of the
  comparison runs with the tests (`src/checks/outageTargets.heavy.test.ts`).
- **Components** give exactly the results they gave before, on the examples and the generated diagram that were compared.
- **Time.** On one thread, two runs each on a busy machine: eight components of Black Friday took 30 and 32 s before, 38
  and 24 s after; forty of a generated diagram with 300 components 16 and 13 s before, 15 and 11 s after. That's no
  difference beyond the noise. Boundaries and connections come on top: the cell-based example went from 4.0 to 5.9 s. On a
  diagram that needs the whole minute for its components, they are "not tried".

### UX review

Tried in the built app at 1280×720 and 390×844, light and dark, in Arabic and with long pseudo-translated text.

- With long words the switch made the card wider than the panel: its words now wrap.
- In a close-up a band followed the connection's usual route while the line led to a name at the edge: it now follows the
  line, and there's no band around what a close-up hides.
- Opening a big boundary's row showed its middle, with neither name nor tag: it now shows that corner.
- Three cells with a "Bookings" each gave a list of the same name: the row says where each is, and callers are "Bookings
  (×4)".
- Asking about a connection from its menu could end at a name under the list, without an answer: it now has its row.

### Follow-up review

- Asking about a slow service uses arrivals even when the baseline ends before its first reply. An idle target gets
  its own message, which clears when the reader returns to an earlier result.
- The menu and the agent tool both exclude monitoring components and flows into them. The report marks a ranking
  incomplete when the limit on boundaries or connections leaves some out.
- Selecting a collapsed boundary reveals its card. A hidden boundary names the collapsed parent that contains it.
- A regional connectivity drill still requires a crossing between boundaries. A single cut can be within one boundary.

### Not done

See [the follow-ups](../backlog/2026-12-24-what-breaks-first-followups.md).
