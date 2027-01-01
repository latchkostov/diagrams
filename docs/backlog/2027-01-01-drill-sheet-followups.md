## Drill sheet: follow-ups

Left out of the [first version](../research/drill-sheet.md).

- **Outages that did no harm.** "Nothing should happen" is worth practising too, but What breaks first? only counts them.
- **Translate the new messages** (`drillSheet`, `whatBreaks.drillSheet`, `whatBreaks.drillSheetHint`,
  `whatBreaks.missingLarge`, `whatBreaks.shareLarge`, `whatBreaks.recoveryUnknown`, `whatHelps.backUnknown`, `report.trafficPlayed`, `report.trafficSent`, `report.trafficSentAt`, `report.trafficSentAtAndMore`, `report.trafficSentMore` and `report.trafficRange`). They show in
  English until then, also in a right-to-left sheet.
- **How long trouble that comes and goes does so.** The sheet only says that the simulation can't tell. Playing a longer
  simulation would tell a slow recovery from none.
- **Agents.** `rank_outages` could return a sheet for one outage.
- **Several outages on one plan**, for a game day with more than one drill.
- **Longer outages.** The simulated one lasts 10 s, and a drill lasts minutes. The sheet says that more can be lost and pile
  up in a longer one; playing the drill's own length would show how much.
- **Browser tests in a room**: a view-only guest making a sheet, and somebody else's edit while the dialog is open. That the
  dialog and the sheet report an edit is covered by component tests, the Lab and a browser test with an assistant's edit;
  that a guest can make one isn't tested.
