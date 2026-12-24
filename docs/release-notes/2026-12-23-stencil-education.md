## Built-in stencil education for the first ten components

Ten core stencils now include concise, engine-accurate guidance explaining what
each component does, what limits it in the simulation and how to fix common
bottlenecks or failures: **Service** (`generic.service`), **Amazon API Gateway**
(`aws.api-gateway`), **F5 BIG-IP** (`f5.bigip`), **Amazon SQS** (`aws.sqs`),
**Kafka Topic** (`kafka.topic`), **PostgreSQL** (`postgres`), **Redis Cache**
(`redis.cache`), **AWS Lambda** (`aws.lambda`), **Web Browser** (`client.browser`)
and **External API** (`generic.external-api`, inherited by branded variants such
as Square and Braintree).

Where space is tight — the edit-mode node hover card, Stencils library cards and
the Add rail's tooltips — each entry shows its one-line summary. The full
three-part **About** section appears in the Stencils library drawer and inside a
collapsed-by-default **About** disclosure at the bottom of the node inspector,
loaded lazily so startup and exported interactive HTML files stay unaffected.
