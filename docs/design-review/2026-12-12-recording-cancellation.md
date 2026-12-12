## Recording cleanup and capture scope

Each recording keeps its own framing result. In Chromium, finishing a cancelled
framing request during a second, successfully framed recording used to put the
whole-surface warning on the second clip. The review now describes the clip
that was saved. The existing prompt still lets the person cancel or continue
when the browser cannot crop. A completed whole-surface recording still carries
the warning. No new controls or changes to permission prompts.

The recording session releases its tracks on cancellation. Chromium reproduced
a second stop when an outstanding narration download or framing operation
finished. Those continuations now return when their take has expired. A late
permission grant still needs explicit cleanup because it never entered the
session. The tests check the native track state as well as the number of stops,
encoder constructions and starts, including after encoder or track failure
and retry.

The recording indicator can appear two frames before the encoder starts.
The layer checks now confirm that the native encoder is recording the captured
stream before sampling it and receives nonempty data before Stop. The layer
pixels still come from the capture stream. The narration test separately checks
the encoded preview. Neither the duplicate stops nor the encoder timing
establishes the cause of the earlier Windows nightly timeouts.
