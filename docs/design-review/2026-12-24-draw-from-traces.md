## Draw it from real traces

An import like the others: Open, drop or paste. No new control anywhere.

### What was decided

- **The report carries the doubt, not the canvas.** One new section, **Measured**, lists each component's rate, average
  time, p95 and errors. Notes above it say how far to trust them. Nothing is marked on the diagram itself.
- **Never a guess as a measurement.** Under 50 requests or 10 seconds no rate is claimed; the sources get a stand-in
  rate and the report says so. Without sampling information, it says that real traffic is higher if the file is a sample.
- **Own time on each service.** A service that waits 200 ms for another isn't slow itself. In Live, callers wait for
  their calls, so the whole request still takes about as long as measured.
- **Failures count where they started**, so one broken service doesn't turn all its callers red. What a database or
  queue broke stays with its caller, because those can't fail in Live. Every error is on exactly one of the two.
- **Files from different times** count only the time they cover, and the report says so in one sentence.
- **Slow traffic is sped up** only as far as the services could take in the traces: healthy there, healthy here.
- **Room for twice the measured load.** Traces don't say how many requests a service can take at once. With the default,
  a healthy busy service would look overloaded. The report names the assumption when it was needed.
- **Calls per request** can't be more than one in Live. The connection says ×3, and the report says what it means.
- **One label at most per connection**: the operation, when all calls had the same one.
- **"orders database"** when a service and its database share a name, so messages in Live name the right one.
- **Too large** has its own words: export fewer traces or a shorter time.

### Checked

The report at 1440 × 900 with 11 rows: each on one line, after "0% errors" was dropped from rows without failures. A
share too small to write out is "<0.1%". The
made-up shop in Live: rates within a tenth of what was measured, no false overload. Real errors do raise the usual
"losing messages" banner.

### Not solved

A large system draws every service at once. The import's own picker helps over 300 components, but only by namespace.
