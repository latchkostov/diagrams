# Next round of features (2027, round 2)

Written 2027-01-01 on `origin/master` (`6d334d33`). Every item from the
[previous round](next-round-2027.md) has shipped, except that adding a
consumer still restarts a shared run.
This list focuses on new features—simple by default ([UX principles](../UX-PRINCIPLES.md)) and
grounded in measured facts over guesses. Items already built, refused, or waiting for the owner's
decision in the [roadmap](../ROADMAP.md) are excluded.

Live Diagrams has no visitor analytics, so usage frequencies and byte sizes below are marked as
guesses. Current gzip headroom is roughly 1.5 kB in Live, 1.5 kB in Canvas, and 15 kB in the skill
zip; new surfaces load on demand.

## Ranked proposals

| #   | Feature                                                  | Mostly for              | Size   |
| --- | -------------------------------------------------------- | ----------------------- | ------ |
| 1   | Database connection and query limits                     | Backend, design reviews | Large  |
| 2   | What would help? for slowdowns, cut links and boundaries | Design reviews, on-call | Medium |
| 3   | Compare two designs' simulations side by side            | Architects, RFCs        | Medium |
| 4   | Practise an outage on your own diagram                   | SREs, team onboarding   | Medium |
| 5   | Duplicate work and idempotent consumers                  | Backend, learners       | Large  |
| 6   | Dependency outages and static stability                  | Cloud architects, SREs  | Large  |
| 7   | Per-dependency bulkheads                                 | Backend, teachers       | Medium |
| 8   | Multiple calls per request (N+1 and chatty APIs)         | Trace users, backend    | Medium |
| 9   | Serverless cold starts and warm instances                | Serverless teams        | Medium |
| 10  | Open Excalidraw and Mermaid `architecture-beta` diagrams | New & returning users   | Medium |

### 1. Database connection and query limits

Cap a store's open connections and active queries so scaling app replicas can saturate a database
instead of hitting infinite capacity (`querySlots` has no effect in `src/cost/counted.ts`). For
backend engineers in design reviews (weekly, guess). Evidence: connection exhaustion causes recurring
outages ([AWS RDS Proxy](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.html),
[Cloudflare Hyperdrive](https://developers.cloudflare.com/hyperdrive/),
[postmortems](https://github.com/danluu/post-mortems)); both props exist in `src/sim/types.ts`. First
version: enforce both on `store` nodes in a new revision (unlimited if unset), add Advanced fields,
and add one pooler example. **Large.** Risks: sampling quantises small pools; engine code crowds
Live's ~1.5 kB headroom (keep UI lazy). Success: scale-1 equivalence and drain rates match without
changing existing goldens.

### 2. What would help? for slowdowns, cut links and boundaries

Run **What would help?** on cut links, boundaries, and 5× slowdowns; `src/checks/helpChanges.ts`
currently replays only single-node outages where timeouts rarely help. For engineers reviewing
synchronous APIs (every review, guess). Evidence:
[Breakscale](https://github.com/workersio/breakscale/issues) and
[loadsketch](https://github.com/minchenlee/loadsketch) compete on fix exploration; AWS flags
slowdowns and retries as primary cascade triggers
([Timeouts and retries](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)).
First version: extend `helpPlay.ts` for 5× slowdowns, cut links, and boundaries, keeping two-seed
checks and reporting regressions. **Medium.** Risks: sampling blurs short-latency pools (keep
caveats); runs in the lazy Checks worker (~0 B in Live, Canvas, or skill zip). Success: repeatable
two-seed gains for timeouts, breakers, and queue limits on brownout examples.

### 3. Compare two designs' simulations side by side

In **Compare versions…** (`src/compare/CompareView.tsx` diffs structure only), replay the same
traffic on both versions or files to compare drops, p95, throughput, and monthly use. For architects
weighing RFC options (per major change, guess). Evidence: [ADRs](https://adr.github.io/) and
[IcePanel Drafts](https://docs.icepanel.io/) centre on comparing design options;
`docs/backlog/2026-12-25-review-report-followups.md` notes comparing results, not just drawings.
First version: add **Compare how they run** in `CompareView`, running one simulation or free-play
traffic in the Checks worker and exporting Markdown. **Medium.** Risks: mismatched auto-scales skew
p95—lock seed/scale or withhold mismatched p95; `src/compare/` loads lazily (~0 B in Live, Canvas, or
skill zip). Success: before/after edits yield reproducible metrics and clean Markdown tables.

### 4. Practise an outage on your own diagram

Run a sealed **On call** incident on any diagram with traffic (including Private files) instead of
only the three built-in cases (`src/challenges/incidents/`). For SREs and team leads running
onboarding or game days (monthly, guess). Evidence: Google SRE's
[Wheel of Misfortune](https://sre.google/sre-book/testing-reliability/)
([tool](https://github.com/dastergon/wheel-of-misfortune)) and AWS
[game days](https://docs.aws.amazon.com/wellarchitected/latest/framework/rel12-bp05.html) rehearse
teams' own systems. First version: reuse `SealedController` to inject a random or facilitator-picked
slowdown, outage, or cut link that measurably hurts callers, hide clues, check guesses, and show the
run story. **Medium.** Risks: symmetric graphs leave ambiguous causes—pre-check in a worker and note
ties; loads with Challenges (~0 B in Live, Canvas, or skill zip). Success: zero fault leaks across
examples and Private files.

### 5. Duplicate work and idempotent consumers

Show a component's **Duplicates** count when timeout retries or broker redeliveries process one
message twice, toggle **Idempotent** to deduplicate, and add an **Idempotent consumer** pattern
(`retry.idempotent` is static-check-only in `src/checks/resilienceFindings.ts`). For backend
engineers and learners (occasional, guess). Evidence:
[Stripe](https://docs.stripe.com/api/idempotent_requests) and AWS
([Idempotent APIs](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/))
treat deduplication as mandatory for safe retries; noted in
`docs/backlog/2026-12-25-patterns-followups.md`. First version: count repeat `(node, rootId)`
completions over a bounded window in a new revision, expose `duplicates` in Live and expectations,
add an **Idempotent** toggle, and ship one pattern. **Large.** Risks: state the window and verify
partial-dot counts; engine state pressures Live's ~1.5 kB budget (keep UI/pattern lazy). Success:
timeout retries show duplicates off, zero on, matching scale 1.

### 6. Dependency outages and static stability

Take down a secret, config, identity, or registry node and see `startup` or `cached` dependencies
keep running pods serving while blocking scale-out or rollouts; `edge.when` is parsed in `native.ts`
but ignored in `src/sim/topology.ts`. For cloud architects and SREs (monthly, guess). Evidence: AWS
[Static stability](https://aws.amazon.com/builders-library/static-stability-using-availability-zones/)
and Azure
[App Config refresh](https://learn.microsoft.com/en-us/azure/azure-app-configuration/enable-dynamic-configuration-aspnet-core)
(Phase 3 of `docs/research/diagram-semantics.md`). First version: honour `edge.when` (`startup`,
`cached` with explicit TTL, `request`, `never`) and config-to-secret links during outages, stalling
new pods on `startup` and failing `request` calls. **Large.** Risks: never invent TTLs—require
user-entered values; load hooks with the lazy scaling runtime to spare Live's ~1.5 kB budget.
Success: Key Vault outage stalls scale-out while running pods serve; `request` fails immediately.

### 7. Per-dependency bulkheads

Cap how many of a service's threads one slow Request may hold, failing excess calls fast (or to a
fallback) so sibling routes stay healthy; `poolConnections` (`src/sim/callPolicy.ts`) still holds
shared threads while waiting. For backend engineers and teachers (monthly, guess). Evidence: Azure's
[Bulkhead pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead);
`docs/backlog/2026-12-25-patterns-followups.md` notes the pattern awaits per-dependency pools. First
version: add an optional `bulkhead` cap under Advanced on blocking Requests that sheds or falls back
immediately, plus a **Bulkhead** pattern. **Medium.** Risks: avoid double-counting with
`poolConnections` or leaking ledger holds at scale > 1; engine code (guess ~0.4 kB gzip) needs Live
budget checks, UI/pattern stay lazy. Success: a slow dependency saturates only its bulkhead while
sibling routes hold normal p95.

### 8. Multiple calls per request (N+1 and chatty APIs)

Set **Calls per request** (sequential or parallel) on a Request edge, auto-filled on trace import;
`src/sim/types.ts` only scales down (`share` ≤ 1), undercounting chatty hops
(`docs/backlog/2026-12-24-traces-import.md`). For trace users and backend engineers (weekly, guess).
Evidence: N+1 queries and chatty RPCs are core tracing findings
([OpenTelemetry traces](https://opentelemetry.io/docs/concepts/signals/traces/)). First version: add
integer `callsPerRequest` (1–100, default 1) to Request edges in capacity, Monthly use, and playback,
filling rounded ratios on trace import while reporting exact ratios. **Medium.** Risks: label
sequential vs parallel and enforce `messageBudget`; engine work (guess ~0.5 kB gzip) needs Live
budget checks, trace import stays lazy. Success: a 5× DB trace reproduces ~5× DB rate and wait.

### 9. Serverless cold starts and warm instances

Set optional **Cold start (ms)** and **Warm instances** on serverless functions or Cloud Run
(`docs/SIMULATION.md` notes automatic mode assumes instant scaling) to see burst latency spikes,
timeouts, and warm cost. For serverless teams (occasional, guess). Evidence:
[AWS Lambda Provisioned Concurrency](https://docs.aws.amazon.com/lambda/latest/dg/provisioned-concurrency.html)
and [Cloud Run min-instances](https://cloud.google.com/run/docs/configuring/min-instances) trade
cold-start spikes against warm cost. First version: model a user-entered cold-start delay (default
0 ms) and warm count on `scaling: "auto"` nodes, feeding warm hours into Monthly use. **Medium.**
Risks: never invent cold-start times and keep warm counts accurate under sampling; keep logic in the
lazy scaling chunk to spare Live's ~1.5 kB budget. Success: zero-to-burst spikes trigger p95 jumps
that vanish with warm instances.

### 10. Open Excalidraw and Mermaid `architecture-beta` diagrams

Open `.excalidraw` files and Mermaid `architecture-beta` diagrams, and pick any block from a
multi-diagram Markdown file; `src/interop/formats.ts` refuses the first two and opens only the first
block (`docs/backlog/2027-01-01-mermaid-sequence.md`). For engineers bringing sketches or READMEs
(weekly, guess). Evidence: [Excalidraw](https://github.com/excalidraw/excalidraw) dominates
architecture sketches, and Mermaid's
[architecture syntax](https://mermaid.js.org/syntax/architecture.html) targets cloud topologies. First
version: add lazy `.excalidraw` (boxes, bound arrows, frames) and `architecture-beta` readers, reuse
draw.io's page picker for Markdown, and list skipped items. **Medium.** Risks: warn on unbound arrows
rather than guessing links, and stop inferring vendors from generic labels (`src/interop/infer.ts`);
loads on import (~0 B in Canvas, Live, skill zip). Success: real files open cleanly and pass
hostile-input tests.

## Five rejected ideas

- **Live cloud account discovery:** Needs credentials and a hosted backend (waiting on owner) and users refuse browser cloud access ([HN](https://news.ycombinator.com/item?id=48460286)).
- **Built-in cloud pricing and instance benchmarks:** Prices go stale fast and we have no measured speeds per SKU, violating facts-over-guesses.
- **Diagram-as-code editor, VS Code, GitHub, and Notion apps:** Explicitly waiting for the owner's decision in `docs/ROADMAP.md` pending existing channel data.
- **Running k6 load tests from the browser:** CORS and strict CSP (`scripts/security-headers.ts`) block targets and create traffic-generator abuse risks.
- **AI-generated root-cause prose and fix advice:** Guessed narratives hurt trust when measured facts (`The story of a run`, `What would help?`) already report reality.
