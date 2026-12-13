## Compare completed simulations in Checks

The question is how two saved runs behaved. After **Run simulations**, a collapsed
**Compare runs** section appears when at least two simulations finished. Use Run A
and Run B to choose a pair. Picking the other run swaps them. Duplicate titles
include the simulation ID. Native controls follow the existing action and
Expectations in keyboard order. The result stays in the bounded Checks area.

The worker collects totals during the existing pass. A finished run at exactly
60 seconds qualifies. Skipped or truncated runs stay out of the comparison.
Editing hides stale results, Undo restores matching results, and comparing
never changes the document, findings or agent report.

Drops sum the node counters, including planned drops and shed traffic without a caller.
One failed request can cause drops at several callers or on multiple attempts.
Admission rejections are a separate counter. Messages
left in brokers with no reader are counted separately. Each rate divides the
real message count by the entire played duration, including idle time. Both
sampling scales are visible because changing scale can affect the outcome.

Processed counts describe a shared terminal processor, store or sink with
one incoming flow. Each completed attempt counts, including repeated work after
a timeout or redelivery. Local injections, denied routes and dead-letter inputs
can obscure the source of that work. The summary excludes
those cases and keeps up to eight eligible destinations per run in file order.
It matches by ID and leaves out missing measurements. The table makes no
overall ranking. Latency comparisons need compatible measurement windows
because a fault can reset a histogram.

Try the **Compare completed runs** Lab preset, open it in the editor and use
**Checks → Run simulations → Compare runs**. One run slows the worker while
keeping the same ten jobs and four-second window.
