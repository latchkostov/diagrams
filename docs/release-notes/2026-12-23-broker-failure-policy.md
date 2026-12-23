## Brokers handle failed messages like their vendor

In new diagrams, a Service Bus queue or topic redelivers a failing message up
to 10 times, then keeps it in its built-in dead-letter queue. It no longer
drops it after 3. An SQS queue waits out its 30 second visibility timeout
before each redelivery. Without a dead-letter connection it keeps trying
instead of losing the message. Draw one to move messages after 5 receives.

**Failed messages are dropped** no longer warns about brokers that keep their
failed messages. Saved diagrams play exactly as before. Try
[Failed deliveries by broker](../design-review/2026-12-23-broker-failure-policy.md#try-it-in-the-lab)
in the Lab.
