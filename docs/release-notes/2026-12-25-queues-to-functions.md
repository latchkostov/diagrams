## Queues keep what a function or API has no room for

A queue, topic or stream connected straight to a function, an AI model or an outside API used to lose every message over
the limit. In new diagrams nothing is lost that way:

- **No free call:** the message waits in the queue until the function can take it, as it does in front of a service.
- **Over a rate limit:** the message goes back and is delivered again after the queue's redelivery delay. After the last
  delivery it goes to the dead-letter queue.
- **Kafka, Kinesis and other logs** always wait, so the order holds. A function reads one message at a time from each
  partition.
- **Endpoints and shared limits take turns:** a busy endpoint doesn't hold up messages for another one, and functions that
  share an account's calls or an API's rate limit all get their share.
- **Fewer partitions while it runs:** consumers that lose their last partition hand their messages on, so none get stuck.

Requests over a limit are still rejected, because nobody keeps them. Show capacity, Checks, Monthly use, slow motion and the
About guides say the same.

**Allocated concurrency** alone now sets how many calls a function takes. The default of 4 concurrent calls no longer
holds it back.

New API gateways (Kong, APISIX, API Management, Apigee and GraphQL) add 60 ms, as AWS API Gateway does, instead of 250 ms.

Diagrams you already have play as before. To switch one over, right-click an empty part of the canvas and choose
**Diagram properties**. Under **Planning model**, choose **Use vendor delivery defaults…**. It lists what changes, and
you can undo it.
