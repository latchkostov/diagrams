## The connections a database accepts

`connections` is saved and does nothing. A real server counts open connections, also idle ones, and each replica has a
pool of its own. It needs pools per replica first: today `poolConnections` is one number for the whole caller. Then a
limit can refuse, as a real one does. Reasons: [database limits](../research/database-limits.md).

## A timeout for waiting only

A call's deadline covers waiting for a connection and the query. Real poolers have one for waiting alone
(`query_wait_timeout` in PgBouncer). The example uses the longest wait of a service's queue instead. A setting on the pool
would let any caller do it.

## A limit that replicas and sizes add up to

`querySlots` is one number for the component. Read replicas, and a managed database's size, would add to it.

## Older diagrams with queues or functions

Below `p4-w4`, a diagram with a broker or a managed component gets the field only after "Use vendor delivery defaults…",
and that isn't offered when it changes nothing. Such a diagram, one with only a generic queue for example, has no
way to the field. The hot key has the same gap.

## Expected takes a database to answer at once, before `p4-w5`

A service that waits for a store or a plain gateway holds a thread meanwhile, and Expected didn't count that. 40 threads,
50 ms of their own and a 400 ms query, with more traffic than that can take:

| Planning | Expected | Playback |
| -------- | -------- | -------- |
| `p4-w4`  | 800/s    | 86/s     |
| `p4-w5`  | 89/s     | 86/s     |

Older diagrams keep the old number, so that nothing in them changes by itself. Moving one to `p4-w5` corrects it.

## A partitioned topic straight into a database

Each partition has one message in work at the database, so six partitions never use more than six of its queries at once.
Expected doesn't know that. Six partitions, 200 ms and `querySlots: 8`: it says 40/s, and playback does 30/s. Without a limit,
and for every other store, it says that there is none, also before `p4-w5`. Either Expected counts the partitions, or a
database takes more than one message of a partition at a time, as a service does with its threads.

## The wait of a service that calls one store or another

With weighted connections to stores of different speed, Expected takes the slowest one for every call. In one design it says
77/s, and playback does 105/s. The wait should be the average by weight.
