## Redelivery, next steps

Left out of [redelivery at the queue](../research/redelivery-at-the-queue.md) (`p4-w4`):

- **Capacity ignores the pause between tries in place.** A log's reader holds its partition while it waits to retry
  (`redeliveryMs` or `retryBackoffMs`), so a few failing records lower what the partition can carry. The capacity analysis
  counts only the attempts, so it promises more than playback delivers. The random cost designs leave that pause out
  (`src/cost/fixtures/randomSetup.ts`).
- **Cost's doubt about breakers misses one case.** `partOf` in `src/cost/unsure.ts` treats a connection that is denied
  as one that is always called, also when its filter lets nothing through. A breaker that opens there isn't mentioned.
- **A service with several threads** reads more than one message at a time from a partition, so one failing record holds
  up a thread, not the whole partition. Functions already take one at a time (`laneWidth`).
- **Other logs.** Redpanda, Pulsar, Redis Streams and the generic event store keep the lesson policy: three deliveries,
  then a dead-letter route or dropped. They need sources of their own.
- **The Max deliveries field** still shows the vendor's 1 or 10 as its placeholder when a Lambda function reads the log.
  The section's summary says what really happens.
- **An event source mapping's own settings** (batch size, splitting a failed batch, maximum record age) have no field.
