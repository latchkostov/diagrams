## Show visibility-timeout redelivery at the queue

A failed SQS delivery travels back as a `retry` trip whose delay is the
broker's `redeliveryMs` (30 s by default). The particle crawls across the
connection for the whole timeout. Instead, the message should return at the
edge's normal speed, wait hidden at the queue (counted, perhaps as "in
flight"), and become deliverable after the timeout. Slow motion should caption
the wait. This changes trip timing, so check parity for `p4` and later
documents only.

Event Hubs and Kinesis consumers also need sourced `skip` entries. Functions
Event Hubs triggers and Lambda event-source mappings retry differently;
Lambda's default retries until the record expires and blocks the shard.
