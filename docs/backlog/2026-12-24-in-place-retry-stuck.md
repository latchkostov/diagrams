## A reader that retries in place with no work of its own gets stuck in playback

From `p3-w1`, a reader with `retry: "inplace"`, `latencyMs: 0`, a `failureRate` and a call to make keeps some messages
forever: its slots fill until it refuses work. With 10 ms of work it doesn't happen, nor before `p3-w1`, nor when failed
messages go back to the broker.

Example (planning `p3-w1`): 20/s through a topic to a function with those settings and `failureRate: 0.5`, which calls a
store that takes 500 ms. After a minute 400 messages are in flight (two instances of 200) and new ones are refused; with
`retry: "requeue"` 13 are. Found by `src/cost/playback.heavy.test.ts`, which leaves the case out.
