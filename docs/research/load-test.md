# Load test: a simulation becomes a k6 script, and its results come back

Status: built on branch `load-test`, 2026-12-25.

## What people get

**File ▸ Export as ▸ Load test with k6…** (also in the canvas menu, Ctrl+K, and a saved simulation's Details) turns a saved
simulation into a [k6](https://github.com/grafana/k6) script for the real system: the same traffic over time, the
requests the diagram knows, and the expectations a client can check. The dialog shows the script, what's in it and what
isn't, with Copy and Save.

After the test, the same dialog opens the results file. It plays the simulation again and shows planned and measured side
by side, says where they differ and what usually explains it. Where a measurement from outside supports a setting, it
offers to take it over, as one undo step.

Nothing is uploaded and nothing is run from here: k6 runs on the person's own computer.

## What k6 does (read 2026-12-25)

Written for k6 1.x and 2.x. The latest are v2.4.0 (2026-11-12) and v1.8.3 (2026-11-13).

| Fact the design rests on                                                                                                | Source                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arrival-rate executors start requests on a clock, however slow the answers are. Rates are whole numbers per `timeUnit`. | [constant](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/), [ramping](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/ramping-arrival-rate/)                  |
| Each needs virtual users ready; when they run out, requests are dropped and counted in `dropped_iterations`             | [VU allocation](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/arrival-rate-vu-allocation/), [dropped iterations](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/dropped-iterations/) |
| A tagged part of a metric is in the summary only if a threshold names it                                                | [thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/)                                                                                                                                                 |
| `handleSummary` gets every metric at the end and writes files; it replaces k6's own summary                             | [custom summary](https://grafana.com/docs/k6/latest/results-output/end-of-test/custom-summary/)                                                                                                                       |
| `--summary-export` still works, in a flat shape of its own; k6 advises against it                                       | [end-of-test summary](https://grafana.com/docs/k6/latest/results-output/end-of-test/)                                                                                                                                 |
| Since v1.5.0 an opt-in machine-readable summary has a third shape, without tagged parts                                 | [v1.5.0](https://grafana.com/docs/k6/latest/release-notes/v1.5.0/), [k6-summary](https://github.com/grafana/k6-summary)                                                                                               |
| `http_req_duration` leaves out DNS and connecting; metric names and types                                               | [metrics](https://grafana.com/docs/k6/latest/using-k6/metrics/reference/)                                                                                                                                             |
| One machine manages 30,000 to 40,000 virtual users, 1 to 5 MB each, and in good cases far more requests than most tests | [large tests](https://grafana.com/docs/k6/latest/testing-guides/running-large-tests/)                                                                                                                                 |
| `-e NAME=value` sets what `__ENV.NAME` reads                                                                            | [environment variables](https://grafana.com/docs/k6/latest/using-k6/environment-variables/)                                                                                                                           |

k6 1.3.0 happened to be installed on the computer this was built on, so the script and its results file were also tried
with it, against a small local server.

## Decisions

1. **One scenario for each traffic entry and Request connection.** Traffic counts when it starts at a client (a source)
   and leaves on a Request connection. Rate = the shape × the simulation's traffic multiplier × the connection's share ×
   the part of the source's mix its filters accept. A timeline step that sends messages from a client is a burst.
   - Constant → `constant-arrival-rate`. Ramp and spike → `ramping-arrival-rate`; a jump is a stage of 0 s.
   - A burst is spread evenly over its own time, at least 100 ms: k6 has no "all at once".
   - A rate such as 0.35/s becomes 35 per 100 s. Rounding stays within 0.1%.
   - Everything stops when the simulation does.
   - Less than one request in all, also of a burst's share, or more than 100,000 a second, isn't sent, and the script says so.
   - **Virtual users.** Ready from the start: enough for answers that take 2 s, or three times what the diagram says the
     component and what it calls take. At most: enough for the connection's deadline, or k6's own limit of 60 s. k6 loses
     the requests that are due while it starts more users, so a maximum alone isn't enough. Never more than there are
     requests, and at most 2,000.
2. **Requests.** The connection's own request route, then the source's mix, then the endpoint the connection names, then a
   label such as `POST /orders`, else `GET /`, and the last is flagged. `{id}` in a path becomes `1`, flagged. The model
   has no bodies: POST, PUT and PATCH send `{}` with a comment to fill it in.
3. **It can't hit anything by accident.** There's no address in the script. Without `BASE_URL` it stops before the first
   request. Hosts in the diagram are comments, without a user or password. Redirects aren't followed, so the test can't
   wander to another host. A path with `..`, however it is encoded, `//`, a backslash or a control character isn't sent,
   so no request leaves the base address. A query parameter that is there several times is sent several times.
4. **No secrets, and one owner for each variable.** Headers and query values whose name or value looks like a credential
   come from environment variables, which the script names, also when they're written in the path. A secret inside the
   path itself has no name, so that request is left out. The names are `BASE_URL[_SHOP_API]`, `AUTH_TOKEN[_SHOP_API]` and
   `SECRET_[SHOP_API__]X_API_KEY`. Each target has its own suffix and each name is given out once, so whatever a diagram
   calls its components and headers, a target only gets its own address, token and secrets. The prefix also matters
   because `k6 run` can read the computer's own environment: a header can't ask for a variable of another program.
   A target's token replaces an `Authorization` header of the diagram's.
   **The diagram can be somebody else's.** `src/loadtest/request.ts` checks every method, path, host, header and query
   value before it gets into the script. What no ordinary request has is left out and named under "Not in the script",
   never repaired: the reader sees everything the script does.
5. **What isn't in it is said, in the dialog and in the script**: with a reason for every traffic entry, connection, expectation
   and timeline step that was left out. Messages to a broker, databases, traffic that starts inside the system, faults (k6 can't break
   the real system; the script lists when the simulation did), and the client's own retries.
6. **Expectations.** p95, p50, timeouts, lost requests and steady throughput at a source become thresholds. At a
   component they do only if every request it gets is in the script, and at a source only if all its connections are. The
   rest are comments with the reason. k6 looks once, at the end and at the whole test, so an expectation about every
   moment or some moment only goes in where that is the same: "always fewer than 10 failed" and "at some point 100
   answers", because counts never fall, but not "p95 always under 300 ms" or a rate reached "at some point".
7. **The results file** is written by the script's `handleSummary`: k6's own numbers, plus which simulation, which plan (a
   fingerprint) and which tag means what. A person can open that, a `handleSummary` file of their own, a
   `--summary-export` file or the new machine-readable summary. Those others have totals only, which is enough with one source.
   A file of ours in which no source is one of this diagram's belongs to another diagram, even with the same simulation
   id: the dialog says so and compares nothing. The CSV and
   JSON streams are one line per sample and quickly hundreds of megabytes: the dialog recognises them and names the file
   it needs.
8. **Planned** is the simulation played to its end, in a worker, without its timeline's faults, because the test didn't have them. A checkbox puts them
   back for people who broke the real system at the same moments. A client's call that a deny rule blocks fails at once
   in the simulation and would be among its answers. k6 never makes it, so here it is blocked and counted, but isn't an
   answer, and the client's other traffic is compared as usual.
9. **"About the same"** is within 25% or 20 ms for times (the simulation counts in steps of 10 ms), 5% for the rate and one point for errors. The dialog never says
   the simulation was right or wrong, only how far apart they are and what usually explains it.
10. **All answers count in the times, errors too.** The simulation counts them, and k6's `http_req_duration` does too.
    A diagram with a planning model before `p3-w1` has no planned times, since the simulation doesn't record them there.
    The dialog says so, and offers no settings either: it couldn't rule out a queue.
11. **Taking over a measurement** is offered only when the client's number is about one component: it has nothing behind
    it, plain settings, at least 50 answers, and a p95 within 1.9 times the median, which is all a processing time with
    its variation can express. It changes somebody's model, so in doubt it isn't offered, with the reason:
    - The requests, or what is behind the components, have changed since the test (the plan's fingerprint covers both).
    - The simulation has requests waiting there at any moment, or the measured time would take more than 70% of its
      places, counting the capacity the simulation adds.
    - More than 20% of the answers were errors, or more than 1% timeouts and refusals, which have times of their own.
    - It scales by itself (autoscaling that is off doesn't) or has resources set, or the file's numbers contradict each
      other.

    Everything else points to **Draw it from real traces**: from outside nobody can tell which component is slow.

12. **The script's comments are in the app's language**, like the review report. Code and names are plain ASCII.

## Results are untrusted

At most 5 MB; numbers must be finite and not negative, a p95 below its median or counts that don't add up aren't used; at most 5,000 metrics; only own keys are read, and tags only by
the names this app gives (`s1`, `r1`); text is cut and cleaned of control and direction characters. Errors
say what kind of file it is, never what's in it.

## Left out

- Reading CSV and JSON streams.
- Network delay from k6's connecting time: it's measured once for each new connection, and would be a guess.
- A script for messages (Kafka, queues): that needs k6 extensions.
- Per-endpoint planned times: the simulation records them for a source, not for each request it sends.
