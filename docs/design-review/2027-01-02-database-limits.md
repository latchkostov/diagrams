## Queries at once on a database

The plan, with its reasons, is in [the research note](../research/database-limits.md).

- **One number, folded away.** **Queries at once** is a closed part of a database's Simulation and says "No limit" until
  somebody types one. It's only on databases. Nothing was added to the bars or the menus.
- **The note turns it into a rate.** "At 200 ms a query, that's at most about 100/s." A number of places means little to
  somebody who knows their load in queries a second.
- **What it isn't is said once.** "It isn't the number of open connections." That is the number people know from their
  database's settings, and the two are easily mixed up.
- **Live shows it where it happens, and only then.** "20/20 queries · 58 waiting" stands under the database while it's full.
  Below the limit there is no label. Its card has the same numbers, and "Queries 20/20" in place of "In flight 20".
- **No cause and no blame.** The card says that the database is at its limit, not that the limit is too low.
- **No fix button.** More replicas of the callers don't help, and how many queries a real database can take isn't in the
  diagram.
- **The check says only what is sure.** Queries wait "in it or in what calls it": where depends on threads, pools and
  timeouts. Other components get "its backlog only grows", which wouldn't always be true here.
- **One step back.** In an older diagram, setting a limit also moves it to the version that plays it. One undo takes both back.
  If another database has a saved limit that would start to count, the field names it first.

### UX review

Tried at 1440×900, light and dark, in Properties, on the canvas, on the card and in the example.

- In an older diagram the field lost its focus after the first digit, so "12" became 1. It keeps it now, and a browser test
  types both digits.
- **Connections** said "One shared pool: 1 replica × 20 slots" of a database. That is a service's sentence. It's gone there.
- The label under the database showed for a moment at low traffic, when several queries arrived together. It now shows only
  while every place is taken.
- Two subtitles in the example were cut off. They're shorter.

### Left as it is

- Compare calls the setting "Queries at the same time", as it did before there was a control.

### Not done

See [the follow-ups](../backlog/2027-01-02-database-limits.md).
