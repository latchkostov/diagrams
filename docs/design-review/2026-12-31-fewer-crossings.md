## Fewer crossings: UX review

The plan and the numbers are in [Fewer crossings](../research/fewer-crossings.md).

**Chrome budget.** Nothing new to press, no setting and no new words. Commands that exist give a better picture.

**Nothing moves by itself.** A saved diagram opens with its places and lines as they were. Only Auto-layout, Tidy up, an
import or an agent's whole layout places anything, each one Undo step. Collapsing changes only the sides of lines at a card.
Expand, and every line is as it was. A side or a bend somebody chose stays.

**Collapsed boundaries.** In Payments ledger 7 crossings became 4. The line from Payments core to Platform used to share
its side with three others and cross them; it now leaves from below.

![Payments ledger collapsed, before](2026-12-31-fewer-crossings/before-payments-ledger-collapse.png)

![Payments ledger collapsed, after](2026-12-31-fewer-crossings/after-payments-ledger-collapse.png)

**Lines hold still while things move.** When somebody in a room drags, lines keep their sides until nothing has moved for
0.4 seconds. Changing sides under the pointer looked like a fault.

**Auto-layout.** Payments ledger had its boundaries on top of each other: 123 times a component stood in a boundary it
isn't part of. Now each stands alone, with 38 crossings (39 before). At the zoom where all of it fits a laptop (26 %, was
31 %) no name covers another. Webhooks and the edge read downwards, so the picture isn't one long strip.

![Payments ledger after Auto-layout, before](2026-12-31-fewer-crossings/before-payments-ledger-auto.png)

![Payments ledger after Auto-layout, after](2026-12-31-fewer-crossings/after-payments-ledger-auto.png)

AWS serverless orders goes from 16 crossings to 3. Reconciliation no longer lies over Ordering, and Stripe is no longer
drawn inside AWS.

![AWS serverless orders after Auto-layout, before](2026-12-31-fewer-crossings/before-aws-serverless-orders-auto.png)

![AWS serverless orders after Auto-layout, after](2026-12-31-fewer-crossings/after-aws-serverless-orders-auto.png)

**A crossing isn't everything.** Notification fan-out has one crossing more (6, was 5), one overlap of lines less (0, was 1),
and its three outside providers are outside Azure, where they were drawn in it. The overall measure prefers it and so did
we. Lines on top of each other can't be told apart, and a crossing can.

![Notification fan-out after Auto-layout, before](2026-12-31-fewer-crossings/before-notification-fanout-auto.png)

![Notification fan-out after Auto-layout, after](2026-12-31-fewer-crossings/after-notification-fanout-auto.png)

**It has to be readable on a laptop.** The first version put boundaries side by side in one long row: Payments ledger fitted
at 19 %, with names on top of each other. Now size counts as soon as the overview can't name every component, and a
boundary can read across the flow, or the row can break in two. We went through all 46 examples in the app, on a canvas
of 1440 x 800:

- In the 17 whose layout changed there is one name on another that wasn't there before (Black Friday commerce, at 25 %
  before and after).
- Most fit about as before. Webhook ingestion fits at 80 % (was 55 %).
- Two fit clearly smaller. Recommendations fits at 25 %, was 40 %: 21 of its 48 names are shortened, and in return none of
  its boundaries overlap, where 107 times a component stood in a wrong one. Delivery dispatch fits at 29 %, was 38 %, with
  two names shortened and 96 components in wrong boundaries fewer.

**Waiting.** Up to 50 components the command answers in about a tenth of a second, and at 100 in about a fifth, measured on
a busy machine. Above 150 connections or components nothing is compared and it's as fast as before.

**Pressing it twice** is common, and at first the second time could undo the first: Payments ledger's boundaries lay over each
other again. Now Auto-layout knows its own layouts, and only takes something better.
