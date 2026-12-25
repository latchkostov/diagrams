## Queues in front of functions and outside APIs

- **No new control.** The queue in front of a function now does what people expect. Concurrent calls, the rate limit,
  Max deliveries and Redelivery delay mean what they say, and nothing asks for a choice between waiting and rejecting.
- **The same words for the same thing.** A full function behind a queue reads like a full service: its backlog grows. The
  words "may be rejected" and the Rejected count stay for Requests and rate limits, where something is refused.
- **What to do about it.** Show capacity suggests **Increase allocation** when messages wait, and **Reduce calls** when
  they are refused.
- **A refused delivery isn't the end.** In slow motion and the trace it says Rejected, then travels back to its queue.
  After the second refusal the retries fold into one step, as failed attempts do.
- **Older diagrams don't change by themselves.** The upgrade is the one people know from vendor delivery defaults. It
  now names each function or API whose messages stop being lost.
