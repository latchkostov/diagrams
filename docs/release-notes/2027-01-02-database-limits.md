## How many queries a database works on at once

"We added app servers, and it got no faster." A database works on a limited number of queries at the same time, whoever
sends them. Now you can set that number, and see who waits.

- **Queries at once** in the Simulation settings of a database (SQL and NoSQL). Folded, it says "No limit" or "At most 20".
  Below the field: "At 200 ms a query, that's at most about 100/s." Without a number nothing changes.
- When it's full, the next queries wait at the database, first come, first served. Nothing is refused. A caller that gives
  up gets its thread back, and its query still runs.
- In Live, "20/20 queries · 58 waiting" stands under the database, and its card says that it's at its limit. Its callers say
  that they wait on it.
- Show capacity and the "Can't keep up" check count with the limit. They don't offer more replicas for it. Monthly use says
  on the row that more arrives than the database can handle.
- Expected counts the time a service waits for a database or another store, as playback does, with a limit or without one.
  It took them to answer at once, so a service that waits for a slow query looked far too fast. This is for planning
  `p4-w5`, which new diagrams use. Older diagrams keep their numbers until they move to it.
- New example, **A rush, with and without a connection pooler**: the same rush on two databases. One keeps working on
  queries that nobody waits for any more, and the other, behind a pooler, doesn't.
- Saved diagrams and shared runs play as before. Setting a limit moves the diagram to planning `p4-w5`, and one undo takes
  both back. `querySlots` in older files still does nothing until then. The field says so.

Not there: a limit on connections. Why: [How much a database takes at once](../research/database-limits.md).

How it works: [A database's queries at once](../SIMULATION.md#a-databases-queries-at-once).
