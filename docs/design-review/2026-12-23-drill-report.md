## Drill report

- **Where it lives.** The report sits under the run-end result in the existing note callout, so a run gains no
  new chrome; runs without fault steps show nothing new. It appears only when the run is done.
- **Density.** Three windows show, the rest fold into "and N more fault windows". Each window is a title line
  (fault, start, duration) and up to four short lines; the latency line is omitted when there is no reading.
- **Wording.** Every line is a plain sentence ("Losses stopped 1.5 s after the restore", "Not restored before
  the run ended"), with numbers bidi-isolated. No colour carries meaning on its own.
- **Accessibility.** A labelled `section` with a heading and an ordered list; it reads in order after the
  result text, which the callout already announces.
- **Follow-ups.** The agent report and checks evidence do not carry drill windows yet, and there is no gallery
  example built around the report (backlog: `docs/backlog/2026-12-23-drill-report-evidence.md`).
- **Where it does not appear.** The read-only skill viewer (exported HTML) leaves the report out, so the skill
  download stays within its size budget; the app, embeds and shared sessions show it.
- **Honest numbers.** The latency line appears only when sources have a p95 reading before and during the fault (no
  sync calls, pre-p3-w1 planning or a total outage give none). Overlapping windows share one loss counter, so each
  counts the losses of both; the docs say so.
- **Layout.** In the docked caption bar the report takes its own line; the collapsed phone bar hides it until
  Read note; long reports scroll within 40% of the viewport.
