## Load test with k6: follow-ups

- **Planned times for each request.** The simulation records them for a client, not for each request it sends, so the
  "Each request" table has measured times only.
- **Sample bodies.** The model has none, so POST, PUT and PATCH send `{}`, flagged. Reading them from an imported OpenAPI
  file would need a place for them in the diagram's file.
- **k6's CSV and JSON streams** are recognised but not read. They could show the rate over time beside the simulation's.
- **Messages.** A script for Kafka or a queue needs k6 extensions, and so a k6 build of one's own.
- **Newer k6.** Tried with k6 1.3.0. Try the script with the latest 2.x, which wasn't available where it was built.
- **Services much slower than the diagram says.** k6 loses the requests that are due while it starts more virtual users: a
  service that took 4 s, with 40 ms in the diagram, got 171 of 201. The summary counts them as "not sent". More users from
  the start would cost memory in every other test.
- **Older planning models** have no planned times. The dialog could offer the upgrade itself instead of saying where it is.
- **Translations.** The `loadTest` messages are English until the next round.
- **Left out on purpose:** running the test from the app, and network delay from k6's connecting time, which would be a
  guess.
