## Kafka, RabbitMQ, Storage Queue and Pub/Sub handle failures like their vendor

In new diagrams, a Kafka topic's consumer retries a failing record in place up
to 10 times, holding its partition while it does. Then it skips the record, or
sends it down a dead-letter topic you've drawn. RabbitMQ queues allow 20
deliveries. An Azure Storage Queue read by Azure Functions moves a message to its
poison queue after 5.
Pub/Sub redelivers at once and keeps going until the message expires, unless
you draw a dead-letter topic.

Choose a broker's **After the last delivery** behaviour and its **Redelivery
delay** in the inspector. To move a saved diagram to these defaults, use **Use
vendor delivery defaults…** under Planning model. It first shows how each broker
will change.

**Failed messages are dropped** now warns when an SQS queue or Pub/Sub
subscription without a dead-letter queue keeps redelivering messages a consumer
can't handle. Saved diagrams play exactly as before.
