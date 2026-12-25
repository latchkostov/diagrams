# Draw it from real traces

Research and plan, 24 December 2026 (roadmap feature 5). Open an exported OpenTelemetry, Jaeger, Tempo or Zipkin JSON
file and get the services that really called each other, with measured rates, durations and error rates filled in. The
file is read on this device, like the other [infrastructure imports](imports.md).

It is one more reader for the same pipeline: `src/interop/traces/` turns a file into spans, then into the
`ImportGraph` that `infra/pipeline.ts` maps, lays out, validates and reports on.

## Formats

| Format              | Shape                                                                                                                                                                                                                                                               | Where it comes from                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **OTLP JSON**       | `resourceSpans[].scopeSpans[].spans[]` (`instrumentationLibrarySpans` before OTLP 0.19). Ids are hex, any case. Enums are integers, but some writers use the names. 64-bit integers are decimal strings or numbers ([specification][otlp], [example][otlp-example]) | `otlphttp` debug output, SDK file exporters |
| **OTLP JSON lines** | One such object per line; metrics and logs go on lines of their own ([Collector file exporter][fileexporter])                                                                                                                                                       | the Collector's `file` exporter             |
| **Tempo**           | `batches[]` with the same content (v1), or `trace.resourceSpans[]` (v2). Ids are base64, enums are names ([tempo.proto][tempo], [API][tempo-api])                                                                                                                   | `/api/traces/<id>`, Grafana's trace export  |
| **Jaeger**          | `data[].spans[]` and `data[].processes`. Times in microseconds, `references[]` with `CHILD_OF` and `FOLLOWS_FROM`, the kind in the `span.kind` tag ([model.go][jaeger])                                                                                             | Jaeger UI, `/api/traces`                    |
| **Zipkin v2**       | An array of spans, or an array of traces. Microseconds, `localEndpoint.serviceName`, client and server halves may share one id ([zipkin2-api.yaml][zipkin])                                                                                                         | Zipkin UI, `/api/v2/traces`                 |

One file may hold several exports: an array, one per line, or objects one after another. Metrics and logs are counted
in the report and skipped. A line that isn't JSON (an export cut off half-way) is counted and skipped too. No message
repeats the text that failed to parse: the browser's own `JSON.parse` error quotes it.

A file is recognised by its keys anywhere in the text, because Jaeger may list thousands of processes before the first
span (`sniff.ts`). AsyncAPI, Terraform and Kubernetes are asked first. Zipkin has no key of its own, so it takes a list
whose items have an `id` beside the `traceId`, both hex: a log line has only the second.

## From spans to a diagram

A _request_ of a service is a span that enters it: its parent is in another service, it is a root, or its parent isn't
in the file. A server span inside another span of the same service (two instrumented layers) isn't a second request.

| In the file                                                                                                   | On the canvas                                                                                                               |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `service.name`                                                                                                | One component. `service.namespace` is its subtitle when two services share a name, and a boundary when the file has several |
| `telemetry.sdk.language`, `cloud.platform`                                                                    | The stencil: Java, .NET, Node.js, Python, Go, Browser, Lambda… else Service                                                 |
| A span whose parent is in another service                                                                     | A request between the two; a message when it's a producer and a consumer that name no broker                                |
| A client span nobody answered, with `db.system.name` or `db.system`                                           | The database or cache, one per system, host and database name                                                               |
| … with `service.peer.name`, `peer.service`, `server.address`, `net.peer.name` or a URL's host                 | The service of that name if the file has it (its span was lost), a known product, or an outside service                     |
| … with nothing that names the other side                                                                      | Not drawn, counted                                                                                                          |
| `messaging.system(.name)` and `messaging.destination.name` (or `.template`, or `messaging.destination`)       | A topic or queue between the producer and the consumers, with the consumer group                                            |
| A consumer with another destination than the producer it's linked to (an exchange and its queue, SNS and SQS) | Both, joined                                                                                                                |
| Root server spans                                                                                             | **Users**, who send the measured rate                                                                                       |
| Requests whose parent isn't in the file                                                                       | **Untraced callers**, when they're over a tenth of a service's requests; else counted                                       |
| Root spans that aren't server spans                                                                           | A **Schedule** that starts the work                                                                                         |
| Health checks and scrapes (`/healthz`, `/metrics`…) that call nothing                                         | Not drawn, counted, and left out of the averages                                                                            |

Parents, then links, join a consumer to its producer: the messaging conventions
[recommend links][messaging] and allow parents.

Older instrumentation says less, so its own names count too (`products.ts`, and the lists in `spans.ts`):

- **Brokers.** Brave names the broker as the remote endpoint and the topic or queue in `kafka.topic`, `rabbit.queue`,
  `rabbit.exchange`, `rabbit.routing_key`, `jms.queue` or `jms.topic`; OpenTracing has `message_bus.destination` and
  `peer.service`. A send is never drawn as a request. A sender that names only the broker sends to the queue its
  message was taken from, or to several. Brave's consumer may continue the sender's request instead of its send. Then
  the two are matched by the parent they share, if they also share a broker or a queue and disagree on neither. When that
  parent isn't in the file, a send that names the queue goes first. When it is, there must be exactly one send that fits,
  by another service and no later than the consumer. Between several that could be it, none is taken: an **Untraced
  callers** too many is better than an arrow that isn't true.
- **Taking a message** is a moment in Brave ("poll"), with the work in a span below it. Both count, not the gap,
  and an error in either is the request's.
- **Databases.** A query tag (`sql.query`, `cql.query`…) says it's a database. Only its presence is used, never its text.
  A peer `mysql-shop` is MySQL's "shop"; a peer called just `memcache` is that product.
- **A database traced as a service of its own** (older Jaeger clients) is drawn once.
- **A client span around other client spans** that names no target of its own (a retry policy, a repository) isn't the
  call. The ones in it are, unless a service answered it.
- When messages only go round between services and topics, the ones whose sender isn't in the file start the traffic.

Odd data: a span listed twice counts once; a span that is its own ancestor is cut loose; a service that calls itself is
mentioned, not drawn, and the call is part of the request that made it, so its time and errors count once; a retry is one
more call.

## Measured numbers

The diagram uses planning revision `p4-w2`, where a caller waits for the services it calls, so own time plus waiting
gives the measured total.

| Number            | Setting                                | How                                                                                                                                                                                                                       |
| ----------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate              | `ratePerSec` on the sources            | Requests that enter the system ÷ the time they cover, without long gaps (below)                                                                                                                                           |
| Calls per request | `share` on the connection              | Calls ÷ requests of the caller. The model can't make more than one call per connection, so 4.2 plays as 1; the connection says ×4.2 and the report says what that does to the callee's rate                               |
| Processing time   | `latencyMs`, `jitter`                  | The request's span minus the time covered by its outgoing calls. The average, because the average decides how much work fits; `jitter` is set so that 95% finish within the measured p95, as far as an even spread allows |
| Error rate        | `failureRate`, `api.errorRate` outside | Each failed request once, where it began (below)                                                                                                                                                                          |
| Instances         | `replicas`                             | Distinct `service.instance.id`                                                                                                                                                                                            |

**Own time.** Overlapping calls count once (a union of intervals, clipped to the request). An outgoing call is measured
by the caller's client span, on the caller's own clock, so clock skew doesn't matter. Only when there is no client span
is the callee's span used; if its clock puts it outside the request, it is centred in it, as Jaeger does. Sending to a
broker stays in the service's own time, because the simulation has no cost for it.

**Errors.** One question decides who carries an error: can what's drawn for the target fail in Live? A service and an
outside service can. A database, a queue and a gateway can't, and neither can a target with too few calls to claim an
error rate. If it can, it carries the error; if not, whoever called it does, up to the first that can (`attribute` in
`measure.ts`). A later call like the failed one that goes well makes up for it: what fails after that is the caller's own.
A timeout is the caller's.

**The time covered.** A silence of over a minute, and over 20 times the usual pause between requests, separates two
exports: only the stretches count, and the report says how many there are. Each must have 10 requests over 10 seconds, or
it's how the traffic is (a schedule's bursts), not an export. A few requests far from the rest are a clock that's off.

**A gateway** passes every request on in Live. One that calls several services, or not each time, or has errors of its
own is drawn as a service, and the gateway is offered in the report.

**Requests at once** isn't in a trace. Left at the default, a healthy service would show as overloaded. Live gets room
for twice the measured load, and the report says that this is an assumption.

### Sampling

A trace export is usually a sample.

- A `th` value in `tracestate` gives the probability (`1 − T ÷ 2^56`, [specification][th]); so do a
  `sampling.probability` attribute and Jaeger's `sampler.type: probabilistic` with `sampler.param`. When every trace has
  one, each counts `1 ÷ probability` times, in the p95 too, and the report says so. A trace has one probability, the
  lowest of its spans: with two, a call in every request would look like one in half of them.
- Otherwise the rates count what's in the file, and the report says that real traffic is higher if the traces are a
  sample or the export stopped at a limit.
- A mixture isn't scaled.

### When the numbers are thin

**50 requests** is the least for a rate, an error rate or a p95. A rate from 50 is good to about ±14%, the p95 is the
third slowest, and no failures in 50 still allows 6%. Jaeger's search returns 20 traces by default, so many files are
under it, and there the rate only shows how the search was limited.

- Under 50 requests into the system, or under 10 seconds, no rate is claimed. The sources share a stand-in rate in the
  measured proportions, and the report says it isn't measured.
- Under 50 requests to a service, its average time is used, with the number it rests on. No p95 and no error rate.

If the measured traffic is slower than one request a second, the import adds an "Imported traffic" simulation that
plays it up to 100 times faster, but never more than half of what the services can take at once: what kept up in the
traces keeps up there. The rates themselves stay as measured.

## Privacy

Spans carry customer data, so the reader works from a list of attributes it wants and never copies the rest: no URLs,
SQL, headers, user ids or events reach the graph.

All text that does goes through one door, `names.ts`, and it's an allow-list: a piece of text stays only when it has the
plain shape of a name.

- **Names** (service, topic, database, group, AWS API): letters, a few digits and the usual separators. E-mail
  addresses, IP addresses (dotted or with hyphens), ids, card and phone numbers, keys and tokens become `{id}`:
  `orders-8f14e45f` → `orders-{id}`. A name that is a path is cut like one.
- **Hosts** by name only, looked at as a whole before they're split: `ec2-10-0-1-2.compute-1.amazonaws.com` holds an
  address. A bare address is never shown.
- **Operations** come from `http.route` or an RPC method. Only a route is trusted to be a template, and a parameter stays
  only when it's an identifier in its brackets (`{sku}`, `:id`, `<int:pk>`). Any other path, one in a span's name too,
  keeps its first real part only: `/api/users/jane/orders` → `/api/users/…`. A free-text span name isn't used.
- No network requests. No console output.

A word can't be told from a person's name: a site whose pages start with one (`/jane`) and records no routes could still
show it, and so could a topic called `jane.doe`.

`tracesPrivacy.test.ts` plants the same hostile values in every string of a sample file in each format, and in every
attribute that's read (`ATTRIBUTES` in `spans.ts`), so a new field can't be forgotten.

## Size

The limit stays at 8 MB for everything opened (`LIMITS.maxTextChars`), about 5,000 to 20,000 spans. Over it, a trace
file gets its own message: export a shorter time, or split a file with one export per line.

Measured on a desktop (Node 24, generated shop traces, reader to finished diagram):

| File   | Spans  | Time   |
| ------ | ------ | ------ |
| 1.4 MB | 3,774  | 30 ms  |
| 4.6 MB | 12,580 | 105 ms |
| 9.9 MB | 27,046 | 230 ms |

That is one short pause at the limit, so the reader runs on the page like the other importers, with no worker. Files
built to be slow (one id on 20,000 spans, a chain of 20,000 parents) are part of the tests.

## Left out

- Span events, exceptions and logs.
- Endpoints per service. The operations are in the file, but a diagram with every route is not a diagram.
- Network delay between services (client span minus server span).
- Failures of databases and queues as their own: the report has the rate.
- Files over 8 MB, compressed files, protobuf.
- Percentiles that an even spread can't show (a p95 over 1.9 times the average): the report has the number.

[otlp]: https://github.com/open-telemetry/opentelemetry-proto/blob/main/docs/specification.md#json-protobuf-encoding
[otlp-example]: https://github.com/open-telemetry/opentelemetry-proto/blob/main/examples/trace.json
[fileexporter]: https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/exporter/fileexporter
[tempo]: https://github.com/grafana/tempo/blob/main/pkg/tempopb/tempo.proto
[tempo-api]: https://grafana.com/docs/tempo/latest/api_docs/
[jaeger]: https://github.com/jaegertracing/jaeger/blob/v1.62.0/model/json/model.go
[zipkin]: https://github.com/openzipkin/zipkin-api/blob/master/zipkin2-api.yaml
[messaging]: https://github.com/open-telemetry/semantic-conventions/blob/main/docs/messaging/messaging-spans.md
[th]: https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/trace/tracestate-handling.md
