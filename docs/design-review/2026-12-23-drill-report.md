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
