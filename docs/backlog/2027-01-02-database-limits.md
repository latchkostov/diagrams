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

Below `p4-w4`, a diagram with a broker or a managed component gets the field only after the "How failed deliveries work"
upgrade, and that isn't offered when it changes nothing. Such a diagram, one with only a generic queue for example, has no
way to the field. The hot key has the same gap.
