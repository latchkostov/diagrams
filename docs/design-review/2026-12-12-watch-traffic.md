## Watch Together traffic after a rewind

A local rewind applies the current Continuous traffic setting at the checkpoint
it restores. Two browsers can save checkpoints on different frames. Repeating
the same rewind on both machines could start traffic on different ticks.

The host now checks the timing and order of traffic changes when a rewind
crosses a toggle. When the shared history would produce a different result,
the host sends the original setting and timed changes through the existing
room protocol. Guests may briefly see Catching up. A guest in slow motion
keeps their position and pace until they leave the replay.

The timeline, traffic menu and saved diagram format are unchanged. Tests
compare the simulation state on the same tick for current and late guests,
including repeated rewinds, same-tick injections, edits, pausing notes and
a change of host followed by an entry-rate change.

## Handing over a stopped run

Finishing a simulation turns Play off without logging a Pause command. If the
host rewinds and hands over control before the next clock update, the old host
now sends the stopped clock first. This also adds one clock message on a manual
paused handoff. A pausing note still leaves Play on. The tests check the new
driver’s tick, digest and Play setting with the rewind pending and already applied.
