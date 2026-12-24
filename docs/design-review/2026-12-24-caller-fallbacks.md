## Caller fallbacks

- **One switch.** "Answer from a fallback" sits under the circuit breaker in a Request's settings, with Off and On.
  Its time appears only when it's on. A simulation's own value says so and shows the diagram's, as the breaker does.
- **No new chrome.** The existing call pill gains a share: "8 held · fallback 38%", "● Open · fallback 100% · 3 s". It
  covers the last 10 seconds, so it fades out after an outage. The caller's readout holds the running total.
- **Honest, not alarming.** A degraded answer isn't a problem or a loss, so nothing turns red for it. The hover card
  no longer says only "no failures" for a caller that is answering from a fallback: it gives the count.
- **The result line leads with the outcome.** "Every request was answered, 467 from a fallback" replaces the breaker's
  recovery message when a fallback answered, because it's what the visitors got.
- **No nagging.** Checks doesn't suggest a fallback. The switch's own hint says when one is right and when it's wrong.
- **Phone.** The opened result ran under its close button once the line grew. It now leaves room.
- **Checked** in the running app at 1440 × 900 and 390 × 844, light and dark, and in the Lab
  (`?view=lab&preset=caller-fallback`: before, answering, open and after).

## The example uses a slow dependency, not a dead one

A component that is down refuses calls at once, so a timeout has nothing to do. Reviews answers ten times slower
instead, which is an outage to its callers and shows why a fallback still needs a timeout and a breaker. Each of the
three runs has the same two expectations, and each of the first two fails a different one.
