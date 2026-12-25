## Full catalogue coverage for stencil About guides

Every component in the 278-stencil library now has a concise, engine-accurate
**About** guide explaining what it does, what limits it in the simulation and
how to fix common bottlenecks or failures. Building on the first ten entries,
45 new family and product entries cover language runtimes, batch jobs,
schedulers, CI/CD deployers, workflows, stream processors, partitioned and
non-partitioned brokers (including Kinesis shards, Google Cloud Pub/Sub,
Azure Service Bus, Storage Queue and RabbitMQ), NoSQL (including DynamoDB),
object, search, vector and warehouse stores, API gateways, GraphQL, CDNs, load
balancers, service meshes, DNS, network appliances, telemetry sinks, secret,
config and identity dependencies, Stripe and AI model APIs.

The full **About** text (`limits`, `fix` and section headings) now lives in its
own lazy `stencilAbout` translation bucket and downloads only when someone
expands **About** in the inspector or opens a stencil's details drawer, leaving
startup and canvas download sizes unchanged.
