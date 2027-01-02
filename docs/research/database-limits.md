# How much a database takes at once

Proposal 1 of [the next round](next-round-2027-2.md). Read in the code on 2027-01-02.

## What is there today

- `connections` and `querySlots` are saved on a component, checked (1 to 10,000) and read by nothing. Playback, Expected
  and Monthly use ignore both in every revision, and no control shows them. A file that has them plays as if it didn't.
- A database (`store`) works on everything at once: each query takes its latency, however many there are.
- `caller.poolConnections`, on a Request, is the other end: how many calls that line may have out at once. It is one
  number for the whole calling component, **not per replica**, and it counts calls, not open connections. Callers wait
  for one in order; a timeout gives it back. It stays as it is.

## What we build: queries at once

One limit, `querySlots`, on databases (the SQL and NoSQL families; not caches, files, search or warehouses).

| Question                   | Answer                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| What is it?                | How many queries the database works on at the same time, all callers together. Unset: no limit, as today.                          |
| When it's full?            | The next query waits at the database, first come, first served. Nothing is refused.                                                |
| And the caller?            | It waits for its answer: a blocking one keeps its thread, and a pool keeps its connection. A full pool makes its own callers wait. |
| A caller that times out?   | It gets its thread and its connection back. Its query stays in line and still runs: the answer is late. A retry is one more query. |
| A write nobody waits for?  | It waits in the same line. Messages from a queue or a topic stay there until the database has room.                                |
| An outage?                 | Running and waiting queries fail, as a database's queries do today.                                                                |
| A limit changed in a run?  | Queries that run go on. A lower limit starts nothing new until there is room.                                                      |
| One dot for many messages? | A dot takes a place for each of its messages, or those that are free and keeps them longer, as a service's threads do.             |
| Expected                   | The database can take `limit × 1000 ÷ latency` a second. A replica fix is never offered for it.                                    |
| Monthly use                | The limit doesn't change what is counted. Over it, the row says that more arrives than it can handle, as a full service's does.    |

Scale: with a limit, a dot stands for at most a quarter of it, the rule a calling service's threads already have. But the
rule never asks for more than 600 dots a second: at 3,000 messages a second a minute's run would be too much to play.
Dots of 2, 5 and 10 messages agree with single ones at limits of 1, 2 and 4.

Expected for the callers: before `p4-w5` it took a database to answer at once, so a service that waits for one looked far
too fast. 40 threads, 50 ms of their own and a 400 ms query: it said 800 a second, and playback does 86. From `p4-w5` it says
89, with a limit or without one. Playback goes in steps of 10 ms, and each way takes one, so short calls play slower: 8
threads, 5 ms and a 40 ms query are 178 a second by the sum and 114 in playback.

## Why not the connections a database accepts

It would say a database is fine when a real one refuses. A real server counts **open** connections, and pools keep them
open when idle: ten replicas with a pool of 20 take 200, whatever the traffic. Playback has no idle connections and no
pool per replica, so it would count only calls under way, nearly always fewer. A limit of 100 that never refuses
anything looks like a promise. It needs pools per replica first ([backlog](../backlog/2027-01-02-database-limits.md)).
Until then `connections` stays saved and unused.

One limit is enough for the question people ask: more app replicas than the database can take now make callers wait, and
Live shows where. It also keeps the total exact when dots get bigger, which refusing whole dots wouldn't.

## The pooler

A pooler is a service whose threads are its connections: 25 threads, each of which waits for the database. It needs
nothing new. It changes **where** queries wait, not how many the database can take. What helps is a line that ends: with
a longest wait on its queue, a query that waited too long is turned away before the database sees it.

Measured on the example (20 queries at once, 200 ms each, 12 seconds of 160 a second where 100 fit, callers that wait
2 seconds): straight at the database, no answer came in time from second 14 to 35, because it kept working on queries
nobody waited for. Behind the pooler about 100 a second went through all the time, and every order from second 23.

A timeout on the pooler's own call doesn't do this. A query that gets its connection just before its time is up is given
up while it runs, its connection goes to the next one, and the line moves into the database after all. Measured too.

## Old diagrams

A new revision, `p4-w5`, on top of `p4-w4`, and the limit is its only difference. Earlier revisions keep ignoring the
setting, so saved diagrams and shared runs give the same numbers. In a `p4-w4` diagram, setting the limit in the
inspector moves the diagram to `p4-w5` in the same undo step. So it does from `p3-w3`, when the diagram has no brokers
and no managed components, which `p4` treats differently. Others get it with the upgrade they're already offered.
