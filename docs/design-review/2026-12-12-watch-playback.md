## Playback commands during Watch Together catch-up

The host can switch simulations and immediately press Play or Pause. A guest that needed
another frame to process the selection could apply the command, then undo it using the
older clock that came with the selection. This left the guest visibly out of sync even
though the room still showed it was following.

The guest now tracks which commands each clock covers and keeps a newer playback change
when the selection finishes loading. The [rewind fix](2026-12-12-watch-seek.md) covers seeking during catch-up.
Speed changes leave the clock's play setting intact. The controls,
room protocol and playback delay are unchanged.

The regression tests force a yield after selection. They check the guest's playback
before the next clock arrives and compare the simulation state after the host runs
past 100 ticks and pauses.
