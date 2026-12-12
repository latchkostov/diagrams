## Traffic toggles during a Watch Together rewind

The Continuous traffic menu action is available during a saved simulation. If the
host rewinds past a toggle before the guest reaches it, the guest can lose the switch.
A later joiner can also diverge. Both can stop following after two digest mismatches.

Six local room tests reproduced the problem with the wire decoder and real controllers.
Starting the shared run again with the current switch fixed only two cases. When
the host restores a checkpoint, the switch takes effect there, and the guest may
have captured its own checkpoint on a different tick.

Replay traffic changes on the host's recorded ticks. Check current and late guests,
retained toggles, same-tick control order, repeated rewinds and persistent edits.
Keep simulation history separate from the play button and speed settings.
