# Roadmap

## Planning update · 2026-12-12

**Inputs & capacity** now supports [before and after estimates](release-notes/2026-12-12-capacity-comparison.md)
for the busiest component with a usable estimate. You can pin the current plan, try
a different traffic level or replica count, and see how the same component fares.
[Check traffic limits](release-notes/2026-12-12-traffic-headroom.md) finds the first tested
setting that exceeds a modeled limit at the current replica counts.

**Checks → Run simulations** now [summarizes saved expectations](release-notes/2026-12-12-simulation-expectations.md).
An unfinished simulation leaves its expectations unresolved.
[Compare runs](release-notes/2026-12-12-compare-runs.md) shows drops and destination
throughput for two completed simulations, including runs without expectations.
It also compares [p95 delivery times](release-notes/2026-12-12-compare-latency.md)
when both runs cover the same interval at the same sampling scale.

After a traffic check, [project monthly growth](release-notes/2026-12-12-traffic-growth.md)
to see when traffic would reach a higher tested setting. Gateway route tables can
[import OpenAPI operations](design-review/2026-12-12-openapi-yaml.md) from local JSON or YAML.

On supported Requests, [choose an existing target endpoint](release-notes/2026-12-12-target-endpoint.md)
by method and path. Managed APIs can [import endpoints](design-review/2026-12-13-openapi-endpoints.md)
from the same local files. Try the [Sale day walkthrough](EXAMPLES.md#sale-day).
Sources can also [generate sample traffic](design-review/2026-12-14-openapi-traffic.md)
with explicit example paths and rates or shares.

[Edit endpoints](design-review/2026-12-14-endpoint-settings.md) lets you change
the method, path, duration, error percentage, concurrency and local request rate
on a managed API. The [planning research](research/planning-model.md) describes
how those settings affect a run.

## Status · 2026-12-25

The October plan below this section is out of date. This table records where each of its items stands on master.

| Item                          | Status                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Performance round             | Mostly shipped. Routing (#137, #454, #491), off-screen work culling (#379, #383, #453), sliced export and PNG (#369, #389), and live hotspots 6, 9 and 10 (#149, #367, #376, #380, #381, #434, #477). Left: full viewport virtualisation and the [large live diagram](backlog/2026-10-17-live-large-diagrams.md) items.               |
| Routing R1–R3 and P7 OpenAPI  | Shipped: R1 (#140), the Fastly stencil (#251), OpenAPI gateway rules, endpoints and traffic (#495, #496, #502, #503), target endpoints (#500) and the endpoint editor (#504).                                                                                                                                                         |
| Collaboration                 | C0, C1 (#168–#187) and the optional self-hosted relay (#176, #180, #207–#212) shipped. C2 cursors (#183) and shared Live (#191, #193) shipped, and so did review comments in the file. Roles and knock-to-join (#196, #198, #199) stand in for C3 accounts. C4 history shipped as a version history on this device; none on a server. |
| Item 10, request/reply        | Shipped: requests that wait, deadlines and pools (#189–#230), then retries, breakers and load shedding (#236, #245, #286, #292).                                                                                                                                                                                                      |
| P4, per-broker failure policy | Shipped: each broker retries, dead-letters and drops as its vendor does (`p4`, #508; `p4-w2`), and queues keep what a function or an outside API has no room for (`p4-w3`, #555). Being built: messages that wait for redelivery show at their queue, and an example that compares brokers.                                           |
| Refactoring round             | Partial. Inspector (#154), LiveSession (#161) and CanvasView (#155) were split, and all 5 engine splits landed (#349, #353, #361, #515, #519). `useEditor.ts` is split too (4 of 4, now 1,146 lines). `sim/engine.ts` (3,957 lines) is still large, and there is no derived-state layer yet.                                          |
| P10, capacity and growth      | Shipped: before and after (#486), traffic limits (#489), growth (#498), compare runs (#492, #499), expectations (#488) and Sale day (#501).                                                                                                                                                                                           |
| P5, P8–P9, P11, P12           | P5 is partial (58 vendor stencils in #251, five admission presets). P8 and P9 stencil education is done for all 278 stencils. P11 v1 is done: p50/p95/p99 are measured (#171), comparable (#499), and p50/p95 budgets, set where time shows, tell at run end where it went, there and back. P12 is done as [monthly use](COST.md).    |
| C4 multi-level views          | Shipped: collapse a boundary into one card (#541), Live on the cards (#547), then Checks, What breaks first? and agents on them ([plan](design-review/2026-12-24-c4-views-plan.md)). Left: [small follow-ups](backlog/2026-12-24-collapse-boundaries.md).                                                                             |
| Languages                     | Shipped for the app and every tutorial in all 37 languages, reviewed against the labels the app shows. The texts of the features added since 2026-12-24 still show in English until the next round.                                                                                                                                   |
| Integrations                  | Shipped: the Claude plugin, published in the directory (#220, #441, #443, #452); the Confluence Forge app, on the Atlassian Marketplace (#214–#223, #449); the Data Center macro (#184); the embeddable viewer (#188); self-hosting (S1–S5).                                                                                          |

Also shipped and never on this roadmap: caching (#427–#445, #467), the tutorial curriculum (#398–#438), the workbench shell (#358, #359), connection shaping (#248–#283), message types (#247–#312), sampling accuracy (#226–#238), and security hardening (#244, #274, #440, #448).

## The next round, in order · 2026-12-31

The owner accepted this list in this order on 2026-12-31. The [research](research/next-round-2027.md) has the reasons, a
first version and the risks for each.

1. **Live moves on any diagram.** **Done** (#582): when nothing sends traffic, one press sends some.
2. **What would help?** **Done** (#586): replay an outage with one change at a time and see what each did. It shows
   measurements; Live's own fix suggestions stay separate.
3. **How much can it take?** **Done** (#594): raise the traffic in the simulation until it stops holding, and see what gives
   way first ([how it works](research/how-much-can-it-take.md),
   [what is left](backlog/2027-01-01-how-much-can-it-take-followups.md)).
4. **On-call practice.** **Done** (#588): challenges where you have to find the fault
   ([how it works](research/on-call-practice.md)).
5. **Drill sheet.** **Done** (#591): one page for a game day, made from an outage's results
   ([what is left](backlog/2027-01-01-drill-sheet-followups.md)).
6. **The story of a run.** **Done** (#593): what happened first and what came after, in a few lines
   ([what is left](backlog/2027-01-01-run-story-followups.md)).
7. **Open a Mermaid sequence diagram.** **Done** (#595) ([what is left](backlog/2027-01-01-mermaid-sequence.md)).
8. **Hot keys.** **Done** (#596, #599, #602): one busy key fills one partition, and more readers don't help
   ([how it works](research/hot-keys.md)).
9. **Add a consumer without restarting the run.** **Done** in Free play (#601) and in saved simulations (#605). A shared run
   keeps restarting, on purpose: two reviews of #607 found ways for somebody watching to see a different run
   ([what is left](backlog/2026-12-31-add-consumer-restarts.md)).

All nine are done. The round after this takes its order from these [ideas](research/next-round-2027-2.md):

1. **Database limits.** **Done** (#619): how many queries a database works on at once. A limit on open connections needs a
   pool per replica first ([how it works](research/database-limits.md), [what is left](backlog/2027-01-02-database-limits.md)).
2. **What would help? for slowdowns and cut connections.** **Done** (#613)
   ([how it works](research/what-would-help.md), [what is left](backlog/2026-12-31-what-would-help-followups.md)).
3. **Compare how two versions run.** Built (#611): numbers side by side, without a verdict. It waits for the owner.
4. **Practise an outage on your own diagram.** **Done** (#617)
   ([how it works](research/practise-your-own.md), [what is left](backlog/2027-01-02-practise-an-outage.md)).
5. **Duplicate work and idempotent consumers.** Being built.

What breaks first? also counts each lost message once, **done** (#618)
([what is left](backlog/2027-01-01-failed-attempts-in-live.md)).

Beside it: Live says the same about health everywhere, and a proven fix says what it costs, **done** (#590)
([what is left](backlog/2027-01-01-live-health-leftovers.md)); and visitor analytics without cookies, which waits for the owner's approval.

## Features next, in order · 2026-12-25

The first round (below) is done, apart from the follow-ups it names. This round goes from drawing a system to checking it
against the real one.

1. **Messages on their way back** (P4c). **Done:** a message that waits to be delivered again shows at its queue, and the
   example **One bad order, five queues** sends the same bad orders through five brokers side by side
   ([what is left](backlog/2026-12-25-redelivery-followups.md)).
2. **Latency budgets, second round** (P11). Set a budget where you see the time, and see where a request's time goes, there
   and back. **Done** ([what is left](backlog/2026-12-25-latency-budgets.md)).
3. **Patterns** (new). **Done:** insert one of twelve small working pieces, such as an outbox, a queue with a dead-letter
   queue or a cache-aside, and join it to what is selected ([how it works](research/patterns.md),
   [what is left](backlog/2026-12-25-patterns-followups.md)). It answers gap 5 of the
   [comparison with other tools](research/competitive-landscape.md).
4. **Load test** (new). **Done:** a saved simulation becomes a k6 script with the same traffic and thresholds, and its
   results open beside what was planned ([how it works](research/load-test.md),
   [what is left](backlog/2026-12-25-load-test-followups.md)).
5. **What breaks first?, second round.** **Done:** whole boundaries (a zone, a cluster, a system) and cut connections, the
   impact on the canvas, and the ranking for agents
   ([review](design-review/2026-12-25-what-breaks-second-round.md), [follow-ups](backlog/2026-12-24-what-breaks-first-followups.md)).
6. **Newer traces on the same diagram.** **Done:** open a newer trace file on a diagram you already have, see what changed
   and choose what to take over; its layout, names and simulations stay ([plan](research/traces-update.md),
   [follow-ups](backlog/2026-12-25-newer-traces.md)).
7. **More ways to roll out.** **Done:** roll back on slowness too, more steps for a canary, versions that never get ready,
   and a report for a deployment made by hand ([how it works](research/more-rollouts.md),
   [what is left](backlog/2026-12-25-deployments.md)).
8. **Fewer crossings.** **Done:** when boundaries are collapsed, and in Auto-layout, Tidy up, imports and agents' diagrams
   ([how it works](research/fewer-crossings.md), [what is left](backlog/2026-12-31-fewer-crossings.md)).

## First round of features · 2026-12-24

The owner's direction: once the last `useEditor.ts` split lands, refactoring stops and features come first. Split a
file further only when a feature needs it. This list sets the order. The numbered list below it keeps the details of
the items it names, and its small follow-ups (P4c, latency budgets, stencil education) fill the gaps between features.

1. **What breaks first?** (new) **Done.** Take each component down in turn, in the background, and rank them by the damage: what
   stops arriving, how much is lost, how long recovery takes and which saved expectations fail. Shade the canvas by
   impact, and let each row play its outage live. It builds on the node outage fault, the drill report and the worker
   behind **Run simulations**, and it answers a design review's first question without setting anything up.
2. **Caller fallbacks and an outage example** (item 2 below). Done: a caller that answers from a cached value or a
   default while its dependency is down. This is the fix that "What breaks first?" most often needs to suggest.
3. **Cost hints** (item 8 below, P12). **Done:** [Monthly use](COST.md) in the capacity panel and the inspector. It shows
   the requests, GB-seconds and hours a month would take, with optional prices you type. Still to do:
   [more billing rules](backlog/2026-12-24-cost-more-rules.md) and [follow-ups](backlog/2026-12-24-cost-follow-ups.md).
4. **C4 multi-level views** (item 9 below). **Done:** collapse a boundary into one card, and one live run stays behind
   every level. It was the second-largest gap in the [comparison with other tools](research/competitive-landscape.md).
5. **Draw it from real traces.** Done: open an exported OpenTelemetry, Jaeger, Tempo or Zipkin JSON file and get a
   diagram of the services that really called each other, with measured rates, times and error rates filled in. The file
   is read on this device and never uploaded ([how it works](research/trace-import.md),
   [what is left](backlog/2026-12-24-traces-import.md)).
6. **Your own traffic.** Done: drop in a CSV of time and requests per second, and a source plays that day at a chosen
   speed. The curve becomes ordinary, editable stages ([how it works](research/traffic-csv.md),
   [what is left](backlog/2026-12-24-traffic-from-a-csv.md)).
7. **Compare two versions**. **Done:** **File ▸ Versions ▸ Compare versions…** ([how it works](research/compare-versions.md)) shows
   what was added, removed or changed, on the canvas and as a list, with settings included. For design reviews, and for
   checking what an agent did. Still to do: [follow-ups](backlog/2026-12-24-compare-versions-followups.md).
8. **Review comments, then version history** (item 10 below). **Both done.** Comments live in the file and need no server
   ([plan](research/review-comments.md), [follow-ups](backlog/2026-12-24-review-comments-followups.md)). **File ▸ Versions
   ▸ Version history…** ([how it works](research/version-history.md)) keeps earlier versions on this device, shows how
   each differs from now with the comparison from item 7, and restores one as a single Undo step
   ([follow-ups](backlog/2026-12-25-version-history-followups.md)).
9. **Challenges** (new). A system with a problem and a goal: survive the sale, lose nothing, stay under a budget. You fix
   it with the real editor, saved expectations decide whether it holds, and a link shares it. **Done:** six challenges in
   Tutorials ([plan](research/challenges.md), [follow-ups](backlog/2026-12-24-challenges-follow-ups.md)). The budget
   counts replicas, not money.
10. **Simulate a deployment** (new). Done: roll a new version out over a component (rolling, canary, blue-green or all at
    once), good or bad, with a rollback on errors, and compare the strategies on the same run
    ([how it works](research/deployments.md), [what is left](backlog/2026-12-25-deployments.md)).
11. **Review report** (new). Done: File ▸ Export as makes one document of the picture, components, capacity, saved
    simulations with their expectations, outages, checks and monthly use, as HTML, PDF or Markdown
    ([how it works](research/review-report.md), [what is left](backlog/2026-12-25-review-report-followups.md)).

## Next, in order · 2026-12-23

Each item ships with a showcase example, a release note and a UX review, as before.

1. **P4: per-broker failure policy** ([planning-model](research/planning-model.md#7-phasing-reviewable-prs)). P4a (#508, `p4`: Service Bus built-in DLQ, SQS visibility and redrive) and P4b (`p4-w2`: Kafka retries in place and skips, RabbitMQ, Storage Queue, Pub/Sub, inspector controls, upgrade preview, redrive Check) are done. So is `p4-w3`: brokers keep what a function or outside API has no room for ([research](research/queue-to-managed.md)). P4c is done too: failed messages wait at their queue and say so, Event Hubs, Kinesis and Lambda's reading of logs follow their vendors (`p4-w4`), and the gallery compares five brokers ([research](research/redelivery-at-the-queue.md), [follow-ups](backlog/2026-12-25-redelivery-followups.md)).
2. **Dependency outages and the run-end drill report.** These were left for later in [fault drills](SIMULATIONS.md). Make an external dependency or data store unavailable for a window, show how callers degrade (timeouts, breakers, fallbacks), and summarise the drill when the run ends. The node outage fault and Dependency outage preset (#510) and the run-end drill report are done. Caller fallbacks, drill windows for agents and the gallery example (**A page without its reviews**) are done too. Still to do: windows for faults applied by hand ([backlog](backlog/2026-12-23-drill-report-evidence.md)).
3. **P11: latency budgets.** Item 10 and p95 measurement are now in place. P11 v1 is done: `p50` and `p95` budget expectations (defaulting to `<=` in the editor), run-end budget summary with mean-based hop attribution on async paths, and failed-budget reporting in Checks simulation evidence. So is the second round ([plan](research/latency-budgets.md)): set a budget from a menu, Ctrl+K or Live's latency, see where the time of the calls near the percentile went, there and back, and an example that says it (**A page without its reviews**). Left: [small follow-ups](backlog/2026-12-25-latency-budgets.md).
4. **P8–P9: stencil education across the full catalogue.** Done: 55 canonical entries (10 P8 + 45 P9 family and product overrides) cover all 278 stencils with what each component does, what limits it in the simulation, and how to fix problems, in the existing inspector About section and library drawer. The text loads only when one of them opens, and tests check its claims against the simulation for every stencil. Remaining optional follow-ups (rich metadata, translations, hover-to-About shortcut) live in [`backlog`](backlog/2026-12-23-stencil-education-followups.md).
5. **Refactoring round, part 2.** Engine splits 1–5 landed (`sim/engine.ts` is now 3,957 lines after extracting `graph.ts`). All 4 `useEditor.ts` splits landed (boundary edits, element patches, arrangement, creation and clipboard, transaction core; now 1,146 lines; [plan](design-review/2026-12-24-use-editor-split-1.md)). Still to do: one derived-state layer between configuration and live metrics. Guarded by the parity harness and the benchmarks.
6. **Your diagrams.** Persisting local file handles in IndexedDB across sessions (`livediagrams-handles-v1`, lazy-loaded, session-bound, with Save As fallback on denied or stale handles) is done. Moving library documents from `localStorage` to IndexedDB was deferred to the [backlog](backlog/2026-10-17-your-diagrams.md) after review of draft PR #516 uncovered P0 data-loss races in async write-through caching and migration ([review findings](backlog/2026-12-23-library-idb-documents.md)).
7. **Languages.** The whole app and all tutorials are translated into all 37 languages: the editor, the Live view, slow motion, traces, Checks (What breaks first included), cost hints and every tutorial lesson (1,609 strings per language, including a full review of the older steps against current labels). Newer feature strings (about 500) still fall back to English for a later translation round.
8. **P12: cost hints.** Done: [monthly use per component](COST.md), with optional prices you type and date, built on P10's capacity estimates.
9. **C4 multi-level views** ([research](research/c4-views.md)): the model, drill-down, editing across levels, roll-up and Structurizr and Mermaid export.
10. **Collaboration C2 comments and C4 history.** Portable review comments that are stored in the file and work without a server are done, and so is a version history on this device.

Known gaps to verify and fix along the way: the opening zoom drifts under load; and the [deadline planning](backlog/2026-10-19-deadline-cycle-planning.md) and [shared prefetch](backlog/2026-10-22-sampling-shared-prefetch-across-routes.md) accuracy gaps.

## Waiting for the owner's decision · 2026-12-23

- Accounts and invites (C3), and anything else that needs a server we run.
- The import picker defaults, network batches 2–4 and vendor logo badges.
- Diagrams-as-code and VS Code, GitHub or Notion integrations. The Confluence and Claude channels are live, so the next channel should come from their usage data.
- The default for the [on-device model](backlog/2026-10-17-on-device-model.md).

## October 2026 plan

The sections below record the priorities on 2026-10-16. Some items have since
shipped. See the [release notes](release-notes/) for changes and [Quality](QUALITY.md)
for current verification steps.

## In flight (October)

| Item                     | What it is                                                                                                                                                                                   | Research                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Performance round        | PR 1 (editing) shipped. Now: full routing speed, export off the main thread, viewport virtualisation, then live view (hotspots 6, 9, 10) after R1                                            | [BENCHMARKS](BENCHMARKS.md)                |
| Routing R1               | Optional request routes: traffic mixes, gateway route tables (Kong and Fastly style) and per-route particle colours; off by default                                                          | [routing](research/routing.md)             |
| Collaboration C0         | Browser-only proof and foundations: threat model, Yjs mapping with per-user undo, E2E encryption with the key in the link's fragment, presence, and a transport interface. Behind a lab flag | [collaboration](research/collaboration.md) |
| Local gate reliability   | The full local gate (all six e2e shards) passes on clean master, and the gate never reuses an existing server                                                                                | [QUALITY](QUALITY.md)                      |
| Review follow-ups 2      | A view fit never saves or promotes an example; one shared boundary-refit planner; P2s from recent reviews                                                                                    | —                                          |
| Static-page translations | The sign-in and /skill/ pages. Privacy and Terms stay English pending the owner                                                                                                              | [I18N](I18N.md)                            |

Shipped since the last update:

- Autoscaling is complete: A2, KEDA on broker metrics with scale to zero and Kubernetes import (#125); A3, ECS, Container Apps, App Service and Cloud Run, plus scenario sizing (#135).
- The benchmark suite, with machine-independent CI gates and a hotspot list (#127).
- Performance PR 1: editing (#130). Node renders per key dropped from 725 to 1.5 at 500 nodes, and drag frames are up to 5× faster, with identical routes.
- View fits wait on settled signals, not timers, which makes the parity browser tier stable (#126).
- Known gaps: default names follow stencil changes, and agent `connect` infers relations (#131).
- Nightly fixes (#133), including the live view Esc keyboard listener.
- Research: vendor API profiles for P5 (#128), and real-time collaboration, serverless first and end-to-end encrypted (#132).

Rules: every user-visible feature ships with a showcase example. Every push passes the full local gate first.

## Next, in order (October)

1. **Autoscaling**: shipped (A1 #117, A2 #125, A3 #135).
2. **P6: endpoints and routing** ([routing](research/routing.md))
   - R1: optional routes, source traffic mixes, gateway route tables and per-route particle colours.
   - R2: endpoints and per-route capacity.
   - R3 includes the Fastly stencil and [local OpenAPI import for gateway rules](design-review/2026-12-12-openapi-yaml.md) from JSON or YAML. [Endpoint import](design-review/2026-12-13-openapi-endpoints.md) is available for managed APIs. Sources can [generate editable sample traffic](design-review/2026-12-14-openapi-traffic.md) from selected operations.
3. **P4: per-broker failure policy** (sim item 9): Kafka in-place retry, Service Bus built-in DLQ, SQS visibility timeout.
4. **Item 10: request/reply semantics**, as staged PRs. Failures propagate back to callers, callers hold slots while waiting, and timeouts and retries take effect.
5. **Refactoring and performance round.** Guarded by the parity harness (no output changes) and measured by the benchmarks:
   - Split CanvasView, Inspector, LiveSession and useEditor into smaller modules.
   - Add one derived-state layer that separates configuration changes from live metrics.
   - Fix the benchmark hotspots, moving work to workers where it helps.
   - Audit test health and code health; consolidate the docs.
6. **Real-time collaboration** ([collaboration](research/collaboration.md)), serverless first: C0 (browser proof, in flight) → C1 (anonymous, end-to-end encrypted co-editing over WebRTC with public matchmaking, plus presence) → the owner decides on an optional self-hostable relay, using C1 beta connectivity data → C2 (cursors, presenter mode, comments) → C3 (optional accounts and invites) → C4 (history). No server is built without the owner's approval.
7. **C4 multi-level views**, built on the refactored canvas: the model and migration, drill-down, editing across levels, simulation roll-up, Structurizr and Mermaid C4 export, and view switching in the viewer.
8. **The rest of the planning plan** ([planning-model](research/planning-model.md))
   - P5: vendor API profiles.
   - P7: OpenAPI import.
   - P8–P9: education for each stencil.
   - P10: capacity, headroom, what-if comparisons and growth.
   - P11: latency budgets (p50/p95, which needs item 10).
   - P12: cost hints.
9. **Languages.** Translate the inspector, live view, capacity, planning and checks screens once the branches above have merged; then the static pages.
10. **Known gaps from reviews:**

- Add a consumer restarts a shared run, and a second reader always does.
- Infrastructure imports don't mark inferred relations.
- Dependency outages aren't simulated.
- Follow-up review P2s from #123 (contrast budget caching, spatial-query budgets, raw autoscaling prop guards, AI-panel opening while Inputs is open).
- The zoom a diagram opens at depends on timing and drifts slightly under load. The parity harness found it, and it doesn't pin it yet.

## Waiting for the owner's decision (October)

- The import picker: the default pick size, and the wording for Strimzi-made secrets.
- Network batches 2–4 (more vendors, WAN links and rulebases, wireless and DNS/IPAM) and vendor logo badges.
- Languages: startup size, first-visit loading, and number grouping in English.
- Competitive opportunities, such as collaboration options that keep the no-backend privacy, diagrams-as-code, and Confluence, Notion or VS Code integrations. The landscape research is in ([competitive-landscape](research/competitive-landscape.md)). The recommendation is a runnable patterns gallery and portable review comments now; diagram-as-code and VS Code, GitHub, Confluence or Notion integrations after C4.
