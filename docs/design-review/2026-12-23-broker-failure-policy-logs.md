## Per-broker failure policy, part 2 (P4b)

### Try it in the Lab

**Failed deliveries by broker** now has four rows. Each worker fails 80% of
the time, which is enough to exhaust each limit regularly:

- **Generic queue**: three deliveries, then dropped.
- **Service Bus queue**: ten deliveries, then kept in its built-in dead-letter
  queue.
- **SQS queue**: redelivered every 30 seconds, without a limit.
- **Kafka topic**: no particle returns to the topic between attempts. The
  consumer keeps the record and retries it ten times, then the topic counts it
  as dropped with the reason "skipped after 10 deliveries; offset committed".

### Model

The `p4-w2` revision adds the `skip` policy and four vendor entries, each with
cited sources (checked 2026-12-23):

- Kafka, MSK and Confluent: `skip`, 10 attempts, no delay. This follows Spring
  for Apache Kafka's `DefaultErrorHandler` default, `FixedBackOff(0, 9)`. It's
  marked as an assumption because Kafka itself has no redelivery.
- RabbitMQ queues: `route`, 20. This is the quorum-queue default since 4.0, and
  it's an assumption for classic queues, which have no limit.
- Azure Storage Queue: `built-in`, 5, no delay. These are the Azure Functions
  queue trigger's `maxDequeueCount`, `visibilityTimeout` and `-poison` queue.
  They're marked as assumptions, because the queue itself has no limit or poison
  queue, and other clients choose their own.
- Pub/Sub: `redrive`, 5, no delay. Pub/Sub redelivers immediately by default,
  and `max_delivery_attempts` is 5 once a dead-letter topic is set.

Each vendor entry names the revision that introduced it. A `p4` document keeps
Service Bus and SQS only, so its behaviour never changes underneath it. `skip`
itself is offered and run only from `p4-w2`.

Under `skip`, the consumer's retries are always in place, because a log can't
take a message back. If the consumer can't keep the record (for example, it
is down, or retention isn't possible), the record returns to the topic and waits
there as lag. That models re-reading from the
committed offset. `redeliveryMs` is the wait between in-place attempts.

A skipped record counts as dropped, with its own reason, rather than as a new
outcome. From the system's point of view the work was lost even though the log
still holds the bytes. Reusing the drop outcome keeps every readout, trace,
report and Check consistent. The Check's wording says "skipped and never
processed".

### Controls (chrome budget)

- Brokers in `p4` and later documents get two inspector fields, paired on one
  row: **After the last delivery** and **Redelivery delay**. The select's first
  option reads "Default: …" with the vendor's policy. Its placeholder shows the
  vendor's delay. Picking the default writes nothing to the file. No toolbar,
  canvas or menu chrome is added.
- **Use vendor delivery defaults…** is one link in the Planning model section.
  It appears only for `p3-w3` and `p4` documents. Its preview lists only the
  brokers that change, for example "orders: 3 deliveries, then its dead-letter
  route or dropped → 10 attempts in place, then its dead-letter topic or
  skipped". Applying it focuses the model summary and offers Undo in a toast,
  like the caching upgrade.

### Checks

**Failed messages are dropped** now does three things:

- It warns for a redrive broker (SQS, Pub/Sub) without a dead-letter route when
  a consumer can fail: "Failed messages come back until they expire". The
  existing fix, Add dead-letter queue, applies.
- For a Kafka topic, it says records are skipped rather than lost.
- It stays quiet for built-in brokers (Service Bus, Storage Queue).

### Findings and follow-ups

- The new inspector and upgrade strings are English only for now. They fall
  back to English in every locale until roadmap item 7 (Languages) translates
  them with the other untranslated inspector and planning strings.
- A failed SQS message still crosses its connection as a slow particle for the
  whole visibility timeout. It should wait hidden at the queue. This is in
  [backlog](../backlog/2026-12-23-sqs-hidden-redelivery.md).
- Event Hubs and Kinesis are logs too. Their consumers (Functions, Lambda
  event-source mappings) differ enough to need their own sourced entries. They
  keep the lesson policy for now.
