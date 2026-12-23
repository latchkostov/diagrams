## Caller fallbacks

A call can only succeed, fail or time out. Real callers often answer from a
fallback when a dependency is down: a cached value, a default, or a degraded
response. Model a `caller.fallback` on Request connections (for example
`{ "on": ["callee-down", "breaker-open", "timeout"], "latencyMs": 5 }`) that
completes the caller's work as degraded rather than failed. It changes how
calls finish, so `resilienceInvariants`, `waitingPlan`, the Checks and the
drill report need updating with it.
