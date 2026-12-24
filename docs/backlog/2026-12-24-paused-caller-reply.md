## A caller that goes down while paused still completes its answered requests

Pause a service while a blocking call of its is under way, let the reply arrive, then take the service down: it
completes those requests while it is down (3 of 3 in a page with a 300 ms call, no fallback involved). A reply that
arrives while the caller is paused decides the call (`settleAttempt` in `src/sim/engine.ts`), and going down later
doesn't change a decided outcome. A fallback's answer already waits until the caller resumes; a reply should do the
same. This changes runs that pause a caller mid-call, so review their goldens.
