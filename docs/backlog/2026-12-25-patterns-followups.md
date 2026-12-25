## Patterns: follow-ups

- **Failed attempts look like losses.** While a topic or service is down, its counter includes every attempt a retrying
  caller makes, so the outbox's Order events shows hundreds dropped although Billing gets every event. True of any diagram.
- **Messages behind the phone's sheet.** With Properties open on a phone, a message such as "Added after Checkout" is behind
  the sheet, its Undo too. True of every message; the layers are a decision of `2026-10-25-toast-layering.md`.
- **Left out until the simulation can show them:** claim check (a message's size has no effect), idempotent consumer
  (messages have no identity) and bulkhead (a caller has one pool of threads).
- **The vendor's own queue.** Patterns use generic stencils. Which vendor a diagram uses isn't predictable, and vendor
  stencils have delivery rules that would change what a pattern shows.
- **Properties doesn't name a circuit breaker while folded.** The Simulation heading of a connection with one can say "Off",
  which is about its retries.
- **Saved simulations keep their settings by connection.** When a pattern cuts a connection in two, a simulation's own
  settings for its sender stay with the connection's id, which may now be the last part.
- **Ctrl+K rows that do nothing while presenting.** Rename, Properties and AI panel are listed there, as in live view, but
  what they open isn't shown while presenting. Traffic from a CSV file does open. They were there before patterns.
- **The on-device model** in the AI panel can't add patterns. Its list of operations is short on purpose.
- **Translations.** The `pattern` and `patternAbout` messages are English until the next round.
