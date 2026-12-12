## Rewinding during Watch Together

A host who rewound from 20.8 seconds to 6 seconds could leave a guest at 20.8 seconds,
even while the guest saw Following. The guest was still aiming for the previous clock.
Rewinding also removes later commands from the replay log, including Play or Pause
commands that the guest may have received but had yet to apply.

The guest now uses the reached tick and keeps the latest play setting and speed when trimming
the log. It waits for the next clock before extrapolating motion because a pausing
note can stop the simulation with Play still on. If a later pause has already arrived,
the guest can replay to that point in bounded slices. When a run ends, Play turns off
without a Pause command. If the host immediately rewinds, the next clock corrects Play
once the guest reaches that tick. A guest in slow motion keeps their own pace. Pending
rewinds wait for the guest to return to the shared run. Room messages and controls are
unchanged.

Tests compare playback, tick and simulation digest during late joins, within the normal
playout delay, after a delayed frame and across a rebuild at a pausing note.
