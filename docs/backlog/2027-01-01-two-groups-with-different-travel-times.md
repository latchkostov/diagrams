## Two consumer groups of one service, with different travel times, can starve each other

Two groups of a partitioned topic that read into the same service share its room. Each connection asks for as many
messages ahead as its own travel time needs, out of the same total, so the one with the longer way can leave the other
nothing (`consumerRoom` in `src/sim/engine/broker.ts`). Also without a hot key: 4 partitions, one service with 4
replicas, concurrency 2, 50 ms, 60/s, and connections of 200 and 50 ms. Show capacity says 75% busy, and the second
group falls behind by 40 messages a second. With equal travel times nothing waits.

A fix changes what existing diagrams play, so it needs its own planning revision or a decision that it doesn't.
The generated systems in `src/sim/hotKeysSums.heavy.test.ts` give both groups the same travel time until then.

## A second type at exact intervals isn't spread evenly for a while

The place of a message on a topic with a hot key comes from golden-ratio steps of its number. A type that comes at exactly
regular intervals, say every 10.47th message, can land on the same partitions for a minute. 90/s of one type and 9.5/s of
another, 6 partitions, share 0.4: the first type's line grows by 0.6 a second instead of 5. At 120/s it grows as the
sums say.
