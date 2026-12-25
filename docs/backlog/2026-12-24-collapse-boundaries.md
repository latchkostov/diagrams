## Collapsed boundaries: what's left

- **Live on a summary** (PR 3 in the [plan](../design-review/2026-12-24-c4-views-plan.md)). `Summary.drawnAs` maps every
  connection to the line drawn for it, and `Summary.cardOf` every hidden component to its card; both are made for this.
- **Checks on cards** (PR 4): a hidden component's marker isn't drawn. Opening its finding opens the card.
- **Fewer crossings.** Trying other sides for dependency lines with the real router took Black Friday from 5 crossings to 3,
  Payments ledger from 7 to 4 and Delivery dispatch from 13 to 8. It costs 32 to 64 routing passes (50 to 190 ms) per
  change, so it needs a cheaper way to score a side first.
- **Notes in a summary.** At the zoom of a whole picture a note is a blank block, as in any large diagram, but a summary
  has few things and it stands out. It could show its first words there, at the size of a card's name.
- **Mermaid** writes a boundary inside another one beside it, not nested, so AWS serverless orders comes back with its AWS
  boundary around two components. That's how the export has always written nested boundaries; the example now shows it.
- The new messages are in `AWAITING` in `src/i18n/canvasMessages.test.tsx` until they are translated.
