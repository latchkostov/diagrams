## What breaks first: follow-ups

Left out of the [first version](../design-review/2026-12-24-what-breaks-first.md) and the
[second round](../design-review/2026-12-25-what-breaks-second-round.md).

- Try components that too few messages reach to show at the sampled scale (28 of them in the video-on-demand example),
  at a scale of their own, and let Play use it too.
- Translations of the `whatBreaks` text and the three menu items (English in every language until then). `fault.needsLink`
  changed its meaning: its translations still say "between two boundaries".
- Boundaries and connections in the review report, which ranks components only.
- Two things down at once (a zone and the queue that covers for it).
- On a diagram whose components take the whole minute, boundaries are only tried from their own menu or with **Try the
  rest**.
