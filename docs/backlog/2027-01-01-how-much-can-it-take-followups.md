## How much can it take?: follow-ups

- **More than 10×.** The settings are the Traffic slider's. A diagram that holds at all of them could go on doubling.
- **Work shorter than 50 ms.** The engine moves in steps of 10 ms, so small pools doing short work handle up to a third less
  than they should. The answer says so; the cause is in the [sampling accuracy work item](2026-10-20-engine-r5-i1-counterexamples.md).
- **On the canvas.** What breaks first? marks its results there. The component that gave way first could get a mark as well.
- **In the review report,** beside what Check traffic limits says there, if people ask for it.
- **For agents:** the same search as a tool, as `rank_outages` is for What breaks first?
- **On a phone** the panel covers most of the canvas, so after Play the run is seen only once the panel is closed. That goes
  for every control in Inputs & capacity.
- **Small sources beside big ones.** A scheduler that sends three messages a minute beside 1,000/s can't be judged, so some big
  examples have an answer only for less traffic than today's, or none. The same goes for a rate limit that takes only a few
  messages at once: the engine lets a whole dot through or none. Dots of their own size per source would solve both.
- **Simulations that take something down, without expectations,** only get an answer when nothing was lost. What breaks first?
  compares such a run with one where nothing is down; the same could tell the traffic's doing from the outage's here.
- **Diagrams with a failure rate** can be found not to hold, but never to hold, since some messages are lost at any traffic. The
  run with one message at a time tells how many; "no worse than that" could become an answer.
- **A component that gets its messages in several ways** (called and pushed to, say) mostly gets "couldn't tell" once it loses
  something, because the engine counts them together. Counters for each connection would tell.
