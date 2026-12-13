## Faster capacity estimates for routed queues and topics

Inputs & capacity now reuses routing decisions while it works out how much
traffic each consumer receives. This saves repeated filter checks on diagrams
with many subscriptions or messages that loop back through a broker.
Each new estimate starts fresh, including after you edit a route.
