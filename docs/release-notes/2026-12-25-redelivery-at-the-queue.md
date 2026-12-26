## Failed messages wait at their queue

A message whose delivery failed used to crawl back over the connection for the whole pause before its next try, up to 30
seconds for SQS. Now it goes back at the normal speed and **waits at the queue**. A badge under the queue says how many
do: "3 waiting to retry". Live's details, the inspector during a run and what an AI agent reads show the same number.
A traced message says "attempt 1 failed · waits 30.0 s at Orders", and slow motion stops at the queue to tell it. Only
the drawing changed: every saved diagram keeps its numbers.

**Event Hubs, Kinesis and Lambda.** What happens to a record that keeps failing depends on who reads it. An Azure
Functions trigger moves on, and the event is lost. A Lambda function reading Kinesis or Kafka tries again until the
record expires, and everything behind it in that partition waits. New diagrams follow this. In an older one, open the
diagram's properties and choose **Use vendor delivery defaults…** to see what would change first; it's
only there when something would. **Checks** now warns
when one failed record can hold up a partition, and offers to give up after five tries.

**A new example, "One bad order, five queues".** Three orders that can never be packed go through SQS, Service Bus,
RabbitMQ, Kafka and Pub/Sub side by side. See which one waits, which sets them aside, which stops everything behind them
and which loses them. Then see what an outage of 15 seconds does, and how a short pause between tries saves every order.

Also fixed: a component with limits and no duration of its own that retries in place no longer holds on to a failed
message for good.
