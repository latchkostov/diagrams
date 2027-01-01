## Drill sheet: follow-ups

Left out of the [first version](../research/drill-sheet.md).

- **Outages that did no harm.** "Nothing should happen" is worth practising too, but What breaks first? only counts them.
- **Translate the new messages** (`drillSheet`, and `whatBreaks.drillSheet` and `whatBreaks.drillSheetHint`). They show in
  English until then, also in a right-to-left sheet.
- **Agents.** `rank_outages` could return a sheet for one outage.
- **Several outages on one plan**, for a game day with more than one drill.
- **Longer outages.** The simulated one lasts 10 s, and a drill lasts minutes. The sheet says that more can be lost and pile
  up in a longer one; playing the drill's own length would show how much.
- **Browser tests in a room**: a view-only guest making a sheet, and somebody else's edit while the dialog is open. That the
  dialog and the sheet report an edit is covered by component tests and the Lab; that a guest can make one isn't tested.
