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

| Fact the design rests on                                                                                                 | Source                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arrival-rate executors start requests on a clock, however slow the answers are. Rates are whole numbers per `timeUnit`.   | [constant](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/), [ramping](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/ramping-arrival-rate/)                                                    |
| Each needs virtual users ready; when they run out, requests are dropped and counted in `dropped_iterations`               | [VU allocation](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/arrival-rate-vu-allocation/), [dropped iterations](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/dropped-iterations/)                                  |
| A tagged part of a metric is in the summary only if a threshold names it                                                 | [thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/)                                                                                                                                                                               |
| `handleSummary` gets every metric at the end and writes files; it replaces k6's own summary                              | [custom summary](https://grafana.com/docs/k6/latest/results-output/end-of-test/custom-summary/)                                                                                                                                                     |
| `--summary-export` still works, in a flat shape of its own; k6 advises against it                                        | [end-of-test summary](https://grafana.com/docs/k6/latest/results-output/end-of-test/)                                                                                                                                                               |
| Since v1.5.0 an opt-in machine-readable summary has a third shape, without tagged parts                                  | [v1.5.0](https://grafana.com/docs/k6/latest/release-notes/v1.5.0/), [k6-summary](https://github.com/grafana/k6-summary)                                                                                                                             |
| `http_req_duration` leaves out DNS and connecting; metric names and types                                                | [metrics](https://grafana.com/docs/k6/latest/using-k6/metrics/reference/)                                                                                                                                                                           |
| One machine manages 30,000 to 40,000 virtual users, 1 to 5 MB each, and in good cases far more requests than most tests   | [large tests](https://grafana.com/docs/k6/latest/testing-guides/running-large-tests/)                                                                                                                                                                |
| `-e NAME=value` sets what `__ENV.NAME` reads                                                                             | [environment variables](https://grafana.com/docs/k6/latest/using-k6/environment-variables/)                                                                                                                                                         |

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
2. **Requests.** The connection's own request route, then the source's mix, then the endpoint the connection names, then a
   label such as `POST /orders`, else `GET /`, and the last is flagged. `{id}` in a path becomes `1`, flagged. The model
   has no bodies: POST, PUT and PATCH send `{}` with a comment to fill it in.
3. **It can't hit anything by accident.** There's no address in the script. Without `BASE_URL` it stops before the first
   request. Hosts in the diagram are comments. Redirects aren't followed, so the test can't wander to another host.
4. **No secrets.** Headers and query values whose name or value looks like a credential come from environment variables,
   which the script names. With several targets each has its own token variable, so one's token never goes to another.
5. **What isn't in it is said, in the dialog and in the script**: with a reason for every traffic entry, connection, expectation
   and timeline step that was left out. Messages to a broker, databases, traffic that starts inside the system, faults (k6 can't break
   the real system; the script lists when the simulation did), and the client's own retries.
6. **Expectations.** p95, p50, timeouts, lost requests and steady throughput at a source become thresholds. At a
   component they do only if every request it gets is in the script. The rest are comments with the reason.
7. **The results file** is written by the script's `handleSummary`: k6's own numbers, plus which simulation, which plan (a
   fingerprint) and which tag means what. A person can open that, a `handleSummary` file of their own, a
   `--summary-export` file or the new machine-readable summary. Those others have totals only, which is enough with one source. The CSV and
   JSON streams are one line per sample and quickly hundreds of megabytes: the dialog recognises them and names the file
   it needs.
8. **Planned** is the simulation played to its end, in a worker, without its timeline's faults, because the test didn't have them. A checkbox puts them
   back for people who broke the real system at the same moments.
9. **"About the same"** is within 25% or 10 ms for times, 5% for the rate and one point for errors. The dialog never says
   the simulation was right or wrong, only how far apart they are and what usually explains it.
10. **All answers count in the times, errors too.** The simulation counts them, and k6's `http_req_duration` does too.
11. **Taking over a measurement** is offered only when the client's number is about one component: it has nothing behind
    it, plain settings, at least 50 answers, and a p95 within 1.9 times the median, which is all a processing time with
    its variation can express. Everything else points to **Draw it from real traces**: from outside nobody can tell which component is slow.
12. **The script's comments are in the app's language**, like the review report. Code and names are plain ASCII.

## Results are untrusted

At most 5 MB; numbers must be finite and not negative; at most 5,000 metrics; only own keys are read, and tags only by
the names this app gives (`s1`, `r1`); text is cut and cleaned of control and direction characters. Errors
say what kind of file it is, never what's in it.

## Left out

- Reading CSV and JSON streams.
- Network delay from k6's connecting time: it's measured once for each new connection, and would be a guess.
- A script for messages (Kafka, queues): that needs k6 extensions.
- Per-endpoint planned times: the simulation records them for a source, not for each request it sends.
