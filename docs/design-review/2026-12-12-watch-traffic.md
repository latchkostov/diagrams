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
