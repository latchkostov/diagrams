## Shared runs: three ways to lose the run for a while

Found in the reviews of #607. All three are older than it, and each time the person is told.

- **A handover with a slow connection.** When the handoff takes longer than the playout delay (half a second), the next driver
  is already past its tick, can't be level with it, and starts a run of their own after 30 seconds (`HANDOFF_MS`). Who
  joins during that time gives up after about 15. The next driver could go back to the tick, or start over at once.
- **A handoff that gets lost.** Followers stay with the last driver and see that the host dropped out, until they watch again.
- **A connection whose removal reaches a follower late, at 4× speed.** The rebuilds until then can use up the tries
  (`MAX_RESYNCS`), and that person watches on their own.
