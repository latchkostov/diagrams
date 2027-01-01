## A paused caller must resume before it can answer

A paused service now holds replies and retries in the order they arrived. Dependencies can still
finish and timeouts still run. The service waits until it resumes to send queued requests, spend
retry budget or fill a cache. If the service goes down first, its caller sees an outage and can retry.
A successful reply from a dependency still counts as a success for that dependency.

Reset clears buffered replies and retries. Changing the number of requests per dot during a pause
keeps retry counts consistent with the original failure. When a shared fetch finishes, the latency
breakdown assigns any remaining pause to the waiting service. A reader can release its thread
while other non-blocking requests finish.
