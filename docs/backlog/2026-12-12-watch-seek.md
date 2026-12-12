## Watch Together can follow an old clock after a backward seek

A guest catching up from tick 180 towards a host at tick 2080 can advance back to 2080
after the host seeks to tick 600 while paused. A seek also cuts later commands from the
log. A Play or Pause that the guest had yet to apply can disappear before playback is
restored. The guest can keep showing Following while paused on the wrong tick.

Cover a paused backward seek, Play then seek, Pause then seek, and a backward seek within
the playout delay during ordinary following. Verify the target tick, playback and state
digest through subsequent beacons, rebuilds and pausing notes. Preserve the room protocol.
The simulation selection regression covers commands that remain in the log.
