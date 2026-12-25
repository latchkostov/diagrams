## Collapsed boundaries: what's left

- **Fewer crossings.** Trying other sides for dependency lines with the real router took Black Friday from 5 crossings to 3,
  Payments ledger from 7 to 4 and Delivery dispatch from 13 to 8. It costs 32 to 64 routing passes (50 to 190 ms) per
  change, so it needs a cheaper way to score a side first.
- **Notes in a summary.** At the zoom of a whole picture a note is a blank block, as in any large diagram, but a summary
  has few things and it stands out. It could show its first words there, at the size of a card's name. Not in CSS alone: a
  note's height follows its words and is saved, so a larger font would write a new height into the diagram.
- **Monthly cost per boundary.** Monthly use lists components by price, then by kind of quantity. Subtotals per system
  need a third way to group that list and an answer for components in no boundary, so they are more than a line or two.
- **What breaks first? for a whole system.** It takes down one component at a time. Boundary faults
  (`src/model/faults.ts`) could take down a card, which is a different question and a second ranking.
- **The on-device model** doesn't collapse boundaries: its small set of edits leaves that out.
- **Mermaid** writes a boundary inside another one beside it, not nested, so AWS serverless orders comes back with its AWS
  boundary around two components. That's how the export has always written nested boundaries; the example now shows it.
- The new messages are in `AWAITING` in `src/i18n/canvasMessages.test.tsx` until they are translated.
