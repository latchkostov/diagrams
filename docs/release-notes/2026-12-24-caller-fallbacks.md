## Answer from a fallback

A Request can now answer when its call finally fails: a cached value, a default, or a page without that part. Select
the connection, open **Simulation**, and turn on **Answer from a fallback**. It answers 5 ms after the call fails
unless you set another time, and a saved simulation can switch it on or off for itself. Diagrams that don't use it
run exactly as before.

- The caller's work completes, and so does the request that asked for it. Both count as degraded, never as lost.
- The failed call still counts as failed, still opens the breaker, and keeps the time it took. A fallback on a call
  with no timeout still waits as long as the call does.
- While it runs, the call pill says what share of recent calls the fallback answered. A followed message says why.
- The drill report names each caller that answered from a fallback and how many requests that was, beside what was lost.
- **Degraded** is a new measure for expectations.

It suits optional data, such as reviews or recommendations. It is wrong for taking a payment.

## An example: a page without its reviews

**Browse examples → Reliability → A page without its reviews** plays one outage three times. With no protection the
page stalls and visitors wait six seconds. With a timeout and a circuit breaker it stays quick, but 467 views fail. With
a fallback too, every visitor gets a page, 467 of them without reviews.

## Agents can compare drills

`check_diagram` takes `drills: true` and returns each outage's window from the drill report: what was lost, which
callers were hit, which answered from a fallback, and how long recovery took. An agent can now compare two drills.
