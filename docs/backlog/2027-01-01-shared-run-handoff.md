## Shared runs: ways to lose the run for a while

Found in the reviews of #607. The person is told each time.

- **A handover with a slow connection.** When the handoff takes longer than the playout delay (half a second), the next driver
  is already past its tick, can't be level with it, and starts a run of their own after 30 seconds (`HANDOFF_MS`). Who
  joins during that time gives up after about 15. The next driver could go back to the tick, or start over at once.
- **A document that is behind a new run.** A follower builds the run from the room's document (`withBaseline` in
  `src/collab/room/liveShare.ts`). When a component that was just added isn't in it yet, the run differs, and the second time
  that person watches on their own. They could wait for the document and ask again; the branch `live-add-shared` does.
- **A connection whose removal reaches a follower late, at 4× speed.** The rebuilds until then can use up the tries
  (`MAX_RESYNCS`), and that person watches on their own.
