## Per-broker failure policy (P4a)

### Try it in the Lab

Open **Failed deliveries by broker** in the Lab and play it. Each row sends one
order per second to a worker that fails 60% of the time.

- **Generic queue** keeps the lesson policy: three deliveries, then the message
  is dropped because no dead-letter route is drawn.
- **Service Bus queue** redelivers immediately up to ten times, then keeps the
  message in its built-in dead-letter queue. Nothing is dropped and no extra
  node is needed. Draw a dead-letter connection to forward those messages
  instead.
- **SQS queue** hides each failed message for its 30 second visibility timeout
  before the next receive. Without a redrive policy it never gives up, so the
  worker keeps seeing old poison messages. Draw a dead-letter connection to
  apply the receive limit (five by default).

### Model

The `p4` planning revision adds two broker settings, `deadLetter`
(`route`, `built-in` or `redrive`) and `redeliveryMs`. Service Bus queues and
topics, and SQS, start from their vendor defaults in
`src/model/deliveryPolicy.ts`, each with a cited source and an evidence class.
SQS's five receives is an assumption, because AWS has no default
`maxReceiveCount`. Other brokers keep the lesson policy. Authored values always
win.

Documents before `p4` ignore both keys and keep three deliveries, requeue and
drop, so every saved diagram, example and parity golden plays exactly as before.
New diagrams start at `p4`. Enabling caching on a `p4` document no longer
lowers its revision to `p3-w3`.

### Checks

**Failed messages are dropped** reads the resolved policy. A `built-in` broker
loses nothing, and a `redrive` broker without a dead-letter route redelivers
rather than drops, so neither is reported. A `route` broker reports its own
delivery count (for example 10 for a Service Bus queue set back to `route`).

### Not in this batch

- **P4b:** Kafka-style logs. The consumer retries in place, blocking its
  partition, then skips the record, which stays in the log. This needs a
  separate "skipped" outcome in readouts and traces. Storage Queue poison
  queues, RabbitMQ delivery limits and Pub/Sub dead-letter topics come in the
  same batch.
- **P4b:** inspector controls for the two settings (vendor defaults apply
  without them), the upgrade preview for existing diagrams, and a Check for
  redrive brokers that keep redelivering poison messages.
- A failed SQS message currently returns as a slow particle across its
  connection for the whole visibility timeout. It should wait, hidden, at the
  queue.
