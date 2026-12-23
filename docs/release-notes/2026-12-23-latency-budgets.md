## Set p50 and p95 latency budgets and see which hop uses the most

Simulation expectations now support `p50` alongside `p95` (both in unscaled
milliseconds), and switching an expectation's metric to either defaults its
comparison to `<=`.

When a simulation with `p50` or `p95` ceiling expectations finishes, the
run-end callout shows up to two budgets (over-budget entries first) with each
node's measured latency, budget and status. On asynchronous paths it also names
the hop adding the most average time (wait plus work, excluding animation
travel). Failed latency budgets also surface in **Checks → Run simulations**
under failed expectations. Runs without latency budgets are unchanged.
