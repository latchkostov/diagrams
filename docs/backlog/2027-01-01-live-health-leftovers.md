# Live health: small ends from the last review

## Left from the review of #590

None of these blocked the merge.

- **Retries between two samples.** Retry pressure is judged once a second. In between, both cards can say "Retries amplify
  the load to 1.0×", or the connection alone 0.0×, when the retries have just stopped (`src/live/healthWindow.ts`,
  `src/live/problems.ts`, `src/live/hoverSummary.ts`). Say nothing below the threshold.
- **A broker's badge stays hot for up to 3 s while it drains**, though its card already says that it does
  (`src/live/NodeBadges.tsx`). On purpose so far: it keeps the badge from flickering.
- **The thread verdict can last 3.8 s instead of 3**, because it is looked at again only at the next sample.
- **A run of two seconds with full threads ends as Healthy.** The verdict needs three busy samples.
