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

**Auto-layout.** AWS serverless orders goes from 16 crossings to 8. What helps more is that its boundaries come apart:
Reconciliation no longer lies over Ordering, and Stripe is no longer drawn inside AWS.

![AWS serverless orders after Auto-layout, before](2026-12-31-fewer-crossings/before-aws-serverless-orders-auto.png)

![AWS serverless orders after Auto-layout, after](2026-12-31-fewer-crossings/after-aws-serverless-orders-auto.png)

**A crossing isn't everything.** Notification fan-out has one crossing more (6, was 5), one overlap of lines less (0, was 1),
and its three outside providers are outside Azure, where they were drawn in it. The overall measure prefers it and so did
we. Lines on top of each other can't be told apart, and a crossing can.

![Notification fan-out after Auto-layout, before](2026-12-31-fewer-crossings/before-notification-fanout-auto.png)

![Notification fan-out after Auto-layout, after](2026-12-31-fewer-crossings/after-notification-fanout-auto.png)

**What it costs.** Boundaries side by side are wider than boundaries on top of each other. On a laptop AWS serverless
orders fits at 32% where it was 44%, and Payments ledger at 19% where it was 34%. We kept it: at 34% nobody could tell which
boundary a component was in. A layout that wraps instead of growing wider is in the
[backlog](../backlog/2026-12-31-fewer-crossings.md).

**Waiting.** Up to 25 components the command answers in about a tenth of a second, and at 100 in about half a second, measured
on a busy machine. Above 150 connections nothing is compared and it's as fast as before.
