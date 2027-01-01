# Example gallery metadata

## Sale day

Open **Browse examples → Event streaming → Sale day**. Can one worker keep up
when the shop goes from 8 to 24 orders a second? Start with the original diagram.

1. Play **Sale with one worker** in Live. At three seconds, watch the order queue
   grow. Replay **Sale with three workers**. Only the worker count changes.
2. Back in the editor, open **Checks → Run simulations → Compare runs**. The two
   sale runs come first. At **Order worker**, one worker finishes 185 of the
   400 orders in 20 seconds. Three finish all 400. Approximate p95 falls from
   9,630 ms to 240 ms. This measures completed orders from creation through
   processing, including queue time and excluding animation travel. The first
   run deliberately misses the one-second target. Zero drops can still mean
   a long wait for the orders left in the queue.
3. In Live, choose **Before the sale** and open **Inputs & capacity → Check
   traffic limits** at 1×. One worker can handle 10 orders a second. At 1.25×
   it is exactly full. The first tested overload is 1.5×, or 12 orders a second.
   Open **Project traffic growth**. With 10% monthly growth, traffic passes
   1.5× in month five. It passes the worker's 10 orders a second in month three.
4. In the editor, select **Stock request**. Its **Target endpoint** is
   **POST /reservations**. Try **GET /products/{sku}** to model a lookup
   instead of a reservation. Undo restores the original call.
5. Save [the sample Catalog API file](tutorials/sale-day-catalog.yaml). Select
   **Catalog API → Simulation → Import endpoints from OpenAPI** and choose the
   file. The preview skips the existing **POST /reservations**. Add the GET and
   DELETE operations together. **Stock request** still reserves stock. Its
   **Target endpoint** menu now also offers a status check and a cancellation.
   Leave the menu with Escape, then Undo once to remove both additions.
6. Select **Catalog API → Simulation → Edit endpoints**. Choose **POST /reservations**.
   Leave the 100 ms duration in place. Change **Concurrent calls** from 4 to 2.
   Save and play **Sale with three workers**. Two slots can handle 20 reservations
   a second, while the sale brings 24 a second. Over the full run, Catalog API
   refuses 124 calls and Order worker finishes 276 orders. **Stock request**
   still targets the same endpoint. Return to Edit and Undo. Replay with four
   slots to see all 400 orders finish again.

## An outage and a fallback

**A page without its reviews** (`optional-reviews`) plays one ten-second outage three times, with the same seed and the
same two expectations: every visitor gets a page, and 95% of pages arrive within a second. No protection fails the
second (p95 reaches 6.2 s), a timeout and breaker fail the first (467 views lost), and adding a fallback passes both,
with 467 pages sent without reviews. Reviews slows down rather than going down: a component that is down refuses at
once, which would leave the timeout nothing to do. Its Checks findings for lost views come from the second run.

It is also the example of a latency budget missed because of one slow hop. When the first run ends, open **Where the
time went** under **Latency budgets**: of the 6.2 s, Reviews takes 2 s and 4.2 s is waiting for one of the page's
threads, which the calls to Reviews hold. The change that brings the budget back is on the call, not in Reviews.
`src/examples/optional-reviews.test.ts` holds the closing notes to these numbers.

## One order that keeps failing

**One bad order, five queues** (`one-bad-order`) sends the same orders through SQS, Service Bus, RabbitMQ, Kafka and
Pub/Sub, each read by three workers that pack one order at a time. Orders for an old item need the archive, and that call
fails by message, not by chance, so every queue meets the same bad orders. All five keep their product's defaults.

| Queue       | Three orders that can never be packed             | The archive is down for 15 s | With a pause between tries |
| ----------- | ------------------------------------------------- | ---------------------------- | -------------------------- |
| SQS         | Come back every 30 s, for days                    | All packed, after 30 s       | All packed                 |
| Service Bus | Set aside after 10 tries                          | 4 good orders set aside      | All packed                 |
| RabbitMQ    | Lost after 20 tries                               | All packed                   | All packed                 |
| Kafka       | Block their partitions for 10 tries, then skipped | 4 good orders skipped        | All packed, late           |
| Pub/Sub     | Come back at once, for days                       | All packed                   | All packed                 |

The five expectations ask that no queue loses or sets aside an order, so the first two runs fail some on purpose. The
Checks finding on RabbitMQ (no dead-letter queue) is part of the lesson.

## One busy key

**One big shop, and packing falls behind** (`one-big-shop`): 24 orders a second in 6 partitions, and one shop sends 40% of
them. A reader packs 10 a second.

| Readers                 | Partition 1's reader gets | Orders pile up by |
| ----------------------- | ------------------------- | ----------------- |
| 3                       | 14.4/s, with partition 4  | 4.4 a second      |
| 6                       | 12/s                      | 2 a second        |
| 12, of which 6 can read | 12/s                      | 2 a second        |
| 3, orders spread evenly | 8/s, with partition 4     | Nothing waits     |

The first three are one run, the last is the second. The Checks finding that the topic can't keep up with its hot key is the
lesson, and the expectation fails in the first run on purpose. `src/examples/one-big-shop.test.ts` holds every note to what the run does.

## A bad version

**A release that goes wrong** (`bad-release`) sends the same bad version of Checkout out twice, with the same seed and one
shared expectation: at most 18 orders fail, 1% of them. It fails half of what it gets and is rolled back after five
seconds of watching. As a canary it meets 30 orders and 15 fail. All at once, 514 fail: 147 of them at the bad version and
the rest while nothing was running, on the way out and on the way back. At the end of either run, **Compare
strategies** adds rolling (241) and blue-green (155). The numbers belong to these settings. With a longer watch, every
strategy but the canary costs far more.

## Long polling

Open **Browse examples → Cloud apps → Long polling: fewer requests, bigger bill**. Phones ask whether an order has
changed. Does asking a tenth as often cost less?

1. In Live, choose **Ask every few seconds** and open **Inputs & capacity → Monthly use**. 400 requests a second come
   to about $3,440 a month at the example's prices. The API is the biggest cost.
2. Choose **Hold each question for ten seconds**. Requests fall to 40 a second and the API's cost falls with them. The
   total rises to about $5,570. Set **Compare with** to the first run: $2,130 more.
3. Open the arrow beside **Order status**. Each call now lasts ten seconds, and a function is billed for the time it
   waits: 40/s × 2.628 million seconds × 10 sec × 0.5 GB.
4. Click any price and type your own. The prices in the file are round example numbers, not any vendor's.

The example assumes one read of the table per question. A real long poll may read more often while it waits.

## Caching examples

**A cache stampede** shows an expiry herd within ten seconds. Its five same-seed runs compare TTL only,
one fetch per item, stale serving, hard purge and soft purge. Checks deliberately flag the expiry herd
and cold origin overload; the single-origin availability suggestion is separate from the caching lesson.
**Black Friday commerce** shows edge rules, cache-aside, a doorbuster and a deploy purge. Its configured
morning traffic stays free of findings; saved peak stories are not configured-rate Checks failures.
Both examples carry `shows: ["caching", …]`; evidence requires a storing W3 rule receiving traffic.

The picker names your work; Browse examples opens a lazy gallery. The start card keeps four featured
examples and links to the same gallery. Search matches every word across title, slug, description,
summary and translated feature tags. Themes retain catalog order; items retain their order within a theme.

`exampleMetadataPlugin` reads only the top-level public JSON files at build time, producing titles,
descriptions, thumbnails, an optional first saved `simulation` ID and optional `shows?: string[]`.
Full public diagram JSON is fetched only when opened. The development-only catalog stays in its
Examples submenu in the picker and is included generically in the gallery. Agent listing and opening use the existing catalog.

Keep the feature vocabulary small. Stable IDs are translated by `src/examples/gallery.ts`:

| ID               | Label              | Evidence required                                                      |
| ---------------- | ------------------ | ---------------------------------------------------------------------- |
| `faultDrills`    | Fault drills       | An executable timeline fault with a declared target.                   |
| `partitions`     | Partitions         | A node explicitly configures more than one partition.                  |
| `rateLimits`     | Rate limits        | A rate-limiter stencil or explicit API quota models a rate limit.      |
| `networkDevices` | Network devices    | A router, switch, firewall or ADC from the supported network families. |
| `autoscaling`    | Autoscaling        | An explicit p3-a1 resource workload with an executable policy on.      |
| `resilience`     | Retries & breakers | An executable retry or breaker on a `p3-w2` diagram.                   |

`scripts/example-shows.ts` computes these tags from actual diagram settings. Do not infer autoscaling
from the presence of a serverless vendor icon: the example must demonstrate the feature. Add a tag
only with evidence, translations and filtering tests. Unknown tags remain readable as their stable IDs.

An example remains visibly labelled Example until the first changed canvas snapshot is saved. That
save creates an owned entry (a uniquely named `(copy)` for structural edits, or the title you chose) in Your diagrams, preserving the canvas
identity and undo history. A cleared name is stored as Untitled while the editable field stays empty. The original gets a fresh identity for its next open. Storage failure preserves the
current canvas and offers a save/export recovery notice; it does not replace the original session.
Existing example autosaves are read for compatibility and carried into the copy on the next edit.

Large showcases (40–150 nodes: `black-friday-commerce`, `cell-based-bookings`, `payments-ledger`,
`delivery-dispatch`, `ev-charging-network`, `recommendations-feature-store`, `video-on-demand-pipeline`,
`observability-pipeline`, `hybrid-enterprise-network`) make up the **Full systems** theme, first in the gallery. They are
invented systems whose saved stories start a narrated note within ten seconds of Live; each note's focus takes the
camera, so a large diagram stays readable while a story plays. Keep every note's focus a close-up (at least 60% zoom
on a desktop; on a phone the canvas's 15% minimum zoom binds, and the note pans to its cards), the diagrams under live view's adaptive threshold
(about 1,000 nodes plus connections), free of unexplained checks findings, and covered by
`src/examples/largeShowcases.test.ts`.

## Retiring an example

Never just delete one. Add it to `RETIRED_EXAMPLES` in `src/examples/retired.ts` with its replacement and a story
for each of its saved simulation ids. The entry rewrites a retired `?example=` (and its `sim`) before anything
reads the address, so links, shared and embedded URLs keep working; a remembered last canvas reopens as the
replacement; and edits saved under the old slug (an example autosave from before copies) become one of your
diagrams at startup. Repoint tests that used it as a fixture, freeze a copy where a test pins its exact behaviour
(`tests/parity/corpus`, `src/test/fixtures`), and let `pnpm parity:update` remove its goldens.

| Retired                      | Opens                   |
| ---------------------------- | ----------------------- |
| `multi-region-active-active` | `cell-based-bookings`   |
| `iot-telemetry`              | `ev-charging-network`   |
| `aws-fanout`                 | `aws-serverless-orders` |
| `autoscaling-image-workers`  | `autoscaling-basics`    |
| `keda-render-workers`        | `autoscaling-basics`    |
