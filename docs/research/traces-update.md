# Newer traces on the same diagram

Roadmap feature 6 of the second round. Open a newer trace file on a diagram you already have, see what changed in the
real system, and choose what to take over. Your layout, names, notes, simulations and settings stay.

It joins two features that exist: the [import from traces](trace-import.md), which reads the file, and
[Compare versions](compare-versions.md), which shows a difference. `src/tracesUpdate/` matches the two, says what
differs and applies what was chosen. All of it loads when a trace file is opened or the command is used.

## What people get

- **Open, drop or paste a trace file** while a diagram that could be the same system is open, and one question appears:
  **Update this diagram** or **New diagram**. It says how many of the file's services are in the diagram. When nothing
  matches, or the canvas is empty, there is no question: a new diagram opens, as before.
- **File ▸ Import from ▸ Newer traces…** (also in Ctrl+K) asks for the file and goes straight to the comparison.
- The comparison is the one Compare versions has: the drawing with its marks, the list beside it, N and P, copy and PNG.
  The list is grouped by what it means, and each row and each group has a checkbox:

  | Group                   | At first | What it holds                                                                  |
  | ----------------------- | -------- | ------------------------------------------------------------------------------ |
  | **New in these traces** | ticked   | Services, stores, queues and calls the diagram doesn't have                    |
  | **Measurements**        | ticked   | Rates, times, errors, shares and instances that moved, old → new               |
  | **Changed by hand**     | not      | The same, where someone changed what the last traces measured; and simulations |
  | **Not in these traces** | not      | Components and connections the file doesn't mention. Ticking one removes it    |
  | **Too close to call**   | not      | Differences that chance or too few requests explain, with the counts           |

  New ones start without a tick when there are more of them than the diagram has components (and more than ten): most of
  such a file is about something else. Over 300 aren't offered at all, and the view points to **New diagram**.
  What is too close to call is marked on the drawing only once it's ticked or looked at.

- Above the list: the period the file covers, how many requests and traces, and what sampling means for the rates.
- **Matches** (the other half of the side panel) lists each name in the file with the component it was matched to and
  why. Each can be changed: another component, **New component**, or **Leave it out**.
- **Take over 9 changes** applies the ticked rows as one undo step. A toast says what was done, with Undo.
- The same file again: "These traces match the diagram. There's nothing to take over."

## Matching

One name in the file goes to one component at most, and one component to one name. In this order, each step only for
what is left and only when exactly one candidate fits on both sides:

1. **What an import or an earlier update wrote** (`props.traced`, below): the name it wrote down, then the id it made
   from the name. A component renamed since still matches.
2. **An import from before this feature** has no such note. Its description says that it was drawn from traces, and its
   ids are made from the traces' names, so the ids count there. In any other diagram an id proves nothing.
3. **The name**, without case, spaces, dashes, dots and underscores; then also without a "service" or "svc" ending and a
   version ("orders-service-v2" is "Orders"). A store may leave out "database", "db" or "cache", and a queue "topic",
   "queue" or "stream". For stores and queues the subtitle counts as a name too. The kinds must agree: a service named
   like a database isn't it.
4. **Its connections**, only for what the traces don't name: **Users**, whose name the import made up, is the one source
   that leads to the same service; a Redis called by the same service is the one Redis there. The row says so.

Several candidates of one name are told apart by the boundary named like the service's namespace, then by their product
(a Redis and a PostgreSQL both called "orders"), then by matched neighbours. If that doesn't decide it, nobody guesses.

What could be the same but isn't certain is **suggested**, never applied: one name inside the other ("orders",
"orders-api"), or the same matched neighbours under another name. It shows above the list with one button, **Same
component**.

| Case                                        | What happens                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The same name twice                         | Boundary, then neighbours. Otherwise it is left out until a person picks one: a third would be wrong   |
| A copy of an imported component             | Both carry the note. The one whose id is the original's wins, otherwise as above                       |
| A renamed service                           | New, and the old one "not in these traces", with a suggestion when their connections are the same      |
| A service split in two                      | Both are new, with a suggestion for the old one. Matching one keeps its place; the other is new        |
| Two databases drawn as one                  | Left out: the diagram has it, and its numbers can't be split                                           |
| In a boundary, nested or collapsed          | Matched like any other. The comparison shows everything expanded; the diagram stays collapsed          |
| A gateway the traces don't show             | A call the diagram draws through unmatched parts isn't new, and those parts aren't "not in the traces" |
| **Untraced callers**, **Users**             | Not added when what they call already has a caller in the diagram: that's who they stand for           |
| Dependencies, and parts joined only by them | Traces can't show a Key Vault being read, so they're never called missing                              |

**When to ask.** At least two of the file's services are in the diagram, or one when the file has no more than two. One
"api" among six isn't a match. The command (**Newer traces…**) says so when nothing matches, and offers a new diagram
or matching by hand.

## Differences

The numbers are the import's own (`readTraces`), so its rules hold: under 50 requests there is no rate, error rate or
p95. For a matched component each number becomes the setting its kind has in the diagram, so a service drawn as an
outside API gets its API's time and error rate.

**Chance.** Two samples of the same system never agree exactly. A difference goes under **Too close to call** when it is
within two standard errors of the two samples: of a mean for times, of a count for rates, of a share for errors and
shares. Without a count for the old value, only the new one's error counts. Under 50 requests every difference goes
there, with the count.

**Whose value it is.** `props.traced` holds what was measured, so a value that differs from it was changed by hand, and
goes under **Changed by hand**. Without the note nobody can tell: old and new are shown and the row is ticked. One
exception: a rate, when the file doesn't say how it was sampled and the old rate wasn't measured. The file may hold a
hundredth of the traffic, so that row starts without a tick and says why.

**Requests at once** isn't measured (the import only makes room), so it changes only where an import wrote it or nobody
set it.

**A share** isn't compared where a request's address decides its way: out of a router with a route table, or on a
connection with a request filter.

**Labels** are a person's, except "×3", which is a measurement.

## Taking over

Before applying the selection, the dialog checks whether the open diagram still matches the comparison. If someone
edited it meanwhile, reopen the trace file to compare against the new diagram. This also protects a component added
in the room with an id the comparison planned to use.

- **New components** go beside what calls them, downstream (or upstream of what they call), in the first free place.
  Nothing moves, and nothing is covered: cards, notes and boundaries. They're never put into a boundary.
- **A new connection needs its ends**: ticking it ticks a new component it leads to; unticking the component unticks it.
- **Removing** follows the canvas's own rules for a deletion. Connections go with a component, and ids leave the layer
  order and the ignored checks. Where the canvas would ask (a route table loses a target), the row says which table it
  leaves and how many rules go with it. Where the canvas would refuse (a scaling policy reads it, calls look in this
  cache first, a saved simulation sets it up), the box is disabled and the row says what needs it. Once that goes too,
  the box works. Saved simulations and comments keep naming what's gone, as after any deletion; the row counts the
  simulations.
- **A tick belongs to one action** on one thing, for one service of the file. After a change under Matches, a tick on a
  measurement can't become a removal, nor a tick on another service's numbers.
- **A match a person made** is a row of its own when the diagram doesn't know the name yet, ticked: "Called billing in
  these traces". So it's kept when nothing else differs, and for queues, which have no measurements.
- **Simulations keep their ids and their own rates.** The one the import made (**Imported traffic**) follows the new rate
  while nobody changed it. A change to its traffic multiplier always needs a tick, since the previous multiplier may
  have been set by hand. For any other with traffic from a source whose rate moved, a row under **Changed by hand**
  offers to scale it: constant rates, stages, spikes and bursts by the same factor. Faults, overrides and expectations
  name components by id, and ids never change. When simulations grow past the dots a file may hold, those that grew get
  more messages to a dot.
- **The description** says where the numbers come from, in the import's own words. That sentence is replaced; what a
  person wrote around it stays.

## File format

One optional setting on components and connections that traces measured:

```json
"props": { "latencyMs": 18, "failureRate": 0.02, "traced": { "calls": 420, "set": { "latencyMs": 18, "failureRate": 0.02 } } }
```

- `set`: the settings as measured. `calls`: how many requests they rest on. When only some of a component's numbers are
  taken over, it stays the smaller of the two counts, so a later file isn't believed too easily.
- `as` records the qualified name when traces supply a namespace, or the service name when the id alone is ambiguous.

It holds nothing the diagram doesn't show already, apart from `as`, which passed the import's [name filter](trace-import.md).
It isn't a custom property in the inspector, nor a difference in Compare versions. The JSON schema and the agent
skill's format reference describe it as the app's own note, and `describe_diagram` leaves it out. A diagram that never saw traces
doesn't have it. Older versions of the app keep it and list it among the custom properties.

## Privacy

The file is read by the import, on this device. Nothing of it goes to the console, and no message quotes it. The file's
content is gone once it's read; the dialog holds names and numbers, and forgets them when it closes.

## Left out

- Merging one component into two, or two into one, with their numbers added up.
- Telling a file that is older than the last one used. The period is shown.
- Putting a new component into the boundary of its namespace.
- Watching a folder, or fetching traces from a server.
