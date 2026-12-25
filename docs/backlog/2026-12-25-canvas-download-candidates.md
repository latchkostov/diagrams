## Candidates for a smaller canvas download

Measured while making room on 2026-12-25 (gzip, approximate), not done:

- Reading a paste (`parsePayload`, `remapPayload`, `mergeRoutes`): 1.7 kB. A paste reads the clipboard at once, so the
  code has to be there before the first one.
- Device and admission presets: 1.2 kB. Adding a node needs them in the same step.
- The saved runs of simulations and checks (`SimulationRuns`, `CheckRuns`): 1.2 kB.
- The drag part of `SheetResizeHandle`: 0.6 kB. Align, distribute and spread overlaps: 0.5 kB. `editMessageProps`:
  0.4 kB.
