## Draw it from real traces

Open a file of exported traces and get a diagram of the services that really called each other. OpenTelemetry JSON (also
one export per line, as the Collector writes it), Jaeger, Tempo and Zipkin files work. Open, drop or paste one, like the
other imports.

- **What you get**: a component per service, the databases, queues and outside services they call, and the connections
  between them, laid out and editable.
- **Measured numbers**: how often each service was called, how long its own work took and how often it failed. They are
  filled in, so **Live** plays the measured traffic straight away.
- **What the numbers are worth**: the import report lists what was measured. It says when traces are only a sample, and
  when a file holds too few requests to measure a rate.

The file is read on this device and never uploaded. Addresses, queries, ids and other values in the traces are left out
of the diagram.
