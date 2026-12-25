## Queues in front of functions and managed APIs lose messages

Found while checking the stencil About guides against the engine (`p4-w2`).

- **A queue connected straight to a managed component does not hold work back.** Functions, Lambda, Stripe and AI
  model APIs reject calls over their limit. A queue delivers to them at once, and a rejected delivery is lost: it is not
  delivered again and does not reach the dead-letter queue. Real queues deliver again. Until this changes, the guides
  recommend a queue and a worker service, which works.
- **Allocated concurrency does not raise the default of 4 concurrent calls** on Azure Functions, Cloud Functions,
  Workers and Fastly Compute. Only Concurrent calls does. Someone who sets only the first still sees calls rejected.
- **A denied Request also counts as failed and dropped** on the firewall and the caller. `docs/SIMULATION.md` says
  blocked traffic is never dropped.
- **Rate limiter description:** the library says work over the limit waits its turn. With a rate limit set, the engine
  rejects it. Fix the description (translated) or let the limiter hold work.
- **Different default latency for API gateways:** a new Kong, APISIX, API Management, Apigee or GraphQL node gets
  250 ms, AWS API Gateway gets 60 ms.
