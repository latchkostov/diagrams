## Compare p95 latency at a shared destination

In **Checks → Run simulations → Compare runs**, choose two completed runs
and a shared destination. The new **Approx. p95 latency (ms)** row measures
time from sending until the destination finished processing each successful
delivery. This includes waiting and retries and excludes animation travel.
About 95% of sampled completions took that long or less. Work still waiting
when the run ended has no latency sample.

Every hop must be asynchronous and the destination must have caching off.
Both runs need the same duration and messages per dot, with measurements
covering the whole run. The simulation groups times into buckets, so the
estimate can be up to 12% high before rounding. When the windows differ,
you can still compare processed counts and throughput.

Try **Compare completed runs** in the Lab. Open it in the editor to compare
a normal worker with a slower worker on the same ten jobs.

In the public **Where the time goes** example, compare **Where the time goes**
and **Room for steady orders** at **Receipts**. The first run has a p95 of
about 3,917 ms and the second about 300 ms. Check **Processed** alongside
latency to see how much work each run finished.
