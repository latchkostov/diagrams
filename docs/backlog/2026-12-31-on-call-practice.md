## On-call practice: next steps

From [on-call practice](../research/on-call-practice.md). None of these is needed for what's there now.

- **Follow one request.** Live's message trace would show where a request waits. It needs its own card in this view, and a
  check that the trace's words don't name the fault.
- **The event log.** `SealedController` already leaves out the lines that would tell. It's one more panel, so add it only
  if people ask for it.
- **More cases:** a cache that stopped answering, one partition that gets all the traffic, a pool that is too small. Each
  needs its line of evidence in `src/challenges/evidence.fixture.ts`.
- **Translations** of the new `challenge.onCall`, `challenge.slowPages`, `challenge.failingCheckouts` and
  `challenge.stuckBookings` messages. A translation may not give away more than the English does.
