## Cache analysis and recovery evidence

An expanded cache rule's existing Expected readout can now use the Checks worker when a diagram exceeds
the synchronous planning ceiling. The worker returns that cache's offered demand and origin fetch time
from the engine's analysis. Requests follow document and live configuration changes, discard obsolete
answers, and stop when the rule closes. The configured-analysis ceiling stays unchanged.

Recent cache hit, miss and origin rates divide by the duration actually retained in their ten-bucket
ring. A statistical miss carrying refresh dispatch credit no longer counts the miss itself as a
revalidation. Its separate background refresh still counts. The new seed-0 regression covers the
original miss, weighted background work, fetch conservation, and checkpoints before dispatch and
while both calls are in flight.

Recovery evidence recognizes replayable direct injections from recorded controls and saved timelines.
Evidence without replayable demand still cannot certify a fix. The gateway traversal was already
correct: its new seed-42 fixture now uses a registered gateway, the current simulation revision, and
recorded call demand. Excluding gateway descendants deliberately makes that regression fail.

## Approved output parity changes

Exactly four simulation goldens change, in 36 numeric `revalidations` fields, approved after review.
No other golden or field changes:

- `node/sim/black-friday-commerce/edge-deploy.json`: six values change in the CDN total and its products
  and search rules at the fourth checkpoint and final snapshot. Final total: 1,376 → 176;
  products: 1,175 → 125; search: 199 → 49.
- `node/sim/cache-stampede/serve-stale.json`: ten values change in the CDN total and products rule
  across checkpoints and final snapshot. Final total: 177 → 141; products: 169 → 133.
- `node/sim/cache-stampede/hard-purge.json`: ten values change in those same counters. Final total:
  202 → 126; products: 189 → 113.
- `node/sim/cache-stampede/soft-purge.json`: ten values change in those same counters. Final total:
  344 → 307; products: 336 → 299.

Every reduction removes original misses that also carried refresh credit. Background refreshes,
fetch traffic, hits, misses, outcomes and timings remain the same. The stale-while-revalidate lesson,
its actual completion goals and caching outcome tests pass. Its goals use processed requests, hit
ratio and concurrent item fetches; neither lesson text nor narration depends on the inflated counter.

## Verification

The targeted regression and lesson run passes 161 tests. Deliberately reverting the rate/counter,
injection and selected-readout fixes makes their tests fail; deliberately excluding active gateways
makes the gateway fixture fail. Checkpoint cache increments are 72,654 B for populated stale state,
105,135 B with full fetch samples, and 129,280 B for warm state, under the unchanged 133,120 B bound.

The two resolved cache follow-up fragments are removed. This batch fixes existing readouts and
evidence; the existing public cache-stampede and Black Friday examples continue to demonstrate them.
The generated skill viewer JavaScript and its asset reference are refreshed by `pnpm regen`.

Black Friday's instrumented Checks run with cache findings took 561 ms on the original `b7877b92`
sources and 616 ms on this branch. These are report-only observations under concurrent verification
load. The same-run comparisons with cache findings disabled also pass. Both versions perform exactly
one sizing call with identical plans and work: 11,253 ticks, four runs and 25,485 messages.

Cross-browser engine digests pass all 306 tests. The affected inspector/analysis browser specs pass
all five Linux repeats with four workers (40 passed, zero failed or flaky). The 37 startup/reserve
tests and the ZIP reserve assertion pass; the production ZIP is 827,598 B against its 835,000 B cap
(7,402 B free, preserving the 6,144 B reserve). The short two-seed cache sweep passes both seeds.

Extended cache agreement passes at five times its usual generated case count (seed 20261212).
The combined Windows cache-free run has two five-second timeouts; isolated clean-master checks
reproduce the blocking-call timeout twice while Black Friday passes. Evidence is recorded in
`docs/backlog/2026-12-12-p2-e-windows-noop-backstop.md`; no test bound or assertion is relaxed.
