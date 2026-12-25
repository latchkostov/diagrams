# Queues in front of functions and outside APIs

Shipped as planning revision `p4-w3` (`keepsRefusedDeliveries` in `src/model/deliveryPolicy.ts`). Sources read on
2026-12-25.

## The problem

A queue, topic or stream connected straight to a **managed component** (a function, an outside API, an AI model, any
node with admission limits) lost messages. The broker sized its deliveries by the account's concurrency (1,000 for
Lambda, no limit for a function without one), while admission refused everything over **Concurrent calls** (4 by
default). A refused delivery was acknowledged: not delivered again, and never dead-lettered.

With 20 messages/s for 30 s into a queue in front of a function with 4 concurrent calls of 250 ms:

|                        | Processed | Refused | Lost | Waiting in the queue |
| ---------------------- | --------- | ------- | ---- | -------------------- |
| `p4-w2`                | 387       | 197     | 197  | 0                    |
| `p4-w3`                | 450       | 0       | 0    | 134                  |
| A service of that size | 450       | 0       | 0    | 134                  |

## What real systems do

Confirmed by reading the vendor's page:

- **SQS → Lambda pulls.** Lambda's pollers start with 5 concurrent batches and add up to 300 a minute
  ([scaling](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html)). _Maximum concurrency_ on the event
  source (2–1,000) caps them, and the rest stays in the queue. When the function itself is throttled, Lambda "gradually
  backs off retries by reducing the amount of concurrency" and retries until the visibility timeout passes
  ([errors](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html)). Then the message goes back to
  the queue, which counts a receive. AWS ran both side by side at 5 concurrent calls: with reserved concurrency alone some
  messages reached the dead-letter queue; with maximum concurrency there were no throttles and none did
  ([blog](https://aws.amazon.com/blogs/compute/introducing-maximum-concurrency-of-aws-lambda-functions-when-using-amazon-sqs-as-an-event-source)).
- **Kinesis and Kafka → Lambda** process one batch at a time for each shard or partition, in order
  ([Kinesis](https://docs.aws.amazon.com/lambda/latest/dg/with-kinesis.html),
  [Kafka](https://docs.aws.amazon.com/lambda/latest/dg/kafka-scaling-modes.html)). "Service errors or throttles where the
  batch does not reach your function do not count toward retry attempts"
  ([event sources](https://docs.aws.amazon.com/lambda/latest/dg/invocation-eventsourcemapping.html)).
- **SNS and EventBridge → Lambda** invoke asynchronously. Lambda puts throttled events back in its own queue and retries
  for up to 6 hours, from 1 s to 5 min apart
  ([async errors](https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html)). Behind that, SNS
  retries a Lambda endpoint for 23 days
  ([SNS](https://docs.aws.amazon.com/sns/latest/dg/sns-message-delivery-retries.html)) and EventBridge for 24 hours
  ([EventBridge](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-retry-policy.html)).
- **Azure Functions** triggers pull no more than the instance's own concurrency: 16 calls for Service Bus, batches of 16
  for Storage queues
  ([concurrency](https://learn.microsoft.com/en-us/azure/azure-functions/functions-concurrency),
  [Service Bus](https://learn.microsoft.com/en-us/azure/azure-functions/functions-bindings-service-bus),
  [Storage queues](https://learn.microsoft.com/en-us/azure/azure-functions/functions-bindings-storage-queue)).
- **Pub/Sub push** opens its window slowly and shrinks it when pushes fail, with 100 ms to 60 s of backoff
  ([push](https://cloud.google.com/pubsub/docs/push)). **Cloud Run** holds a request for a while at its largest size and
  then answers 429 ([autoscaling](https://cloud.google.com/run/docs/about-instance-autoscaling)).
- **Cloudflare Queues** scales consumers up to their maximum concurrency
  ([consumers](https://developers.cloudflare.com/queues/configuration/consumer-concurrency/)).
- **RabbitMQ** stops at the consumer's prefetch, and a negative acknowledgement puts the message back in the queue
  (`consumer-prefetch` and `confirms` in the documentation's source).

## Decision

1. **Not enough concurrent calls: the message waits.** The broker hands over what the component can work on, plus what is
   needed to keep it busy while messages travel, as it does for a service. Nothing is refused and no delivery is spent.
   Concurrent calls stands for the trigger's own setting (SQS maximum concurrency, a Functions trigger's calls per
   instance), which is what the vendors recommend.
2. **Over a rate limit: the message goes back.** A token bucket can't be planned around like a free call: the request is
   made and answered 429. The broker counts a delivery, waits its redelivery delay, delivers again, and dead-letters or
   drops the message after the last delivery. This is the existing redelivery path, with no second mechanism.
3. **A log always waits**, also for a rate limit, because its order must hold and a throttle spends no attempt. A function
   or AI model reads one message at a time from each partition, whatever its concurrency.
4. **A Request is still refused.** Only a broker's delivery has someone to keep it.

It ships as a revision: every saved diagram plays as before until its owner chooses **Use vendor delivery defaults…**
under Planning model, which names the components it changes and can be undone.

## Taking turns

- **Nothing is split, charged or refused before it can start.** A delivery that arrives while its component is paused or
  down waits whole.
- **Endpoints don't hold each other up.** Each has its own window at the broker and its own turn at the component.
- **Components on one shared allocation take its calls in turn**, the one that started a delivery longest ago first.
- **A shared rate budget is kept for whoever it was short for.** A refused message is away until it's delivered again, so
  turns alone would leave the budget to whoever is there: a log beside a queue got 600 of 603 calls. What was refused, or
  waits, is set aside for that component, behind those before it, until it has had its turn or a second after it was due
  back. Others still use what comes in beyond it, so nothing of the rate is lost.
- **Show capacity shares the same way.** When a shared limit is too small for components fed only by brokers, the quiet
  ones get all they need and the busy ones the same share each. Requests pushed to a component share by how many there
  are, as before.
- **A log keeps its order.** A record that waits holds up the later ones of its group at that reader, and nothing else.
- **A record that costs more than the full rate budget is refused.** It would otherwise block its partition for good.
- **A dot is only cut between requests.** At ×10 a budget for 1.8 more requests takes one. Smaller pieces would let in a
  request that no budget can pay for.
- **A reader that loses its last partition gives back what it hasn't started**, and the partition's new reader takes it.
  This applies to services too. In earlier revisions those records stay stuck.

## Simplified or inferred

- With reserved concurrency alone, a few SQS messages can be dead-lettered while calls are short. The simulation takes
  the recommended setup, where none are.
- The backlog of SNS or EventBridge really sits in Lambda's asynchronous queue. It shows at the topic here.
- No batches: one message is one call, so a log feeding a function is slower per message than with real batches. Set the
  duration for one record.
- Turns on a shared allocation, and budget set aside, are our own rule, the simplest under which none starves. The pages read don't say which
  function gets an account's next free call.
- One claim is kept for each component, not for each message. When all of a queue's refused messages come back at the same
  moment, one gets in, so a queue can get down to half its even share while that lasts.
- Pollers don't ramp up, and Pub/Sub's window isn't modelled.
- A queue drawn straight to an API stands for a consumer that puts a message back after a 429.
- Whether a Cloud Run 429 counts towards Pub/Sub's dead-letter limit is not stated on the pages read.
- That a throttled Lambda call isn't billed is general knowledge, not something these pages say. Monthly use shows no
  figure for a component over its limits.
