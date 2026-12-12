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

## Capacity changes

A capacity edit clears earlier checkpoints. When a rewind rebuilds the simulation
from the beginning, the host uses the edited capacity from the first tick. Guests
previously applied the edit at its original time. A test changes capacity at six
seconds, plays to 9.5 seconds and rewinds to seven. It compares the host with both
an existing guest and a late joiner. Restoring a checkpoint that already includes
the edit keeps the same shared run, even if the checkpoint is at tick zero.

When sharing starts after a rewind, guests use the saved simulation and Inputs
that survived the rewind. If the host rebuilt with a traffic multiplier, guests
also use that multiplier when calculating how many requests each dot represents.

The log keeps only the last Inputs snapshot. Several edits before the first tick
can use that snapshot together. Turning continuous traffic on or off between
edits is safe because the switch only sets a flag. If another action, such as
an injection, comes before the final edit, Watch Together starts
the run again at the same time and tells the host.

The controller saves the Inputs used to build the engine. A Traffic × change
before the first tick may be part of that build or may come afterwards.
Guests need the same starting values to calculate dot scale. Tests compare
the host, a current guest and a late joiner after a restart and a rewind.
A rate rebuild can start with the opposite traffic setting. Even a repeated
switch in the shared history can then affect playback, so the handoff check
compares every assignment, its value and its place among other controls.
If a later edit leaves too little history to recreate a checkpoint switch,
the host stops sharing that run.
