## More ways to roll out: follow-ups

- **Two deployments that overlap, played again.** In Free play, when a second component is deployed all at once within
  moments of the first and has a limit for being slow, the first one's report can differ from what was seen. Playing the
  first again clears every component's response times (`setLatencySinceFault` in `src/live/deploy/handRun.ts`), so the
  second has nothing to compare its new version with and isn't rolled back. Clearing only what the recorder reads, the
  sources' times, would fix it.
