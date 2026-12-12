## Handing off immediately after an automatic stop and rewind

Finishing a simulation turns Play off without logging a Pause. When a host rewinds
before the next clock update, the guest corrects Play on receipt of that clock. A handoff
in the same interval can silence the original host before the update arrives.

Reproduce this sequence with the real handoff path and check the new driver's tick,
digest and Play setting. Preserve the behavior at a pausing note, where Play stays on.
