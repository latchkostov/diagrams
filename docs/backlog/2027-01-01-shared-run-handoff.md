## Shared runs: ways to lose the run for a while

Found in the reviews of #607 and #610.

- **A handover with a slow connection.** When the handoff takes longer than the playout delay (half a second), the next driver
  is already past its tick, can't be level with it, and starts a run of their own after 30 seconds (`HANDOFF_MS`). Who
  joins during that time gives up after about 15. The next driver could go back to the tick, or start over at once.
- **A handover that gets lost.** The last driver's presence stops showing the run, so whoever didn't get the handoff is told
  that it ended, and watches on their own (`peersChanged` in `src/collab/room/watch.ts`); the next driver starts a new run. When
  the new driver's presence comes first, the follower waits for the last driver, and holds still. Following whoever sends
  beacons while the driver is silent was tried in #610 and taken out: a beacon that comes late could make people switch drivers
  while they join, and two senders could make them switch forever. It needs to wait for the driver's silence, to
  count the switches, and to know in `watch.ts` that a handover is on its way (the roster says so).
- **A handover that arrives twice**, the second time after the run has come back
  (not in a signed room): the follower waits for somebody who no longer
  drives, and holds still. The handoff could carry a number that only goes up.
- **A document that is behind a new run.** A follower builds the run from the room's document (`withBaseline` in
  `src/collab/room/liveShare.ts`). When a component that was just added isn't in it yet, the run differs, and the second time
  that person watches on their own. They could wait for the document and ask again; the branch `live-add-shared` does.
- **A connection whose removal reaches a follower late, at 4× speed.** The rebuilds until then can use up the tries
  (`MAX_RESYNCS`), and that person watches on their own.
