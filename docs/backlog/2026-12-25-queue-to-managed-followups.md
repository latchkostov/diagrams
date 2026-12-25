## A denied Request fails its caller, or doesn't, depending on the gateway

Needs a product decision. `docs/SIMULATION.md` says traffic a deny rule blocks is never `failed` or `dropped`. That holds
for messages. For a **Request** it doesn't: with app → service → firewall → denied service, all three of the app, the
service and the firewall count 95 failed and 95 dropped for 95 blocked calls (`p4-w3`, 10 requests/s for 10 s). The
firewall answers 404, so its own attempt fails, and so does every caller above it.

A gateway with a **route table** does the opposite: `routeTable` in `src/sim/engine.ts` answers a denied Request with
success, so nobody above it fails.

To decide: does a caller whose Request was blocked fail? Real firewalls drop or refuse, so it does. Then both paths should
refuse, the firewall itself should count only `blocked` (as a router's `rejected` counts once), and the callers' losses
should say why. It changes the numbers of saved diagrams, so it needs a planning revision.

## Queues in front of functions and APIs, next steps

Left out of `p4-w3` ([research](../research/queue-to-managed.md)):

- **Batches.** One message is one call. A log feeding a function reads one message at a time from each partition, where a
  real function takes up to 10,000 records in a batch. A batch size would lift the ceiling a long duration sets.
- **The dead-letter check** looks for a failure rate. A rate limit can also use up a queue's deliveries, which only the
  capacity check hints at ("may be rejected").
- **Reserved concurrency without maximum concurrency** on SQS can dead-letter a few messages. The simulation takes the
  recommended setup.
- **Messages waiting out a redelivery delay** are in no count on their queue: it says "0 queued" while hundreds are about
  to come back. That was already so for failed messages, and a rate limit now makes it easier to see.
